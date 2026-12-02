import React, { useState, useRef, useCallback, useEffect, useMemo, lazy, Suspense, memo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { io, type Socket } from 'socket.io-client';

import LoginForm from './components/LoginForm';
import LabSidebar from './lab/LabSidebar';
import LabPanels, { LabHeader } from './lab/LabPanels';
import { createTask, openTask, useLab, STORAGE_KEY } from './lab/store';
import { taskContextForResource } from './lab/resourceContext';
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
import WebApisPanel from './components/WebApisPanel';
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
  seedWorkflowRunConversation,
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

/** 一个集群标签页：独立的 SSH 会话、终端、AI 对话 */
interface ClusterTab {
  kind: 'local' | 'cluster';
  sessionId: string;
  connInfo: { host: string; port: string; username: string };
  home: string;
  /** 登录时探测的调度器与展示标签（LSF/Slurm/PBS/无调度器）。 */
  scheduler?: string;
  schedulerLabel?: string;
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

function conversationStorageKey(tab: Pick<ClusterTab, 'sessionId' | 'conversationContextId'>): string {
  return `${tab.sessionId}\u0000${tab.conversationContextId}`;
}

/** 按标签缓存的 AIChat 回调：引用不随 tabs/messages 更新变化，供 memo 化子组件使用 */
interface TabCallbacks {
  executeCommand: (cmd: string, waitAndCapture?: boolean, silent?: boolean) => Promise<string>;
  onMessagesChange: (msgs: Message[]) => void;
  onEnsureConversation: (msgs: Message[]) => Promise<string | null>;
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
  const openStorageConnection = useCallback(() => setAddingCluster('storage'), []);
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

  // 断网恢复 / 窗口切回前台：自动唤醒后端断线重连并同步各集群最新连接状态
  useEffect(() => {
    const onOnline = () => {
      if (!tabsRef.current.some(t => t.kind === 'cluster')) return;
      void fetch('/api/cluster/reconnect-all', { method: 'POST' })
        .then(res => res.json().catch(() => null))
        .then(data => {
          if (data?.success && Array.isArray(data.sessions)) {
            applyClusterStatuses(data.sessions);
          }
        })
        .catch(() => {});
    };
    const onFocus = () => {
      void syncClusterStatusesFromServer();
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('focus', onFocus);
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
  const [fileTransferMaximized, setFileTransferMaximized] = useState(false);
  const [fileTransferLocation, setFileTransferLocation] = useState<{
    sessionId: string;
    path: string;
    requestId: number;
  }>();
  const [showQQBotSettings, setShowQQBotSettings] = useState(false);
  const [showUpdateCenter, setShowUpdateCenter] = useState(false);
  const [workspaceView, setWorkspaceView] = useState<'chat' | 'workflow' | 'workflowManage' | 'cluster' | 'webapis'>('chat');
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
    const notify = (event: Event) => window.alert((event as CustomEvent).detail || '集群设置保存失败，请重新登录后重试');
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
  const autoSaveEpochRef = useRef<Map<string, number>>(new Map());
  const [autoSaveFailure, setAutoSaveFailure] = useState<{ storageKey: string; message: string } | null>(null);
  const [transferIndicators, setTransferIndicators] = useState({ active: 0, failed: 0 });

  // External AI trigger —increments when toolbar sends text to AI
  // 按标签作用域：tabId 标识属于哪个集群的触发，切换标签不会误触发其他标签的 AI
  const [triggerAI, setTriggerAI] = useState<{ tabId: string; count: number }>({ tabId: '', count: 0 });

  const updateTab = useCallback((sessionId: string, patch: Partial<ClusterTab>) => {
    setTabs(prev => prev.map(t => (t.sessionId === sessionId ? { ...t, ...patch } : t)));
  }, []);

  const selectTaskCompute = useCallback((id: string) => {
    const current=tabsRef.current.find(tab=>tab.sessionId===activeTabIdRef.current);
    if(!current || id===current.sessionId || !tabsRef.current.some(tab=>tab.sessionId===id)) return;
    // Changing a resource must not expose that resource's previous task conversation.
    if(loadAbortRef.current) loadAbortRef.current.abort();
    updateTab(id,taskContextForResource(current));
    setActiveTabId(id);
  },[updateTab]);

  const updateConversationTab = useCallback((sessionId: string, contextId: string, patch: Partial<ClusterTab>) => {
    setTabs(prev => prev.map(t => (
      t.sessionId === sessionId && t.conversationContextId === contextId ? { ...t, ...patch } : t
    )));
  }, []);

  /** 数据资源等板块"问 AI"通道:在当前对话追加用户消息并触发 AI 作答,同时切回对话视图。 */
  const askAi = useCallback((text: string) => {
    const content = String(text || '').trim();
    const tab = activeTab;
    if (!content || !tab) return;
    setWorkspaceView('chat');
    setWorkbenchSidebarTab('conversations');
    updateConversationTab(tab.sessionId, tab.conversationContextId, {
      messages: [...tab.messages, { role: 'user', content }],
    });
    setTriggerAI(prev => ({ tabId: tab.sessionId, count: prev.count + 1 }));
  }, [activeTab, updateConversationTab]);

  // ─── Auto-save conversation + backup to cluster ─────────────────
  // Retry helper: retry fetch on network errors with exponential backoff
  const fetchWithRetry = async (url: string, options: RequestInit, maxRetries = 3): Promise<Response> => {
    let lastErr: any;
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        const res = await fetch(url, options);
        return res; // HTTP errors (4xx, 5xx) are NOT retried — only network failures
      } catch (e: any) {
        lastErr = e;
        // Only retry on TypeError (network failure / Failed to fetch)
        if (e instanceof TypeError && attempt < maxRetries - 1) {
          const delay = 500 * Math.pow(2, attempt); // 500ms, 1000ms, 2000ms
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
  ): Promise<string | null> => {
    if (msgs.length === 0) return id;
    try {
      let savedId = id;
      if (id) {
        const title = deriveConversationTitle(msgs, '对话');
        const res = await fetchWithRetry(`/api/conversations/${id}`, {
          method: 'PUT',
          credentials: 'include' as RequestCredentials,
          headers: sessionHeaders(sessionId),
          body: JSON.stringify({ messages: msgs, title, contextKey: contextId }),
        });
        if (!res.ok) throw new Error(`保存失败 (${res.status})`);
        const data = await res.json();
        if (data.success && data.conversation?.summary !== undefined) {
          updateConversationTab(sessionId, contextId, { conversationSummary: data.conversation.summary || '' });
        }
      } else {
        const title = deriveConversationTitle(msgs, '新对话');
        const res = await fetchWithRetry('/api/conversations', {
          method: 'POST',
          credentials: 'include' as RequestCredentials,
          headers: sessionHeaders(sessionId),
          body: JSON.stringify({ messages: msgs, title, contextKey: contextId }),
        });
        if (!res.ok) throw new Error(`保存失败 (${res.status})`);
        const data = await res.json();
        if (data.success) {
          updateConversationTab(sessionId, contextId, {
            activeConversationId: data.conversation.id,
            conversationSummary: data.conversation.summary || '',
          });
          savedId = data.conversation.id;
        }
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
  }, [updateConversationTab]);

  const saveConversationSnapshot = useCallback(async (tab: ClusterTab) => {
    const storageKey = conversationStorageKey(tab);
    const knownId = autoSaveConversationIdsRef.current.has(storageKey)
      ? autoSaveConversationIdsRef.current.get(storageKey) ?? null
      : tab.activeConversationId;
    const savedId = await saveConversation(tab.messages, knownId, tab.sessionId, tab.conversationContextId);
    autoSaveConversationIdsRef.current.set(storageKey, savedId);
    setAutoSaveFailure(current => current?.storageKey === storageKey ? null : current);
    return savedId;
  }, [saveConversation]);

  const retryAutoSave = useCallback(async () => {
    if (!autoSaveFailure) return;
    const tab = tabsRef.current.find(item => conversationStorageKey(item) === autoSaveFailure.storageKey);
    if (!tab) return;
    try {
      await saveConversationSnapshot(tab);
    } catch (error) {
      setAutoSaveFailure({
        storageKey: autoSaveFailure.storageKey,
        message: error instanceof Error ? error.message : '网络错误',
      });
    }
  }, [autoSaveFailure, saveConversationSnapshot]);

  // 对话与隐藏的 Agent 计划检查点自动保存到集群。按标签串行写入，避免首次
  // 创建对话时多个并发请求各自生成不同 ID；连续工具事件合并为一次写入。
  useEffect(() => {
    const liveStorageKeys = new Set(tabs.map(conversationStorageKey));
    for (const [storageKey, timer] of autoSaveTimersRef.current) {
      if (!liveStorageKeys.has(storageKey)) {
        clearTimeout(timer);
        autoSaveTimersRef.current.delete(storageKey);
        autoSaveSeenMessagesRef.current.delete(storageKey);
        autoSaveConversationIdsRef.current.delete(storageKey);
        autoSaveEpochRef.current.delete(storageKey);
        autoSaveQueuesRef.current.delete(storageKey);
      }
    }

    for (const tab of tabs) {
      const storageKey = conversationStorageKey(tab);
      if (tab.messages.length === 0 || autoSaveSeenMessagesRef.current.get(storageKey) === tab.messages) continue;
      // 若服务端正在后台执行该对话，禁止用前端本地缓存覆盖服务端正在回写的最新消息
      if (
        (tab.activeConversationId && backgroundRunningKeysRef.current.has(tab.activeConversationId))
        || backgroundRunningKeysRef.current.has(tab.conversationContextId)
      ) {
        continue;
      }
      autoSaveSeenMessagesRef.current.set(storageKey, tab.messages);
      const previousTimer = autoSaveTimersRef.current.get(storageKey);
      if (previousTimer) clearTimeout(previousTimer);
      const scheduledEpoch = autoSaveEpochRef.current.get(storageKey) || 0;

      const timer = setTimeout(() => {
        autoSaveTimersRef.current.delete(storageKey);
        const previousWrite = autoSaveQueuesRef.current.get(storageKey) || Promise.resolve();
        const nextWrite = previousWrite
          .catch(() => { /* 上一次失败不阻断新快照 */ })
          .then(async () => {
            if ((autoSaveEpochRef.current.get(storageKey) || 0) !== scheduledEpoch) return;
            const latest = tabsRef.current.find(item => (
              item.sessionId === tab.sessionId && item.conversationContextId === tab.conversationContextId
            ));
            if (!latest || latest.messages.length === 0) return;
            await saveConversationSnapshot(latest);
          })
          .catch(error => {
            console.error('[autoSaveConversation]', error);
            setAutoSaveFailure({
              storageKey,
              message: error instanceof Error ? error.message : '网络错误',
            });
          });
        autoSaveQueuesRef.current.set(storageKey, nextWrite);
      }, 1_200);
      autoSaveTimersRef.current.set(storageKey, timer);
    }
  }, [tabs, saveConversationSnapshot]);

  useEffect(() => () => {
    for (const timer of autoSaveTimersRef.current.values()) clearTimeout(timer);
    autoSaveTimersRef.current.clear();
  }, []);

  // ─── Login ─────────────────────────────────────────────────────
  // 建立集群连接并新增标签页；返回错误信息（null = 成功）
  const connectCluster = async (info: LoginCredentials, storageOnly = false): Promise<string | null> => {
    setLoginError('');
    setIsLoggingIn(true);
    try {
      const storedFingerprint = getStoredFingerprint(info);
      const loginInfo = storedFingerprint ? { ...info, expectedFingerprint: storedFingerprint } : info;
      const { ok, data, trustedFingerprint } = await loginWithFingerprintConfirmation(loginInfo, {
        request: requestClusterLogin,
        confirmFingerprint: fingerprint => window.confirm(
          `${t('首次连接该主机。请确认主机指纹无误后再信任：')}\n\n${fingerprint}\n\n${t('确认后将使用此指纹重试登录。')}`,
        ),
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
          } catch (error) { window.alert(`集群已连接，但设置加载失败：${error instanceof Error ? error.message : '网络错误'}。请重新连接后恢复设置。`); }
        }
        if (trustedFingerprint) storeTrustedFingerprint(info, trustedFingerprint);
        const tab: ClusterTab = {
          kind: 'cluster',
          sessionId: data.sessionId,
          connInfo: { host: info.host, port: String(info.port), username: info.username },
          home: data.home || '',
          ...taskContextForResource(tabsRef.current.find(t => t.sessionId === activeTabIdRef.current) || {messages:[],conversationSummary:''}),
          scheduler: data.scheduler,
          schedulerLabel: data.schedulerLabel,
          connectionState: 'connected',
        };
        setTabs(prev => [...prev, tab]);
        if (!storageOnly) {
          setActiveTabId(data.sessionId);
          setWorkspaceView('chat');
        }
        return null;
      }
      const error = data.error || (data.code === 'HOST_FINGERPRINT_REQUIRED' ? '未确认主机指纹，登录已取消' : '登录失败');
      setLoginError(error);
      return error;
    } catch (error) {
      const message = error instanceof Error ? error.message : '建立集群会话失败，请重新连接。';
      setLoginError(message);
      return message;
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleAddCluster = async (info: LoginCredentials) => {
    const error = await connectCluster(info, addingCluster === 'storage');
    if (!error) setAddingCluster(false);
    return error;
  };

  // ─── Close tab（断开单个集群）───────────────────────────────────
  const handleCloseTab = useCallback(async (sessionId: string) => {
    const tab = tabsRef.current.find(t => t.sessionId === sessionId);
    if (!tab || tab.kind === 'local') return;
    // 关闭前保存该标签的对话到其所属集群
    if (tab && tab.messages.length > 0) {
      try {
        await saveConversation(tab.messages, tab.activeConversationId, sessionId, tab.conversationContextId);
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
  }, [activeTabId, saveConversation]);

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
    if (timer) clearTimeout(timer);
    autoSaveTimersRef.current.delete(storageKey);
    autoSaveEpochRef.current.set(storageKey, (autoSaveEpochRef.current.get(storageKey) || 0) + 1);
    updateTab(conversationTabId, seed ?? {
      activeConversationId: null,
      conversationContextId: createConversationContextId(),
      conversationSummary: '',
      messages: [],
    });
    setLoadingConversationId(null);
  }, [updateTab]);

  const handleLoadConversation = useCallback(async (id: string) => {
    const tabId = activeTabIdRef.current || LOCAL_WORKBENCH_ID;
    const current = tabsRef.current.find(tab => tab.sessionId === tabId);
    if (!current) return;
    const currentStorageKey = conversationStorageKey(current);
    const pendingSave = autoSaveTimersRef.current.get(currentStorageKey);
    if (pendingSave) clearTimeout(pendingSave);
    autoSaveTimersRef.current.delete(currentStorageKey);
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
    const timeout = setTimeout(() => controller.abort(), 20000);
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
      if (data.success && data.conversation?.messages) {
        const loadedContextId = String(data.conversation.contextKey || `saved-${id}`);
        const loadedStorageKey = `${tabId}\u0000${loadedContextId}`;
        autoSaveConversationIdsRef.current.set(loadedStorageKey, id);
        autoSaveSeenMessagesRef.current.set(loadedStorageKey, data.conversation.messages);
        updateTab(tabId, {
          activeConversationId: id,
          conversationContextId: loadedContextId,
          conversationSummary: data.conversation.summary || '',
          messages: data.conversation.messages,
        });
      } else {
        console.warn('[loadConversation] No messages in response, success:', data.success);
      }
    } catch (e: any) {
      clearTimeout(timeout);
      if (e.name !== 'AbortError') {
        console.error('[loadConversation] Failed to load:', id, e);
        updateTab(tabId, {
          messages: [{ role: 'system', content: `加载对话失败: ${e.message || '未知错误'}` }],
          activeConversationId: id,
        });
      }
    } finally {
      if (loadAbortRef.current === controller) {
        loadAbortRef.current = null;
      }
      setLoadingConversationId(null);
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
      const resolvedContextId = expectedContextId || String(data.conversation.contextKey || `saved-${conversationId}`);

      // 若该对话正处于当前某标签页，且服务端消息更新更全，则原地无闪烁合并并更新 autoSave 哨兵
      const matchingTab = tabsRef.current.find(t =>
        t.activeConversationId === conversationId
        || (expectedContextId && t.conversationContextId === expectedContextId),
      );
      if (matchingTab) {
        const shouldReplace = serverMessages.length > matchingTab.messages.length
          || (serverMessages.length === matchingTab.messages.length
            && serverMessages.at(-1)?.content !== matchingTab.messages.at(-1)?.content);
        if (shouldReplace) {
          const sk = conversationStorageKey(matchingTab);
          autoSaveConversationIdsRef.current.set(sk, conversationId);
          autoSaveSeenMessagesRef.current.set(sk, serverMessages);
          updateConversationTab(matchingTab.sessionId, matchingTab.conversationContextId, {
            activeConversationId: conversationId,
            messages: serverMessages,
            ...(summary ? { conversationSummary: summary } : {}),
          });
        }
      }

      // 同步回填到对应 Lab 任务快照（即使该任务当前在后台未激活，切回去也立刻可见完整答复）
      setLabState(state => {
        let changed = false;
        const tasks = state.tasks.map(task => {
          const isMatch = (targetTaskId && task.id === targetTaskId)
            || task.snapshot?.activeConversationId === conversationId
            || (expectedContextId && task.snapshot?.conversationContextId === expectedContextId);
          if (!isMatch) return task;
          const prevMsgs = task.snapshot?.messages ?? [];
          const shouldUpdateMsgs = serverMessages.length > prevMsgs.length
            || (serverMessages.length === prevMsgs.length && serverMessages.at(-1)?.content !== prevMsgs.at(-1)?.content);
          const needsId = task.snapshot?.activeConversationId !== conversationId;
          if (!shouldUpdateMsgs && !needsId) return task;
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
          const isLive = Boolean((cid && liveKeys.has(cid)) || (ctx && liveKeys.has(ctx)));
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

  useEffect(() => {
    if (!hasBackgroundRuns) return;
    const timer = setInterval(() => { void refreshBackgroundRuns(); }, 2_500);
    return () => clearInterval(timer);
  }, [hasBackgroundRuns, refreshBackgroundRuns]);

  // A task owns its complete conversation context, independently of project metadata.
  useEffect(() => {
    const select = (event: Event) => {
      const state = labStateRef.current;
      const task = state.tasks.find(t => t.id === (event as CustomEvent<string>).detail);
      if (!task || task.id === state.taskId) return;
      const saved = task.snapshot;
      const targetId = tabsRef.current.some(t => t.sessionId === saved?.sessionId)
        ? saved!.sessionId
        : tabsRef.current.find(t => t.kind === 'local')?.sessionId ?? activeTabIdRef.current;
      if (!targetId) return;
      const old = tabsRef.current.find(t => t.sessionId === activeTabIdRef.current);
      setLabState(s => ({...s, taskId:task.id, projectId:task.projectId, tasks:s.tasks.map(t => t.id === s.taskId && old ? {...t,snapshot:{messages:old.messages,activeConversationId:old.activeConversationId,conversationContextId:old.conversationContextId,conversationSummary:old.conversationSummary,sessionId:old.sessionId}} : t)}));
      if (loadAbortRef.current) loadAbortRef.current.abort();
      const restored = saved
        ? targetId === saved.sessionId ? saved : taskContextForResource(saved)
        : {messages:[],activeConversationId:null,conversationContextId:createConversationContextId(),conversationSummary:''};
      // 预置 autoSave 哨兵：切回历史/后台任务时绝不把旧快照反写覆盖服务端已完成的后台答复
      const nextStorageKey = `${targetId}\u0000${restored.conversationContextId}`;
      autoSaveSeenMessagesRef.current.set(nextStorageKey, restored.messages);
      if (restored.activeConversationId) {
        autoSaveConversationIdsRef.current.set(nextStorageKey, restored.activeConversationId);
      }
      setActiveTabId(targetId);
      updateTab(targetId, restored);
      setWorkspaceView('chat'); setWorkbenchSidebarTab('conversations');
      if (saved?.activeConversationId && targetId === saved.sessionId) {
        if (saved.messages.length === 0) {
          if (targetId === activeTabIdRef.current) void handleLoadConversation(saved.activeConversationId);
          else pendingConversationLoadRef.current = saved.activeConversationId;
        } else {
          // 即使本地快照已有消息，也后台拉取一次服务端存档，及时带回切走期间完成的 AI 答复
          void syncConversationFromServer(saved.activeConversationId, targetId, saved.conversationContextId, task.id);
        }
      }
      void refreshBackgroundRuns();
    };
    window.addEventListener('lab-task-open',select);
    return () => window.removeEventListener('lab-task-open',select);
  },[setLabState,updateTab,handleLoadConversation,syncConversationFromServer,refreshBackgroundRuns]);
  useEffect(() => {
    const current = activeTab;
    if (!current) return;
    setLabState(s => ({...s,tasks:s.tasks.map(task => task.id===s.taskId ? {...task,snapshot:{messages:current.messages,activeConversationId:current.activeConversationId,conversationContextId:current.conversationContextId,conversationSummary:current.conversationSummary,sessionId:current.sessionId}} : task)}));
  },[activeTab?.messages,activeTab?.activeConversationId,activeTab?.conversationContextId,activeTab?.conversationSummary,activeTab?.sessionId,setLabState]);
  const restoredLab = useRef(false);
  useEffect(() => {
    if(restoredLab.current) return; restoredLab.current=true;
    const task=labStateRef.current.tasks.find(t=>t.id===labStateRef.current.taskId);
    if (task?.snapshot && !publicWeb) {
      const saved = task.snapshot;
      updateTab(LOCAL_WORKBENCH_ID, saved.sessionId === LOCAL_WORKBENCH_ID ? saved : taskContextForResource(saved));
    }
  },[publicWeb,updateTab]);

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
    setTimeout(() => setTriggerAI(prev => ({ tabId: activeTabId, count: prev.count + 1 })), 0);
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
    setTimeout(() => setTriggerAI(prev => ({ tabId: activeTabId, count: prev.count + 1 })), 0);
  }, [activeTabId, updateTab, isEnglish]);

  /** 启动流程运行：在当前项目下新建专属 Lab 任务（保留原任务对话不被覆盖），
   *  运行协议与 AI 执行过程落在独立任务中，每次运行各自清晰可追溯。 */
  const startWorkflowRunConversation = useCallback((message: string) => {
    const targetTabId = activeTabIdRef.current || LOCAL_WORKBENCH_ID;
    const currentTab = tabsRef.current.find(tab => tab.sessionId === targetTabId);
    if (!currentTab) return;
    const seed = seedWorkflowRunConversation(message);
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
    setTimeout(() => setTriggerAI(previous => ({ tabId: targetTabId, count: previous.count + 1 })), 40);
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
      ? labStateRef.current.tasks.find(t => t.id === origin.taskId)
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
    const previousWrite = autoSaveQueuesRef.current.get(storageKey) || Promise.resolve();
    let resolvedId: string | null = null;
    const nextWrite = previousWrite
      .catch(() => { /* 上一次失败不阻断 */ })
      .then(async () => {
        const latest = tabsRef.current.find(item => (
          item.sessionId === baseTab.sessionId && item.conversationContextId === baseTab.conversationContextId
        ));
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
              if (task.id !== origin.taskId) return task;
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
    autoSaveQueuesRef.current.set(storageKey, nextWrite);
    await nextWrite;
    return resolvedId;
  }, [saveConversationSnapshot, setLabState]);

  /** 流程主页面创建/恢复运行后，把执行协议交给后台 AI。
   *  dedicatedConversation=true（启动/恢复正式运行）→ 开专属对话；
   *  缺省（环境补齐等讨论消息）→ 留在当前对话。 */
  const handleRunWorkflow = useCallback((message: string, options?: { dedicatedConversation?: boolean }) => {
    if (!activeTabId) return;
    if (options?.dedicatedConversation) {
      startWorkflowRunConversation(message);
      return;
    }
    const targetTabId = activeTabIdRef.current || LOCAL_WORKBENCH_ID;
    const tab = tabsRef.current.find(item => item.sessionId === targetTabId);
    if (!tab) return;
    updateTab(targetTabId, { messages: [...tab.messages, { role: 'user', content: message }] });
    // 与终端“发给 AI/分析错误”一致：消息进对话后立即切到对话视图，
    // 否则用户停在流程页看不到任何反应，会误以为没有点成功（v0.4.26 修复）。
    setWorkspaceView('chat');
    setWorkbenchSidebarTab('conversations');
    setTimeout(() => setTriggerAI(previous => ({ tabId: activeTabId, count: previous.count + 1 })), 0);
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
        onMessagesChange: msgs => updateConversationTab(storageSessionId, contextId, { messages: msgs.map(message => message.resourceSessionId ? message : {...message,resourceSessionId:executionSessionId}) }),
        onEnsureConversation: msgs => ensureConversationSaved(msgs, { sessionId: storageSessionId, contextId, taskId }),
      };
      tabCallbacksRef.current.set(callbackKey, cbs);
    }
    return cbs;
  }, [updateConversationTab, ensureConversationSaved]);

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
  const computeTargets = tabs.map(t => {
    const connState = t.kind === 'cluster' ? (t.connectionState ?? 'connected') : 'connected';
    const stateLabel = connState === 'reconnecting'
      ? `正在自动重连${t.reconnectAttempt && t.reconnectMaxAttempts ? ` (${t.reconnectAttempt}/${t.reconnectMaxAttempts})` : '…'}`
      : connState === 'disconnected'
        ? 'SSH 连接已断开'
        : 'SSH 已连接';
    return {
      id: t.sessionId,
      label: t.kind === 'local' ? '本地 AI 工作台' : `${t.connInfo.username}@${t.connInfo.host}`,
      detail: t.kind === 'local'
        ? '无需服务器，可本地分析'
        : `${t.connInfo.host}:${t.connInfo.port} · ${stateLabel}${t.schedulerLabel ? ` · ${t.schedulerLabel}` : ''}`,
      kind: t.kind,
      connectionState: connState,
      disconnectError: t.disconnectError,
      otpRequired: t.otpRequired,
    };
  });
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
    selectTaskCompute(sid);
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
  // 对话在哪个计算目标上打开，就在哪里执行：本地工作台 = 本地模式，集群 = 该集群
  const executionSessionId = conversationTab?.sessionId ?? LOCAL_WORKBENCH_ID;
  const chatCallbacks = conversationTab
    ? getTabCallbacks(executionSessionId, conversationTab.conversationContextId, conversationTab.sessionId, labState.taskId)
    : null;

  return (
    <div className="lab-app h-[100dvh] w-screen bg-scholar-950 flex font-sans text-scholar-50 overflow-hidden">
      <LabSidebar
        onOpenAiSettings={() => {setWorkspaceView('chat');chatActionsRef.current?.openSettings();}}
        onSaveTask={async () => {
          const current=tabsRef.current.find(tab=>tab.sessionId===activeTabIdRef.current);
          const state=labStateRef.current;
          const snapshot=current ? {messages:current.messages,activeConversationId:current.activeConversationId,conversationContextId:current.conversationContextId,conversationSummary:current.conversationSummary,sessionId:current.sessionId} : undefined;
          const next={...state,tasks:state.tasks.map(task=>task.id===state.taskId?{...task,...(snapshot?{snapshot}:{}),updatedAt:new Date().toISOString()}:task)};
          localStorage.setItem(STORAGE_KEY,JSON.stringify(next));
          setLabState(next);
          if(current) await saveConversationSnapshot(current);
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
            <div role="alert" className="absolute left-1/2 top-3 z-50 flex max-w-[90%] -translate-x-1/2 items-center gap-3 rounded-lg border border-[rgb(var(--danger-rgb)/0.4)] bg-scholar-900 px-3 py-2 text-xs text-[var(--color-danger)] shadow-lg">
              <span className="break-words">自动保存失败：{autoSaveFailure.message}</span>
              <button type="button" className="btn-ghost shrink-0 !px-2 !py-1 !text-[11px]" onClick={() => void retryAutoSave()}>重试保存</button>
            </div>
          )}
          {publicWeb && !conversationTab && (
            <div className="h-full flex flex-col items-center justify-center gap-4 p-6 text-center">
              <h1 className="text-xl text-scholar-100">连接你的集群，开始分析</h1>
              <p className="text-sm text-scholar-400">使用自己的集群账号和 AI API Key。对话与私人流程保存在你的集群用户目录。</p>
              <button className="btn-primary" onClick={() => setAddingCluster('compute')}>登录集群</button>
            </div>
          )}
          {/* 全局对话常驻挂载；切换计算目标、流程或打开算力后台都不会中断。 */}
          {conversationTab && chatCallbacks && (
            <div
              key={conversationTab.conversationContextId}
              className={workspaceView === 'chat' ? 'h-full' : 'hidden'}
            >
              <AIChat
                isOpen
                executeCommand={chatCallbacks.executeCommand}
                socket={activeClusterTab ? (sockets[activeClusterTab.sessionId] ?? eventSocket) : eventSocket}
                sessionId={executionSessionId}
                onSkillsChange={noopSkillsChange}
                messages={conversationTab.messages}
                onMessagesChange={chatCallbacks.onMessagesChange}
                onSaveToCluster={async () => {
                  const latest = tabsRef.current.find(tab => (
                    tab.sessionId === conversationTab.sessionId
                    && tab.conversationContextId === conversationTab.conversationContextId
                  ));
                  if (latest) await saveConversationSnapshot(latest);
                }}
                onNewChat={handleNewConversation}
                triggerAI={triggerAI}
                aiClusterControl={!!activeClusterTab && aiClusterControl}
                activeConversationId={conversationTab.activeConversationId}
                conversationContextId={conversationTab.conversationContextId}
                loadingConversationId={loadingConversationId}
                conversationSummary={conversationTab.conversationSummary}
                onPickRemoteFolder={activeClusterTab ? requestRemotePath : undefined}
                onOpenRemoteFolder={openRemoteFolder}
                onForkFromMessage={forkFromMessage}
                workspaceLayout
                workspaceActionsRef={chatActionsRef}
                workspaceTargetLabel={activeComputeLabel}
                workspaceTargetConnected={!!activeClusterTab}
                onOpenComputeBackend={() => setWorkspaceView('cluster')}
                jobStatusBar={(
                  <ClusterJobStatusBar
                    sessionId={activeClusterTab?.sessionId}
                    targetLabel={activeComputeLabel}
                    socket={activeClusterTab ? (sockets[activeClusterTab.sessionId] ?? eventSocket) : eventSocket}
                    activeConversationId={conversationTab.activeConversationId}
                    onOpenConversation={openConversationFromNotification}
                    onOpenDetails={() => {
                      if (!activeClusterTab) {
                        setComputeBackendOpen(true);
                        return;
                      }
                      setClusterJobsOpen(true);
                      setWorkspaceView('cluster');
                    }}
                  />
                )}
                onOpenWebPanel={openWebPanel}
                onStartWorkflowRun={startWorkflowRunConversation}
                onEnsureConversation={chatCallbacks.onEnsureConversation}
                onRunActivity={refreshBackgroundRuns}
              />
            </div>
          )}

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

          {/* 流程管理页：新建/编辑/AI 生成/文献学习；运行入口回到流程主页面 */}
          {workspaceView === 'workflowManage' && (
            <div className="h-full flex flex-col bg-scholar-900">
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
                aiProfile={loadAIProfile()}
                sessionId={activeClusterTab?.sessionId}
                socket={activeClusterTab ? (sockets[activeClusterTab.sessionId] ?? null) : null}
              />
            </div>
          )}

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
              activeId={activeClusterTab?.sessionId ?? null}
              onSelectTab={selectTaskCompute}
              onReorderTabs={reorderClusterTabs}
              onCloseTab={id => void handleCloseTab(id)}
              onAddCluster={() => setAddingCluster('compute')}
              jobsOpen={clusterJobsOpen}
              onToggleJobs={() => setClusterJobsOpen(open => !open)}
              onOpenFileTransfer={() => {
                if (activeClusterTab) setFileTransferOpen(true);
              }}
              onOpenBackend={() => setComputeBackendOpen(true)}
              hasCluster={!!activeClusterTab}
              connectionState={activeClusterTab ? (activeClusterTab.connectionState ?? 'connected') : 'disconnected'}
              disconnectError={activeClusterTab?.disconnectError}
              otpRequired={activeClusterTab?.otpRequired}
              onReconnect={activeClusterTab ? () => void reconnectCluster(activeClusterTab.sessionId) : undefined}
              runningTasks={runningTasksBrief}
              clusterJobsBySession={allClusterJobs.bySessionId}
              onSelectTask={handleSelectRunningTask}
              onOpenClusterJobs={openClusterJobsBySession}
              terminalContent={(
                <>
                  {tabs.filter(tab => tab.kind === 'cluster').map(tab => (
                    <div key={`terminal-${tab.sessionId}`} className={tab.sessionId === activeClusterTab?.sessionId ? 'h-full min-w-0 flex flex-col' : 'hidden'}>
                      <TabTerminal
                        tab={tab}
                        isActive={workspaceView === 'cluster' && !clusterJobsOpen && tab.sessionId === activeClusterTab?.sessionId}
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
                <JobsPanel key={activeClusterTab?.sessionId}
                  embedded
                  isOpen={workspaceView === 'cluster' && clusterJobsOpen}
                  onClose={() => setClusterJobsOpen(false)}
                  sessionId={activeClusterTab?.sessionId ?? null}
                />
              )}
            />
          </div>

          {/* 数据资源页：公共生信数据库 API 目录与 AskWheat/MCP 工作台。
              始终挂载（hidden 保活），卡片展开/搜索结果不随视图切换丢失。 */}
          <div className={workspaceView === 'webapis' ? 'h-full' : 'hidden'}>
            <WebApisPanel
              onAskAi={askAi}
              onOpenWebPanel={(url, title) => openWebPanel({ url, title })}
            />
          </div>

        </main>
      <LabPanels
        visible={workspaceView === 'chat'}
        sessionId={activeClusterTab?.sessionId}
        computeLabel={activeComputeLabel}
        storageEndpoints={endpoints}
        clusterJobsBySession={allClusterJobs.bySessionId}
        onOpenClusterJobs={openClusterJobsBySession}
        onSelectRunningTask={handleSelectRunningTask}
        onUseSkill={conversationTab && chatCallbacks ? reference => {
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

      {/* ── File Transfer Workspace (overlay)：常驻挂载，关闭只是隐藏 ──
          关闭后传输在后台继续，面板路径/队列/编辑会话全部保留；左右面板各自可切换端点 ── */}
      {!publicWeb && <Suspense fallback={fileTransferOpen ? <div className="fixed inset-0 z-30 bg-scholar-950/80 flex items-center justify-center text-scholar-400 text-sm">加载中…</div> : null}>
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
            onClick={() => setAddingCluster(false)}
          >
            {/* 内容超高时可滚动，否则下方的账号下拉/输入框够不到 */}
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.18 }}
              className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-lg"
              onClick={e => e.stopPropagation()}
            >
              <LoginForm
                onLogin={handleAddCluster}
                isLoggingIn={isLoggingIn}
                loginError={loginError}
                embedded
                storageOnly={addingCluster === 'storage'}
                onCancel={() => setAddingCluster(false)}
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
