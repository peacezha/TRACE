import React, { useState, useRef, useCallback, useEffect, useMemo, lazy, Suspense, memo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { io, type Socket } from 'socket.io-client';

import LoginForm from './components/LoginForm';
import LabSidebar from './lab/LabSidebar';
import LabPanels, { LabHeader } from './lab/LabPanels';
import { createTask, openTask, persistLabState, useLab, STORAGE_KEY, type LabTask, type TaskClusterBinding } from './lab/store';
import { pushRecentTaskId, selectMountedTaskIds } from './lab/mountedTasks';
import { taskContextForResource } from './lab/resourceContext';
import {
  canonicalClusterProfileId,
  clusterBindingFromConnInfo,
  findConnectedClusterTab,
  resolveDefaultClusterProfile,
  resolveTaskClusterBinding,
} from './lab/taskClusterSync';
import {
  conversationStorageKey, findConversation, queueConversationWrite,
  readSaveResponse, saveErrorMessage, saveLocalCopy,
} from './lab/conversationSave';
import {
  findMatchingLoginProfile,
  getProfileSecrets,
  listLoginProfiles,
} from './services/loginProfiles';
import { generateTOTP } from './services/totpStorage';
import TerminalAI from './components/TerminalAI';
import { TerminalHandle } from './components/Terminal';
import AIChat from './components/AIChat';
import ClusterJobStatusBar from './components/ClusterJobStatusBar';
import JobsPanel from './components/JobsPanel';
import WorkbenchSidebar, { type WorkbenchSidebarTab } from './components/WorkbenchSidebar';
import ComputeBackendDrawer from './components/ComputeBackendDrawer';
import ClusterConsole from './components/ClusterConsole';
import FlowRunnerDrawer from './components/FlowRunnerDrawer';
import WorkflowPanel from './components/WorkflowPanel';
import QQBotSettingsDialog from './components/QQBotSettingsDialog';
import UpdateCenterDialog from './components/UpdateCenterDialog';
import WebPanelDrawer, { type WebPanelRequest } from './components/WebPanelDrawer';
import {
  addWebPanelTab,
  removeWebPanelTab,
  EMPTY_WEB_PANEL_TABS,
  type WebPanelTabsState,
} from './services/webPanelTabs';
import JobToastStack from './components/JobToastStack';
import FilePreview from './features/file-transfer/FilePreview';
import { statRemote } from './features/file-transfer/api';
import type { EndpointOption } from './features/file-transfer/FileTransferWorkspace';
import type { FileEntry, PickPathKind } from '@/shared/fileTransfer';
import type { Workflow } from '@/shared/workflow';
import { WORKFLOW_CATALOG_CHANGED } from '@/shared/workflowCatalog';
import {
  createConversationContextId,
  deriveConversationTitle,
  hasFormalWorkflowRunInMessages,
  seedWorkflowRunConversation,
  summarizePriorMessagesForWorkflow,
  type WorkflowRunConversationSeed,
} from './features/workflows/runConversation';
import { useI18n } from './i18n';
import { isAIProfileConfigured, loadAIProfile, saveAIProfile } from './services/aiProfile';
import { isPublicWeb, setPublicCluster, hydratePublicPreferences } from './services/publicWeb';
import PublicClusterFiles from './components/PublicClusterFiles';
import { useJobNotificationCenter } from './hooks/useJobNotificationCenter';
import { useAllClusterJobs } from './hooks/useAllClusterJobs';
import {
  getStoredFingerprint,
  loginWithFingerprintConfirmation,
  storeTrustedFingerprint,
  type LoginCredentials,
  requestClusterLogin,
} from './loginTrust';
import type { ClusterJobConfig } from '../shared/clusterJobConfig';
import { getLocalClusterJobConfig, saveLocalClusterJobConfig } from './services/clusterJobConfig';

const WebApisPanel = lazy(() => import('./components/WebApisPanel'));
const FigureStudioWorkspace = lazy(() => import('./features/figure-studio/FigureStudioWorkspace'));

// First visit loads the workspace. Later tab switches preserve unsaved edits.
function PersistentWorkspace({ active, children }: { active: boolean; children: React.ReactNode }) {
  const [visited, setVisited] = useState(active);
  useEffect(() => { if (active) setVisited(true); }, [active]);
  if (!active && !visited) return null;
  return (
    <div className={active ? 'h-full' : 'hidden'}>
      <Suspense fallback={<div role="status" className="p-5 text-sm text-scholar-200">正在加载工作区…</div>}>
        {children}
      </Suspense>
    </div>
  );
}

const FileTransferWorkspace = lazy(() => import('./features/file-transfer/FileTransferWorkspace'));

// memo 包 lazy 组件是合法的：配合渲染处稳定化的 props，
// AI 消息流（每个 SSE 事件）触发 App 重渲染时，常驻挂载的传输工作区整棵树不再跟着重渲染
const MemoFileTransferWorkspace = memo(FileTransferWorkspace);

/** 空操作占位（模块级常量，引用稳定）：AIChat 的 onSkillsChange 目前无需消费 */
const noopSkillsChange = () => {};

export interface Message {
  resourceSessionId?: string;
  role: 'system' | 'user' | 'assistant';
  content: string;
  thoughtSteps?: { step: number; content: string }[];
}

function shouldRestoreMessages(archived: Message[], current: Message[]): boolean {
  if (archived.length !== current.length) return archived.length > current.length;
  return archived.at(-1)?.content !== current.at(-1)?.content;
}

/** 一个集群标签页：独立的 SSH 会话、终端、AI 对话 */
interface ClusterTab {
  kind: 'local' | 'cluster';
  sessionId: string;
  connInfo: { host: string; port: string; username: string };
  home: string;
  /** 登录时探测的调度器与展示标签（LSF/Slurm/PBS/无调度器）。 */
  scheduler?: string;
  schedulerLabel?: string;
  /** 按集群账号记忆的任务优化配置与探测画像 */
  jobConfig?: ClusterJobConfig;
  /** 实时集群连接状态：支持自动重连进度展示与手动恢复 */
  connectionState?: 'connected' | 'reconnecting' | 'disconnected';
  disconnectError?: string;
  otpRequired?: boolean;
  reconnectAttempt?: number;
  reconnectMaxAttempts?: number;
  messages: Message[];
  activeConversationId: string | null;
  /** 独立于 SSH 会话的 AI 上下文键；新对话在首次保存前也必须有自己的键。 */
  conversationContextId: string;
  conversationSummary: string;
  /** 持久化的 DSH SDK 会话 ID，切换对话或集群重连后直接复用原上下文。 */
  dshSessionId?: string;
}

interface ClusterStatusPayload {
  sessionId: string;
  state: 'connected' | 'reconnecting' | 'disconnected';
  error?: string;
  otpRequired?: boolean;
  attempt?: number;
  maxAttempts?: number;
  home?: string;
}

const LOCAL_WORKBENCH_ID = 'local-workbench';

function createLocalWorkbenchTab(): ClusterTab {
  return {
    kind: 'local',
    sessionId: LOCAL_WORKBENCH_ID,
    connInfo: { host: '本地工作台', port: '', username: 'AI' },
    home: '',
    messages: [],
    activeConversationId: null,
    conversationContextId: createConversationContextId(),
    conversationSummary: '',
  };
}

interface SaveFailure {
  storageKey: string;
  title: string;
  message: string;
  isClusterDisconnected: boolean;
  localCopyAt?: string;
}

/** 按标签缓存的 AIChat 回调：引用不随 tabs/messages 更新变化，供 memo 化子组件使用 */
interface TabCallbacks {
  executeCommand: (cmd: string, waitAndCapture?: boolean, silent?: boolean) => Promise<string>;
  onMessagesChange: (msgs: Message[]) => void;
  onDshSessionIdChange: (dshSessionId: string) => void;
  onTurnCompleted: () => void;
  onEnsureConversation: (msgs: Message[]) => Promise<string | null>;
  onRunningChange: (running: boolean) => void;
}

interface BackgroundRunSummary {
  requestId: string;
  conversationId?: string;
  conversationContextId?: string;
  sessionId?: string;
  running: boolean;
  terminal: 'done' | 'error' | null;
  startedAt: number;
  finishedAt?: number;
  textPreview: string;
}

export default function App() {
  const { isEnglish, t } = useI18n();
  const { state: labState, setState: setLabState } = useLab();
  const chatActionsRef = useRef<{ openSettings: () => void; useSkill: (reference: string) => void }>(null);
  const labStateRef = useRef(labState); labStateRef.current = labState;
  // ─── 多集群标签页 ─────────────────────────────────────────────
  const publicWeb = isPublicWeb();
  const [tabs, setTabs] = useState<ClusterTab[]>(() => publicWeb ? [] : [createLocalWorkbenchTab()]);
  const [activeTabId, setActiveTabId] = useState<string | null>(publicWeb ? null : LOCAL_WORKBENCH_ID);
  const [addingCluster, setAddingCluster] = useState<false | 'compute' | 'storage'>(publicWeb ? 'compute' : false);
  const [loginInitialProfile, setLoginInitialProfile] = useState<{ host: string; port?: string | number; username: string } | null>(null);
  const autoLoginInFlightRef = useRef<Map<string, Promise<string | null>>>(new Map());
  const openStorageConnection = useCallback(() => {
    setLoginInitialProfile(null);
    setAddingCluster('storage');
  }, []);
  setPublicCluster(publicWeb ? activeTabId : undefined);
  // 对话按计算目标隔离：本地工作台与每个集群各自持有自己的对话，
  // 切换目标即切换到该目标的对话（本地任务与集群任务不再共用上下文）。
  const activeTab = tabs.find(t => t.sessionId === activeTabId) ?? tabs.find(t => t.kind === 'local') ?? null;
  const activeComputeTab = activeTab;
  const activeClusterTab = activeComputeTab?.kind === 'cluster' ? activeComputeTab : null;
  const tabsRef = useRef<ClusterTab[]>(tabs);
  tabsRef.current = tabs;
  const activeTabIdRef = useRef<string | null>(activeTabId);
  activeTabIdRef.current = activeTabId;
  // 聚合对话列表跨集群加载：先切到来源集群标签,激活后再加载对话(见 effect)
  const pendingConversationLoadRef = useRef<string | null>(null);

  // ─── Auth State ────────────────────────────────────────────────
  const [loginError, setLoginError] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  // ─── Terminal（每标签一个，隐藏保活）─────────────────────────────
  const terminalRefs = useRef<Map<string, TerminalHandle>>(new Map());
  const [sockets, setSockets] = useState<Record<string, Socket>>({});
  const socketsRef = useRef<Record<string, Socket>>(sockets);
  socketsRef.current = sockets;
  // 应用级常驻事件通道：不依赖隐藏的终端标签页是否已打开，
  // 始终实时接收文件传输进度（transfer:updated/removed）与集群断线/自动重连状态（cluster:status）。
  const [eventSocket, setEventSocket] = useState<Socket | null>(null);
  const [otpReconnectModal, setOtpReconnectModal] = useState<{
    sessionId: string;
    label: string;
    error?: string;
  } | null>(null);
  const [otpInput, setOtpInput] = useState('');
  const [otpSubmitting, setOtpSubmitting] = useState(false);
  const [fingerprintPrompt, setFingerprintPrompt] = useState<{
    host: string;
    port: string;
    username: string;
    fingerprint: string;
    resolve: (trusted: boolean) => void;
  } | null>(null);
  const [appNotice, setAppNotice] = useState('');

  const requestFingerprintConfirmation = useCallback((info: {
    host: string;
    port: string;
    username: string;
    fingerprint: string;
  }): Promise<boolean> => {
    return new Promise(resolve => {
      setFingerprintPrompt(prev => {
        prev?.resolve(false);
        return { ...info, resolve };
      });
    });
  }, []);

  const resolveFingerprintPrompt = useCallback((trusted: boolean) => {
    setFingerprintPrompt(prev => {
      if (prev) prev.resolve(trusted);
      return null;
    });
  }, []);

  const registerTerminal = useCallback((sessionId: string, handle: TerminalHandle | null) => {
    if (handle) terminalRefs.current.set(sessionId, handle);
    else terminalRefs.current.delete(sessionId);
  }, []);

  const applyClusterStatuses = useCallback((statuses: ClusterStatusPayload[]) => {
    if (!Array.isArray(statuses) || statuses.length === 0) return;
    const byId = new Map(statuses.map(item => [item.sessionId, item]));
    setTabs(prev => {
      let changed = false;
      const next = prev.map(tab => {
        if (tab.kind !== 'cluster') return tab;
        const incoming = byId.get(tab.sessionId);
        if (!incoming) return tab;
        const nextState = incoming.state;
        const nextError = nextState === 'connected' ? undefined : incoming.error;
        const nextOtp = nextState === 'connected' ? false : Boolean(incoming.otpRequired);
        const nextHome = incoming.home || tab.home;
        if (
          tab.connectionState === nextState
          && tab.disconnectError === nextError
          && Boolean(tab.otpRequired) === nextOtp
          && tab.reconnectAttempt === incoming.attempt
          && tab.reconnectMaxAttempts === incoming.maxAttempts
          && tab.home === nextHome
        ) {
          return tab;
        }
        changed = true;
        if (nextState === 'connected' && tab.connectionState !== 'connected') {
          const termSocket = socketsRef.current[tab.sessionId];
          if (termSocket && !termSocket.connected) {
            termSocket.connect();
          }
        }
        return {
          ...tab,
          home: nextHome,
          connectionState: nextState,
          disconnectError: nextError,
          otpRequired: nextOtp,
          reconnectAttempt: incoming.attempt,
          reconnectMaxAttempts: incoming.maxAttempts,
        };
      });
      return changed ? next : prev;
    });
  }, []);

  const syncClusterStatusesFromServer = useCallback(async () => {
    if (!tabsRef.current.some(t => t.kind === 'cluster')) return;
    try {
      const response = await fetch('/api/cluster/status');
      if (!response.ok) return;
      const data = await response.json().catch(() => null);
      if (data?.success && Array.isArray(data.sessions)) {
        applyClusterStatuses(data.sessions);
      }
    } catch { /* ignore transient poll failure */ }
  }, [applyClusterStatuses]);

  const [monitoredBindings, setMonitoredBindings] = useState<Array<{
    jobId: string;
    sessionId: string;
    conversationId?: string;
    conversationKey?: string;
    state: 'watching' | 'resuming' | 'resumed' | 'error';
  }>>([]);
  const monitoredBindingsRef = useRef(monitoredBindings);
  monitoredBindingsRef.current = monitoredBindings;

  const hasClusterTabs = tabs.some(t => t.kind === 'cluster');
  useEffect(() => {
    if (publicWeb && !hasClusterTabs) return;
    const sock = io({
      path: '/socket.io',
      timeout: 60000,
      auth: { mode: 'events' },
    });
    setEventSocket(sock);

    const onStatus = (payload: ClusterStatusPayload) => {
      if (payload?.sessionId) applyClusterStatuses([payload]);
    };
    const onSnapshot = (payload: { sessions?: ClusterStatusPayload[] }) => {
      if (Array.isArray(payload?.sessions)) applyClusterStatuses(payload.sessions);
    };
    const onBindingsUpdated = (payload: { allBindings?: typeof monitoredBindings; bindings?: typeof monitoredBindings; sessionId?: string }) => {
      if (Array.isArray(payload?.allBindings)) {
        setMonitoredBindings(payload.allBindings);
      } else if (Array.isArray(payload?.bindings) && payload.sessionId) {
        setMonitoredBindings(prev => [
          ...prev.filter(item => item.sessionId !== payload.sessionId),
          ...payload.bindings!,
        ]);
      }
    };
    const onConnect = () => {
      void syncClusterStatusesFromServer();
      void fetch('/api/jobs/bindings?all=1', { credentials: 'include' as RequestCredentials })
        .then(res => (res.ok ? res.json().catch(() => null) : null))
        .then(data => {
          if (Array.isArray(data?.bindings)) setMonitoredBindings(data.bindings);
        })
        .catch(() => {});
    };
    sock.on('cluster:status', onStatus);
    sock.on('cluster:status-snapshot', onSnapshot);
    sock.on('job:bindings-updated', onBindingsUpdated);
    sock.on('connect', onConnect);

    return () => {
      sock.off('cluster:status', onStatus);
      sock.off('cluster:status-snapshot', onSnapshot);
      sock.off('job:bindings-updated', onBindingsUpdated);
      sock.off('connect', onConnect);
      sock.disconnect();
      setEventSocket(prev => (prev === sock ? null : prev));
    };
  }, [publicWeb, hasClusterTabs, applyClusterStatuses, syncClusterStatusesFromServer]);

  // 断网恢复 / 窗口切回前台 / 休眠唤醒：自动唤醒后端断线重连并探活可能已半开的 SSH 连接
  useEffect(() => {
    let lastWakeReconnectAt = 0;
    let lastHiddenAt = 0;
    const triggerReconnectAll = (probeConnected: boolean, force = false) => {
      if (!tabsRef.current.some(t => t.kind === 'cluster')) return;
      const now = Date.now();
      if (!force && now - lastWakeReconnectAt < 10_000) return;
      lastWakeReconnectAt = now;
      void fetch('/api/cluster/reconnect-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ probeConnected }),
      })
        .then(res => res.json().catch(() => null))
        .then(data => {
          if (data?.success && Array.isArray(data.sessions)) {
            applyClusterStatuses(data.sessions);
          }
        })
        .catch(() => {});
    };
    const onOnline = () => {
      triggerReconnectAll(true, true);
    };
    const handleReturnToForeground = () => {
      void syncClusterStatusesFromServer();
      const hasDisconnectedAuto = tabsRef.current.some(
        t => t.kind === 'cluster' && t.connectionState === 'disconnected' && !t.otpRequired,
      );
      const awayLongEnough = lastHiddenAt > 0 && (Date.now() - lastHiddenAt >= 20_000);
      lastHiddenAt = 0;
      if (hasDisconnectedAuto || awayLongEnough) {
        triggerReconnectAll(awayLongEnough);
      }
    };
    const onBlur = () => {
      if (!lastHiddenAt) lastHiddenAt = Date.now();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        lastHiddenAt = Date.now();
      } else if (document.visibilityState === 'visible') {
        handleReturnToForeground();
      }
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('focus', handleReturnToForeground);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('focus', handleReturnToForeground);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [applyClusterStatuses, syncClusterStatusesFromServer]);

  /** 手动触发单个集群恢复连接（可选传入最新动态验证码） */
  const reconnectCluster = useCallback(async (
    targetSessionId: string,
    options?: { verificationCode?: string; skipOtpModal?: boolean },
  ): Promise<{ ok: boolean; error?: string; otpRequired?: boolean }> => {
    const tab = tabsRef.current.find(t => t.sessionId === targetSessionId && t.kind === 'cluster');
    if (!tab) return { ok: false, error: '未找到该集群连接' };

    // 如果已明确需要手动验证码且本次未传验证码，直接弹出验证码输入框
    if (tab.otpRequired && !options?.verificationCode && !options?.skipOtpModal) {
      setOtpInput('');
      setOtpReconnectModal({
        sessionId: targetSessionId,
        label: `${tab.connInfo.username}@${tab.connInfo.host}`,
        error: tab.disconnectError,
      });
      return { ok: false, otpRequired: true, error: tab.disconnectError };
    }

    applyClusterStatuses([{
      sessionId: targetSessionId,
      state: 'reconnecting',
      error: '正在恢复集群连接…',
    }]);

    try {
      const response = await fetch('/api/reconnect', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-SSH-Session-Id': targetSessionId,
        },
        body: JSON.stringify({
          sessionId: targetSessionId,
          ...(options?.verificationCode ? { verificationCode: options.verificationCode.trim() } : {}),
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (response.ok && body?.success) {
        applyClusterStatuses([{
          sessionId: targetSessionId,
          state: 'connected',
          home: body.home || tab.home,
        }]);
        setOtpReconnectModal(current => current?.sessionId === targetSessionId ? null : current);
        // 若该集群的终端 socket 已挂载但断开，主动恢复订阅
        const termSocket = sockets[targetSessionId];
        if (termSocket && !termSocket.connected) {
          termSocket.connect();
        }
        return { ok: true };
      }
      const message = body?.error || `重连失败 (HTTP ${response.status})`;
      const otpRequired = Boolean(body?.otpRequired || body?.code === 'OTP_REQUIRED');
      applyClusterStatuses([{
        sessionId: targetSessionId,
        state: 'disconnected',
        error: message,
        otpRequired,
      }]);
      if (otpRequired) {
        setOtpInput('');
        setOtpReconnectModal({
          sessionId: targetSessionId,
          label: `${tab.connInfo.username}@${tab.connInfo.host}`,
          error: message,
        });
      }
      return { ok: false, error: message, otpRequired };
    } catch (error) {
      const message = error instanceof Error ? error.message : '网络异常，重连失败';
      applyClusterStatuses([{
        sessionId: targetSessionId,
        state: 'disconnected',
        error: message,
      }]);
      return { ok: false, error: message };
    }
  }, [applyClusterStatuses, sockets]);

  // ─── Panel State ───────────────────────────────────────────────
  const [computeBackendOpen, setComputeBackendOpen] = useState(false);
  const [clusterJobsOpen, setClusterJobsOpen] = useState(true);
  const [aiClusterControl, setAiClusterControl] = useState(true); // AI cluster command execution toggle (default ON)
  const [fileTransferOpen, setFileTransferOpen] = useState(false);
  const fileTransferMountedRef = useRef(false);
  const [fileTransferMaximized, setFileTransferMaximized] = useState(false);
  const [fileTransferLocation, setFileTransferLocation] = useState<{
    sessionId: string;
    path: string;
    requestId: number;
  }>();
  const [showQQBotSettings, setShowQQBotSettings] = useState(false);
  const [showUpdateCenter, setShowUpdateCenter] = useState(false);
  const [updateBanner, setUpdateBanner] = useState<{ phase: 'available' | 'downloaded'; version: string } | null>(null);
  const [updateBannerDismissedVersion, setUpdateBannerDismissedVersion] = useState('');

  useEffect(() => {
    const onOpenUpdate = () => setShowUpdateCenter(true);
    window.addEventListener('trace_lab-open-update-center', onOpenUpdate);
    return () => window.removeEventListener('trace_lab-open-update-center', onOpenUpdate);
  }, []);

  useEffect(() => {
    const updater = window.traceDesktop?.updates;
    if (!updater) return;
    let active = true;
    const apply = (st: { phase?: string; availableVersion?: string; currentVersion?: string }) => {
      if (!active) return;
      if ((st.phase === 'available' || st.phase === 'downloaded') && st.availableVersion && st.availableVersion !== st.currentVersion) {
        setUpdateBanner({ phase: st.phase, version: st.availableVersion });
      } else if (st.phase === 'not-available' || st.phase === 'idle') {
        setUpdateBanner(null);
      }
    };
    void updater.getState().then(apply).catch(() => {});
    const stop = updater.onStatus(apply);
    return () => {
      active = false;
      stop();
    };
  }, []);
  const [workspaceView, setWorkspaceView] = useState<'chat' | 'workflow' | 'workflowManage' | 'cluster' | 'webapis' | 'figures'>('chat');
  const [openFigure, setOpenFigure] = useState<{ id: string; nonce: number } | null>(null);
  const [workbenchSidebarTab, setWorkbenchSidebarTab] = useState<WorkbenchSidebarTab>('conversations');
  const [aiProfile, setAiProfile] = useState(() => loadAIProfile(activeTab?.sessionId));
  useEffect(() => {
    setAiProfile(loadAIProfile(activeTab?.sessionId));
  }, [activeTab?.sessionId]);
  useEffect(() => {
    const onProfileChange = (event: Event) => {
      const detail = (event as CustomEvent<ReturnType<typeof loadAIProfile>>).detail;
      setAiProfile(detail ?? loadAIProfile(activeTabIdRef.current ?? undefined));
    };
    window.addEventListener('trace_lab-ai-profile-change', onProfileChange);
    return () => window.removeEventListener('trace_lab-ai-profile-change', onProfileChange);
  }, []);

  // 主导航切换：文件存储直接开浮层而不丢弃当前侧栏；流程切到流程工作区；对话回 chat；计算资源进 cluster 控制台；数据库进全宽目录
  const handleSidebarTabChange = useCallback((tab: WorkbenchSidebarTab) => {
    if (tab === 'files') {
      setFileTransferOpen(true);
      return;
    }
    setWorkbenchSidebarTab(tab);
    if (tab === 'conversations') setWorkspaceView('chat');
    else if (tab === 'compute') { setClusterJobsOpen(true); setWorkspaceView('cluster'); }
    else if (tab === 'webapis') setWorkspaceView('webapis');
    else if (tab === 'figures') setWorkspaceView('figures');
    else if (tab === 'workflows') setWorkspaceView('workflow');
  }, []);
  const [selectedWorkflow, setSelectedWorkflow] = useState<Workflow | null>(null);
  useEffect(() => {
    const changed = (event: Event) => {
      const detail = (event as CustomEvent<{ workflow?: Workflow; deletedId?: string }>).detail;
      if (!detail) return;
      setSelectedWorkflow(current => current?.id === detail.deletedId ? null : current?.id === detail.workflow?.id ? detail.workflow! : current);
    };
    window.addEventListener(WORKFLOW_CATALOG_CHANGED, changed);
    return () => window.removeEventListener(WORKFLOW_CATALOG_CHANGED, changed);
  }, []);
  const [selectedRemoteEntry, setSelectedRemoteEntry] = useState<FileEntry | null>(null);
  // 流程面板的"选择路径"请求：resolve 回传选中的集群文件/目录（取消回传 null）
  const [pathPick, setPathPick] = useState<{ kind: PickPathKind; resolve: (path: string | null) => void } | null>(null);
  const requestRemotePath = useCallback((kind: PickPathKind = 'any'): Promise<string | null> => {
    return new Promise(resolve => {
      setPathPick({ kind, resolve });
      setWorkbenchSidebarTab('files');
    });
  }, []);
  const finishPathPick = useCallback((path: string | null) => {
    setPathPick(prev => {
      prev?.resolve(path);
      return null;
    });
  }, []);
  const openLocationSeqRef = useRef(0);
  const openRemoteFolder = useCallback((rawPath: string, targetSessionId?: string | null) => {
    const trimmed = rawPath.trim();
    if (!trimmed) return;
    const isWinAbs = /^[A-Za-z]:[\\/]/.test(trimmed);
    const wantLocal = targetSessionId === 'local'
      || targetSessionId === LOCAL_WORKBENCH_ID
      || (!targetSessionId && (isWinAbs || !activeClusterTab));

    if (wantLocal) {
      if (publicWeb) return;
      const normalizedLocal = /^[A-Za-z]:\\$/.test(trimmed)
        ? trimmed
        : trimmed.replace(/[\\/]+$/, '').replace(/\//g, isWinAbs ? '\\' : '/');
      openLocationSeqRef.current += 1;
      setFileTransferLocation({
        sessionId: 'local',
        path: normalizedLocal || trimmed,
        requestId: openLocationSeqRef.current,
      });
      setFileTransferOpen(true);
      return;
    }

    const destinationSessionId = targetSessionId || activeClusterTab?.sessionId;
    const destination = tabsRef.current.find(tab => tab.sessionId === destinationSessionId && tab.kind === 'cluster');
    if (!destination) return;

    let normalizedRemote = trimmed.replace(/\\/g, '/');
    if (normalizedRemote === '~' && destination.home) {
      normalizedRemote = destination.home;
    } else if (normalizedRemote.startsWith('~/') && destination.home) {
      normalizedRemote = `${destination.home.replace(/\/+$/, '')}/${normalizedRemote.slice(2)}`;
    }
    if (normalizedRemote.length > 1) {
      normalizedRemote = normalizedRemote.replace(/\/+$/, '');
    }

    if (publicWeb) setActiveTabId(destination.sessionId);
    openLocationSeqRef.current += 1;
    setFileTransferLocation({
      sessionId: destination.sessionId,
      path: normalizedRemote,
      requestId: openLocationSeqRef.current,
    });
    setFileTransferOpen(true);
  }, [activeClusterTab, publicWeb]);

  // ─── 主题（白天/黑夜）───
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    localStorage.getItem('trace_lab_theme') === 'dark' ? 'dark' : 'light');
  useEffect(() => {
    const notify = (event: Event) => setAppNotice((event as CustomEvent).detail || '集群设置保存失败，请重新登录后重试');
    window.addEventListener('trace_lab-persistence-error', notify);
    return () => window.removeEventListener('trace_lab-persistence-error', notify);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme === 'dark' ? 'dark' : '';
    localStorage.setItem('trace_lab_theme', theme);
  }, [theme]);
  const handleToggleTheme = useCallback(() => {
    setTheme(t => (t === 'dark' ? 'light' : 'dark'));
  }, []);

  // ─── 终端路径点击：文件 → 预览；目录 → cd 进入并 ls ───
  const [previewTarget, setPreviewTarget] = useState<FileEntry | null>(null);
  // ─── 侧边网页栏：AI 答复的 http(s) 链接 / 集群远程 HTML（report.html 等），多标签 ───
  const [webPanel, setWebPanel] = useState<WebPanelTabsState>(EMPTY_WEB_PANEL_TABS);
  const openWebPanel = useCallback((request: WebPanelRequest) => {
    setWebPanel(prev => addWebPanelTab(prev, request));
  }, []);
  const selectWebPanelTab = useCallback((index: number) => {
    setWebPanel(prev => (index >= 0 && index < prev.tabs.length ? { ...prev, active: index } : prev));
  }, []);
  const closeWebPanelTab = useCallback((index: number) => {
    setWebPanel(prev => removeWebPanelTab(prev, index));
  }, []);
  const closeWebPanel = useCallback(() => setWebPanel(EMPTY_WEB_PANEL_TABS), []);
  const handleTerminalFileClick = useCallback(async (pathText: string) => {
    if (!activeTabId) return;
    let remotePath = pathText.trim();
    if (!remotePath.startsWith('/')) {
      // 相对路径：取当前工作目录拼接（静默探测且不回显，终端不显示 pwd）
      try {
        const pwd = (await terminalRefs.current.get(activeTabId)?.executeCommand('pwd', true, true, true))?.trim();
        if (pwd && pwd.startsWith('/')) {
          remotePath = pwd.replace(/\/+$/, '') + '/' + remotePath;
        }
      } catch { /* 取不到 pwd 就按原路径尝试 */ }
    }
    // stat 判定类型：目录 → 终端 cd 进入并 ls；文件 → 打开预览；不存在 → 静默忽略
    let entry: FileEntry;
    try {
      entry = (await statRemote(activeTabId, remotePath)).entry;
    } catch {
      return; // 点到的可能是普通单词而非真实路径，忽略即可
    }
    if (entry.kind === 'directory') {
      // 点击目录 → 静默 cd 进入并自动 ls：命令本身不显示，只呈现跳转后的内容
      terminalRefs.current.get(activeTabId)?.executeCommand(`cd ${JSON.stringify(remotePath)} && ls`, false, true);
      return;
    }
    setPreviewTarget(entry);
  }, [activeTabId]);

  // 面板/覆盖层状态变化后把焦点还给终端，避免"输入不进去"。
  // 只有集群控制台（终端整页视图）在前台时才抢回终端焦点。
  useEffect(() => {
    if (workspaceView === 'cluster' && !clusterJobsOpen && !fileTransferOpen && !previewTarget && !addingCluster) {
      const timer = setTimeout(() => {
        if (activeTabId) terminalRefs.current.get(activeTabId)?.focus();
      }, 80);
      return () => clearTimeout(timer);
    }
  }, [workspaceView, clusterJobsOpen, fileTransferOpen, previewTarget, addingCluster, activeTabId]);

  // ─── Conversation ──────────────────────────────────────────────
  const [loadingConversationId, setLoadingConversationId] = useState<string | null>(null);
  const loadAbortRef = useRef<AbortController | null>(null);
  const [convListRefresh, setConvListRefresh] = useState(0);
  const lastConvListRefreshAtRef = useRef(0);
  const autoSaveTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const autoSaveQueuesRef = useRef<Map<string, Promise<void>>>(new Map());
  const autoSaveConversationIdsRef = useRef<Map<string, string | null>>(new Map());
  const autoSaveSeenMessagesRef = useRef<Map<string, Message[]>>(new Map());
  const initialSnapshotsRef = useRef(true);
  const autoSaveEpochRef = useRef<Map<string, number>>(new Map());
  const pendingReconnectSavesRef = useRef(new Set<string>());
  const unsyncedRef = useRef(new Set<string>());
  const localCopyIdsRef = useRef(new Map<string, string>());
  const [saveFailures, setSaveFailures] = useState<SaveFailure[]>([]);
  const [saveAction, setSaveAction] = useState<'retry' | 'copy' | null>(null);
  const autoSaveFailure = saveFailures.find(item => activeTab && item.storageKey === conversationStorageKey(activeTab))
    ?? saveFailures[0];
  const findLatestCandidate = useCallback((storageKey: string) =>
    findConversation(storageKey, tabsRef.current, labStateRef.current.tasks), []);
  const dismissSaveFailure = useCallback((key: string) => {
    setSaveFailures(prev => prev.some(f => f.storageKey === key) ? prev.filter(f => f.storageKey !== key) : prev);
  }, []);
  const [transferIndicators, setTransferIndicators] = useState({ active: 0, failed: 0 });

  // External AI trigger —increments when toolbar sends text to AI
  // 按标签作用域：tabId 标识属于哪个集群的触发，切换标签不会误触发其他标签的 AI
  const [triggerAI, setTriggerAI] = useState<{ tabId: string; contextId?: string; count: number }>({ tabId: '', count: 0 });
  // 正在前台/保活运行中的任务集合（由各 AIChat 实例实时回报），确保切换任务或查看集群面板绝不卸载或重置运行中任务
  const [liveRunningTaskIds, setLiveRunningTaskIds] = useState<Set<string>>(() => new Set());
  const liveRunningTaskIdsRef = useRef<Set<string>>(liveRunningTaskIds);
  liveRunningTaskIdsRef.current = liveRunningTaskIds;
  const [recentTaskIds, setRecentTaskIds] = useState<string[]>(() => (labState.taskId ? [labState.taskId] : []));
  // 集群控制台当前查看的集群会话：查看终端/作业与对话所属计算目标解耦，避免查看作业时重置正在运行的任务上下文
  const [viewedClusterSessionId, setViewedClusterSessionId] = useState<string | null>(null);

  useEffect(() => {
    if (!labState.taskId) return;
    setRecentTaskIds(prev => pushRecentTaskId(prev, labState.taskId));
  }, [labState.taskId]);

  const updateTab = useCallback((sessionId: string, patch: Partial<ClusterTab>) => {
    setTabs(prev => prev.map(t => (t.sessionId === sessionId ? { ...t, ...patch } : t)));
  }, []);

  const selectTaskCompute = useCallback((id: string) => {
    const current = tabsRef.current.find(tab => tab.sessionId === activeTabIdRef.current);
    const target = tabsRef.current.find(tab => tab.sessionId === id);
    if (!current || !target || id === current.sessionId) return;
    // 若当前任务正在运行中，切去查看其他计算资源时绝不重写当前任务的 conversationContextId / activeConversationId
    if (liveRunningTaskIdsRef.current.has(labStateRef.current.taskId)) {
      if (id !== LOCAL_WORKBENCH_ID) setViewedClusterSessionId(id);
      return;
    }
    if (loadAbortRef.current) loadAbortRef.current.abort();
    const targetBinding = target.kind === 'cluster' ? clusterBindingFromConnInfo(target.connInfo) : null;
    // 切换计算资源时保留原 conversationContextId 与 dshSessionId，避免切去再切回把 DSH 上下文重置为空；
    // 仅在物理存储切换时清空旧库 activeConversationId（由集群同步/自动保存重新落盘到目标集群）。
    const carried = {
      messages: current.messages.map(m => m.resourceSessionId ? m : { ...m, resourceSessionId: current.sessionId || LOCAL_WORKBENCH_ID }),
      conversationSummary: current.conversationSummary,
      conversationContextId: current.conversationContextId || createConversationContextId(),
      activeConversationId: current.kind === 'cluster' && target.kind === 'cluster'
        && canonicalClusterProfileId(current.connInfo) === canonicalClusterProfileId(target.connInfo)
        ? current.activeConversationId
        : (target.kind === 'cluster' ? current.activeConversationId : null),
      ...(current.dshSessionId ? { dshSessionId: current.dshSessionId } : {}),
    };
    const activeTaskId = labStateRef.current.taskId;
    if (targetBinding && activeTaskId) {
      setLabState(s => ({
        ...s,
        defaultClusterProfileId: targetBinding.profileId,
        tasks: s.tasks.map(t => t.id === activeTaskId
          ? {
              ...t,
              clusterBinding: targetBinding,
              snapshot: {
                ...carried,
                sessionId: id,
              },
            }
          : t),
      }));
    }
    updateTab(id, carried);
    setActiveTabId(id);
    if (id !== LOCAL_WORKBENCH_ID) {
      setViewedClusterSessionId(id);
      if (carried.messages.length > 0) {
        const nextKey = `${id}\u0000${carried.conversationContextId}`;
        pendingReconnectSavesRef.current.add(nextKey);
      }
    }
  }, [updateTab, setLabState]);

  const updateConversationTab = useCallback((sessionId: string, contextId: string, patch: Partial<ClusterTab>, taskId?: string) => {
    setTabs(prev => {
      let changed = false;
      const next = prev.map(t => {
        if (t.sessionId === sessionId && t.conversationContextId === contextId) {
          changed = true;
          return { ...t, ...patch };
        }
        return t;
      });
      return changed ? next : prev;
    });
    // 保活在后台运行的任务也可能不在当前 activeTab 中：同步把消息/ID/摘要/DSH会话写回对应 LabTask 快照，绝不丢弃后台更新
    if (
      patch.messages !== undefined
      || patch.activeConversationId !== undefined
      || patch.conversationSummary !== undefined
      || patch.dshSessionId !== undefined
    ) {
      setLabState(state => {
        let changed = false;
        const tasks = state.tasks.map(task => {
          const matchesTask = (taskId && task.id === taskId)
            || (task.snapshot?.conversationContextId === contextId && task.snapshot.sessionId === sessionId);
          if (!matchesTask) return task;
          const prevSnap = task.snapshot;
          const nextMessages = patch.messages ?? prevSnap?.messages ?? [];
          const nextConvId = patch.activeConversationId !== undefined
            ? patch.activeConversationId
            : (prevSnap?.activeConversationId ?? null);
          const nextSummary = patch.conversationSummary !== undefined
            ? patch.conversationSummary
            : (prevSnap?.conversationSummary ?? '');
          const nextDshSessionId = patch.dshSessionId !== undefined
            ? patch.dshSessionId
            : prevSnap?.dshSessionId;
          const nextSessionId = prevSnap?.sessionId || sessionId;
          if (
            prevSnap
            && prevSnap.messages === nextMessages
            && prevSnap.activeConversationId === nextConvId
            && prevSnap.conversationSummary === nextSummary
            && prevSnap.conversationContextId === contextId
            && prevSnap.sessionId === nextSessionId
            && prevSnap.dshSessionId === nextDshSessionId
          ) {
            return task;
          }
          changed = true;
          return {
            ...task,
            updatedAt: new Date().toISOString(),
            snapshot: {
              messages: nextMessages,
              activeConversationId: nextConvId,
              conversationContextId: contextId,
              conversationSummary: nextSummary,
              sessionId: nextSessionId,
              ...(nextDshSessionId ? { dshSessionId: nextDshSessionId } : {}),
            },
          };
        });
        return changed ? { ...state, tasks } : state;
      });
    }
  }, [setLabState]);

  /** 数据资源等板块"问 AI"通道:在当前对话追加用户消息并触发 AI 作答,同时切回对话视图。 */
  const askAi = useCallback((text: string) => {
    const content = String(text || '').trim();
    const tab = activeTab;
    if (!content || !tab) return;
    setWorkspaceView('chat');
    setWorkbenchSidebarTab('conversations');
    updateConversationTab(tab.sessionId, tab.conversationContextId, {
      messages: [...tab.messages, { role: 'user', content }],
    }, labStateRef.current.taskId);
    setTriggerAI(prev => ({ tabId: tab.sessionId, contextId: tab.conversationContextId, count: prev.count + 1 }));
  }, [activeTab, updateConversationTab]);

  // ─── Auto-save conversation + backup to cluster ─────────────────
  // Retry helper: retry fetch on transient network errors or 502/503/504 (e.g. backend auto-restart)
  const fetchWithRetry = async (url: string, options: RequestInit, maxRetries = 3): Promise<Response> => {
    let lastErr: any;
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        const res = await fetch(url, options);
        if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < maxRetries - 1) {
          const delay = 500 * Math.pow(2, attempt);
          console.warn(`[saveConversation] Retry ${attempt + 1}/${maxRetries} after ${delay}ms: HTTP ${res.status}`);
          await new Promise(r => setTimeout(r, delay));
          continue;
        }
        return res;
      } catch (e: any) {
        lastErr = e;
        // Only retry on TypeError (network failure / Failed to fetch / backend restarting)
        if (e instanceof TypeError && attempt < maxRetries - 1) {
          const delay = 600 * Math.pow(2, attempt); // 600ms, 1200ms, 2400ms
          console.warn(`[saveConversation] Retry ${attempt + 1}/${maxRetries} after ${delay}ms:`, e.message);
          await new Promise(r => setTimeout(r, delay));
        } else {
          throw e;
        }
      }
    }
    throw lastErr;
  };

  const sessionHeaders = (sessionId: string): Record<string, string> => ({
    'Content-Type': 'application/json',
    'X-SSH-Session-Id': sessionId,
  });

  const saveConversation = useCallback(async (
    msgs: Message[],
    id: string | null,
    sessionId: string,
    contextId: string,
    extra?: { dshSessionId?: string; taskTitle?: string; clusterBinding?: TaskClusterBinding },
  ): Promise<string | null> => {
    if (msgs.length === 0) return id;
    try {
      let savedId = id;
      const customTitle = extra?.taskTitle?.trim();
      const hasCustomTitle = Boolean(customTitle && customTitle !== '新的研究任务' && customTitle !== '未命名任务');
      const resolvedDshSessionId = extra?.dshSessionId?.trim() || undefined;
      if (id) {
        const title = hasCustomTitle ? customTitle! : deriveConversationTitle(msgs, '对话');
        const res = await fetchWithRetry(`/api/conversations/${id}`, {
          method: 'PUT',
          credentials: 'include' as RequestCredentials,
          headers: sessionHeaders(sessionId),
          body: JSON.stringify({
            messages: msgs,
            title,
            contextKey: contextId,
            ...(resolvedDshSessionId ? { dshSessionId: resolvedDshSessionId } : {}),
            ...(extra?.clusterBinding ? { clusterBinding: extra.clusterBinding } : {}),
          }),
        });
        const data = await readSaveResponse(res, id);
        if (data.success && data.conversation) {
          const patch: Partial<ClusterTab> = {};
          if (data.conversation.summary !== undefined) {
            patch.conversationSummary = data.conversation.summary || '';
          }
          if (typeof data.conversation.dshSessionId === 'string' && data.conversation.dshSessionId.trim()) {
            patch.dshSessionId = data.conversation.dshSessionId.trim();
          }
          // 服务端保留了后台续跑/detached 回写的新消息时，同步回当前标签，避免前端停留在旧快照
          const storageKey = `${sessionId}\u0000${contextId}`;
          if (data.mergedFromServer && Array.isArray(data.conversation.messages)
              && findLatestCandidate(storageKey)?.messages === msgs) {
            autoSaveSeenMessagesRef.current.set(storageKey, data.conversation.messages);
            patch.messages = data.conversation.messages;
          }
          if (Object.keys(patch).length > 0) {
            updateConversationTab(sessionId, contextId, patch);
          }
        }
      } else {
        const title = hasCustomTitle ? customTitle! : deriveConversationTitle(msgs, '新对话');
        const res = await fetchWithRetry('/api/conversations', {
          method: 'POST',
          credentials: 'include' as RequestCredentials,
          headers: sessionHeaders(sessionId),
          body: JSON.stringify({
            messages: msgs,
            title,
            contextKey: contextId,
            ...(resolvedDshSessionId ? { dshSessionId: resolvedDshSessionId } : {}),
            ...(extra?.clusterBinding ? { clusterBinding: extra.clusterBinding } : {}),
          }),
        });
        const data = await readSaveResponse(res);
        if (data.success) {
          updateConversationTab(sessionId, contextId, {
            activeConversationId: data.conversation.id,
            conversationSummary: data.conversation.summary || '',
            ...(typeof data.conversation.dshSessionId === 'string' && data.conversation.dshSessionId.trim()
              ? { dshSessionId: data.conversation.dshSessionId.trim() }
              : {}),
          });
          savedId = data.conversation.id;
        }
      }

      // 若写入目标是集群，顺带记录该任务的 clusterBinding 与 clusterSyncedAt，便于侧栏显示与跨重启恢复
      if (sessionId && sessionId !== LOCAL_WORKBENCH_ID) {
        const hostTab = tabsRef.current.find(t => t.sessionId === sessionId && t.kind === 'cluster');
        const binding = hostTab ? clusterBindingFromConnInfo(hostTab.connInfo) : extra?.clusterBinding;
        const syncedAt = new Date().toISOString();
        setLabState(state => {
          let changed = false;
          const tasks = state.tasks.map(t => {
            if (t.snapshot?.conversationContextId !== contextId) return t;
            changed = true;
            return {
              ...t,
              ...(binding ? { clusterBinding: binding } : {}),
              clusterSyncedAt: syncedAt,
            };
          });
          return changed ? { ...state, tasks } : state;
        });
      }

      // Refresh conversation list after save
      // v0.5.4:自动保存在流式期间高频触发,每次都全量刷新列表导致侧栏闪烁;
      // 刷新节流为 3 秒一次,且新对话创建时必定刷新(让新条目立刻出现)。
      const now = Date.now();
      if (!id || now - lastConvListRefreshAtRef.current > 3000) {
        lastConvListRefreshAtRef.current = now;
        setConvListRefresh(k => k + 1);
      }
      return savedId;
    } catch (e) {
      console.error('[saveConversation]', e);
      throw e;
    }
  }, [updateConversationTab, findLatestCandidate, setLabState]);

  const reportSaveFailure = useCallback((tab: ClusterTab, error: unknown) => {
    const storageKey = conversationStorageKey(tab);
    unsyncedRef.current.add(storageKey);
    const cluster = tab.kind === 'cluster';
    const disconnected = cluster && (tab.connectionState ?? 'connected') !== 'connected';
    if (disconnected) pendingReconnectSavesRef.current.add(storageKey);
    if (tab.connectionState === 'reconnecting') return;
    const failure = {
      storageKey,
      title: deriveConversationTitle(tab.messages, '对话'),
      message: saveErrorMessage(error, cluster),
      isClusterDisconnected: disconnected || (cluster && (error as { status?: number })?.status === 409),
    };
    setSaveFailures(prev => {
      const current = prev.find(item => item.storageKey === storageKey);
      if (!current) return [...prev, failure];
      if (current.title === failure.title && current.message === failure.message
        && current.isClusterDisconnected === failure.isClusterDisconnected) return prev;
      return prev.map(item => item === current ? { ...current, ...failure } : item);
    });
  }, []);

  // All writes, including the first save before AI starts, report errors on the owning task.
  const saveConversationSnapshot = useCallback(async (tab: ClusterTab) => {
    const key = conversationStorageKey(tab);
    const knownId = autoSaveConversationIdsRef.current.get(key) ?? tab.activeConversationId;
    if (!tab.messages.length) return knownId;
    const ownerTask = labStateRef.current.tasks.find(t => t.snapshot?.conversationContextId === tab.conversationContextId);
    const binding = tab.kind === 'cluster'
      ? clusterBindingFromConnInfo(tab.connInfo) ?? ownerTask?.clusterBinding
      : ownerTask?.clusterBinding;
    const dshSessionId = tab.dshSessionId || ownerTask?.snapshot?.dshSessionId;
    try {
      const id = await saveConversation(tab.messages, knownId, tab.sessionId, tab.conversationContextId, {
        dshSessionId,
        taskTitle: ownerTask?.title,
        clusterBinding: binding ?? undefined,
      });
      autoSaveConversationIdsRef.current.set(key, id);
      pendingReconnectSavesRef.current.delete(key);
      if (findLatestCandidate(key)?.messages === tab.messages) {
        unsyncedRef.current.delete(key);
        dismissSaveFailure(key);
      }
      return id;
    } catch (error) {
      reportSaveFailure(findLatestCandidate(key) ?? tab, error);
      throw error;
    }
  }, [saveConversation, findLatestCandidate, reportSaveFailure, dismissSaveFailure]);

  const queueLatestSave = useCallback((key: string) => {
    const timer = autoSaveTimersRef.current.get(key);
    if (timer) clearTimeout(timer);
    autoSaveTimersRef.current.delete(key);
    const epoch = autoSaveEpochRef.current.get(key);
    return queueConversationWrite(autoSaveQueuesRef.current, key, async () => {
      if (autoSaveEpochRef.current.get(key) !== epoch) return;
      const tab = findLatestCandidate(key);
      if (!tab?.messages.length) return;
      if (tab.kind === 'cluster' && (tab.connectionState ?? 'connected') !== 'connected') {
        const error = new Error('集群连接已断开，对话暂未同步');
        reportSaveFailure(tab, error);
        throw error;
      }
      await saveConversationSnapshot(tab);
    });
  }, [findLatestCandidate, reportSaveFailure, saveConversationSnapshot]);

  const retryAutoSave = useCallback(async () => {
    if (!autoSaveFailure || saveAction) return;
    const key = autoSaveFailure.storageKey;
    const tab = findLatestCandidate(key);
    if (!tab?.messages.length) return;
    setSaveAction('retry');
    try {
      if (tab.kind === 'cluster' && (autoSaveFailure.isClusterDisconnected
          || (tab.connectionState ?? 'connected') !== 'connected')) {
        // The connected status event flushes each queued context exactly once, including after OTP.
        pendingReconnectSavesRef.current.add(key);
        const result = await reconnectCluster(tab.sessionId);
        if (!result.ok && !result.otpRequired) {
          reportSaveFailure(tab, Object.assign(new Error(result.error || '集群重连失败'), { status: 409 }));
        }
        return;
      }
      await queueLatestSave(key);
    } catch (error) {
      console.error('[retryAutoSave]', error);
    } finally {
      setSaveAction(null);
    }
  }, [autoSaveFailure, saveAction, findLatestCandidate, reconnectCluster, reportSaveFailure, queueLatestSave]);

  const saveFailureToLocal = useCallback(async () => {
    if (!autoSaveFailure || publicWeb || saveAction) return;
    const key = autoSaveFailure.storageKey;
    const tab = findLatestCandidate(key);
    if (!tab?.messages.length) return;
    setSaveAction('copy');
    try {
      await saveLocalCopy(tab, localCopyIdsRef.current, fetchWithRetry);
      const localCopyAt = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      setSaveFailures(prev => prev.map(f => f.storageKey === key ? { ...f, localCopyAt } : f));
      setConvListRefresh(k => k + 1);
    } catch (error) {
      setAppNotice(`本地副本保存失败。${saveErrorMessage(error, false)}`);
    } finally {
      setSaveAction(null);
    }
  }, [autoSaveFailure, publicWeb, saveAction, findLatestCandidate]);

  // 对话与隐藏的 Agent 计划检查点自动保存到集群。按标签与后台保活任务串行写入，避免首次
  // 创建对话时多个并发请求各自生成不同 ID；切换任务时绝不取消原任务的待保存快照。
  useEffect(() => {
    // 汇总当前所有需要保持自动保存的对话快照：各计算标签 + 所有处于运行/后台保活的任务快照
    if (initialSnapshotsRef.current) {
      initialSnapshotsRef.current = false;
      // A persisted workspace may contain shortened previews. Never write them back on startup.
      for (const { snapshot } of labState.tasks) {
        if (snapshot?.activeConversationId) {
          autoSaveSeenMessagesRef.current.set(conversationStorageKey(snapshot), snapshot.messages);
        }
      }
    }
    const autoSaveCandidates: ClusterTab[] = [...tabs];
    const candidateKeys = new Set(tabs.map(conversationStorageKey));
    for (const task of labState.tasks) {
      const snap = task.snapshot;
      if (!snap || snap.messages.length === 0) continue;
      const sk = `${snap.sessionId}\u0000${snap.conversationContextId}`;
      if (candidateKeys.has(sk)) continue;
      const hostTab = tabs.find(t => t.sessionId === snap.sessionId);
      if (!hostTab) continue;
      candidateKeys.add(sk);
      autoSaveCandidates.push({
        ...hostTab,
        messages: snap.messages,
        activeConversationId: snap.activeConversationId,
        conversationContextId: snap.conversationContextId,
        conversationSummary: snap.conversationSummary,
        ...(snap.dshSessionId ? { dshSessionId: snap.dshSessionId } : {}),
      });
    }

    for (const [key, timer] of autoSaveTimersRef.current) {
      if (candidateKeys.has(key)) continue;
      clearTimeout(timer);
      autoSaveTimersRef.current.delete(key);
    }
    for (const key of autoSaveSeenMessagesRef.current.keys()) {
      if (candidateKeys.has(key) || autoSaveQueuesRef.current.has(key)) continue;
      autoSaveSeenMessagesRef.current.delete(key);
      autoSaveConversationIdsRef.current.delete(key);
      autoSaveEpochRef.current.delete(key);
      pendingReconnectSavesRef.current.delete(key);
      unsyncedRef.current.delete(key);
      localCopyIdsRef.current.delete(key);
    }
    setSaveFailures(prev => prev.some(f => !candidateKeys.has(f.storageKey))
      ? prev.filter(f => candidateKeys.has(f.storageKey)) : prev);

    for (const tab of autoSaveCandidates) {
      const storageKey = conversationStorageKey(tab);
      if (tab.messages.length === 0) continue;
      const pending = pendingReconnectSavesRef.current.has(storageKey);
      const connected = (tab.connectionState ?? 'connected') === 'connected';
      if (autoSaveSeenMessagesRef.current.get(storageKey) === tab.messages && !pending) continue;

      // 后台执行的对话由服务端回写，不能用旧缓存覆盖它。
      const ownerTask = labState.tasks.find(t => t.snapshot?.conversationContextId === tab.conversationContextId
        && t.snapshot.sessionId === tab.sessionId);
      const isLocallyStreaming = Boolean(ownerTask && liveRunningTaskIdsRef.current.has(ownerTask.id));
      if (!isLocallyStreaming && (
        (tab.activeConversationId && backgroundRunningKeysRef.current.has(tab.activeConversationId))
        || backgroundRunningKeysRef.current.has(tab.conversationContextId)
      )) continue;

      autoSaveSeenMessagesRef.current.set(storageKey, tab.messages);
      unsyncedRef.current.add(storageKey);
      const previousTimer = autoSaveTimersRef.current.get(storageKey);
      if (previousTimer) clearTimeout(previousTimer);
      autoSaveTimersRef.current.delete(storageKey);
      if (tab.kind === 'cluster' && !connected) {
        reportSaveFailure(tab, new Error('集群连接已断开，对话暂未同步'));
        continue;
      }
      const flush = () => {
        void queueLatestSave(storageKey).catch(error => console.error('[autoSaveConversation]', error));
      };
      if (pending) {
        pendingReconnectSavesRef.current.delete(storageKey);
        flush();
      } else {
        autoSaveTimersRef.current.set(storageKey, setTimeout(flush, 1_200));
      }
    }
  }, [tabs, labState.tasks, queueLatestSave, reportSaveFailure]);

  useEffect(() => {
    // 窗口关闭或刷新前，用 keepalive 尽力冲刷 1.2s 防抖窗口里尚未发出的保存请求，避免最后几轮丢失。
    const flushPendingOnUnload = () => {
      for (const [key, timer] of autoSaveTimersRef.current) {
        clearTimeout(timer);
        autoSaveTimersRef.current.delete(key);
        const tab = findLatestCandidate(key);
        if (!tab || !tab.messages.length) continue;
        if (tab.kind === 'cluster' && (tab.connectionState ?? 'connected') !== 'connected') continue;
        const knownId = autoSaveConversationIdsRef.current.get(key) ?? tab.activeConversationId;
        const ownerTask = labStateRef.current.tasks.find(t => t.snapshot?.conversationContextId === tab.conversationContextId);
        const title = ownerTask?.title && ownerTask.title !== '新的研究任务' && ownerTask.title !== '未命名任务'
          ? ownerTask.title
          : deriveConversationTitle(tab.messages, '对话');
        const payload = JSON.stringify({
          messages: tab.messages,
          title,
          contextKey: tab.conversationContextId,
          ...(tab.dshSessionId || ownerTask?.snapshot?.dshSessionId ? { dshSessionId: tab.dshSessionId || ownerTask?.snapshot?.dshSessionId } : {}),
        });
        try {
          void fetch(knownId ? `/api/conversations/${knownId}` : '/api/conversations', {
            method: knownId ? 'PUT' : 'POST',
            credentials: 'include',
            keepalive: true,
            headers: sessionHeaders(tab.sessionId),
            body: payload,
          });
        } catch { /* ignore */ }
      }
    };
    window.addEventListener('beforeunload', flushPendingOnUnload);
    return () => {
      window.removeEventListener('beforeunload', flushPendingOnUnload);
      for (const timer of autoSaveTimersRef.current.values()) clearTimeout(timer);
      autoSaveTimersRef.current.clear();
    };
  }, [findLatestCandidate]);

  /** 将已连接集群与本地 Lab 任务做双向同步：
   *  1) 属于该集群的任务重新绑定至新 sessionId 并将尚未同步的本地消息推送到集群 ~/trace_lab_conversations；
   *  2) 拉取集群上已有的对话存档并合并进侧栏任务列表，实现跨设备/跨重启可见。 */
  const syncTasksWithConnectedCluster = useCallback(async (clusterTab: ClusterTab) => {
    if (clusterTab.kind !== 'cluster' || (clusterTab.connectionState ?? 'connected') !== 'connected') return;
    const binding = clusterBindingFromConnInfo(clusterTab.connInfo);
    if (!binding) return;

    // 1) 重绑该集群名下任务并推送有消息的对话至集群
    const state = labStateRef.current;
    const tasksForCluster = state.tasks.filter(t => {
      const resolved = resolveTaskClusterBinding(t, state.storageIdentities);
      if (resolved?.profileId === binding.profileId) return true;
      return t.snapshot?.sessionId === clusterTab.sessionId;
    });
    if (tasksForCluster.length > 0) {
      setLabState(s => ({
        ...s,
        tasks: s.tasks.map(t => {
          const resolved = resolveTaskClusterBinding(t, s.storageIdentities);
          if (resolved?.profileId !== binding.profileId && t.snapshot?.sessionId !== clusterTab.sessionId) return t;
          return {
            ...t,
            clusterBinding: binding,
            ...(t.snapshot ? { snapshot: { ...t.snapshot, sessionId: clusterTab.sessionId } } : {}),
          };
        }),
      }));
    }

    for (const task of tasksForCluster) {
      const snap = task.snapshot;
      if (!snap || snap.messages.length === 0) continue;
      try {
        const customTitle = task.title?.trim();
        const title = customTitle && customTitle !== '新的研究任务' && customTitle !== '未命名任务'
          ? customTitle
          : deriveConversationTitle(snap.messages, '对话');
        const targetId = snap.activeConversationId;
        const res = targetId
          ? await fetchWithRetry(`/api/conversations/${encodeURIComponent(targetId)}/sync`, {
              method: 'POST',
              credentials: 'include' as RequestCredentials,
              headers: sessionHeaders(clusterTab.sessionId),
              body: JSON.stringify({
                title,
                messages: snap.messages,
                contextKey: snap.conversationContextId,
                ...(snap.dshSessionId ? { dshSessionId: snap.dshSessionId } : {}),
              }),
            })
          : await fetchWithRetry('/api/conversations', {
              method: 'POST',
              credentials: 'include' as RequestCredentials,
              headers: sessionHeaders(clusterTab.sessionId),
              body: JSON.stringify({
                title,
                messages: snap.messages,
                contextKey: snap.conversationContextId,
                clusterBinding: binding,
                ...(snap.dshSessionId ? { dshSessionId: snap.dshSessionId } : {}),
              }),
            });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.success && data.conversation?.id) {
          const syncedId = String(data.conversation.id);
          const syncedMessages: Message[] = Array.isArray(data.conversation.messages) && data.conversation.messages.length >= snap.messages.length
            ? data.conversation.messages
            : snap.messages;
          const syncedDsh = typeof data.conversation.dshSessionId === 'string' && data.conversation.dshSessionId.trim()
            ? data.conversation.dshSessionId.trim()
            : snap.dshSessionId;
          const syncedSummary = typeof data.conversation.summary === 'string'
            ? data.conversation.summary
            : snap.conversationSummary;
          const nextKey = `${clusterTab.sessionId}\u0000${snap.conversationContextId}`;
          autoSaveConversationIdsRef.current.set(nextKey, syncedId);
          autoSaveSeenMessagesRef.current.set(nextKey, syncedMessages);
          unsyncedRef.current.delete(nextKey);
          dismissSaveFailure(nextKey);
          const syncedAt = new Date().toISOString();
          setLabState(s => ({
            ...s,
            tasks: s.tasks.map(t => t.id === task.id
              ? {
                  ...t,
                  clusterBinding: binding,
                  clusterSyncedAt: syncedAt,
                  snapshot: {
                    messages: syncedMessages,
                    activeConversationId: syncedId,
                    conversationContextId: snap.conversationContextId,
                    conversationSummary: syncedSummary,
                    sessionId: clusterTab.sessionId,
                    ...(syncedDsh ? { dshSessionId: syncedDsh } : {}),
                  },
                }
              : t),
          }));
          if (tabsRef.current.some(t => t.sessionId === clusterTab.sessionId && t.conversationContextId === snap.conversationContextId)) {
            updateConversationTab(clusterTab.sessionId, snap.conversationContextId, {
              activeConversationId: syncedId,
              messages: syncedMessages,
              conversationSummary: syncedSummary,
              ...(syncedDsh ? { dshSessionId: syncedDsh } : {}),
            }, task.id);
          }
        }
      } catch (err) {
        console.warn('[cluster-sync] failed pushing task %s to %s:', task.id, binding.label, err);
      }
    }

    // 2) 拉取集群端已有对话摘要，把尚未出现在侧栏的远端对话补入任务列表
    try {
      const listRes = await fetch('/api/conversations/cluster', {
        credentials: 'include' as RequestCredentials,
        headers: { 'X-SSH-Session-Id': clusterTab.sessionId },
      });
      if (!listRes.ok) return;
      const listData = await listRes.json().catch(() => null);
      if (!listData?.success || !Array.isArray(listData.conversations)) return;
      const remoteItems = listData.conversations as Array<{
        id: string;
        title?: string;
        updatedAt?: number;
        contextKey?: string;
        dshSessionId?: string;
      }>;
      if (remoteItems.length === 0) return;
      setLabState(s => {
        const existingByConvId = new Set<string>();
        const existingByContextKey = new Set<string>();
        for (const t of s.tasks) {
          if (t.snapshot?.activeConversationId) existingByConvId.add(t.snapshot.activeConversationId);
          if (t.snapshot?.conversationContextId) existingByContextKey.add(t.snapshot.conversationContextId);
        }
        const added: LabTask[] = [];
        const defaultProjectId = s.projectId || s.projects[0]?.id || 'quick';
        for (const item of remoteItems.slice(0, 60)) {
          if (!item?.id || existingByConvId.has(item.id)) continue;
          if (item.contextKey && existingByContextKey.has(item.contextKey)) continue;
          const contextId = item.contextKey || `saved-${item.id}`;
          const ts = new Date(item.updatedAt || Date.now()).toISOString();
          const newTask = createTask(defaultProjectId, item.title || '集群对话');
          newTask.updatedAt = ts;
          newTask.clusterBinding = binding;
          newTask.clusterSyncedAt = ts;
          newTask.snapshot = {
            messages: [],
            activeConversationId: item.id,
            conversationContextId: contextId,
            conversationSummary: '',
            sessionId: clusterTab.sessionId,
            ...(item.dshSessionId ? { dshSessionId: item.dshSessionId } : {}),
          };
          added.push(newTask);
        }
        if (added.length === 0) return s;
        return { ...s, tasks: [...s.tasks, ...added] };
      });
      setConvListRefresh(k => k + 1);
    } catch (err) {
      console.warn('[cluster-sync] failed pulling cluster conversations:', err);
    }
  }, [setLabState, updateConversationTab, dismissSaveFailure]);

  // ─── Login ─────────────────────────────────────────────────────
  // 建立集群连接并新增标签页；返回错误信息（null = 成功）
  const connectCluster = async (
    info: LoginCredentials,
    storageOnly = false,
    options?: { attachTaskId?: string; silentFailure?: boolean },
  ): Promise<string | null> => {
    setLoginError('');
    setIsLoggingIn(true);
    try {
      const storedFingerprint = info.expectedFingerprint || getStoredFingerprint(info);
      const loginInfo = storedFingerprint ? { ...info, expectedFingerprint: storedFingerprint } : info;
      const { ok, data, trustedFingerprint } = await loginWithFingerprintConfirmation(loginInfo, {
        request: requestClusterLogin,
        confirmFingerprint: fingerprint => requestFingerprintConfirmation({
          host: info.host,
          port: info.port,
          username: info.username,
          fingerprint,
        }),
      });
      if (ok && data.success) {
        if (publicWeb) {
          setPublicCluster(data.sessionId);
          try {
            const response = await fetch('/api/public/profile', { headers: { 'X-SSH-Session-Id': data.sessionId } });
            const saved = await response.json();
            if (!response.ok) throw new Error(saved.error || '集群设置加载失败');
            saveAIProfile(saved.profile || {}, data.sessionId);
            hydratePublicPreferences(data.sessionId, saved.preferences);
          } catch (error) { setAppNotice(`集群已连接，但设置加载失败：${error instanceof Error ? error.message : '网络错误'}。请重新连接后恢复设置。`); }
        }
        const binding = clusterBindingFromConnInfo({ host: info.host, port: info.port, username: info.username });
        if (trustedFingerprint) {
          storeTrustedFingerprint(info, trustedFingerprint);
          if (binding && window.traceDesktop?.profiles?.trustFingerprint) {
            void window.traceDesktop.profiles.trustFingerprint(binding.profileId, trustedFingerprint).catch(() => {});
          }
        }
        if (data.jobConfig && !storageOnly && !publicWeb) {
          saveLocalClusterJobConfig({ host: info.host, port: info.port, username: info.username }, data.jobConfig);
        }

        // 决定新连接集群标签的初始对话上下文：
        // 若由点击某任务自动登录触发（attachTaskId），或当前活跃任务本就属于该集群，则原样保留其
        // activeConversationId / conversationContextId / dshSessionId / messages，绝不重置上下文。
        const currentLab = labStateRef.current;
        const targetTask = options?.attachTaskId
          ? currentLab.tasks.find(t => t.id === options.attachTaskId)
          : currentLab.tasks.find(t => t.id === currentLab.taskId);
        const targetBinding = resolveTaskClusterBinding(targetTask, currentLab.storageIdentities);
        const sameCluster = Boolean(binding && targetBinding && targetBinding.profileId === binding.profileId);
        const activeFallback = tabsRef.current.find(t => t.sessionId === activeTabIdRef.current);
        let initialContext: {
          messages: Message[];
          activeConversationId: string | null;
          conversationContextId: string;
          conversationSummary: string;
          dshSessionId?: string;
        };
        if (targetTask?.snapshot) {
          const snap = targetTask.snapshot;
          initialContext = {
            messages: snap.messages,
            activeConversationId: sameCluster || snap.sessionId === LOCAL_WORKBENCH_ID ? snap.activeConversationId : snap.activeConversationId,
            conversationContextId: snap.conversationContextId || createConversationContextId(),
            conversationSummary: snap.conversationSummary || '',
            ...(snap.dshSessionId ? { dshSessionId: snap.dshSessionId } : {}),
          };
        } else if (activeFallback) {
          initialContext = {
            messages: activeFallback.messages,
            activeConversationId: activeFallback.activeConversationId,
            conversationContextId: activeFallback.conversationContextId || createConversationContextId(),
            conversationSummary: activeFallback.conversationSummary || '',
            ...(activeFallback.dshSessionId ? { dshSessionId: activeFallback.dshSessionId } : {}),
          };
        } else {
          initialContext = {
            messages: [],
            activeConversationId: null,
            conversationContextId: createConversationContextId(),
            conversationSummary: '',
          };
        }

        const tab: ClusterTab = {
          kind: 'cluster',
          sessionId: data.sessionId,
          connInfo: { host: info.host, port: String(info.port), username: info.username },
          home: data.home || '',
          ...initialContext,
          scheduler: data.scheduler,
          schedulerLabel: data.schedulerLabel,
          jobConfig: data.jobConfig ?? info.jobConfig,
          connectionState: 'connected',
        };
        const storageKey = conversationStorageKey(tab);
        if (tab.activeConversationId) {
          autoSaveConversationIdsRef.current.set(storageKey, tab.activeConversationId);
        }
        autoSaveSeenMessagesRef.current.set(storageKey, tab.messages);
        setTabs(prev => [...prev, tab]);
        if (!storageOnly) {
          const shouldFocusTab = !options?.attachTaskId || labStateRef.current.taskId === options.attachTaskId;
          if (shouldFocusTab) {
            setActiveTabId(data.sessionId);
            setWorkspaceView('chat');
          }
          if (binding) {
            setLabState(s => ({
              ...s,
              defaultClusterProfileId: binding.profileId,
              tasks: s.tasks.map(t => {
                const isTarget = targetTask && t.id === targetTask.id;
                const resolved = resolveTaskClusterBinding(t, s.storageIdentities);
                if (!isTarget && resolved?.profileId !== binding.profileId) return t;
                return {
                  ...t,
                  clusterBinding: binding,
                  ...(isTarget
                    ? {
                        snapshot: {
                          ...initialContext,
                          sessionId: data.sessionId,
                        },
                      }
                    : t.snapshot
                      ? { snapshot: { ...t.snapshot, sessionId: data.sessionId } }
                      : {}),
                };
              }),
            }));
          }
          // 异步双向同步：推送本地未同步消息到集群，并拉取集群上的历史对话
          void syncTasksWithConnectedCluster(tab).then(() => {
            if (targetTask?.snapshot?.activeConversationId && targetTask.snapshot.messages.length === 0) {
              void handleLoadConversation(targetTask.snapshot.activeConversationId);
            }
          });
        }
        return null;
      }
      const error = data.error || (data.code === 'HOST_FINGERPRINT_REQUIRED' ? '未确认主机指纹，登录已取消' : '登录失败');
      if (!options?.silentFailure) setLoginError(error);
      return error;
    } catch (error) {
      const message = error instanceof Error ? error.message : '建立集群会话失败，请重新连接。';
      if (!options?.silentFailure) setLoginError(message);
      return message;
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleAddCluster = async (info: LoginCredentials) => {
    const error = await connectCluster(info, addingCluster === 'storage');
    if (!error) {
      setAddingCluster(false);
      setLoginInitialProfile(null);
    }
    return error;
  };

  // ─── Close tab（断开单个集群）───────────────────────────────────
  const handleCloseTab = useCallback(async (sessionId: string) => {
    const tab = tabsRef.current.find(t => t.sessionId === sessionId);
    if (!tab || tab.kind === 'local') return;
    // 关闭前保存该标签的对话到其所属集群
    if (tab && tab.messages.length > 0) {
      try {
        await queueLatestSave(conversationStorageKey(tab));
      } catch (e) {
        console.error('[handleCloseTab] save failed:', e);
      }
    }
    try {
      await fetch('/api/logout', {
        method: 'POST',
        headers: sessionHeaders(sessionId),
        body: JSON.stringify({ sessionId }),
      });
    } catch { /* 网络失败也继续本地清理 */ }

    terminalRefs.current.delete(sessionId);
    setSockets(prev => {
      const next = { ...prev };
      next[sessionId]?.disconnect();
      delete next[sessionId];
      return next;
    });
    setTabs(prev => {
      let next = prev.filter(t => t.sessionId !== sessionId);
      if (sessionId === activeTabId) {
        const neighbor = next.find(item => item.kind === 'local') ?? next.find(item => item.kind === 'cluster');
        if(neighbor) next=next.map(item=>item.sessionId===neighbor.sessionId?{...item,...taskContextForResource(tab)}:item);
        setActiveTabId(neighbor ? neighbor.sessionId : null);
      }
      return next;
    });
  }, [activeTabId, queueLatestSave]);

  // ─── 集群标签排序（集群控制台标签条；from/to 是集群子数组下标）─────────
  // tabs 固定本地工作台在首位，ClusterTabStrip 只展示集群子数组：
  // 这里只重排集群之间的相对顺序，本地与其他槽位不动。
  const reorderClusterTabs = useCallback((from: number, to: number) => {
    setTabs(prev => {
      const clusters = prev.filter(t => t.kind === 'cluster');
      if (from === to || from < 0 || to < 0 || from >= clusters.length || to >= clusters.length) return prev;
      const reordered = [...clusters];
      const [moved] = reordered.splice(from, 1);
      reordered.splice(to, 0, moved);
      let i = 0;
      return prev.map(t => (t.kind === 'cluster' ? reordered[i++]! : t));
    });
  }, []);

  // ─── Conversation handlers ─────────────────────────────────────
  // seed：用给定内容直接替换出一个新对话（流程运行专属对话走这里）；不传则是空对话
  // 新建在当前选中的计算目标下进行（本地工作台 / 某集群各自独立的对话）
  const handleNewConversation = useCallback((seed?: WorkflowRunConversationSeed) => {
    if (loadAbortRef.current) loadAbortRef.current.abort();
    const conversationTabId = activeTabIdRef.current || LOCAL_WORKBENCH_ID;
    const current = tabsRef.current.find(tab => tab.sessionId === conversationTabId);
    if (!current) return;
    const storageKey = conversationStorageKey(current);
    const timer = autoSaveTimersRef.current.get(storageKey);
    if (timer) {
      clearTimeout(timer);
      autoSaveTimersRef.current.delete(storageKey);
      if (current.messages.length > 0 && (current.kind === 'local' || (current.connectionState ?? 'connected') === 'connected')) {
        void saveConversationSnapshot(current).catch(() => {});
      }
    }
    autoSaveEpochRef.current.set(storageKey, (autoSaveEpochRef.current.get(storageKey) || 0) + 1);
    updateTab(conversationTabId, seed ?? {
      activeConversationId: null,
      conversationContextId: createConversationContextId(),
      conversationSummary: '',
      dshSessionId: undefined,
      messages: [],
    });
    setLoadingConversationId(null);
  }, [updateTab, saveConversationSnapshot]);

  const handleLoadConversation = useCallback(async (id: string) => {
    const tabId = activeTabIdRef.current || LOCAL_WORKBENCH_ID;
    const current = tabsRef.current.find(tab => tab.sessionId === tabId);
    if (!current) return;
    const currentStorageKey = conversationStorageKey(current);
    const pendingSave = autoSaveTimersRef.current.get(currentStorageKey);
    if (pendingSave) {
      clearTimeout(pendingSave);
      autoSaveTimersRef.current.delete(currentStorageKey);
      if (current.messages.length > 0 && (current.kind === 'local' || (current.connectionState ?? 'connected') === 'connected')) {
        void saveConversationSnapshot(current).catch(() => {});
      }
    }
    autoSaveEpochRef.current.set(currentStorageKey, (autoSaveEpochRef.current.get(currentStorageKey) || 0) + 1);
    // Abort any in-flight load
    if (loadAbortRef.current) {
      loadAbortRef.current.abort();
    }
    const controller = new AbortController();
    loadAbortRef.current = controller;
    setLoadingConversationId(id);
    // Move to a temporary loading context key with activeConversationId=null while
    // fetching so AIChat does not mount & attachToRun twice (once for saved-id, once for real contextKey).
    const loadingContextKey = current.activeConversationId === id ? current.conversationContextId : `loading-${id}`;
    updateTab(tabId, {
      activeConversationId: current.activeConversationId === id ? id : null,
      conversationContextId: loadingContextKey,
      conversationSummary: '',
      messages: [],
    });
    // Frontend timeout prevents UI from hanging if backend is stuck
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 20000);
    try {
      const res = await fetchWithRetry(`/api/conversations/${id}`, {
        credentials: 'include' as RequestCredentials,
        headers: { 'X-SSH-Session-Id': tabId },
        signal: controller.signal,
      });
      clearTimeout(timeout);
      const data = await res.json();
      // Ignore stale response from aborted request
      if (controller.signal.aborted) return;
      if (data.success && Array.isArray(data.conversation?.messages)) {
        const loadedContextId = String(data.conversation.contextKey || `saved-${id}`);
        const loadedDshSessionId = typeof data.conversation.dshSessionId === 'string' && data.conversation.dshSessionId.trim()
          ? data.conversation.dshSessionId.trim()
          : undefined;
        const loadedStorageKey = `${tabId}\u0000${loadedContextId}`;
        autoSaveConversationIdsRef.current.set(loadedStorageKey, id);
        autoSaveSeenMessagesRef.current.set(loadedStorageKey, data.conversation.messages);
        updateTab(tabId, {
          activeConversationId: id,
          conversationContextId: loadedContextId,
          conversationSummary: data.conversation.summary || '',
          ...(loadedDshSessionId ? { dshSessionId: loadedDshSessionId } : {}),
          messages: data.conversation.messages,
        });
      } else {
        throw new Error(data.error || '未收到完整的对话记录');
      }
    } catch (e: any) {
      clearTimeout(timeout);
      if (loadAbortRef.current === controller && (timedOut || !controller.signal.aborted)) {
        // An error notice must never become an auto-saveable message on the requested archive.
        setAppNotice(`加载对话失败。${timedOut ? '读取超时，请稍后重试' : e.message || '请重试'}`);
        setTabs(prev => prev.map(tab => tab.sessionId === tabId
          && tab.conversationContextId === loadingContextKey && !tab.messages.length
          ? { ...tab, messages: current.messages, activeConversationId: current.activeConversationId,
              conversationContextId: current.conversationContextId, conversationSummary: current.conversationSummary }
          : tab));
      }
    } finally {
      if (loadAbortRef.current === controller) {
        loadAbortRef.current = null;
        setLoadingConversationId(null);
      }
    }
  }, [updateTab]);

  // 后台在途运行同步：跨任务切换后保持服务端任务继续执行，实时把运行态同步到侧栏，
  // 并在后台任务完成时自动拉取最新服务端消息回填到对应任务快照（防止旧快照覆盖）。
  const backgroundRunningKeysRef = useRef<Set<string>>(new Set());
  const syncedTerminalRunsRef = useRef<Set<string>>(new Set());
  const [hasBackgroundRuns, setHasBackgroundRuns] = useState(false);

  const syncConversationFromServer = useCallback(async (
    conversationId: string,
    targetSessionId: string,
    expectedContextId?: string,
    targetTaskId?: string,
  ) => {
    if (!conversationId) return;
    try {
      const res = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}`, {
        credentials: 'include' as RequestCredentials,
        headers: targetSessionId ? { 'X-SSH-Session-Id': targetSessionId } : {},
      });
      if (!res.ok) return;
      const data = await res.json();
      if (!data?.success || !Array.isArray(data.conversation?.messages)) return;
      const serverMessages: Message[] = data.conversation.messages.filter(
        (m: any) => m && (m.role === 'system' || m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string',
      );
      if (serverMessages.length === 0) return;
      const summary = String(data.conversation.summary || '');
      const loadedDshSessionId = typeof data.conversation.dshSessionId === 'string' && data.conversation.dshSessionId.trim()
        ? data.conversation.dshSessionId.trim()
        : undefined;
      const resolvedContextId = expectedContextId || String(data.conversation.contextKey || `saved-${conversationId}`);
      const key = conversationStorageKey({ sessionId: targetSessionId, conversationContextId: resolvedContextId });
      if (unsyncedRef.current.has(key)) return;

      // 若该对话正处于当前某标签页，且服务端消息更新更全，则原地无闪烁合并并更新 autoSave 哨兵
      const matchingTab = tabsRef.current.find(t =>
        t.sessionId === targetSessionId && (t.activeConversationId === conversationId
          || (expectedContextId && t.conversationContextId === expectedContextId)),
      );
      if (matchingTab) {
        const shouldReplace = shouldRestoreMessages(serverMessages, matchingTab.messages);
        if (shouldReplace || (loadedDshSessionId && loadedDshSessionId !== matchingTab.dshSessionId)) {
          const sk = conversationStorageKey(matchingTab);
          autoSaveConversationIdsRef.current.set(sk, conversationId);
          if (shouldReplace) autoSaveSeenMessagesRef.current.set(sk, serverMessages);
          updateConversationTab(matchingTab.sessionId, matchingTab.conversationContextId, {
            activeConversationId: conversationId,
            ...(shouldReplace ? { messages: serverMessages } : {}),
            ...(summary ? { conversationSummary: summary } : {}),
            ...(loadedDshSessionId ? { dshSessionId: loadedDshSessionId } : {}),
          });
        }
      }

      // 同步回填到对应 Lab 任务快照（即使该任务当前在后台未激活，切回去也立刻可见完整答复）
      setLabState(state => {
        let changed = false;
        const tasks = state.tasks.map(task => {
          const isMatch = (!task.snapshot || task.snapshot.sessionId === targetSessionId)
            && ((targetTaskId && task.id === targetTaskId && !task.snapshot)
              || task.snapshot?.activeConversationId === conversationId
              || (expectedContextId && task.snapshot?.conversationContextId === expectedContextId));
          if (!isMatch) return task;
          const prevMsgs = task.snapshot?.messages ?? [];
          const shouldUpdateMsgs = shouldRestoreMessages(serverMessages, prevMsgs);
          const needsId = task.snapshot?.activeConversationId !== conversationId;
          const needsDsh = Boolean(loadedDshSessionId && task.snapshot?.dshSessionId !== loadedDshSessionId);
          if (!shouldUpdateMsgs && !needsId && !needsDsh) return task;
          changed = true;
          return {
            ...task,
            updatedAt: new Date().toISOString(),
            snapshot: {
              messages: shouldUpdateMsgs ? serverMessages : prevMsgs,
              activeConversationId: conversationId,
              conversationContextId: task.snapshot?.conversationContextId || resolvedContextId,
              conversationSummary: summary || task.snapshot?.conversationSummary || '',
              sessionId: task.snapshot?.sessionId || targetSessionId,
              ...(loadedDshSessionId || task.snapshot?.dshSessionId ? { dshSessionId: loadedDshSessionId || task.snapshot?.dshSessionId } : {}),
            },
          };
        });
        return changed ? { ...state, tasks } : state;
      });
    } catch { /* 后台同步失败不打断前台操作 */ }
  }, [setLabState, updateConversationTab]);

  const refreshBackgroundRuns = useCallback(async () => {
    try {
      const res = await fetch('/api/ai/active-runs', { credentials: 'include' as RequestCredentials });
      if (!res.ok) return;
      const data = await res.json();
      if (!data?.success || !Array.isArray(data.runs)) return;
      const runList = data.runs as BackgroundRunSummary[];
      const liveKeys = new Set<string>();
      const finishedRuns: BackgroundRunSummary[] = [];
      let anyRunning = false;
      for (const run of runList) {
        if (run.running) {
          anyRunning = true;
          if (run.conversationId) liveKeys.add(run.conversationId);
          if (run.conversationContextId) liveKeys.add(run.conversationContextId);
        } else if (run.terminal) {
          finishedRuns.push(run);
        }
      }
      const prevKeys = backgroundRunningKeysRef.current;
      backgroundRunningKeysRef.current = liveKeys;
      setHasBackgroundRuns(anyRunning);

      // 同步侧栏任务运行状态：后台在跑的任务保持 'running'，有监控中集群作业的任务标为 'waiting'，全部结束后才翻回 'done'
      const activeMonitorConvIds = new Set(
        monitoredBindingsRef.current
          .filter(b => b.state === 'watching' || b.state === 'resuming')
          .map(b => b.conversationId)
          .filter((id): id is string => Boolean(id)),
      );
      setLabState(state => {
        let changed = false;
        const tasks = state.tasks.map(task => {
          const cid = task.snapshot?.activeConversationId;
          const ctx = task.snapshot?.conversationContextId;
          const isLocallyRunning = liveRunningTaskIdsRef.current.has(task.id);
          const isLive = isLocallyRunning || Boolean((cid && liveKeys.has(cid)) || (ctx && liveKeys.has(ctx)));
          const wasLive = Boolean((cid && prevKeys.has(cid)) || (ctx && prevKeys.has(ctx)));
          const hasMonitoredJob = Boolean(cid && activeMonitorConvIds.has(cid));
          const matchedFinished = finishedRuns.find(r =>
            (cid && r.conversationId === cid) || (ctx && r.conversationContextId === ctx),
          );
          if (isLive && task.status !== 'running') {
            changed = true;
            return { ...task, status: 'running' as const, updatedAt: new Date().toISOString() };
          }
          if (!isLive && hasMonitoredJob && task.status !== 'waiting') {
            changed = true;
            return { ...task, status: 'waiting' as const, updatedAt: new Date().toISOString() };
          }
          if (!isLive && !hasMonitoredJob && (task.status === 'running' || task.status === 'waiting') && (wasLive || matchedFinished)) {
            changed = true;
            return { ...task, status: 'done' as const, updatedAt: new Date().toISOString() };
          }
          return task;
        });
        return changed ? { ...state, tasks } : state;
      });

      // 刚在后台结束且带有 conversationId 的运行：自动把最新落盘消息同步回对应任务快照
      for (const run of finishedRuns) {
        if (!run.conversationId || syncedTerminalRunsRef.current.has(run.requestId)) continue;
        syncedTerminalRunsRef.current.add(run.requestId);
        if (syncedTerminalRunsRef.current.size > 100) {
          const oldest = syncedTerminalRunsRef.current.values().next().value;
          if (oldest) syncedTerminalRunsRef.current.delete(oldest);
        }
        void syncConversationFromServer(
          run.conversationId,
          run.sessionId || LOCAL_WORKBENCH_ID,
          run.conversationContextId,
        );
      }
    } catch { /* 查询失败静默 */ }
  }, [setLabState, syncConversationFromServer]);

  useEffect(() => {
    void refreshBackgroundRuns();
    const onFocus = () => { void refreshBackgroundRuns(); };
    window.addEventListener('focus', onFocus);
    return () => { window.removeEventListener('focus', onFocus); };
  }, [refreshBackgroundRuns]);

  const handleTaskRunningChange = useCallback((taskId: string | undefined, running: boolean) => {
    if (!taskId) return;
    const prevHad = liveRunningTaskIdsRef.current.has(taskId);
    if (prevHad === running) return;
    setLiveRunningTaskIds(prev => {
      const next = new Set(prev);
      if (running) next.add(taskId);
      else next.delete(taskId);
      return next;
    });
    setLabState(state => {
      let changed = false;
      const tasks = state.tasks.map(task => {
        if (task.id !== taskId) return task;
        if (running && task.status !== 'running') {
          changed = true;
          return { ...task, status: 'running' as const, updatedAt: new Date().toISOString() };
        }
        if (!running && task.status === 'running') {
          const cid = task.snapshot?.activeConversationId;
          const ctx = task.snapshot?.conversationContextId;
          const stillOnServer = Boolean(
            (cid && backgroundRunningKeysRef.current.has(cid))
            || (ctx && backgroundRunningKeysRef.current.has(ctx)),
          );
          if (stillOnServer) return task;
          const hasJob = Boolean(cid && monitoredBindingsRef.current.some(b => b.conversationId === cid && (b.state === 'watching' || b.state === 'resuming')));
          changed = true;
          return { ...task, status: (hasJob ? 'waiting' : 'done') as 'waiting' | 'done', updatedAt: new Date().toISOString() };
        }
        return task;
      });
      return changed ? { ...state, tasks } : state;
    });
    if (running) void refreshBackgroundRuns();
  }, [setLabState, refreshBackgroundRuns]);

  useEffect(() => {
    if (!hasBackgroundRuns && liveRunningTaskIds.size === 0) return;
    const timer = setInterval(() => { void refreshBackgroundRuns(); }, 2_500);
    return () => clearInterval(timer);
  }, [hasBackgroundRuns, liveRunningTaskIds.size, refreshBackgroundRuns]);

  /** 点击对话或启动恢复时：解析该对话所属集群（或默认集群），已连接则直切并同步，
   *  未连接且用户已保存账号密码时自动登录并挂载该对话上下文。 */
  const autoConnectClusterForTask = useCallback(async (
    task: LabTask,
    explicitBinding?: TaskClusterBinding | null,
    opts?: { interactive?: boolean },
  ) => {
    if (publicWeb) return;
    // 显式本地副本（local-backup-*）留在本地工作台
    if (task.snapshot?.activeConversationId?.startsWith('local-backup-')) return;

    const state = labStateRef.current;
    let binding = explicitBinding ?? resolveTaskClusterBinding(task, state.storageIdentities);
    const profiles = await listLoginProfiles().catch(() => []);
    if (!binding) {
      const defaultProfile = resolveDefaultClusterProfile(profiles, state.defaultClusterProfileId, {
        host: localStorage.getItem('ssh_host') || '',
        port: localStorage.getItem('ssh_port') || '22',
        username: localStorage.getItem('ssh_username') || '',
      });
      if (defaultProfile) {
        binding = clusterBindingFromConnInfo(defaultProfile, defaultProfile.name);
      }
    }
    if (!binding) return;

    // 1) 该集群已经在线：直接切到对应标签，原样恢复上下文并同步
    const connected = findConnectedClusterTab(tabsRef.current, binding, task.snapshot?.sessionId);
    if (connected) {
      const snap = task.snapshot;
      const restored = snap
        ? {
            messages: snap.messages,
            activeConversationId: snap.activeConversationId,
            conversationContextId: snap.conversationContextId || createConversationContextId(),
            conversationSummary: snap.conversationSummary || '',
            ...(snap.dshSessionId ? { dshSessionId: snap.dshSessionId } : {}),
          }
        : {
            messages: [],
            activeConversationId: null,
            conversationContextId: createConversationContextId(),
            conversationSummary: '',
          };
      const nextKey = `${connected.sessionId}\u0000${restored.conversationContextId}`;
      autoSaveSeenMessagesRef.current.set(nextKey, restored.messages);
      if (restored.activeConversationId) autoSaveConversationIdsRef.current.set(nextKey, restored.activeConversationId);
      setLabState(s => ({
        ...s,
        tasks: s.tasks.map(t => t.id === task.id
          ? { ...t, clusterBinding: binding!, snapshot: { ...restored, sessionId: connected.sessionId } }
          : t),
      }));
      if (labStateRef.current.taskId === task.id) {
        updateTab(connected.sessionId, restored);
        setActiveTabId(connected.sessionId);
      }
      if (restored.activeConversationId && restored.messages.length === 0) {
        void handleLoadConversation(restored.activeConversationId);
      } else {
        void syncTasksWithConnectedCluster(connected);
      }
      return;
    }

    // 2) 集群离线：查找匹配档案，如保存了密码则静默自动登录
    const profile = findMatchingLoginProfile(profiles, {
      host: binding.host,
      port: String(binding.port),
      username: binding.username,
    });
    const label = binding.label || profile?.name || `${binding.username}@${binding.host}`;
    if (!profile || !profile.hasSavedPassword) {
      if (opts?.interactive) {
        setLoginInitialProfile({ host: binding.host, port: binding.port, username: binding.username });
        setAppNotice(`对话所属集群 ${label} 尚未登录（未保存密码），请登录后自动同步。`);
      }
      return;
    }

    const inFlight = autoLoginInFlightRef.current.get(profile.id);
    if (inFlight) {
      const err = await inFlight;
      if (!err) {
        const nowConnected = findConnectedClusterTab(tabsRef.current, binding);
        if (nowConnected && labStateRef.current.taskId === task.id) {
          const latestTask = labStateRef.current.tasks.find(t => t.id === task.id) ?? task;
          const snap = latestTask.snapshot;
          if (snap) {
            updateTab(nowConnected.sessionId, {
              messages: snap.messages,
              activeConversationId: snap.activeConversationId,
              conversationContextId: snap.conversationContextId,
              conversationSummary: snap.conversationSummary,
              ...(snap.dshSessionId ? { dshSessionId: snap.dshSessionId } : {}),
            });
          }
          setActiveTabId(nowConnected.sessionId);
        }
      }
      return;
    }

    const runAutoLogin = (async (): Promise<string | null> => {
      try {
        const secrets = await getProfileSecrets(profile.id);
        if (!secrets?.password) return '未读取到已保存的密码';
        const verificationCode = secrets.totpSecret ? await generateTOTP(secrets.totpSecret) : '';
        const expectedFingerprint = profile.fingerprint
          || getStoredFingerprint({ host: profile.host, port: String(profile.port), username: profile.username });
        const jobConfig = getLocalClusterJobConfig({
          host: profile.host,
          port: String(profile.port),
          username: profile.username,
        }) ?? undefined;
        setAppNotice(`正在自动登录默认集群 ${label}…`);
        const err = await connectCluster({
          host: profile.host,
          port: String(profile.port),
          username: profile.username,
          password: secrets.password,
          verificationCode,
          ...(secrets.totpSecret ? { totpSecret: secrets.totpSecret } : {}),
          ...(expectedFingerprint ? { expectedFingerprint } : {}),
          ...(jobConfig ? { jobConfig } : {}),
        }, false, { attachTaskId: task.id, silentFailure: true });
        if (!err) {
          setAppNotice(`已自动登录集群 ${label} 并同步对话上下文`);
          return null;
        }
        if (opts?.interactive) {
          setLoginInitialProfile({ host: profile.host, port: profile.port, username: profile.username });
          setLoginError(`自动登录 ${label} 失败：${err}`);
          setAddingCluster('compute');
        }
        setAppNotice(`自动登录 ${label} 失败（${err}），请确认账号密码或动态验证码。`);
        return err;
      } catch (e) {
        const msg = e instanceof Error ? e.message : '自动登录异常';
        if (opts?.interactive) {
          setLoginInitialProfile({ host: binding.host, port: binding.port, username: binding.username });
          setAppNotice(`自动登录 ${label} 失败（${msg}），请手动登录。`);
        }
        return msg;
      }
    })();

    autoLoginInFlightRef.current.set(profile.id, runAutoLogin);
    try {
      await runAutoLogin;
    } finally {
      if (autoLoginInFlightRef.current.get(profile.id) === runAutoLogin) {
        autoLoginInFlightRef.current.delete(profile.id);
      }
    }
  }, [publicWeb, setLabState, updateTab, handleLoadConversation, syncTasksWithConnectedCluster]);

  // A task owns its complete conversation context, independently of project metadata.
  useEffect(() => {
    const select = (event: Event) => {
      const state = labStateRef.current;
      const task = state.tasks.find(t => t.id === (event as CustomEvent<string>).detail);
      if (!task || task.id === state.taskId) return;
      const saved = task.snapshot;
      const old = tabsRef.current.find(t => t.sessionId === activeTabIdRef.current);
      // 切走前先冲刷原任务防抖队列里的待保存写入，避免最后几秒内容未同步到集群
      if (old && old.messages.length > 0) {
        const oldKey = conversationStorageKey(old);
        if (autoSaveTimersRef.current.has(oldKey) && (old.kind === 'local' || (old.connectionState ?? 'connected') === 'connected')) {
          void queueLatestSave(oldKey).catch(() => {});
        }
      }

      const taskBinding = resolveTaskClusterBinding(task, state.storageIdentities);
      const matchedClusterTab = findConnectedClusterTab(tabsRef.current, taskBinding, saved?.sessionId);
      // 优先跳转到该对话对应（或同账号重连后）的在线集群标签；若未连接，先展示原快照并触发后台自动登录，
      // 绝不再调用 taskContextForResource 清空 activeConversationId / conversationContextId / dshSessionId！
      const targetId = matchedClusterTab
        ? matchedClusterTab.sessionId
        : !saved
          ? (activeTabIdRef.current ?? tabsRef.current.find(t => t.kind === 'local')?.sessionId ?? null)
          : (tabsRef.current.find(t => t.kind === 'local')?.sessionId ?? activeTabIdRef.current);
      if (!targetId) return;

      const restored = saved
        ? {
            messages: saved.messages,
            activeConversationId: saved.activeConversationId,
            conversationContextId: saved.conversationContextId || createConversationContextId(),
            conversationSummary: saved.conversationSummary || '',
            ...(saved.dshSessionId ? { dshSessionId: saved.dshSessionId } : {}),
          }
        : {
            messages: [],
            activeConversationId: null,
            conversationContextId: createConversationContextId(),
            conversationSummary: '',
          };

      const oldBinding = old?.kind === 'cluster' ? clusterBindingFromConnInfo(old.connInfo) : undefined;
      setLabState(s => ({
        ...s,
        taskId: task.id,
        projectId: task.projectId,
        tasks: s.tasks.map(t => {
          if (t.id === s.taskId && old) {
            return {
              ...t,
              ...(oldBinding ? { clusterBinding: oldBinding } : {}),
              snapshot: {
                messages: old.messages,
                activeConversationId: old.activeConversationId,
                conversationContextId: old.conversationContextId,
                conversationSummary: old.conversationSummary,
                // 若旧任务有离线集群绑定，切走时不要把 snapshot.sessionId 覆写成 local-workbench
                sessionId: old.sessionId === LOCAL_WORKBENCH_ID && t.clusterBinding && t.snapshot?.sessionId && t.snapshot.sessionId !== LOCAL_WORKBENCH_ID
                  ? t.snapshot.sessionId
                  : old.sessionId,
                ...(old.dshSessionId || t.snapshot?.dshSessionId ? { dshSessionId: old.dshSessionId || t.snapshot?.dshSessionId } : {}),
              },
            };
          }
          if (t.id === task.id) {
            const effectiveSessionId = matchedClusterTab
              ? matchedClusterTab.sessionId
              : (t.snapshot?.sessionId || targetId);
            return {
              ...t,
              ...(taskBinding ? { clusterBinding: taskBinding } : {}),
              snapshot: {
                ...restored,
                sessionId: effectiveSessionId,
              },
            };
          }
          return t;
        }),
      }));
      if (loadAbortRef.current) loadAbortRef.current.abort();
      // 预置 autoSave 哨兵：切回历史/后台任务时绝不把旧快照反写覆盖服务端已完成的后台答复
      const nextStorageKey = `${targetId}\u0000${restored.conversationContextId}`;
      autoSaveSeenMessagesRef.current.set(nextStorageKey, restored.messages);
      if (restored.activeConversationId) {
        autoSaveConversationIdsRef.current.set(nextStorageKey, restored.activeConversationId);
      }
      setActiveTabId(targetId);
      updateTab(targetId, restored);
      setWorkspaceView('chat'); setWorkbenchSidebarTab('conversations');
      if (!taskBinding && saved?.sessionId === LOCAL_WORKBENCH_ID && restored.activeConversationId && !restored.messages.length) {
        // A compacted local archive must reload from its own store before any cluster selection.
        if (targetId === activeTabIdRef.current) void handleLoadConversation(restored.activeConversationId);
        else pendingConversationLoadRef.current = restored.activeConversationId;
      } else if (matchedClusterTab && restored.activeConversationId && !liveRunningTaskIdsRef.current.has(task.id)) {
        if (restored.messages.length === 0) {
          if (targetId === activeTabIdRef.current) void handleLoadConversation(restored.activeConversationId);
          else pendingConversationLoadRef.current = restored.activeConversationId;
        } else {
          // 即使本地快照已有消息，也后台拉取一次服务端存档，及时带回切走期间完成的 AI 答复
          void syncConversationFromServer(restored.activeConversationId, targetId, restored.conversationContextId, task.id);
        }
      } else if (!matchedClusterTab) {
        // 目标集群（或默认集群）尚未连接：尝试用已保存账号密码自动登录并跳转同步
        void autoConnectClusterForTask(task, taskBinding, { interactive: true });
      }
      void refreshBackgroundRuns();
    };
    window.addEventListener('lab-task-open', select);
    return () => window.removeEventListener('lab-task-open', select);
  }, [setLabState, updateTab, handleLoadConversation, syncConversationFromServer, refreshBackgroundRuns, queueLatestSave, autoConnectClusterForTask]);
  useEffect(() => {
    const current = activeTab;
    if (!current) return;
    setLabState(s => {
      const target = s.tasks.find(task => task.id === s.taskId);
      if (!target) return s;
      const prev = target.snapshot;
      const nextDsh = current.dshSessionId ?? prev?.dshSessionId;
      const currentBinding = current.kind === 'cluster' ? clusterBindingFromConnInfo(current.connInfo) : null;
      // 当任务绑定了离线集群且暂时借用 local-workbench 展示等待自动登录时，保留原 clusterBinding 与原非本地 sessionId 指针
      const preserveOfflineClusterSession = current.sessionId === LOCAL_WORKBENCH_ID
        && Boolean(target.clusterBinding || resolveTaskClusterBinding(target, s.storageIdentities))
        && Boolean(prev?.sessionId && prev.sessionId !== LOCAL_WORKBENCH_ID)
        && prev?.messages === current.messages;
      const nextSessionId = preserveOfflineClusterSession ? prev!.sessionId : current.sessionId;
      if (
        prev
        && prev.messages === current.messages
        && prev.activeConversationId === current.activeConversationId
        && prev.conversationContextId === current.conversationContextId
        && prev.conversationSummary === current.conversationSummary
        && prev.sessionId === nextSessionId
        && prev.dshSessionId === nextDsh
        && (!currentBinding || target.clusterBinding?.profileId === currentBinding.profileId)
      ) {
        return s;
      }
      return {
        ...s,
        tasks: s.tasks.map(task => task.id === s.taskId
          ? {
              ...task,
              ...(currentBinding ? { clusterBinding: currentBinding } : {}),
              snapshot: {
                messages: current.messages,
                activeConversationId: current.activeConversationId,
                conversationContextId: current.conversationContextId,
                conversationSummary: current.conversationSummary,
                sessionId: nextSessionId,
                ...(nextDsh ? { dshSessionId: nextDsh } : {}),
              },
            }
          : task),
      };
    });
  }, [activeTab?.messages, activeTab?.activeConversationId, activeTab?.conversationContextId, activeTab?.conversationSummary, activeTab?.sessionId, activeTab?.dshSessionId, setLabState]);
  const restoredLab = useRef(false);
  useEffect(() => {
    if (restoredLab.current) return;
    restoredLab.current = true;
    const task = labStateRef.current.tasks.find(t => t.id === labStateRef.current.taskId);
    if (!publicWeb && task) {
      if (task.snapshot) {
        const saved = task.snapshot;
        const localKey = `${LOCAL_WORKBENCH_ID}\u0000${saved.conversationContextId}`;
        autoSaveSeenMessagesRef.current.set(localKey, saved.messages);
        if (saved.activeConversationId) {
          autoSaveConversationIdsRef.current.set(localKey, saved.activeConversationId);
        }
        // 启动恢复时绝不调用 taskContextForResource 破坏 activeConversationId / conversationContextId / dshSessionId
        updateTab(LOCAL_WORKBENCH_ID, {
          messages: saved.messages,
          activeConversationId: saved.activeConversationId,
          conversationContextId: saved.conversationContextId || createConversationContextId(),
          conversationSummary: saved.conversationSummary || '',
          ...(saved.dshSessionId ? { dshSessionId: saved.dshSessionId } : {}),
        });
      }
      // 若当前活跃任务绑定了集群（或存在已保存凭据的默认集群），启动时自动连接并同步上下文
      void autoConnectClusterForTask(task, undefined, { interactive: false });
    }
  }, [publicWeb, updateTab, autoConnectClusterForTask]);

  const forkFromMessage = useCallback((index: number) => {
    const current = tabsRef.current.find(tab => tab.sessionId === activeTabIdRef.current);
    const workspace = labStateRef.current;
    const task = workspace.tasks.find(item => item.id === workspace.taskId);
    if (!task || !current || current.messages[index]?.role !== 'assistant') return;
    const fork = createTask(task.projectId, `${task.title || '未命名任务'} · 分支`);
    fork.snapshot = {
      ...taskContextForResource({ ...current, messages: current.messages.slice(0, index + 1), conversationSummary: '' }),
      sessionId: current.sessionId,
    };
    setLabState(state => ({ ...state, tasks: [...state.tasks, fork] }));
    openTask(fork.id);
  }, [setLabState]);

  // ─── 作业完成 / AI 续跑提醒中枢：socket 监听 → toast + 桌面通知 + 未读角标 ───
  // toast/桌面通知的点击动作：跳到计算资源视图并展开作业面板 / 打开对应对话
  const openJobsView = useCallback(() => {
    handleSidebarTabChange('compute');
    setClusterJobsOpen(true);
  }, [handleSidebarTabChange]);

  // 监听常驻事件通道的 ai:resumed 与作业监控变更：即使用户切在别的任务/页面，后台任务快照也能自动拉回续跑结果并更新状态
  useEffect(() => {
    if (!eventSocket) return;
    const onAiResumed = (payload: { conversationId?: string; sessionId?: string }) => {
      if (payload?.conversationId) {
        void syncConversationFromServer(payload.conversationId, payload.sessionId || activeTabIdRef.current || LOCAL_WORKBENCH_ID);
      }
      void refreshBackgroundRuns();
    };
    eventSocket.on('ai:resumed', onAiResumed);
    return () => {
      eventSocket.off('ai:resumed', onAiResumed);
    };
  }, [eventSocket, syncConversationFromServer, refreshBackgroundRuns]);

  useEffect(() => {
    // 监控绑定变化时即时同步侧栏任务等待/完成状态
    const activeMonitorConvIds = new Set(
      monitoredBindings
        .filter(b => b.state === 'watching' || b.state === 'resuming')
        .map(b => b.conversationId)
        .filter((id): id is string => Boolean(id)),
    );
    setLabState(state => {
      let changed = false;
      const tasks = state.tasks.map(task => {
        const cid = task.snapshot?.activeConversationId;
        if (!cid) return task;
        const hasJob = activeMonitorConvIds.has(cid);
        if (hasJob && task.status !== 'waiting' && task.status !== 'running') {
          changed = true;
          return { ...task, status: 'waiting' as const, updatedAt: new Date().toISOString() };
        }
        if (!hasJob && task.status === 'waiting') {
          changed = true;
          return { ...task, status: 'done' as const, updatedAt: new Date().toISOString() };
        }
        return task;
      });
      return changed ? { ...state, tasks } : state;
    });
  }, [monitoredBindings, setLabState]);

  const openConversationFromNotification = useCallback((conversationId: string, targetSessionId?: string) => {
    setWorkspaceView('chat');
    setWorkbenchSidebarTab('conversations');
    // 若该对话已属于某个 LabTask，直接切换到该任务，避免覆盖当前正在查看的其他任务快照
    const ownerTask = labStateRef.current.tasks.find(task => task.snapshot?.activeConversationId === conversationId);
    if (ownerTask) {
      if (ownerTask.id !== labStateRef.current.taskId) {
        openTask(ownerTask.id);
      }
      void syncConversationFromServer(
        conversationId,
        targetSessionId || ownerTask.snapshot?.sessionId || activeTabIdRef.current || LOCAL_WORKBENCH_ID,
        ownerTask.snapshot?.conversationContextId,
      );
      return;
    }
    // 否则按对应集群会话拉取对话并切换计算目标
    void (async () => {
      const headers: Record<string, string> = targetSessionId && targetSessionId !== LOCAL_WORKBENCH_ID
        ? { 'X-SSH-Session-Id': targetSessionId }
        : {};
      try {
        const res = await fetch(`/api/conversations/${conversationId}`, {
          credentials: 'include' as RequestCredentials,
          headers,
        });
        const data = await res.json();
        const scope = targetSessionId || data?.conversation?.scopeKey;
        if (scope && scope !== activeTabIdRef.current && tabsRef.current.some(t => t.sessionId === scope)) {
          pendingConversationLoadRef.current = conversationId;
          setActiveTabId(scope);
          return;
        }
      } catch { /* 查不到就按当前目标加载 */ }
      void handleLoadConversation(conversationId);
    })();
  }, [handleLoadConversation, syncConversationFromServer]);

  // 聚合对话列表跨集群加载：等目标标签激活后再加载,避免错载到当前标签
  useEffect(() => {
    const pending = pendingConversationLoadRef.current;
    if (!pending) return;
    pendingConversationLoadRef.current = null;
    void handleLoadConversation(pending);
  }, [activeTabId, handleLoadConversation]);

  const jobNotificationCenter = useJobNotificationCenter({
    sockets,
    eventSocket,
    workbenchSidebarTab,
    activeConversationId: activeTab?.activeConversationId ?? null,
    onOpenJobsView: openJobsView,
    onOpenConversation: openConversationFromNotification,
    t,
  });

  // ─── Terminal AI callbacks ──────────────────────────────────────
  const handleAnalyzeError = useCallback((selectedText: string) => {
    if (!activeTabId) return;
    const text = selectedText.length > 5000
      ? selectedText.slice(0, 5000) + '\n...[truncated]'
      : selectedText;
    const targetTabId = activeTabIdRef.current || LOCAL_WORKBENCH_ID;
    const tab = tabsRef.current.find(t => t.sessionId === targetTabId);
    const msg: Message = {
      role: 'user',
      content: isEnglish
        ? `I encountered the following terminal output. Analyze it and suggest a solution:\n\`\`\`\n${text}\n\`\`\`\n(The current context is an HPC cluster terminal.)`
        : `我在终端遇到了以下终端输出，请分析并给出建议：\n\`\`\`\n${text}\n\`\`\`\n（当前在 HPC 计算资源终端中操作）`,
    };
    if (tab) updateTab(targetTabId, { messages: [...tab.messages, msg] });
    setWorkspaceView('chat');
    setWorkbenchSidebarTab('conversations');
    setTimeout(() => setTriggerAI(prev => ({ tabId: targetTabId, contextId: tab?.conversationContextId, count: prev.count + 1 })), 0);
  }, [activeTabId, updateTab, isEnglish]);

  const handleSendToAI = useCallback((selectedText: string) => {
    if (!activeTabId) return;
    const text = selectedText.length > 5000
      ? selectedText.slice(0, 5000) + '\n...[truncated]'
      : selectedText;
    const targetTabId = activeTabIdRef.current || LOCAL_WORKBENCH_ID;
    const tab = tabsRef.current.find(t => t.sessionId === targetTabId);
    const msg: Message = {
      role: 'user',
      content: isEnglish
        ? `Please explain the following terminal output:\n\`\`\`\n${text}\n\`\`\`\n(The current context is an HPC cluster terminal.)`
        : `我在终端看到了以下输出，请帮我解读：\n\`\`\`\n${text}\n\`\`\`\n（当前在 HPC 计算资源终端中操作）`,
    };
    if (tab) updateTab(targetTabId, { messages: [...tab.messages, msg] });
    setWorkspaceView('chat');
    setWorkbenchSidebarTab('conversations');
    setTimeout(() => setTriggerAI(prev => ({ tabId: targetTabId, contextId: tab?.conversationContextId, count: prev.count + 1 })), 0);
  }, [activeTabId, updateTab, isEnglish]);

  /** 启动流程运行：在当前项目下新建专属 Lab 任务（保留原任务对话不被覆盖），
   *  运行协议与 AI 执行过程落在独立任务中，每次运行各自清晰可追溯。
   *  carryPriorSummary=true 时把当前/最近对话的简明路径与参数线索带入新任务，供 AI 推断留空参数。 */
  const startWorkflowRunConversation = useCallback((message: string, options?: { carryPriorSummary?: boolean }) => {
    const targetTabId = activeTabIdRef.current || LOCAL_WORKBENCH_ID;
    const currentTab = tabsRef.current.find(tab => tab.sessionId === targetTabId);
    if (!currentTab) return;
    let priorSummary = '';
    if (options?.carryPriorSummary) {
      const recentSourceMessages = currentTab.messages.some(m => (m.role === 'user' || m.role === 'assistant') && m.content.trim())
        ? currentTab.messages
        : ([...labStateRef.current.tasks]
            .reverse()
            .find(t => t.snapshot?.messages?.some(m => (m.role === 'user' || m.role === 'assistant') && m.content.trim()))
            ?.snapshot?.messages ?? []);
      priorSummary = summarizePriorMessagesForWorkflow(recentSourceMessages);
    }
    const seed = seedWorkflowRunConversation(message, priorSummary);
    const title = deriveConversationTitle(seed.messages, '流程运行');
    const task = createTask(labStateRef.current.projectId, title);
    task.status = 'running';
    task.snapshot = {
      messages: seed.messages,
      activeConversationId: seed.activeConversationId,
      conversationContextId: seed.conversationContextId,
      conversationSummary: seed.conversationSummary,
      sessionId: currentTab.sessionId,
    };
    setLabState(state => ({ ...state, tasks: [...state.tasks, task] }));
    openTask(task.id);
    setWorkspaceView('chat');
    setWorkbenchSidebarTab('conversations');
    setTimeout(() => setTriggerAI(previous => ({ tabId: targetTabId, contextId: seed.conversationContextId, count: previous.count + 1 })), 40);
  }, [setLabState]);

  /** 串行确保指定对话已有持久化 ID，与 1.2s 自动保存共享同一队列；显式绑定源 sessionId/contextId/taskId，
   *  即使在请求发出瞬间用户立刻切换到别的任务，也能把新生成的 conversationId 精准写回原任务快照。 */
  const ensureConversationSaved = useCallback(async (
    msgs: Message[],
    origin?: { sessionId: string; contextId: string; taskId?: string },
  ): Promise<string | null> => {
    const targetTabId = origin?.sessionId || activeTabIdRef.current || LOCAL_WORKBENCH_ID;
    const liveTab = tabsRef.current.find(t =>
      t.sessionId === targetTabId && (!origin?.contextId || t.conversationContextId === origin.contextId),
    );
    const originTask = origin?.taskId
      ? labStateRef.current.tasks.find(t => t.id === origin.taskId
        && t.snapshot?.sessionId === targetTabId && t.snapshot.conversationContextId === origin.contextId)
      : undefined;
    const baseTab: ClusterTab | null = liveTab ?? (origin?.contextId ? {
      kind: targetTabId === LOCAL_WORKBENCH_ID ? 'local' : 'cluster',
      sessionId: targetTabId,
      connInfo: { host: '', port: '', username: '' },
      home: '',
      messages: msgs,
      activeConversationId: originTask?.snapshot?.activeConversationId ?? null,
      conversationContextId: origin.contextId,
      conversationSummary: originTask?.snapshot?.conversationSummary ?? '',
    } : null);
    if (!baseTab) return null;
    const storageKey = conversationStorageKey(baseTab);
    const knownId = autoSaveConversationIdsRef.current.get(storageKey) ?? baseTab.activeConversationId;
    if (knownId) return knownId;
    const pendingTimer = autoSaveTimersRef.current.get(storageKey);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      autoSaveTimersRef.current.delete(storageKey);
    }
    let resolvedId: string | null = null;
    await queueConversationWrite(autoSaveQueuesRef.current, storageKey, async () => {
        const latest = findLatestCandidate(storageKey);
        const alreadySaved = autoSaveConversationIdsRef.current.get(storageKey) ?? latest?.activeConversationId ?? null;
        if (alreadySaved) {
          resolvedId = alreadySaved;
          return;
        }
        const effectiveMessages = latest && latest.messages.length > msgs.length ? latest.messages : msgs;
        const snapshotTab: ClusterTab = latest ? { ...latest, messages: effectiveMessages } : { ...baseTab, messages: effectiveMessages };
        autoSaveSeenMessagesRef.current.set(storageKey, snapshotTab.messages);
        resolvedId = await saveConversationSnapshot(snapshotTab);
        if (resolvedId && origin?.taskId) {
          const finalId = resolvedId;
          setLabState(state => ({
            ...state,
            tasks: state.tasks.map(task => {
              if (task.id !== origin.taskId || (task.snapshot && conversationStorageKey(task.snapshot) !== storageKey)) return task;
              return {
                ...task,
                snapshot: {
                  messages: task.snapshot?.messages?.length ? task.snapshot.messages : effectiveMessages,
                  activeConversationId: finalId,
                  conversationContextId: task.snapshot?.conversationContextId || baseTab.conversationContextId,
                  conversationSummary: task.snapshot?.conversationSummary || '',
                  sessionId: task.snapshot?.sessionId || baseTab.sessionId,
                },
              };
            }),
          }));
        }
      });
    return resolvedId;
  }, [saveConversationSnapshot, setLabState, findLatestCandidate]);

  /** 流程主页面创建/恢复运行后，把执行协议交给后台 AI。
   *  preserveContext=true（有留空参数待 AI 结合上下文/历史推断确认）：
   *    当前对话已有聊天记录且未绑定其他正式流程时留在当前对话，直接复用完整上文；
   *    否则新开专属任务并携带最近对话的路径/参数线索。
   *  dedicatedConversation=true（参数已齐备的正式运行）→ 开专属对话；
   *  缺省（环境补齐等讨论消息）→ 留在当前对话。 */
  const handleRunWorkflow = useCallback((message: string, options?: { dedicatedConversation?: boolean; preserveContext?: boolean }) => {
    if (!activeTabId) return;
    const targetTabId = activeTabIdRef.current || LOCAL_WORKBENCH_ID;
    const tab = tabsRef.current.find(item => item.sessionId === targetTabId);
    if (!tab) return;
    if (options?.preserveContext) {
      const hasChatHistory = tab.messages.some(m => (m.role === 'user' || m.role === 'assistant') && m.content.trim());
      if (!hasChatHistory || hasFormalWorkflowRunInMessages(tab.messages)) {
        startWorkflowRunConversation(message, { carryPriorSummary: true });
        return;
      }
      // 留在当前已有对话，保留全部上文上下文供 AI 推断留空参数
    } else if (options?.dedicatedConversation) {
      startWorkflowRunConversation(message);
      return;
    }
    updateTab(targetTabId, { messages: [...tab.messages, { role: 'user', content: message }] });
    // 与终端“发给 AI/分析错误”一致：消息进对话后立即切到对话视图，
    // 否则用户停在流程页看不到任何反应，会误以为没有点成功（v0.4.26 修复）。
    setWorkspaceView('chat');
    setWorkbenchSidebarTab('conversations');
    setTimeout(() => setTriggerAI(previous => ({ tabId: targetTabId, contextId: tab.conversationContextId, count: previous.count + 1 })), 0);
  }, [activeTabId, updateTab, startWorkflowRunConversation]);

  // ─── 稳定 props：配合 memo 挡住 AI 消息流引发的 App 重渲染扇出 ─────────
  // 每个“集群 + 对话上下文”的 AIChat 回调缓存一次。旧请求即使在切换后
  // 才完成，也只能写回自己的 contextId，不能污染当前对话。
  const tabCallbacksRef = useRef<Map<string, TabCallbacks>>(new Map());
  const getTabCallbacks = useCallback((executionSessionId: string, contextId: string, storageSessionId = executionSessionId, taskId?: string): TabCallbacks => {
    const callbackKey = `${storageSessionId}\u0000${contextId}\u0000execute:${executionSessionId}\u0000task:${taskId || ''}`;
    let cbs = tabCallbacksRef.current.get(callbackKey);
    if (!cbs) {
      cbs = {
        executeCommand: (cmd, waitAndCapture = true, silent = false) => {
          const handle = terminalRefs.current.get(executionSessionId);
          return handle
            ? handle.executeCommand(cmd, waitAndCapture, silent)
            : Promise.resolve(executionSessionId === LOCAL_WORKBENCH_ID ? '[提示]: 当前使用本地 AI 模式，未选择计算资源' : '[错误]: 计算资源终端未就绪');
        },
        onMessagesChange: msgs => updateConversationTab(
          storageSessionId,
          contextId,
          { messages: msgs.map(message => message.resourceSessionId ? message : { ...message, resourceSessionId: executionSessionId }) },
          taskId,
        ),
        onDshSessionIdChange: dshSessionId => updateConversationTab(
          storageSessionId,
          contextId,
          { dshSessionId },
          taskId,
        ),
        onTurnCompleted: () => {
          // 回合结束立即清掉陈旧后台运行占位并冲刷自动保存，防止 backgroundRunningKeysRef 竞态漏存最后一条答复。
          const sk = `${storageSessionId}\u0000${contextId}`;
          backgroundRunningKeysRef.current.delete(contextId);
          const knownConvId = autoSaveConversationIdsRef.current.get(sk)
            ?? findLatestCandidate(sk)?.activeConversationId;
          if (knownConvId) backgroundRunningKeysRef.current.delete(knownConvId);
          void queueLatestSave(sk).catch(() => {});
        },
        onEnsureConversation: msgs => ensureConversationSaved(msgs, { sessionId: storageSessionId, contextId, taskId }),
        onRunningChange: running => handleTaskRunningChange(taskId, running),
      };
      tabCallbacksRef.current.set(callbackKey, cbs);
    }
    return cbs;
  }, [updateConversationTab, ensureConversationSaved, handleTaskRunningChange, findLatestCandidate, queueLatestSave]);

  useEffect(() => {
    if (tabCallbacksRef.current.size > 24) tabCallbacksRef.current.clear();
  }, [tabs, activeTabId]);

  // 传输工作区回调：关闭（路径选取中则视为取消）/ 最大化切换
  const handleCloseFileTransfer = useCallback(() => {
    if (pathPick) finishPathPick(null);
    else setFileTransferOpen(false);
  }, [pathPick, finishPathPick]);
  const handleToggleFileTransferMaximize = useCallback(() => setFileTransferMaximized(prev => !prev), []);
  const pickFolderProp = useMemo(
    () => (pathPick
      ? { kind: pathPick.kind, onPick: (p: string) => finishPathPick(p), onCancel: () => finishPathPick(null) }
      : undefined),
    [pathPick, finishPathPick],
  );
  // 端点列表只用到 tabs 的连接字段：依赖收敛为字段签名，
  // 消息流刷新 tabs（messages 变化）时数组引用保持稳定（tabs 数组本身每次都换引用，不能直接做依赖）
  const endpointsKey = tabs
    .map(t => `${t.sessionId}\t${t.connInfo.username}\t${t.connInfo.host}\t${t.connInfo.port}\t${t.home}\t${t.connectionState ?? 'connected'}`)
    .join('\n');
  const endpoints = useMemo<EndpointOption[]>(
    () => [
      ...(!publicWeb ? [{ id: 'local', label: '本地' }] : []),
      ...tabs.filter(t => t.kind === 'cluster').map(t => ({
        id: t.sessionId,
        label: `${t.connInfo.username}@${t.connInfo.host}`,
        home: t.home || undefined,
        identity: JSON.stringify([t.connInfo.host.toLowerCase(), t.connInfo.port, t.connInfo.username]),
        connectionState: t.connectionState ?? 'connected',
      })),
    ],
    [endpointsKey], // eslint-disable-line react-hooks/exhaustive-deps -- 依赖已收敛为字段签名
  );
  useEffect(() => {
    const current = endpoints.flatMap(endpoint => endpoint.identity ? [[endpoint.id, endpoint.identity] as const] : []);
    if (current.length === 0) return;
    setLabState(state => {
      if (current.every(([id, identity]) => state.storageIdentities?.[id] === identity)) return state;
      return { ...state, storageIdentities: { ...state.storageIdentities, ...Object.fromEntries(current) } };
    });
  }, [endpoints, setLabState]);

  // ─── Render ─────────────────────────────────────────────────────
  const computeTargets = useMemo(() => tabs.map(t => {
    const connState = t.kind === 'cluster' ? (t.connectionState ?? 'connected') : 'connected';
    const stateLabel = connState === 'reconnecting'
      ? `${isEnglish ? 'Reconnecting' : '正在自动重连'}${t.reconnectAttempt && t.reconnectMaxAttempts ? ` (${t.reconnectAttempt}/${t.reconnectMaxAttempts})` : '…'}`
      : connState === 'disconnected'
        ? (isEnglish ? 'SSH disconnected' : 'SSH 连接已断开')
        : (isEnglish ? 'SSH connected' : 'SSH 已连接');
    return {
      id: t.sessionId,
      label: t.kind === 'local' ? '本地 AI 工作台' : `${t.connInfo.username}@${t.connInfo.host}`,
      detail: t.kind === 'local'
        ? '无需服务器，可本地分析'
        : `${t.connInfo.host}:${t.connInfo.port} · ${stateLabel}${t.schedulerLabel ? ` · ${t.schedulerLabel}` : ''}${t.jobConfig?.queue ? ` · ${isEnglish ? 'Queue' : '队列'} ${t.jobConfig.queue}` : ''}`,
      kind: t.kind,
      connectionState: connState,
      disconnectError: t.disconnectError,
      otpRequired: t.otpRequired,
    };
  }), [tabs, isEnglish]);
  const figureStudioClusters = useMemo(() => tabs
    .filter(tab => tab.kind === 'cluster')
    .map(tab => ({
      sessionId: tab.sessionId,
      label: `${tab.connInfo.username}@${tab.connInfo.host}`,
      home: tab.home,
    })), [tabs]);
  const activeClusterConnectionState = activeClusterTab ? (activeClusterTab.connectionState ?? 'connected') : 'disconnected';
  const transferSocket = eventSocket
    || (activeClusterTab && sockets[activeClusterTab.sessionId])
    || Object.values(sockets)[0]
    || null;
  const handleReconnectEndpoint = useCallback((id: string) => {
    void reconnectCluster(id);
  }, [reconnectCluster]);
  const activeComputeLabel = activeClusterTab
    ? `${activeClusterTab.connInfo.username}@${activeClusterTab.connInfo.host}`
    : publicWeb ? '请登录自己的集群' : '本地 AI · 未使用计算资源';
  const connectedComputeCount = computeTargets.filter(target => target.kind === 'cluster').length;
  const allClusterJobs = useAllClusterJobs({
    enabled: connectedComputeCount > 0,
    pollIntervalMs: 25_000,
  });
  const runningTasksBrief = useMemo(
    () => labState.tasks
      .filter(t => t.status === 'running' || t.status === 'waiting')
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(t => ({
        id: t.id,
        title: t.title,
        status: t.status,
        projectName: labState.projects.find(p => p.id === t.projectId)?.name,
      })),
    [labState.tasks, labState.projects],
  );
  const openClusterJobsBySession = useCallback((sid: string) => {
    // 仅切换集群控制台查看该集群作业，不中断或重置当前正在运行的对话任务
    if (tabsRef.current.some(t => t.sessionId === sid)) {
      setViewedClusterSessionId(sid);
      if (!liveRunningTaskIdsRef.current.has(labStateRef.current.taskId)) {
        selectTaskCompute(sid);
      }
    }
    setClusterJobsOpen(true);
    setWorkspaceView('cluster');
    setWorkbenchSidebarTab('compute');
  }, [selectTaskCompute]);
  const handleSelectRunningTask = useCallback((taskId: string) => {
    setWorkspaceView('chat');
    setWorkbenchSidebarTab('conversations');
    openTask(taskId);
  }, []);

  // Electron <webview> 内弹窗/新标签请求转入内部 WebPanel，避免被强制踢出或拦截
  useEffect(() => {
    const sub = window.traceDesktop?.webPanel?.onOpenUrl?.(payload => {
      if (payload?.url) openWebPanel({ url: payload.url, title: payload.title });
    });
    return () => { sub?.(); };
  }, [openWebPanel]);

  const conversationTab = activeTab;
  // 集群控制台当前展示的集群标签（优先 viewedClusterSessionId，缺省回退当前活跃集群标签）
  const consoleClusterTab = useMemo(() => {
    const clusters = tabs.filter(t => t.kind === 'cluster');
    if (viewedClusterSessionId) {
      const hit = clusters.find(t => t.sessionId === viewedClusterSessionId);
      if (hit) return hit;
    }
    return activeClusterTab ?? clusters[0] ?? null;
  }, [tabs, viewedClusterSessionId, activeClusterTab]);

  // 多任务保活池：始终保持当前任务 + 全部运行中任务 + 最近访问的空闲任务挂载，
  // 切走任务仅置 isOpen=false（不渲染重 DOM），SSE 流、思考步骤、工具进度与确认卡全程不中断。
  const mountedChatEntries = useMemo(() => {
    if (!conversationTab) return [];
    const runningSet = new Set<string>(liveRunningTaskIds);
    for (const task of labState.tasks) {
      if (task.status === 'running') runningSet.add(task.id);
    }
    const mountedIds = selectMountedTaskIds({
      activeTaskId: labState.taskId,
      runningTaskIds: runningSet,
      recentTaskIds,
      orderedTaskIds: labState.tasks.map(t => t.id),
      maxIdle: 4,
    });
    const out: Array<{
      taskId: string;
      isActiveTask: boolean;
      sessionId: string;
      contextId: string;
      activeConversationId: string | null;
      conversationSummary: string;
      dshSessionId?: string;
      messages: Message[];
      clusterTab: ClusterTab | null;
    }> = [];
    for (const id of mountedIds) {
      const task = labState.tasks.find(t => t.id === id);
      if (!task) continue;
      const isActiveTask = id === labState.taskId;
      if (isActiveTask) {
        out.push({
          taskId: id,
          isActiveTask: true,
          sessionId: conversationTab.sessionId,
          contextId: conversationTab.conversationContextId,
          activeConversationId: conversationTab.activeConversationId,
          conversationSummary: conversationTab.conversationSummary,
          dshSessionId: conversationTab.dshSessionId || task.snapshot?.dshSessionId,
          messages: conversationTab.messages,
          clusterTab: activeClusterTab,
        });
      } else if (task.snapshot?.conversationContextId) {
        const snap = task.snapshot;
        const hostTab = tabs.find(t => t.sessionId === snap.sessionId);
        out.push({
          taskId: id,
          isActiveTask: false,
          sessionId: snap.sessionId || LOCAL_WORKBENCH_ID,
          contextId: snap.conversationContextId,
          activeConversationId: snap.activeConversationId,
          conversationSummary: snap.conversationSummary,
          dshSessionId: snap.dshSessionId,
          messages: snap.messages,
          clusterTab: hostTab?.kind === 'cluster' ? hostTab : null,
        });
      }
    }
    return out;
  }, [conversationTab, activeClusterTab, labState.taskId, labState.tasks, liveRunningTaskIds, recentTaskIds, tabs]);

  return (
    <div className="lab-app h-[100dvh] w-screen bg-scholar-950 flex font-sans text-scholar-50 overflow-hidden">
      <LabSidebar
        onOpenAiSettings={() => {setWorkspaceView('chat');chatActionsRef.current?.openSettings();}}
        onSaveTask={async () => {
          const current = tabsRef.current.find(tab => tab.sessionId === activeTabIdRef.current);
          const state = labStateRef.current;
          const binding = current?.kind === 'cluster' ? clusterBindingFromConnInfo(current.connInfo) : undefined;
          const snapshot = current ? {
            messages: current.messages,
            activeConversationId: current.activeConversationId,
            conversationContextId: current.conversationContextId,
            conversationSummary: current.conversationSummary,
            sessionId: current.sessionId,
            ...(current.dshSessionId ? { dshSessionId: current.dshSessionId } : {}),
          } : undefined;
          const next = {
            ...state,
            tasks: state.tasks.map(task => task.id === state.taskId
              ? { ...task, ...(binding ? { clusterBinding: binding } : {}), ...(snapshot ? { snapshot } : {}), updatedAt: new Date().toISOString() }
              : task),
          };
          persistLabState(next);
          setLabState(next);
          if (current) await queueLatestSave(conversationStorageKey(current));
        }}
        onSyncClusterConversations={async () => {
          const connectedClusters = tabsRef.current.filter(
            t => t.kind === 'cluster' && (t.connectionState ?? 'connected') === 'connected',
          );
          if (connectedClusters.length === 0) return;
          for (const clusterTab of connectedClusters) {
            await syncTasksWithConnectedCluster(clusterTab);
          }
          setAppNotice(`已完成与 ${connectedClusters.length} 台集群的对话双向同步`);
        }}
        activeTab={workbenchSidebarTab}
        fileTransferOpen={fileTransferOpen}
        onActiveTabChange={handleSidebarTabChange}
        connectedComputeCount={connectedComputeCount}
        unreadCounts={{
          compute: jobNotificationCenter.jobUnread,
          conversations: jobNotificationCenter.conversationUnread,
          files: transferIndicators.failed || transferIndicators.active,
        }}
        onOpenQQBotSettings={() => setShowQQBotSettings(true)}
        onOpenUpdateCenter={() => setShowUpdateCenter(true)}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        sessionId={activeClusterTab?.sessionId}
        home={activeClusterTab?.home}
        activeConversationId={conversationTab?.activeConversationId}
        loadingConversationId={loadingConversationId}
        conversationRefresh={convListRefresh}
        onLoadConversation={(id, sessionId) => {
          setWorkspaceView('chat');
          // 聚合列表条目按来源切换标签:本地条目切回本地工作台,集群条目切到对应集群,
          // 激活后由 effect 完成加载(避免错载到当前标签)
          const targetTab = sessionId === 'local-workbench' ? LOCAL_WORKBENCH_ID : sessionId;
          if (targetTab && targetTab !== activeTabIdRef.current
            && tabsRef.current.some(t => t.sessionId === targetTab)) {
            pendingConversationLoadRef.current = id;
            setActiveTabId(targetTab);
            return;
          }
          void handleLoadConversation(id);
        }}
        onNewConversation={() => {
          setWorkspaceView('chat');
          handleNewConversation();
        }}
        selectedWorkflowId={selectedWorkflow?.id}
        onSelectWorkflow={workflow => {
          setSelectedWorkflow(workflow);
          setWorkspaceView('workflow');
        }}
        onManageWorkflows={() => setWorkspaceView('workflowManage')}
        selectedPath={selectedRemoteEntry?.path}
        onSelectPath={entry => setSelectedRemoteEntry(entry)}
        pickMode={!!pathPick}
        pickKind={pathPick?.kind}
        onConfirmPick={path => finishPathPick(path)}
        onCancelPick={() => finishPathPick(null)}
        computeTargets={computeTargets}
        activeComputeTargetId={activeComputeTab?.sessionId ?? LOCAL_WORKBENCH_ID}
        onSelectComputeTarget={id => {
          selectTaskCompute(id);
          // 集群目标进控制台；本地 AI 工作台回对话（与资源管理抽屉的选择语义一致）
          setWorkspaceView(id === LOCAL_WORKBENCH_ID ? 'chat' : 'cluster');
        }}
        onAddCluster={() => {
          setComputeBackendOpen(false);
          setLoginInitialProfile(null);
          setAddingCluster('compute');
        }}
        onOpenComputeBackend={() => setComputeBackendOpen(true)}
        onReconnectCluster={handleReconnectEndpoint}
        onDisconnectCluster={id => void handleCloseTab(id)}
        clusterJobsBySession={allClusterJobs.bySessionId}
        onOpenClusterJobs={openClusterJobsBySession}
      />

      <div className="lab-center">
      <LabHeader
        workspaceView={workspaceView}
        aiModelLabel={aiProfile.model}
        aiConfigured={isAIProfileConfigured(aiProfile)}
        computeLabel={activeClusterTab ? `${activeClusterTab.connInfo.username}@${activeClusterTab.connInfo.host}` : '本地计算'}
        hasCluster={!!activeClusterTab}
        clusterConnectionState={activeClusterTab ? (activeClusterTab.connectionState ?? 'connected') : 'connected'}
        clusterDisconnectError={activeClusterTab?.disconnectError}
        clusterOtpRequired={activeClusterTab?.otpRequired}
        onReconnectCluster={activeClusterTab ? () => void reconnectCluster(activeClusterTab.sessionId) : undefined}
        clusterJobsBySession={allClusterJobs.bySessionId}
        onOpenAiSettings={() => { setWorkspaceView('chat'); chatActionsRef.current?.openSettings(); }}
        onOpenCompute={() => handleSidebarTabChange('compute')}
        onOpenClusterJobs={openClusterJobsBySession}
        onSelectRunningTask={handleSelectRunningTask}
        onBackToChat={() => { setWorkspaceView('chat'); setWorkbenchSidebarTab('conversations'); }}
      />
      {activeClusterTab && activeClusterConnectionState !== 'connected' && (
        <div
          role="status"
          data-testid="cluster-disconnect-banner"
          className={`flex items-center justify-between gap-3 border-b px-4 py-1.5 text-xs shrink-0 ${
            activeClusterConnectionState === 'reconnecting'
              ? 'border-amber-500/35 bg-amber-500/12 text-[var(--color-warn)]'
              : 'border-[rgb(var(--danger-rgb)/0.35)] bg-[rgb(var(--danger-rgb)/0.1)] text-[var(--color-danger)]'
          }`}
        >
          <span className="truncate">
            <strong>{activeClusterTab.connInfo.username}@{activeClusterTab.connInfo.host}</strong>
            {' · '}
            {activeClusterConnectionState === 'reconnecting'
              ? `网络断开，正在自动恢复连接${activeClusterTab.reconnectAttempt && activeClusterTab.reconnectMaxAttempts ? `（第 ${activeClusterTab.reconnectAttempt}/${activeClusterTab.reconnectMaxAttempts} 次）` : '…'}`
              : (activeClusterTab.disconnectError || '集群连接已断开，可点击右侧按钮手动恢复连接')}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              disabled={activeClusterConnectionState === 'reconnecting'}
              onClick={() => void reconnectCluster(activeClusterTab.sessionId)}
              className="rounded-md border border-current/40 bg-black/15 px-2.5 py-0.5 text-[11px] font-medium hover:bg-black/25 disabled:opacity-60"
              data-testid="cluster-banner-reconnect-btn"
            >
              {activeClusterConnectionState === 'reconnecting'
                ? '正在重连…'
                : activeClusterTab.otpRequired
                  ? '输入验证码恢复连接'
                  : '立即重连'}
            </button>
          </div>
        </div>
      )}
      <div className="lab-work-area">
      <main className="lab-main flex-1 min-w-0 h-full relative overflow-hidden bg-scholar-900">
          {autoSaveFailure && (
            <div role="alert" data-testid="autosave-failure-banner" className="absolute left-1/2 top-3 z-50 flex w-[min(94%,48rem)] -translate-x-1/2 flex-wrap items-center gap-2 rounded-lg border border-[rgb(var(--danger-rgb)/0.4)] bg-scholar-900 px-3 py-2 text-xs text-scholar-100 shadow-lg">
              <div className="min-w-0 flex-1 basis-60 break-words leading-5">
                <div className="truncate font-semibold text-[var(--color-danger)]">
                  自动保存失败 · {autoSaveFailure.title}
                  {saveFailures.length > 1 && ` （共 ${saveFailures.length} 个对话待保存）`}
                </div>
                <div>{autoSaveFailure.message}</div>
                {autoSaveFailure.localCopyAt && (
                  <div>本地副本已于 {autoSaveFailure.localCopyAt} 保存到本地工作台，原对话仍待同步。</div>
                )}
              </div>
              <button type="button" disabled={!!saveAction} className="btn-ghost shrink-0 !px-2 !py-1" onClick={() => void retryAutoSave()}>
                {saveAction === 'retry' ? '正在重试…' : autoSaveFailure.isClusterDisconnected ? '重连并同步' : '重试保存'}
              </button>
              {!publicWeb && (
                <button type="button" disabled={!!saveAction} className="btn-ghost shrink-0 !px-2 !py-1" onClick={() => void saveFailureToLocal()}>
                  {saveAction === 'copy' ? '正在保存…' : autoSaveFailure.localCopyAt ? '更新本地副本' : '存到本地'}
                </button>
              )}
              <button type="button" aria-label="关闭保存提示" className="btn-ghost shrink-0 !px-1.5 !py-1"
                onClick={() => dismissSaveFailure(autoSaveFailure.storageKey)}>×</button>
            </div>
          )}
          {publicWeb && !conversationTab && (
            <div className="h-full flex flex-col items-center justify-center gap-4 p-6 text-center">
              <h1 className="text-xl text-scholar-100">连接你的集群，开始分析</h1>
              <p className="text-sm text-scholar-400">使用自己的集群账号和 AI API Key。对话与私人流程保存在你的集群用户目录。</p>
              <button className="btn-primary" onClick={() => setAddingCluster('compute')}>登录集群</button>
            </div>
          )}
          {/* 多任务常驻保活池：切换任务、计算目标、流程或打开算力后台时，运行中的任务绝不卸载或中断。 */}
          {mountedChatEntries.map(entry => {
            const entryCallbacks = getTabCallbacks(entry.sessionId, entry.contextId, entry.sessionId, entry.taskId);
            const entryVisible = entry.isActiveTask && workspaceView === 'chat';
            const entryTargetLabel = entry.clusterTab
              ? `${entry.clusterTab.connInfo.username}@${entry.clusterTab.connInfo.host}`
              : (publicWeb ? '请登录自己的集群' : '本地 AI · 未使用计算资源');
            return (
              <div
                key={`${entry.taskId}:${entry.contextId}`}
                className={entryVisible ? 'h-full' : 'hidden'}
              >
                <AIChat
                  isOpen={entryVisible}
                  executeCommand={entryCallbacks.executeCommand}
                  socket={entry.clusterTab ? (sockets[entry.clusterTab.sessionId] ?? eventSocket) : eventSocket}
                  sessionId={entry.sessionId}
                  onSkillsChange={noopSkillsChange}
                  messages={entry.messages}
                  onMessagesChange={entryCallbacks.onMessagesChange}
                  onSaveToCluster={() => queueLatestSave(conversationStorageKey({
                    sessionId: entry.sessionId, conversationContextId: entry.contextId,
                  }))}
                  onNewChat={entry.isActiveTask ? handleNewConversation : undefined}
                  triggerAI={entry.isActiveTask ? triggerAI : undefined}
                  aiClusterControl={!!entry.clusterTab && aiClusterControl}
                  activeConversationId={entry.activeConversationId}
                  conversationContextId={entry.contextId}
                  dshSessionId={entry.dshSessionId}
                  onDshSessionIdChange={entryCallbacks.onDshSessionIdChange}
                  onTurnCompleted={entryCallbacks.onTurnCompleted}
                  loadingConversationId={entry.isActiveTask ? loadingConversationId : null}
                  conversationSummary={entry.conversationSummary}
                  onPickRemoteFolder={entry.clusterTab ? requestRemotePath : undefined}
                  onOpenRemoteFolder={openRemoteFolder}
                  onForkFromMessage={entry.isActiveTask ? forkFromMessage : undefined}
                  workspaceLayout
                  workspaceActionsRef={entry.isActiveTask ? chatActionsRef : undefined}
                  workspaceTargetLabel={entryTargetLabel}
                  workspaceTargetConnected={!!entry.clusterTab}
                  onOpenComputeBackend={() => setWorkspaceView('cluster')}
                  jobStatusBar={entry.isActiveTask ? (
                    <ClusterJobStatusBar
                      sessionId={entry.clusterTab?.sessionId}
                      targetLabel={entryTargetLabel}
                      socket={entry.clusterTab ? (sockets[entry.clusterTab.sessionId] ?? eventSocket) : eventSocket}
                      activeConversationId={entry.activeConversationId}
                      onOpenConversation={openConversationFromNotification}
                      onOpenDetails={() => {
                        if (!entry.clusterTab) {
                          setComputeBackendOpen(true);
                          return;
                        }
                        setViewedClusterSessionId(entry.clusterTab.sessionId);
                        setClusterJobsOpen(true);
                        setWorkspaceView('cluster');
                      }}
                    />
                  ) : undefined}
                  onOpenWebPanel={openWebPanel}
                  onStartWorkflowRun={startWorkflowRunConversation}
                  onEnsureConversation={entryCallbacks.onEnsureConversation}
                  onRunActivity={refreshBackgroundRuns}
                  onRunningChange={entryCallbacks.onRunningChange}
                />
              </div>
            );
          })}

          {/* 流程运行面板常驻挂载（hidden 保活）：切去对话再回来，已选输入/参数/预检结果不丢失。
              与集群终端的保活策略一致；换个流程时靠 key 重置。 */}
          {selectedWorkflow && (
            <div className={workspaceView === 'workflow' ? 'h-full' : 'hidden'}>
              <FlowRunnerDrawer
                key={selectedWorkflow.id}
                embedded
                workflow={selectedWorkflow}
                sessionId={activeClusterTab?.sessionId}
                socket={activeClusterTab ? (sockets[activeClusterTab.sessionId] ?? eventSocket) : eventSocket}
                onClose={() => setWorkspaceView('chat')}
                onRun={handleRunWorkflow}
                onConnectCompute={() => setComputeBackendOpen(true)}
                onPickFolder={activeClusterTab ? requestRemotePath : undefined}
                onOpenRunFolder={path => openRemoteFolder(path, activeClusterTab?.sessionId)}
              />
            </div>
          )}

          {workspaceView === 'workflow' && !selectedWorkflow && (
            <div className="h-full flex flex-col items-center justify-center gap-3 text-center text-scholar-400 px-6">
              <p className="text-base font-semibold text-scholar-100">从左侧流程库选择一个正式流程</p>
              <p className="text-xs text-scholar-400 max-w-sm">
                选择流程后可直接填写输入目录、预览命令行参数并一键启动运行，也可以管理或用 AI 新建流程。
              </p>
              <div className="flex items-center gap-2 mt-1">
                <button type="button" className="btn-primary" onClick={() => setWorkspaceView('workflowManage')}>
                  管理 / 新建流程
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => { setWorkspaceView('chat'); setWorkbenchSidebarTab('conversations'); }}
                >
                  返回任务对话
                </button>
              </div>
            </div>
          )}

          {/* 流程管理页：新建/编辑/AI 生成/文献学习；hidden 保活避免切页中断学习或丢弃未保存编辑 */}
          <div className={workspaceView === 'workflowManage' ? 'h-full flex flex-col bg-scholar-900' : 'hidden'}>
            <div className="h-14 px-5 border-b border-scholar-700 flex items-center gap-3 shrink-0">
              <button type="button" onClick={() => setWorkspaceView('chat')} className="text-xs text-accent hover:underline shrink-0">返回对话</button>
              <div className="min-w-0">
                <h1 className="text-sm font-semibold text-scholar-50">流程管理</h1>
                <p className="mt-0.5 text-[10px] text-scholar-500">新建、编辑、AI 生成与文献学习正式流程</p>
              </div>
            </div>
            <WorkflowPanel
              onUseWorkflow={message => {
                setWorkspaceView('chat');
                handleRunWorkflow(message);
              }}
              onOpenRunner={workflow => {
                setSelectedWorkflow(workflow);
                setWorkspaceView('workflow');
              }}
              aiProfile={aiProfile}
              sessionId={activeClusterTab?.sessionId}
              socket={activeClusterTab ? (sockets[activeClusterTab.sessionId] ?? null) : null}
            />
          </div>

          {/* 集群控制台：整页终端视图。始终挂载（hidden 保活），
              终端会话与 AI 后台执行不随视图切换中断。 */}
          <div className={workspaceView === 'cluster' ? 'h-full' : 'hidden'}>
            <ClusterConsole
              sidebarManaged
              tabs={tabs.filter(tab => tab.kind === 'cluster').map(tab => ({
                id: tab.sessionId,
                label: `${tab.connInfo.username}@${tab.connInfo.host}`,
                sublabel: `${tab.connInfo.host}:${tab.connInfo.port} · SSH`,
              }))}
              activeId={consoleClusterTab?.sessionId ?? null}
              onSelectTab={id => {
                setViewedClusterSessionId(id);
                selectTaskCompute(id);
              }}
              onReorderTabs={reorderClusterTabs}
              onCloseTab={id => void handleCloseTab(id)}
              onAddCluster={() => setAddingCluster('compute')}
              jobsOpen={clusterJobsOpen}
              onToggleJobs={() => setClusterJobsOpen(open => !open)}
              onOpenFileTransfer={() => {
                if (consoleClusterTab) setFileTransferOpen(true);
              }}
              onOpenBackend={() => setComputeBackendOpen(true)}
              hasCluster={!!consoleClusterTab}
              connectionState={consoleClusterTab ? (consoleClusterTab.connectionState ?? 'connected') : 'disconnected'}
              disconnectError={consoleClusterTab?.disconnectError}
              otpRequired={consoleClusterTab?.otpRequired}
              onReconnect={consoleClusterTab ? () => void reconnectCluster(consoleClusterTab.sessionId) : undefined}
              runningTasks={runningTasksBrief}
              clusterJobsBySession={allClusterJobs.bySessionId}
              onSelectTask={handleSelectRunningTask}
              onOpenClusterJobs={openClusterJobsBySession}
              terminalContent={(
                <>
                  {tabs.filter(tab => tab.kind === 'cluster').map(tab => (
                    <div key={`terminal-${tab.sessionId}`} className={tab.sessionId === consoleClusterTab?.sessionId ? 'h-full min-w-0 flex flex-col' : 'hidden'}>
                      <TabTerminal
                        tab={tab}
                        isActive={workspaceView === 'cluster' && !clusterJobsOpen && tab.sessionId === consoleClusterTab?.sessionId}
                        isSidebarOpen
                        registerTerminal={registerTerminal}
                        onSocketReady={sock => setSockets(prev => ({ ...prev, [tab.sessionId]: sock }))}
                        onAnalyzeError={handleAnalyzeError}
                        onSendToAI={handleSendToAI}
                        onFileLinkClick={handleTerminalFileClick}
                      />
                    </div>
                  ))}
                </>
              )}
              jobsContent={(
                <JobsPanel key={consoleClusterTab?.sessionId}
                  embedded
                  isOpen={workspaceView === 'cluster' && clusterJobsOpen}
                  onClose={() => setClusterJobsOpen(false)}
                  sessionId={consoleClusterTab?.sessionId ?? null}
                />
              )}
            />
          </div>

          <PersistentWorkspace active={workspaceView === 'webapis'}>
            <WebApisPanel
              onAskAi={askAi}
              onOpenWebPanel={(url, title) => openWebPanel({ url, title })}
              onOpenFigure={id => {
                setOpenFigure(prev => ({ id, nonce: (prev?.nonce ?? 0) + 1 }));
                setWorkspaceView('figures');
                setWorkbenchSidebarTab('figures');
              }}
            />
          </PersistentWorkspace>

          <PersistentWorkspace active={workspaceView === 'figures'}>
            <FigureStudioWorkspace
              openProjectRequest={openFigure}
              clusters={figureStudioClusters}
              activeClusterSessionId={activeClusterTab?.sessionId ?? null}
              onOpenAiSettings={() => {
                setWorkspaceView('chat');
                chatActionsRef.current?.openSettings();
              }}
            />
          </PersistentWorkspace>

        </main>
      <LabPanels
        visible={workspaceView === 'chat'}
        sessionId={activeClusterTab?.sessionId}
        computeLabel={activeComputeLabel}
        storageEndpoints={endpoints}
        clusterJobsBySession={allClusterJobs.bySessionId}
        onOpenClusterJobs={openClusterJobsBySession}
        onSelectRunningTask={handleSelectRunningTask}
        onUseSkill={conversationTab ? reference => {
          setWorkspaceView('chat');
          chatActionsRef.current?.useSkill(reference);
        } : undefined}
        onFiles={() => setFileTransferOpen(true)} onOpenRemoteFolder={openRemoteFolder}
        onCompute={() => { handleSidebarTabChange('compute'); document.documentElement.dataset.labPanelsOpen = 'false'; if (!activeClusterTab) setComputeBackendOpen(true); }} />
      </div></div>

      <ComputeBackendDrawer
        open={computeBackendOpen}
        targets={computeTargets}
        activeTargetId={activeComputeTab?.sessionId ?? LOCAL_WORKBENCH_ID}
        aiClusterControl={aiClusterControl}
        onClose={() => setComputeBackendOpen(false)}
        onSelectTarget={id => {
          selectTaskCompute(id);
          setWorkspaceView(id === LOCAL_WORKBENCH_ID ? 'chat' : 'cluster');
          setComputeBackendOpen(false);
        }}
        onAddCluster={() => {
          setComputeBackendOpen(false);
          setLoginInitialProfile(null);
          setAddingCluster('compute');
        }}
        onDisconnect={id => void handleCloseTab(id)}
        onReconnect={handleReconnectEndpoint}
        onToggleAiCluster={() => setAiClusterControl(value => !value)}
        onOpenFileTransfer={() => {
          if (activeClusterTab) setFileTransferOpen(true);
        }}
        onOpenTerminal={() => {
          setClusterJobsOpen(false);
          setWorkspaceView('cluster');
          setComputeBackendOpen(false);
        }}
      />

      {/* ── File Transfer Workspace (overlay)：有集群连接或首次打开后常驻挂载，关闭只是隐藏 ──
          关闭后传输在后台继续，面板路径/队列/编辑会话全部保留；左右面板各自可切换端点 ── */}
      {!publicWeb && (fileTransferMountedRef.current = fileTransferMountedRef.current || fileTransferOpen || connectedComputeCount > 0) && <Suspense fallback={fileTransferOpen ? <div className="fixed inset-0 z-30 bg-scholar-950/80 flex items-center justify-center text-scholar-400 text-sm">加载中…</div> : null}>
        <MemoFileTransferWorkspace
          sessionId={activeClusterTab?.sessionId ?? null}
          connectionState={activeClusterConnectionState}
          username={activeClusterTab?.connInfo.username ?? ''}
          socket={transferSocket}
          onClose={handleCloseFileTransfer}
          onToggleMaximize={handleToggleFileTransferMaximize}
          visible={fileTransferOpen}
          pickFolder={pickFolderProp}
          endpoints={endpoints}
          openLocation={fileTransferLocation}
          onTransferIndicatorsChange={setTransferIndicators}
          onConnectStorage={openStorageConnection}
          onReconnectEndpoint={handleReconnectEndpoint}
        />
      </Suspense>}

      {/* ── 添加集群（登录弹窗，不影响已有会话）── */}
      {publicWeb && fileTransferOpen && activeClusterTab && <PublicClusterFiles
        key={`${activeClusterTab.sessionId}:${fileTransferLocation?.requestId || ''}`}
        sessionId={activeClusterTab.sessionId} home={activeClusterTab.home}
        initialPath={fileTransferLocation?.path} onClose={handleCloseFileTransfer}
        pick={pathPick ? { kind: pathPick.kind, onConfirm: finishPathPick } : undefined}
      />}
      <AnimatePresence>
        {addingCluster && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 z-[80] bg-scholar-950/80 flex items-center justify-center p-4 backdrop-blur-sm"
            onClick={() => { setAddingCluster(false); setLoginInitialProfile(null); }}
          >
            {/* 内容超高时可滚动，否则下方的账号下拉/输入框够不到 */}
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.18 }}
              className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-lg"
              onClick={e => e.stopPropagation()}
            >
              <LoginForm
                onLogin={handleAddCluster}
                isLoggingIn={isLoggingIn}
                loginError={loginError}
                embedded
                storageOnly={addingCluster === 'storage'}
                initialProfile={loginInitialProfile}
                onCancel={() => { setAddingCluster(false); setLoginInitialProfile(null); }}
              />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── 终端文件名点击预览 (overlay) ── */}
      {previewTarget && (
        <FilePreview
          file={previewTarget}
          source="remote"
          sessionId={activeClusterTab?.sessionId}
          onClose={() => setPreviewTarget(null)}
        />
      )}

      {/* ── 侧边网页栏：AI 答复链接 / 集群远程 HTML ── */}
      <WebPanelDrawer
        panels={webPanel.tabs}
        activeIndex={webPanel.active}
        onSelectTab={selectWebPanelTab}
        onCloseTab={closeWebPanelTab}
        onClose={closeWebPanel}
      />

      {/* ── QQ 机器人配置 (overlay) ── */}
      {showQQBotSettings && (
        <QQBotSettingsDialog onClose={() => setShowQQBotSettings(false)} />
      )}

      {showUpdateCenter && (
        <UpdateCenterDialog onClose={() => setShowUpdateCenter(false)} />
      )}

      {!showUpdateCenter && updateBanner && updateBannerDismissedVersion !== `${updateBanner.phase}:${updateBanner.version}` && (
        <div
          className="fixed bottom-4 right-4 z-40 flex max-w-sm items-center gap-3 rounded-xl border border-accent/40 bg-scholar-900/95 px-3.5 py-2.5 text-xs text-scholar-100 shadow-xl"
          data-testid="update-available-banner"
        >
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-scholar-50">
              {updateBanner.phase === 'downloaded'
                ? `TRACE Lab v${updateBanner.version} 已下载就绪`
                : `发现新版本 TRACE Lab v${updateBanner.version}`}
            </div>
            <div className="mt-0.5 text-[11px] text-scholar-400">
              {updateBanner.phase === 'downloaded'
                ? '点击立即无缝安装并重启，保留全部配置与记录'
                : '支持差量在线更新，无需手动卸载重装'}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (updateBanner.phase === 'downloaded') {
                  void window.traceDesktop?.updates?.install();
                } else {
                  setShowUpdateCenter(true);
                }
              }}
              className="btn-primary !px-2.5 !py-1 text-[11px] whitespace-nowrap"
            >
              {updateBanner.phase === 'downloaded' ? '安装并重启' : '立即更新'}
            </button>
            <button
              type="button"
              onClick={() => setUpdateBannerDismissedVersion(`${updateBanner.phase}:${updateBanner.version}`)}
              className="btn-ghost !px-1.5 !py-1 text-[11px] text-scholar-400"
              aria-label="稍后提醒更新"
            >
              稍后
            </button>
          </div>
        </div>
      )}

      {appNotice && (
        <div
          role="alert"
          data-testid="app-notice-banner"
          className="fixed left-1/2 top-3 z-[92] flex max-w-lg -translate-x-1/2 items-center gap-3 rounded-lg border border-amber-500/40 bg-scholar-900/95 px-4 py-2.5 text-xs text-scholar-100 shadow-xl"
        >
          <span className="flex-1 break-words">{appNotice}</span>
          <button
            type="button"
            className="btn-ghost shrink-0 !px-2 !py-0.5 text-[11px]"
            onClick={() => setAppNotice('')}
          >
            知道了
          </button>
        </div>
      )}

      {fingerprintPrompt && (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center bg-scholar-950/75 p-4 backdrop-blur-sm"
          onClick={() => resolveFingerprintPrompt(false)}
          onKeyDown={e => { if (e.key === 'Escape') resolveFingerprintPrompt(false); }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="首次连接主机指纹确认"
            data-testid="host-fingerprint-dialog"
            className="w-full max-w-md rounded-xl border border-scholar-700 bg-scholar-900 p-5 shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-scholar-50">
              {t('首次连接该主机。请确认主机指纹无误后再信任：')}
            </h3>
            <p className="mt-1.5 text-xs text-scholar-400">
              目标集群：<span className="font-mono text-scholar-200">{fingerprintPrompt.username}@{fingerprintPrompt.host}:{fingerprintPrompt.port}</span>
            </p>
            <pre className="mt-3 overflow-x-auto rounded-lg border border-scholar-700/80 bg-scholar-950 px-3 py-2.5 font-mono text-xs text-emerald-300 select-all whitespace-pre-wrap break-all">
              {fingerprintPrompt.fingerprint}
            </pre>
            <p className="mt-2.5 text-xs text-scholar-400">
              {t('确认后将使用此指纹重试登录。')}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => resolveFingerprintPrompt(false)}
                data-testid="host-fingerprint-cancel"
              >
                取消
              </button>
              <button
                type="button"
                autoFocus
                className="btn-primary"
                onClick={() => resolveFingerprintPrompt(true)}
                data-testid="host-fingerprint-confirm"
              >
                信任并继续登录
              </button>
            </div>
          </div>
        </div>
      )}

      {otpReconnectModal && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-scholar-950/75 p-4 backdrop-blur-sm"
          onClick={() => !otpSubmitting && setOtpReconnectModal(null)}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-label="输入动态验证码恢复集群连接"
            className="w-full max-w-sm rounded-xl border border-scholar-700 bg-scholar-900 p-5 shadow-2xl"
            onClick={e => e.stopPropagation()}
            onSubmit={async event => {
              event.preventDefault();
              if (!otpInput.trim() || otpSubmitting) return;
              setOtpSubmitting(true);
              const result = await reconnectCluster(otpReconnectModal.sessionId, {
                verificationCode: otpInput.trim(),
                skipOtpModal: true,
              });
              setOtpSubmitting(false);
              if (!result.ok) {
                setOtpReconnectModal(current => current ? { ...current, error: result.error } : null);
              }
            }}
          >
            <h3 className="text-sm font-semibold text-scholar-50">恢复集群连接</h3>
            <p className="mt-1 text-xs text-scholar-400">
              集群 <span className="font-mono text-scholar-200">{otpReconnectModal.label}</span> 需要动态验证码以恢复会话（原标签页与传输任务将保留）。
            </p>
            {otpReconnectModal.error && (
              <p className="mt-2 rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-xs text-red-300">
                {otpReconnectModal.error}
              </p>
            )}
            <input
              type="text"
              inputMode="numeric"
              autoFocus
              value={otpInput}
              onChange={e => setOtpInput(e.target.value)}
              placeholder="输入 6 位动态验证码"
              className="mt-3 w-full rounded-lg border border-scholar-700 bg-scholar-950 px-3 py-2 text-sm text-scholar-100 outline-none focus:border-accent"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                className="btn-ghost"
                disabled={otpSubmitting}
                onClick={() => setOtpReconnectModal(null)}
              >
                取消
              </button>
              <button
                type="submit"
                className="btn-primary"
                disabled={otpSubmitting || !otpInput.trim()}
              >
                {otpSubmitting ? '正在验证并重连…' : '确认重连'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ── 作业完成 / AI 续跑的应用内浮层提醒（右下角，点击跳转）── */}
      <JobToastStack
        toasts={jobNotificationCenter.toasts}
        onActivate={jobNotificationCenter.activateToast}
        onDismiss={jobNotificationCenter.dismissToast}
      />
    </div>
  );
}

/** 单个标签的终端：持有自己的 TerminalHandle 并注册到 App 的映射表 */
function TabTerminal({
  tab,
  isActive,
  isSidebarOpen,
  registerTerminal,
  onSocketReady,
  onAnalyzeError,
  onSendToAI,
  onFileLinkClick,
}: {
  tab: ClusterTab;
  isActive: boolean;
  isSidebarOpen: boolean;
  registerTerminal: (sessionId: string, handle: TerminalHandle | null) => void;
  onSocketReady: (socket: Socket) => void;
  onAnalyzeError: (text: string) => void;
  onSendToAI: (text: string) => void;
  onFileLinkClick: (pathText: string) => void;
}) {
  const ref = useRef<TerminalHandle>(null);

  useEffect(() => {
    registerTerminal(tab.sessionId, ref.current);
    return () => registerTerminal(tab.sessionId, null);
  }, [tab.sessionId, registerTerminal]);

  return (
    <TerminalAI
      terminalRef={ref}
      isSidebarOpen={isSidebarOpen}
      isLoggedIn={true}
      isActive={isActive}
      sshSessionId={tab.sessionId}
      scheduler={tab.scheduler || tab.schedulerLabel}
      onSocketReady={onSocketReady}
      onAnalyzeError={onAnalyzeError}
      onSendToAI={onSendToAI}
      onFileLinkClick={onFileLinkClick}
    />
  );
}
