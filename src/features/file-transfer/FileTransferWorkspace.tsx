import { useWorkflowLocale } from '../../i18n';
import { useReducer, useEffect, useCallback, useRef, useState, useMemo } from 'react';
import { v4 as uuidv4 } from 'uuid';
import type { Socket } from 'socket.io-client';
import { reduceFileTransfer, initialFileTransferState } from './controller';
import type { ConflictPolicy, ConnectionState, TransferTask, FileEntry, PickPathKind } from '@/shared/fileTransfer';
import type { FileSide } from '@/shared/fileTransfer';
import type { RemoteEditEvent, RemoteEditSession } from '@/shared/remoteEdit';
import { makeTemporaryTransferName } from '@/shared/fileTransfer';
import FileTransferDrawer from './FileTransferDrawer';
import HostManager from './HostManager';
import LocalFilePane from './LocalFilePane';
import RemoteFilePane from './RemoteFilePane';
import ConflictDialog from './ConflictDialog';
import TransferQueue from './TransferQueue';
import SearchPanel from './SearchPanel';
import SyncPlannerDialog from './SyncPlannerDialog';
import FilePreview from './FilePreview';
import PickConfirmBar from './PickConfirmBar';
import { createDroppedTransfer, planClipboardMoves } from './FilePane';
import { enqueueTransfer, enqueueTransfersBatch, pauseTransfer, resumeTransfer, cancelTransfer, retryTransfer, removeTransfer, listTransfers, clearCompletedTransfers, copyRemote, renameRemote, mkdirRemote, statRemote, statRemoteBatch, walkRemote, preflightRemoteCopy } from './api';
import { expandForUpload, expandForDownload, expandForRemoteCopy } from './folderTransfer';
import {
  canOpenCachedEditSession,
  createEditDownloadTask,
  createEditUploadTask,
} from './editSessionController';
import { resolveTransferProfileId } from './sessionIdentity';
import { endpointPathOrDefault, rememberEndpointPath, rememberResolvedEndpointPath } from './endpointPathMemory';
import { LOCAL_DRIVES_ROOT, isLocalDrivesRoot } from './localDrives';
import { toDisplayError } from '../../utils/displayError';
import { ArrowLeft, ArrowLeftRight, ArrowRight, GitCompareArrows, GripVertical, HardDrive, Loader2, RefreshCw, Search, Server, WifiOff } from 'lucide-react';

/** 传输面板端点：本地 或 某个已连接集群 */
export interface EndpointOption {
  id: string; // 'local' 或 sessionId
  label: string; // 显示名，如 本地 / user@login.example.edu
  home?: string; // 集群端点的家目录（本地端点无）
  identity?: string; // 重连后定位同一主机与账号
  /** 集群端点的实时连接状态（本地端点恒为 connected） */
  connectionState?: 'connected' | 'reconnecting' | 'disconnected';
}

/** 服务端批量入队单次上限（与 /api/transfers/batch 一致） */
const TRANSFER_BATCH_SIZE = 500;

/** 文件夹展开后的批量入队：按服务端单次上限分片，一次请求代替逐条 POST */
async function enqueueInBatches(
  sessionId: string,
  inputs: Parameters<typeof enqueueTransfersBatch>[1],
  onQueued: (tasks: TransferTask[]) => void,
): Promise<void> {
  let failed = 0;
  let firstFailure = '';
  for (let i = 0; i < inputs.length; i += TRANSFER_BATCH_SIZE) {
    onQueued(await enqueueTransfersBatch(sessionId, inputs.slice(i, i + TRANSFER_BATCH_SIZE), failures => {
      failed += failures.length;
      if (!firstFailure) firstFailure = failures[0].message;
    }));
  }
  if (failed > 0) throw new Error(`${failed} 项未能加入队列：${firstFailure}`);
}

interface FileTransferWorkspaceProps {
  sessionId: string | null;
  connectionState: ConnectionState;
  profileId?: string;
  username?: string;
  socket?: Socket | null;
  onClose: () => void;
  onToggleMaximize: () => void;
  /** 多集群标签：本实例是否为当前可见的工作区（不可见时保持挂载，传输不中断） */
  visible?: boolean;
  /** 可选端点列表（本地 + 各已连接集群）；左右面板各自可切换，实现集群↔集群互传 */
  endpoints?: EndpointOption[];
  /** "选择路径"模式：只显示远程窗格 + 底部确认栏（流程面板选输入文件/目录用） */
  pickFolder?: {
    onPick: (path: string) => void;
    onCancel: () => void;
    /** 可选条目类型：只选文件 / 只选目录 / 均可（默认 any，维持旧行为） */
    kind?: PickPathKind;
  };
  /** 从流程运行记录等入口直接定位到指定集群目录。 */
  openLocation?: {
    sessionId: string;
    path: string;
    requestId: number;
  };
  /** 向主导航报告后台传输活动/失败数量。 */
  onTransferIndicatorsChange?: (indicators: { active: number; failed: number }) => void;
  onConnectStorage?: () => void;
  /** 手动恢复已断开的集群连接 */
  onReconnectEndpoint?: (endpointId: string) => void;
}

export default function FileTransferWorkspace({
  sessionId,
  connectionState,
  profileId,
  username = '',
  socket,
  onClose,
  onToggleMaximize,
  visible = true,
  endpoints: endpointsProp,
  pickFolder,
  openLocation,
  onTransferIndicatorsChange,
  onConnectStorage,
  onReconnectEndpoint,
}: FileTransferWorkspaceProps) {
  const english = useWorkflowLocale() === 'en-US';
  const [state, dispatch] = useReducer(
    reduceFileTransfer,
    initialFileTransferState,
  );

  // Additional UI state
  const [searchOpen, setSearchOpen] = useState(false);
  const [transferNotice, setTransferNotice] = useState('');
  const removedTransfers = useRef(new Set<string>());
  const [syncOpen, setSyncOpen] = useState(false);
  const [paneRefreshToken, setPaneRefreshToken] = useState(0);
  const [transferError, setTransferError] = useState('');
  const [previewTarget, setPreviewTarget] = useState<{
    file: FileEntry;
    source: FileSide;
    endpoint?: string;
  } | null>(null);
  const [editSessions, setEditSessions] = useState<RemoteEditSession[]>([]);
  const editSessionsRef = useRef(new Map<string, RemoteEditSession>());
  const editTransferLinksRef = useRef(new Map<string, {
    editSessionId: string;
    phase: 'download' | 'upload';
    fingerprint?: string;
  }>());
  const handledEditTransfersRef = useRef(new Set<string>());
  const uploadingEditSessionsRef = useRef(new Set<string>());
  const editSessionFilesRef = useRef(new Map<string, FileEntry>());
  const terminalTransfersRef = useRef(new Set<string>());
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const conflictResolverRef = useRef<((resolution: { policy: ConflictPolicy; applyToAll: boolean } | null) => void) | null>(null);
  const prevEndpointStatesRef = useRef<Map<string, string>>(new Map());
  // 每个端点有自己的最后访问路径。面板左/右只是显示槽位，不应把
  // A 集群的路径当成 B 集群的状态，也不应在切回 A 时丢失。
  const endpointPathsRef = useRef(new Map<string, string>());
  const endpointForPaneRef = useRef({ left: 'local', right: sessionId ?? 'local' });

  // 卸载时清理待确认的冲突 Promise 与刷新计时器，避免悬空挂起
  useEffect(() => {
    return () => {
      if (conflictResolverRef.current) {
        const resolve = conflictResolverRef.current;
        conflictResolverRef.current = null;
        resolve(null);
      }
      if (refreshTimerRef.current !== null) {
        clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
    };
  }, []);

  // Open drawer on mount
  useEffect(() => {
    dispatch({ type: 'drawer/open' });
  }, []);

  // Sync connection state from parent
  useEffect(() => {
    dispatch({ type: 'connection/state', connectionState });
  }, [connectionState]);

  // Connect if a profile id or an already authenticated SSH session is provided
  useEffect(() => {
    const activeProfileId = resolveTransferProfileId({
      activeProfileId: '',
      profileId,
      sessionId,
    });
    if (activeProfileId && sessionId) {
      dispatch({
        type: 'profile/connected',
        profileId: activeProfileId,
        sessionId,
      });
    }
  }, [profileId, sessionId]);

  // Subscribe to Socket.IO transfer updates
  useEffect(() => {
    if (!socket) return;
    const onTransferUpdated = (task: TransferTask) => {
      if (!task || removedTransfers.current.has(task.id)) return;
      dispatch({ type: 'transfer/upsert', task });
    };
    const onTransferSummary = (_summary: { total: number }) => {
      // Summary received — transfers are being tracked server-side
    };
    const onTransferRemoved = (payload: { id?: string }) => {
      if (payload?.id) {
        removedTransfers.current.add(payload.id);
        dispatch({ type: 'transfer/removed', id: payload.id });
      }
    };
    socket.on('transfer:updated', onTransferUpdated);
    socket.on('transfer:summary', onTransferSummary);
    socket.on('transfer:removed', onTransferRemoved);
    return () => {
      socket.off('transfer:updated', onTransferUpdated);
      socket.off('transfer:summary', onTransferSummary);
      socket.off('transfer:removed', onTransferRemoved);
    };
  }, [socket]);

  // 无论完成状态来自 WebSocket、批量入队响应还是轮询快照，都统一刷新对应窗格目录
  useEffect(() => {
    let newlyCompleted = false;
    for (const task of Object.values(state.transfers)) {
      if (task.state === 'completed' && !terminalTransfersRef.current.has(task.id)) {
        terminalTransfersRef.current.add(task.id);
        newlyCompleted = true;
      }
    }
    if (newlyCompleted) {
      if (refreshTimerRef.current !== null) clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = setTimeout(() => {
        refreshTimerRef.current = null;
        setPaneRefreshToken(token => token + 1);
      }, 250);
    }
  }, [state.transfers]);

  const handleClose = useCallback(() => {
    // 只通知外层隐藏（visible=false），不 dispatch drawer/close：
    // 工作区常驻挂载，关闭后传输在后台继续，面板路径/队列/编辑会话全部保留
    onClose();
  }, [onClose]);

  const handleToggleMaximize = useCallback(() => {
    dispatch({ type: 'drawer/toggleMaximize' });
    onToggleMaximize();
  }, [onToggleMaximize]);

  const handleConnect = useCallback(
    (id: string) => {
      if (sessionId) {
        dispatch({
          type: 'profile/connected',
          profileId: id,
          sessionId,
        });
      }
    },
    [sessionId],
  );

  const handleLocalNavigate = useCallback(
    (path: string, entries: any[], loading?: boolean, error?: string) => {
      rememberResolvedEndpointPath(
        endpointPathsRef.current,
        endpointForPaneRef.current.left,
        path,
        loading,
        error,
      );
      dispatch({
        type: 'pane/navigate',
        side: 'local',
        path,
        entries,
        loading,
        error,
      });
    },
    [],
  );

  const handleRemoteNavigate = useCallback(
    (path: string, entries: any[], loading?: boolean, error?: string) => {
      rememberResolvedEndpointPath(
        endpointPathsRef.current,
        endpointForPaneRef.current.right,
        path,
        loading,
        error,
      );
      dispatch({
        type: 'pane/navigate',
        side: 'remote',
        path,
        entries,
        loading,
        error,
      });
    },
    [],
  );

  const handleLocalSelect = useCallback((paths: string[]) => {
    dispatch({ type: 'pane/select', side: 'local', paths });
  }, []);

  const handleRemoteSelect = useCallback((paths: string[]) => {
    dispatch({ type: 'pane/select', side: 'remote', paths });
  }, []);

  const handleLocalDeselectAll = useCallback(() => {
    dispatch({ type: 'pane/deselectAll', side: 'local' });
  }, []);

  const handleRemoteDeselectAll = useCallback(() => {
    dispatch({ type: 'pane/deselectAll', side: 'remote' });
  }, []);

  // ─── 面板端点（本地 / 各集群）：左右两侧各自可切换，支持集群↔集群互传 ───
  const endpoints = useMemo<EndpointOption[]>(() => {
    if (endpointsProp && endpointsProp.length > 0) return endpointsProp;
    const list: EndpointOption[] = [{ id: 'local', label: '本地' }];
    if (sessionId) list.push({ id: sessionId, label: username || '计算资源' });
    return list;
  }, [endpointsProp, sessionId, username]);

  const [queueReload, setQueueReload] = useState(0);
  const endpointsRef = useRef(endpoints);
  endpointsRef.current = endpoints;

  // 当某个集群端点从断开/重连恢复为已连接时，自动刷新远端目录与传输队列
  useEffect(() => {
    let recovered = false;
    const prev = prevEndpointStatesRef.current;
    const next = new Map<string, string>();
    for (const ep of endpoints) {
      if (ep.id === 'local') continue;
      const currentState = ep.connectionState ?? 'connected';
      next.set(ep.id, currentState);
      const previousState = prev.get(ep.id);
      if (previousState && previousState !== 'connected' && currentState === 'connected') {
        recovered = true;
      }
    }
    prevEndpointStatesRef.current = next;
    if (recovered) {
      setPaneRefreshToken(token => token + 1);
      setQueueReload(count => count + 1);
    }
  }, [endpoints]);

  useEffect(() => {
    const sessions = endpoints.filter(endpoint => endpoint.id !== 'local');
    if (sessions.length === 0 || pickFolder) return;
    let disposed = false;
    let request = 0;
    const loadQueue = async (manual: boolean) => {
      const currentRequest = ++request;
      const snapshots = await Promise.allSettled(sessions.map(endpoint => listTransfers(endpoint.id)));
      if (disposed || request !== currentRequest) return;
      const tasks = snapshots.flatMap(snapshot => snapshot.status === 'fulfilled' && Array.isArray(snapshot.value)
        ? snapshot.value.filter(task => !removedTransfers.current.has(task.id)) : []);
      dispatch({ type: 'transfer/snapshot', tasks });
      if (manual && snapshots.some(snapshot => snapshot.status === 'rejected')) {
        setTransferError('部分集群的传输队列加载失败，请检查连接后重试。');
      }
    };
    const reconnect = () => void loadQueue(false);
    void loadQueue(queueReload > 0);
    socket?.on('connect', reconnect);
    return () => {
      disposed = true;
      socket?.off('connect', reconnect);
    };
  }, [endpoints, pickFolder, queueReload, socket]);

  // 活跃传输保底轮询：只要队列中存在 queued/running/retrying 任务，定期对账服务端实时进度与终态；
  // 面板可见或 Socket 未连接时每 1.5s 对账，面板隐藏且 Socket 已连接时降至 5s（实时进度由 Socket 推送），窗口后台隐藏时跳过。
  const hasActiveTransfers = state.summary.active > 0;
  useEffect(() => {
    if (!hasActiveTransfers || pickFolder) return;
    let disposed = false;
    let inFlight = false;
    const syncOnce = async () => {
      if (disposed || inFlight) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      const sessions = endpointsRef.current.filter(ep => ep.id !== 'local');
      if (sessions.length === 0) return;
      inFlight = true;
      try {
        const snapshots = await Promise.allSettled(sessions.map(ep => listTransfers(ep.id)));
        if (disposed) return;
        const tasks = snapshots.flatMap(snapshot => snapshot.status === 'fulfilled' && Array.isArray(snapshot.value)
          ? snapshot.value.filter(task => !removedTransfers.current.has(task.id)) : []);
        if (tasks.length > 0) {
          dispatch({ type: 'transfer/snapshot', tasks });
        }
      } finally {
        inFlight = false;
      }
    };
    const intervalMs = (!visible && socket?.connected) ? 5000 : 1500;
    const timer = setInterval(() => { void syncOnce(); }, intervalMs);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [hasActiveTransfers, pickFolder, visible, socket]);

  // Xftp 分离式双窗格标签分配：默认左侧仅放「本地」，右侧仅放已连接「集群」；
  // 左右绝不重复出现同一标签，可同侧拖动排序，也可跨侧拖拽到另一边自由切换/互传。
  const [leftTabIds, setLeftTabIds] = useState<string[]>(() =>
    endpoints.some(e => e.id === 'local') ? ['local'] : (endpoints[0] ? [endpoints[0].id] : []),
  );
  const [rightTabIds, setRightTabIds] = useState<string[]>(() =>
    endpoints.filter(e => e.id !== 'local').map(e => e.id),
  );
  const [leftEndpoint, setLeftEndpoint] = useState<string>(() =>
    endpoints.some(e => e.id === 'local') ? 'local' : (endpoints[0]?.id ?? ''),
  );
  const [rightEndpoint, setRightEndpoint] = useState<string>(() => {
    const clusters = endpoints.filter(e => e.id !== 'local');
    if (sessionId && clusters.some(e => e.id === sessionId)) return sessionId;
    return clusters[0]?.id ?? '';
  });
  const [draggingTab, setDraggingTab] = useState<{ side: 'left' | 'right'; endpointId: string } | null>(null);
  endpointForPaneRef.current = { left: leftEndpoint, right: rightEndpoint };
  const [fileClipboard, setFileClipboard] = useState<{
    endpoint: string;
    paths: string[];
    /** copy=复制粘贴；cut=剪切粘贴（同端点粘贴时执行移动并清空剪贴板） */
    mode: 'copy' | 'cut';
  } | null>(null);

  // 当有新集群连接或旧集群断开时，保持左右标签互斥不重复：新集群默认加入右侧，本地默认留在左侧
  useEffect(() => {
    const validIds = new Set(endpoints.map(e => e.id));
    setLeftTabIds(prevLeft => {
      const cleanedLeft = prevLeft.filter(id => validIds.has(id));
      // 若之前左侧为空但存在 local 且未被右侧占用，放到左侧
      setRightTabIds(prevRight => {
        const cleanedRight = prevRight.filter(id => validIds.has(id) && !cleanedLeft.includes(id));
        const assigned = new Set([...cleanedLeft, ...cleanedRight]);
        const nextRight = [...cleanedRight];
        for (const ep of endpoints) {
          if (assigned.has(ep.id)) continue;
          if (ep.id === 'local') {
            cleanedLeft.unshift('local');
          } else {
            nextRight.push(ep.id);
          }
          assigned.add(ep.id);
        }
        return nextRight;
      });
      // 确保本地端点（若未在右侧）一定被分配到左侧
      if (validIds.has('local') && !cleanedLeft.includes('local')) {
        // 只有在右侧也没持有 local 时才补到左侧（通过下方独立校验保障）
      }
      return cleanedLeft;
    });
  }, [endpoints]);

  // 独立保持 leftTabIds / rightTabIds 严格互斥且覆盖全部 endpoints
  const reconciledTabs = useMemo(() => {
    const validIds = endpoints.map(e => e.id);
    const validSet = new Set(validIds);
    const left = leftTabIds.filter(id => validSet.has(id));
    const leftSet = new Set(left);
    const right = rightTabIds.filter(id => validSet.has(id) && !leftSet.has(id));
    const assigned = new Set([...left, ...right]);
    for (const ep of endpoints) {
      if (assigned.has(ep.id)) continue;
      if (ep.id === 'local') left.unshift(ep.id);
      else right.push(ep.id);
      assigned.add(ep.id);
    }
    const byId = new Map(endpoints.map(e => [e.id, e]));
    return {
      leftIds: left,
      rightIds: right,
      leftTabs: left.map(id => byId.get(id)!).filter(Boolean),
      rightTabs: right.map(id => byId.get(id)!).filter(Boolean),
    };
  }, [endpoints, leftTabIds, rightTabIds]);

  const leftTabs = reconciledTabs.leftTabs;
  const rightTabs = reconciledTabs.rightTabs;

  // 保证左右活动端点始终指向该侧真实拥有的标签
  useEffect(() => {
    if (reconciledTabs.leftIds.length === 0) {
      if (leftEndpoint !== '') setLeftEndpoint('');
    } else if (!reconciledTabs.leftIds.includes(leftEndpoint)) {
      setLeftEndpoint(reconciledTabs.leftIds[0]);
    }
  }, [reconciledTabs.leftIds, leftEndpoint]);

  useEffect(() => {
    if (reconciledTabs.rightIds.length === 0) {
      if (rightEndpoint !== '') setRightEndpoint('');
    } else if (!reconciledTabs.rightIds.includes(rightEndpoint)) {
      const preferred = sessionId && reconciledTabs.rightIds.includes(sessionId)
        ? sessionId
        : reconciledTabs.rightIds[0];
      setRightEndpoint(preferred);
    }
  }, [reconciledTabs.rightIds, rightEndpoint, sessionId]);

  const selectLeftEndpoint = useCallback((nextId: string) => {
    if (nextId !== leftEndpoint) setLeftEndpoint(nextId);
  }, [leftEndpoint]);

  const selectRightEndpoint = useCallback((nextId: string) => {
    if (nextId !== rightEndpoint) setRightEndpoint(nextId);
  }, [rightEndpoint]);

  const swapLeftRightPanes = useCallback(() => {
    const nextLeftIds = [...reconciledTabs.rightIds];
    const nextRightIds = [...reconciledTabs.leftIds];
    const prevLeft = leftEndpoint;
    const prevRight = rightEndpoint;
    setLeftTabIds(nextLeftIds);
    setRightTabIds(nextRightIds);
    setLeftEndpoint(prevRight);
    setRightEndpoint(prevLeft);
  }, [reconciledTabs.leftIds, reconciledTabs.rightIds, leftEndpoint, rightEndpoint]);

  const handleTabDrop = useCallback((
    targetSide: 'left' | 'right',
    targetEndpointId?: string,
    payloadOverride?: { side: 'left' | 'right'; endpointId: string },
  ) => {
    const drag = payloadOverride || draggingTab;
    setDraggingTab(null);
    if (!drag) return;

    const curLeft = [...reconciledTabs.leftIds];
    const curRight = [...reconciledTabs.rightIds];

    if (drag.side === targetSide) {
      // 同侧拖动：调整该侧标签顺序
      if (!targetEndpointId || targetEndpointId === drag.endpointId) return;
      const list = targetSide === 'left' ? curLeft : curRight;
      const fromIdx = list.indexOf(drag.endpointId);
      const toIdx = list.indexOf(targetEndpointId);
      if (fromIdx < 0 || toIdx < 0) return;
      const [moved] = list.splice(fromIdx, 1);
      list.splice(toIdx, 0, moved);
      if (targetSide === 'left') setLeftTabIds(list);
      else setRightTabIds(list);
      return;
    }

    // 跨侧拖动（真 Xftp 行为）：把标签从源侧移入目标侧；
    // 若源侧只剩这 1 个标签且目标侧有标签，自动把目标侧当前激活标签换给源侧，保证双窗格均可用。
    const sourceList = drag.side === 'left' ? curLeft : curRight;
    const targetList = targetSide === 'left' ? curLeft : curRight;
    const srcIdx = sourceList.indexOf(drag.endpointId);
    if (srcIdx < 0) return;

    sourceList.splice(srcIdx, 1);

    if (sourceList.length === 0 && targetList.length >= 1) {
      const swapCandidate = targetSide === 'left' ? leftEndpoint : rightEndpoint;
      const swapIdx = targetList.indexOf(swapCandidate);
      const movedBack = swapIdx >= 0 ? targetList.splice(swapIdx, 1)[0] : targetList.shift()!;
      if (movedBack) {
        sourceList.push(movedBack);
        if (drag.side === 'left') setLeftEndpoint(movedBack);
        else setRightEndpoint(movedBack);
      }
    } else if (sourceList.length > 0) {
      if (drag.side === 'left' && leftEndpoint === drag.endpointId) setLeftEndpoint(sourceList[0]);
      if (drag.side === 'right' && rightEndpoint === drag.endpointId) setRightEndpoint(sourceList[0]);
    }

    const insertIdx = targetEndpointId ? targetList.indexOf(targetEndpointId) : -1;
    if (insertIdx >= 0) targetList.splice(insertIdx, 0, drag.endpointId);
    else targetList.push(drag.endpointId);

    setLeftTabIds(curLeft);
    setRightTabIds(curRight);
    if (targetSide === 'left') setLeftEndpoint(drag.endpointId);
    else setRightEndpoint(drag.endpointId);
  }, [draggingTab, reconciledTabs.leftIds, reconciledTabs.rightIds, leftEndpoint, rightEndpoint]);

  // 自动淡出状态提示（固定在顶栏内，不抖动边框）
  useEffect(() => {
    if (!transferNotice) return;
    const timer = setTimeout(() => setTransferNotice(''), 3500);
    return () => clearTimeout(timer);
  }, [transferNotice]);

  // 已同步的远程编辑会话短暂展示 3.5s 后自动清理，不再残留无用提示横幅
  const syncedEditTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  useEffect(() => {
    const timers = syncedEditTimersRef.current;
    const desktop = window.traceDesktop;
    if (!desktop?.remoteEdits) return;
    for (const s of editSessions) {
      if (s.state === 'synced' && !s.dirty && !timers.has(s.id)) {
        const timer = setTimeout(() => {
          timers.delete(s.id);
          void desktop.remoteEdits.discard(s.id).catch(() => {});
          editSessionsRef.current.delete(s.id);
          setEditSessions(prev => prev.filter(item => item.id !== s.id));
        }, 3500);
        timers.set(s.id, timer);
      }
    }
  }, [editSessions]);

  useEffect(() => {
    const timers = syncedEditTimersRef.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const endpointHome = (id: string): string =>
    endpoints.find(e => e.id === id)?.home || '/home';

  const lastAppliedOpenRequestRef = useRef<number | null>(null);
  const prevEndpointsRef = useRef({ left: leftEndpoint, right: rightEndpoint });

  useEffect(() => {
    if (!openLocation?.path || !openLocation.requestId) return;
    if (lastAppliedOpenRequestRef.current === openLocation.requestId) return;
    if (!endpoints.some(endpoint => endpoint.id === openLocation.sessionId)) return;

    lastAppliedOpenRequestRef.current = openLocation.requestId;
    let targetPath = openLocation.path.trim();
    if (openLocation.sessionId !== 'local') {
      const home = endpointHome(openLocation.sessionId).replace(/\/+$/, '');
      targetPath = targetPath.replace(/\\/g, '/');
      if (targetPath === '~') targetPath = home;
      else if (targetPath.startsWith('~/')) targetPath = `${home}/${targetPath.slice(2)}`;
      if (targetPath.length > 1) targetPath = targetPath.replace(/\/+$/, '');
    } else if (targetPath.length > 3 && !/^[A-Za-z]:\\$/.test(targetPath)) {
      targetPath = targetPath.replace(/[\\/]+$/, '');
    }

    const onLeft = reconciledTabs.leftIds.includes(openLocation.sessionId);
    if (onLeft) {
      // 切换前先保护原端点路径，再立即推进 prevEndpointsRef，避免切换 effect 把目标路径覆写回旧记忆
      if (prevEndpointsRef.current.left && prevEndpointsRef.current.left !== openLocation.sessionId) {
        rememberEndpointPath(endpointPathsRef.current, prevEndpointsRef.current.left, state.local.path);
      }
      rememberEndpointPath(endpointPathsRef.current, openLocation.sessionId, targetPath);
      prevEndpointsRef.current = { ...prevEndpointsRef.current, left: openLocation.sessionId };
      setLeftEndpoint(openLocation.sessionId);
      dispatch({ type: 'pane/deselectAll', side: 'local' });
      dispatch({
        type: 'pane/navigate',
        side: 'local',
        path: targetPath,
        entries: [],
        loading: true,
      });
      setPaneRefreshToken(token => token + 1);
      return;
    }

    if (prevEndpointsRef.current.right && prevEndpointsRef.current.right !== openLocation.sessionId) {
      rememberEndpointPath(endpointPathsRef.current, prevEndpointsRef.current.right, state.remote.path);
    }
    rememberEndpointPath(endpointPathsRef.current, openLocation.sessionId, targetPath);
    prevEndpointsRef.current = { ...prevEndpointsRef.current, right: openLocation.sessionId };
    setRightEndpoint(openLocation.sessionId);
    dispatch({ type: 'pane/deselectAll', side: 'remote' });
    dispatch({
      type: 'pane/navigate',
      side: 'remote',
      path: targetPath,
      entries: [],
      loading: true,
    });
    setPaneRefreshToken(token => token + 1);
  }, [
    openLocation?.requestId,
    openLocation?.sessionId,
    openLocation?.path,
    endpoints,
    reconciledTabs.leftIds,
    reconciledTabs.rightIds,
  ]); // eslint-disable-line react-hooks/exhaustive-deps -- requestId 去重确保每次定位只触发一次且不丢首次挂载

  const askConflictPolicy = useCallback((request: {
    sourcePath: string;
    targetPath: string;
    sourceSize?: number;
    existingSize: number;
    existingModifiedAt: number;
    existingKind?: 'file' | 'directory' | 'symlink';
    totalConflicts: number;
    conflictIndex: number;
  }): Promise<{ policy: ConflictPolicy; applyToAll: boolean } | null> => {
    // 清理可能残留的旧 resolver，防止多次触发导致前一个 Promise 永久悬空
    if (conflictResolverRef.current) {
      const prev = conflictResolverRef.current;
      conflictResolverRef.current = null;
      prev(null);
    }
    return new Promise(resolve => {
      conflictResolverRef.current = resolve;
      dispatch({
        type: 'conflict/open',
        request: {
          taskId: `preflight-${Date.now()}-${request.conflictIndex}`,
          ...request,
        },
      });
    });
  }, []);

  const normalizeTargetKey = (dstEndpoint: string, targetPath: string): string => {
    const normalized = targetPath.replace(/[\\/]+/g, '/').replace(/\/$/, '');
    return dstEndpoint === 'local' ? normalized.toLowerCase() : normalized;
  };

  /** 批量探测目标端已存在的同名文件/目录，用于传输前非阻塞冲突确认 */
  const detectExistingTargets = useCallback(async (
    dstEndpoint: string,
    targetPaths: string[],
  ): Promise<Map<string, FileEntry>> => {
    const map = new Map<string, FileEntry>();
    const unique = [...new Set(targetPaths.filter(Boolean))];
    if (unique.length === 0) return map;

    if (dstEndpoint === 'local') {
      const desktop = window.traceDesktop;
      if (!desktop?.localFiles?.stat) return map;
      const concurrency = 16;
      let cursor = 0;
      const worker = async () => {
        while (cursor < unique.length) {
          const p = unique[cursor++];
          try {
            const entry = await desktop.localFiles.stat(p);
            if (entry) map.set(normalizeTargetKey('local', p), entry);
          } catch {
            // 不存在则忽略
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, unique.length) }, () => worker()));
      return map;
    }

    if (typeof statRemoteBatch !== 'function') return map;
    for (let i = 0; i < unique.length; i += TRANSFER_BATCH_SIZE) {
      try {
        const res = await statRemoteBatch(dstEndpoint, unique.slice(i, i + TRANSFER_BATCH_SIZE));
        for (const entry of res?.existing ?? []) {
          map.set(normalizeTargetKey(dstEndpoint, entry.path), entry);
        }
      } catch {
        // 批量探测失败不阻断传输（后端引擎仍有兜底冲突处理与目录同名保护）
      }
    }
    return map;
  }, []);

  // 统一的跨端点传输：src/dst 各自可以是 local 或任一集群
  const transferBetween = useCallback(
    async (srcEndpoint: string, sourcePaths: string[], dstEndpoint: string, targetPath: string, protectExisting = false) => {
      if (!srcEndpoint || !dstEndpoint || srcEndpoint === dstEndpoint || sourcePaths.length === 0) return;
      if (!targetPath || (dstEndpoint === 'local' && isLocalDrivesRoot(targetPath))) {
        setTransferError('请先在目标窗格打开接收文件的目录。');
        return;
      }
      const desktop = window.traceDesktop;
      const profileFor = (sid: string) => resolveTransferProfileId({
        profileId: sid === sessionId ? profileId : undefined,
        sessionId: sid,
      });
      let queued = 0;
      let skippedCount = 0;
      const onQueued = (tasks: TransferTask[]) => {
        queued += tasks.length;
        for (const task of tasks) {
          if (!removedTransfers.current.has(task.id)) dispatch({ type: 'transfer/upsert', task });
        }
      };
      const validateSource = (entry: FileEntry) => {
        if (protectExisting && entry.kind !== 'file') throw new Error(`源文件已变化：${entry.name}`);
        return entry;
      };
      const dedupeByDest = <T,>(items: T[], destOf: (item: T) => string): T[] => {
        const seen = new Map<string, T>();
        for (const item of items) {
          seen.set(normalizeTargetKey(dstEndpoint, destOf(item)), item);
        }
        return [...seen.values()];
      };
      const resolveItemConflicts = async <T extends { totalBytes: number }>(
        items: T[],
        sourceOf: (item: T) => string,
        destOf: (item: T) => string,
      ): Promise<Array<{ item: T; policy: ConflictPolicy }> | null> => {
        if (protectExisting || items.length === 0) {
          return items.map(item => ({ item, policy: 'overwrite' as ConflictPolicy }));
        }
        const existingMap = await detectExistingTargets(dstEndpoint, items.map(destOf));
        if (existingMap.size === 0) {
          return items.map(item => ({ item, policy: 'overwrite' as ConflictPolicy }));
        }

        const conflicting = items.filter(item => existingMap.has(normalizeTargetKey(dstEndpoint, destOf(item))));
        if (conflicting.length === 0) {
          return items.map(item => ({ item, policy: 'overwrite' as ConflictPolicy }));
        }

        const chosenPolicies = new Map<string, ConflictPolicy>();
        let batchPolicy: ConflictPolicy | null = null;
        let conflictIndex = 0;

        for (const item of conflicting) {
          conflictIndex += 1;
          const dest = destOf(item);
          const key = normalizeTargetKey(dstEndpoint, dest);
          const existing = existingMap.get(key)!;
          const isDir = existing.kind === 'directory';

          if (batchPolicy && !(isDir && (batchPolicy === 'overwrite' || batchPolicy === 'resume'))) {
            chosenPolicies.set(key, batchPolicy);
            continue;
          }

          const decision = await askConflictPolicy({
            sourcePath: sourceOf(item),
            targetPath: dest,
            sourceSize: item.totalBytes,
            existingSize: existing.size ?? 0,
            existingModifiedAt: existing.modifiedAt ?? 0,
            existingKind: existing.kind,
            totalConflicts: conflicting.length,
            conflictIndex,
          });
          if (!decision) {
            return null; // 用户取消本次传输
          }
          chosenPolicies.set(key, decision.policy);
          if (decision.applyToAll) {
            batchPolicy = decision.policy;
          }
        }

        const resolved: Array<{ item: T; policy: ConflictPolicy }> = [];
        for (const item of items) {
          const key = normalizeTargetKey(dstEndpoint, destOf(item));
          const policy = chosenPolicies.get(key) ?? 'overwrite';
          if (policy === 'skip') {
            skippedCount += 1;
            continue;
          }
          resolved.push({ item, policy });
        }
        return resolved;
      };
      const ensureRemoteDirs = async (targetSessionId: string, dirs: string[]) => {
        for (const dir of dirs) {
          try {
            await mkdirRemote(targetSessionId, dir);
          } catch (mkdirErr) {
            // 如果目标已是目录则忽略；若被同名普通文件占据则立刻报错，避免后续所有子文件失败/卡死
            try {
              const existing = (await statRemote(targetSessionId, dir))?.entry;
              if (existing && existing.kind !== 'directory') {
                throw new Error(`目标路径已存在同名文件，无法创建目录：${dir}`);
              }
            } catch (statErr) {
              if (statErr instanceof Error && statErr.message.includes('无法创建目录')) throw statErr;
              // stat 本身查不到时忽略（可能是 mkdir 权限问题，由后续入队给出具体错误）
              void mkdirErr;
            }
          }
        }
      };
      const ensureLocalDirs = async (dirs: string[]) => {
        if (!desktop) return;
        for (const dir of dirs) {
          try {
            await desktop.localFiles.mkdir(dir);
          } catch (mkdirErr) {
            try {
              const existing = await desktop.localFiles.stat(dir);
              if (existing && existing.kind !== 'directory') {
                throw new Error(`本地目标路径已存在同名文件，无法创建目录：${dir}`);
              }
            } catch (statErr) {
              if (statErr instanceof Error && statErr.message.includes('无法创建目录')) throw statErr;
              void mkdirErr;
            }
          }
        }
      };
      const reconcileSessionSoon = (ownerSessionId: string) => {
        void listTransfers(ownerSessionId).then(tasks => {
          const filtered = Array.isArray(tasks) ? tasks.filter(t => !removedTransfers.current.has(t.id)) : [];
          if (filtered.length > 0) dispatch({ type: 'transfer/snapshot', tasks: filtered });
        }).catch(() => {});
      };

      try {
        setTransferError('');
        setTransferNotice('');
        if (srcEndpoint === 'local') {
          if (!desktop) return;
          // 上传：本地 → dstEndpoint 集群
          const expansion = await expandForUpload(sourcePaths, targetPath, {
            statLocal: async p => validateSource(await desktop.localFiles.stat(p)),
            walkLocal: p => desktop.localFiles.walk(p),
          });
          if (expansion.truncated) setTransferError('文件夹条目超过 5000 项上限，本次仅传输了前 5000 项，其余未传——请拆分成多个子文件夹分批传输');
          await ensureRemoteDirs(dstEndpoint, expansion.targetDirs);
          const uniqueFiles = dedupeByDest(expansion.files, f => f.remotePath);
          const resolved = await resolveItemConflicts(uniqueFiles, f => f.localPath, f => f.remotePath);
          if (resolved === null) {
            setTransferNotice('已取消本次传输');
            return;
          }
          if (resolved.length === 0) return;
          try {
            await enqueueInBatches(dstEndpoint, resolved.map(({ item: f, policy }) => ({
              profileId: profileFor(dstEndpoint),
              sessionId: dstEndpoint,
              direction: 'upload' as const,
              localPath: f.localPath,
              remotePath: f.remotePath,
              temporaryPath: makeTemporaryTransferName(f.remotePath, uuidv4(), 'remote'),
              totalBytes: f.totalBytes,
              transferredBytes: 0,
              conflictPolicy: policy,
              protectExisting,
              verificationMode: 'size' as const,
              retryCount: 0,
            })), onQueued);
            reconcileSessionSoon(dstEndpoint);
          } catch (err) { console.error('Failed to enqueue uploads:', err); throw err; }
          return;
        }

        // 源为集群：按目标端类型展开（下载必须走 Windows 本地路径映射，互传走 posix 映射）
        const remoteDeps = {
          statRemote: async (p: string) => validateSource((await statRemote(srcEndpoint, p)).entry),
          walkRemote: (p: string) => walkRemote(srcEndpoint, p),
        };

        if (dstEndpoint === 'local') {
          if (!desktop) return;
          // 下载：srcEndpoint 集群 → 本地（expandForDownload 产出 Windows 本地路径）
          const expansion = await expandForDownload(sourcePaths, targetPath, remoteDeps);
          if (expansion.truncated) setTransferError('文件夹条目超过 5000 项上限，本次仅传输了前 5000 项，其余未传——请拆分成多个子文件夹分批传输');
          await ensureLocalDirs(expansion.targetDirs);
          const uniqueFiles = dedupeByDest(expansion.files, f => f.localPath);
          const resolved = await resolveItemConflicts(uniqueFiles, f => f.remotePath, f => f.localPath);
          if (resolved === null) {
            setTransferNotice('已取消本次传输');
            return;
          }
          if (resolved.length === 0) return;
          try {
            await enqueueInBatches(srcEndpoint, resolved.map(({ item: f, policy }) => ({
              profileId: profileFor(srcEndpoint),
              sessionId: srcEndpoint,
              direction: 'download' as const,
              localPath: f.localPath,
              remotePath: f.remotePath,
              temporaryPath: makeTemporaryTransferName(f.localPath, uuidv4(), 'local'),
              totalBytes: f.totalBytes,
              transferredBytes: 0,
              conflictPolicy: policy,
              protectExisting,
              verificationMode: 'size' as const,
              retryCount: 0,
            })), onQueued);
            reconcileSessionSoon(srcEndpoint);
          } catch (err) { console.error('Failed to enqueue downloads:', err); throw err; }
          return;
        }

        // 集群互传：srcEndpoint → dstEndpoint（SFTP 直传，不经过本地磁盘）
        // 展开目录与创建目标层级之前先检查/补足源、目标及父目录权限。
        await preflightRemoteCopy(srcEndpoint, sourcePaths[0], dstEndpoint, targetPath);
        const expansion = await expandForRemoteCopy(sourcePaths, targetPath, remoteDeps);
        if (expansion.truncated) setTransferError('文件夹条目超过 5000 项上限，本次仅传输了前 5000 项，其余未传——请拆分成多个子文件夹分批传输');
        await ensureRemoteDirs(dstEndpoint, expansion.targetDirs);
        const uniqueFiles = dedupeByDest(expansion.files, f => f.remotePath);
        const resolved = await resolveItemConflicts(uniqueFiles, f => f.localPath, f => f.remotePath);
        if (resolved === null) {
          setTransferNotice('已取消本次传输');
          return;
        }
        if (resolved.length === 0) return;
        try {
          await enqueueInBatches(dstEndpoint, resolved.map(({ item: f, policy }) => ({
            profileId: profileFor(dstEndpoint),
            sessionId: dstEndpoint,
            sourceSessionId: srcEndpoint,
            direction: 'remote-copy' as const,
            // 字段约定（与引擎一致）：remotePath=源集群读取路径，localPath=目标集群最终路径
            localPath: f.remotePath,
            remotePath: f.localPath,
            temporaryPath: makeTemporaryTransferName(f.remotePath, uuidv4(), 'remote'),
            totalBytes: f.totalBytes,
            transferredBytes: 0,
            conflictPolicy: policy,
            protectExisting,
            verificationMode: 'size' as const,
            retryCount: 0,
          })), onQueued);
          reconcileSessionSoon(dstEndpoint);
        } catch (err) { console.error('Failed to enqueue remote-copies:', err); throw err; }
      } catch (err) {
        console.error('Failed to expand transfer sources:', err);
        setTransferError(`${queued ? `已加入 ${queued} 项，随后提交失败。 ` : ''}${toDisplayError(err, '文件传输准备失败')}`);
        setQueueReload(count => count + 1);
      } finally {
        if (queued > 0 && skippedCount > 0) {
          setTransferNotice(`已加入队列 ${queued} 项，跳过 ${skippedCount} 个同名文件`);
        } else if (queued > 0) {
          setTransferNotice(`已加入队列 ${queued} 项`);
        } else if (skippedCount > 0) {
          setTransferNotice(`已跳过全部 ${skippedCount} 个同名文件`);
        }
      }
    },
    [profileId, sessionId, askConflictPolicy, detectExistingTargets],
  );

  // 面板拖放：目标面板收到源面板的拖拽
  const handleDropOnLeft = useCallback(
    (sourcePaths: string[], targetPath: string) => {
      void transferBetween(rightEndpoint, sourcePaths, leftEndpoint, targetPath);
    },
    [transferBetween, rightEndpoint, leftEndpoint],
  );
  const handleDropOnRight = useCallback(
    (sourcePaths: string[], targetPath: string) => {
      void transferBetween(leftEndpoint, sourcePaths, rightEndpoint, targetPath);
    },
    [transferBetween, leftEndpoint, rightEndpoint],
  );

  const copyFromLeft = useCallback((paths: string[]) => {
    setFileClipboard({ endpoint: leftEndpoint, paths: [...paths], mode: 'copy' });
  }, [leftEndpoint]);

  const copyFromRight = useCallback((paths: string[]) => {
    setFileClipboard({ endpoint: rightEndpoint, paths: [...paths], mode: 'copy' });
  }, [rightEndpoint]);

  const cutFromLeft = useCallback((paths: string[]) => {
    setFileClipboard({ endpoint: leftEndpoint, paths: [...paths], mode: 'cut' });
  }, [leftEndpoint]);

  const cutFromRight = useCallback((paths: string[]) => {
    setFileClipboard({ endpoint: rightEndpoint, paths: [...paths], mode: 'cut' });
  }, [rightEndpoint]);

  const pasteClipboard = useCallback(async (targetEndpoint: string, targetDirectory: string) => {
    if (!fileClipboard || fileClipboard.paths.length === 0) return;
    if (fileClipboard.endpoint !== targetEndpoint) {
      // 跨端点剪切暂不支持：按复制处理（源端保留，剪贴板不清空）
      await transferBetween(
        fileClipboard.endpoint,
        fileClipboard.paths,
        targetEndpoint,
        targetDirectory,
      );
      return;
    }

    if (fileClipboard.mode === 'cut') {
      const moves = planClipboardMoves(fileClipboard.paths, targetDirectory);
      if (targetEndpoint === 'local') {
        const desktop = window.traceDesktop;
        if (!desktop) throw new Error('桌面应用模式下可用');
        for (const move of moves) await desktop.localFiles.rename(move.from, move.to);
      } else {
        for (const move of moves) await renameRemote(targetEndpoint, move.from, move.to);
      }
      setFileClipboard(null);
      return;
    }

    if (targetEndpoint === 'local') {
      const desktop = window.traceDesktop;
      if (!desktop) throw new Error('桌面应用模式下可用');
      await desktop.localFiles.copy(fileClipboard.paths, targetDirectory);
      return;
    }
    await copyRemote(targetEndpoint, fileClipboard.paths, targetDirectory);
  }, [fileClipboard, transferBetween]);

  const pasteIntoLeft = useCallback(
    (targetDirectory: string) => pasteClipboard(leftEndpoint, targetDirectory),
    [leftEndpoint, pasteClipboard],
  );

  const pasteIntoRight = useCallback(
    (targetDirectory: string) => pasteClipboard(rightEndpoint, targetDirectory),
    [pasteClipboard, rightEndpoint],
  );

  // 右键"传输到另一侧"
  const handleLeftTransfer = useCallback(
    (paths: string[]) => {
      void transferBetween(leftEndpoint, paths, rightEndpoint, state.remote.path);
    },
    [transferBetween, leftEndpoint, rightEndpoint, state.remote.path],
  );
  const handleRightTransfer = useCallback(
    (paths: string[]) => {
      void transferBetween(rightEndpoint, paths, leftEndpoint, state.local.path);
    },
    [transferBetween, rightEndpoint, leftEndpoint, state.local.path],
  );

  const upsertEditSession = useCallback((session: RemoteEditSession) => {
    editSessionsRef.current.set(session.id, session);
    setEditSessions([...editSessionsRef.current.values()]);
  }, []);

  const queueEditUpload = useCallback(async (session: RemoteEditSession) => {
    const desktop = window.traceDesktop;
    const fingerprint = session.lastLocalFingerprint;
    const activeSessionId = session.sshSessionId || sessionId;
    const activeProfileId = resolveTransferProfileId({
      activeProfileId: state.activeProfileId,
      profileId: profileId || session.profileId,
      sessionId: activeSessionId,
    });
    if (!desktop?.remoteEdits || !fingerprint || !activeSessionId || !activeProfileId) return;
    if (fingerprint === session.lastUploadedFingerprint) return;
    if (uploadingEditSessionsRef.current.has(session.id)) return;

    uploadingEditSessionsRef.current.add(session.id);
    try {
      const uploading = await desktop.remoteEdits.markUploading(session.id, fingerprint);
      upsertEditSession(uploading);
      const localEntry = await desktop.localFiles.stat(session.localPath);
      const input = {
        ...createEditUploadTask(uploading, localEntry.size, activeProfileId, uuidv4()),
        sessionId: activeSessionId,
      };
      const task = await enqueueTransfer(activeSessionId, input);
      editTransferLinksRef.current.set(task.id, {
        editSessionId: session.id,
        phase: 'upload',
        fingerprint,
      });
      dispatch({ type: 'transfer/upsert', task });
    } catch (cause) {
      uploadingEditSessionsRef.current.delete(session.id);
      const message = cause instanceof Error ? cause.message : String(cause);
      const failed = await desktop.remoteEdits.markFailed(session.id, message);
      upsertEditSession(failed);
    }
  }, [profileId, sessionId, state.activeProfileId, upsertEditSession]);

  const handleLocalOpen = useCallback((file: FileEntry) => {
    void window.traceDesktop?.localFiles.open(file.path);
  }, []);

  const handleRemoteOpen = useCallback(async (file: FileEntry, remoteSessionId: string) => {
    const desktop = window.traceDesktop;
    const activeProfileId = resolveTransferProfileId({
      activeProfileId: state.activeProfileId,
      profileId,
      sessionId: remoteSessionId,
    });
    if (!desktop?.remoteEdits || !remoteSessionId || !activeProfileId) return;
    try {
      const editSession = await desktop.remoteEdits.prepare({
        profileId: activeProfileId,
        sshSessionId: remoteSessionId,
        remotePath: file.path,
        fileName: file.name,
      });
      upsertEditSession(editSession);
      editSessionFilesRef.current.set(editSession.id, file);

      if (canOpenCachedEditSession(editSession)) {
        upsertEditSession(await desktop.remoteEdits.open(editSession.id));
        return;
      }

      const input = createEditDownloadTask(editSession, file, activeProfileId, uuidv4());
      const task = await enqueueTransfer(remoteSessionId, input);
      editTransferLinksRef.current.set(task.id, {
        editSessionId: editSession.id,
        phase: 'download',
      });
      dispatch({ type: 'transfer/upsert', task });
    } catch (cause) {
      console.error('Failed to open remote file:', cause);
    }
  }, [profileId, state.activeProfileId, upsertEditSession]);

  const handlePreviewFile = useCallback((file: FileEntry, source: FileSide, endpoint?: string) => {
    setPreviewTarget({ file, source, endpoint });
  }, []);

  // 稳定的面板回调：避免每次渲染新建内联箭头函数，
  // 穿透 FilePane 内 memo 化的文件行（onOpenFile 会经 handleDoubleClick 传给每一行）
  const handleLeftRemoteOpenFile = useCallback(
    (file: FileEntry) => {
      void handleRemoteOpen(file, leftEndpoint);
    },
    [handleRemoteOpen, leftEndpoint],
  );
  const handleRightRemoteOpenFile = useCallback(
    (file: FileEntry) => {
      void handleRemoteOpen(file, rightEndpoint);
    },
    [handleRemoteOpen, rightEndpoint],
  );
  const handleLocalPreviewFile = useCallback(
    (file: FileEntry) => handlePreviewFile(file, 'local'),
    [handlePreviewFile],
  );
  const handleLeftRemotePreviewFile = useCallback(
    (file: FileEntry) => handlePreviewFile(file, 'remote', leftEndpoint),
    [handlePreviewFile, leftEndpoint],
  );
  const handleRightRemotePreviewFile = useCallback(
    (file: FileEntry) => handlePreviewFile(file, 'remote', rightEndpoint),
    [handlePreviewFile, rightEndpoint],
  );

  // 路径选取模式：双击文件的行为按 kind 收敛——允许选文件时直接确认选取；
  // 只允许目录时双击文件仅预览（不触发编辑会话，也不弹传输流程）
  const handlePickFileDoubleClick = useCallback(
    (file: FileEntry) => {
      if (!pickFolder) return;
      if ((pickFolder.kind ?? 'any') !== 'folder') pickFolder.onPick(file.path);
      else handlePreviewFile(file, 'remote', rightEndpoint);
    },
    [pickFolder, handlePreviewFile, rightEndpoint],
  );

  // 底部确认栏的单选条目：跨目录残留的选中路径可能不在当前列表中（kind 置 null 兜底）
  const pickSelectedEntry = useMemo(() => {
    if (state.remote.selected.size !== 1) return null;
    const path = [...state.remote.selected][0];
    const entry = state.remote.entries.find(e => e.path === path);
    return { path, kind: entry?.kind ?? null };
  }, [state.remote.selected, state.remote.entries]);

  const retryEditSession = useCallback(async (editSession: RemoteEditSession) => {
    const desktop = window.traceDesktop;
    if (!desktop?.remoteEdits) return;
    const retrying = await desktop.remoteEdits.retry(editSession.id);
    upsertEditSession(retrying);
    if (retrying.dirty && retrying.lastLocalFingerprint) {
      await queueEditUpload(retrying);
      return;
    }
    if (retrying.lastLocalFingerprint) {
      upsertEditSession(await desktop.remoteEdits.open(retrying.id));
      return;
    }
    const file = editSessionFilesRef.current.get(retrying.id) || {
      name: retrying.remotePath.split('/').pop() || 'remote-file',
      path: retrying.remotePath,
      kind: 'file' as const,
      size: 0,
      modifiedAt: 0,
    };
    await handleRemoteOpen(file, retrying.sshSessionId);
  }, [handleRemoteOpen, queueEditUpload, upsertEditSession]);

  // 移除编辑会话（本地缓存文件仍保留在磁盘恢复目录中）
  const discardEditSession = useCallback(async (editSession: RemoteEditSession) => {
    const desktop = window.traceDesktop;
    if (!desktop?.remoteEdits) return;
    if (editSession.dirty) {
      const name = editSession.remotePath.split('/').pop() || editSession.remotePath;
      if (!window.confirm(english
        ? `Remove the editing session for “${name}”? Unsynced changes will no longer upload automatically. The cached copy will stay on disk.`
        : `移除 ${name} 的编辑会话？未同步的修改将不再自动上传（本地缓存副本仍保留在磁盘上）。`)) {
        return;
      }
    }
    await desktop.remoteEdits.discard(editSession.id);
    editSessionsRef.current.delete(editSession.id);
    setEditSessions([...editSessionsRef.current.values()]);
  }, [english]);

  useEffect(() => {
    const desktop = window.traceDesktop;
    if (!desktop?.remoteEdits) return;
    void desktop.remoteEdits.list().then(sessions => {
      for (const editSession of sessions) editSessionsRef.current.set(editSession.id, editSession);
      setEditSessions([...editSessionsRef.current.values()]);
    });
    return desktop.remoteEdits.onEvent((event: RemoteEditEvent) => {
      if (event.type === 'discarded') {
        editSessionsRef.current.delete(event.session.id);
        setEditSessions([...editSessionsRef.current.values()]);
        return;
      }
      upsertEditSession(event.session);
      if (event.type === 'dirty' || event.type === 'closed') {
        void queueEditUpload(event.session);
      }
    });
  }, [queueEditUpload, upsertEditSession]);

  useEffect(() => {
    const desktop = window.traceDesktop;
    if (!desktop?.remoteEdits) return;
    for (const task of Object.values(state.transfers)) {
      const link = editTransferLinksRef.current.get(task.id);
      if (!link || handledEditTransfersRef.current.has(task.id)) continue;
      if (task.state !== 'completed' && task.state !== 'failed') continue;
      handledEditTransfersRef.current.add(task.id);
      const editSession = editSessionsRef.current.get(link.editSessionId);
      if (!editSession) continue;

      if (task.state === 'failed') {
        uploadingEditSessionsRef.current.delete(editSession.id);
        void desktop.remoteEdits
          .markFailed(editSession.id, task.error || '传输失败')
          .then(upsertEditSession);
        continue;
      }

      if (link.phase === 'download') {
        void desktop.remoteEdits.markDownloaded(editSession.id)
          .then(upsertEditSession)
          .then(() => desktop.remoteEdits.open(editSession.id))
          .then(upsertEditSession)
          .catch(async cause => {
            const message = cause instanceof Error ? cause.message : String(cause);
            upsertEditSession(await desktop.remoteEdits.markFailed(editSession.id, message));
          });
      } else {
        uploadingEditSessionsRef.current.delete(editSession.id);
        void desktop.remoteEdits
          .markSynced(editSession.id, link.fingerprint || editSession.lastLocalFingerprint || '')
          .then(syncedSession => {
            upsertEditSession(syncedSession);
            if (syncedSession.dirty) void queueEditUpload(syncedSession);
          });
      }
    }
  }, [queueEditUpload, state.transfers, upsertEditSession]);

  const handleConflictResolve = useCallback(
    (taskId: string, policy: ConflictPolicy, applyToAll = false) => {
      if (conflictResolverRef.current) {
        const resolve = conflictResolverRef.current;
        conflictResolverRef.current = null;
        dispatch({ type: 'conflict/close' });
        resolve({ policy, applyToAll });
        return;
      }
      dispatch({ type: 'conflict/resolve', taskId, policy });
    },
    [],
  );

  const handleConflictClose = useCallback(() => {
    if (conflictResolverRef.current) {
      const resolve = conflictResolverRef.current;
      conflictResolverRef.current = null;
      dispatch({ type: 'conflict/close' });
      resolve(null);
      return;
    }
    dispatch({ type: 'conflict/close' });
  }, []);

  // 最新 transfers 放入 ref：队列操作回调引用保持稳定，
  // 进度推送时配合 TaskRow 的 memo 只重渲染对应任务行
  const transfersRef = useRef(state.transfers);
  useEffect(() => {
    transfersRef.current = state.transfers;
  }, [state.transfers]);

  // Queue handlers — 乐观更新；请求失败必须回滚并给出可见错误，不能假成功。
  const runQueueOperation = useCallback(async (
    id: string,
    patch: Partial<TransferTask>,
    operation: (ownerSessionId: string, taskId: string) => Promise<unknown>,
    label: string,
  ) => {
    const task = transfersRef.current[id];
    if (!task) return;
    dispatch({ type: 'transfer/upsert', task: { ...task, ...patch } });
    const ownerSessionId = task.sessionId || sessionId;
    try {
      if (!ownerSessionId) throw new Error('请先连接来源集群');
      await operation(ownerSessionId, id);
    } catch (err) {
      console.error(`Failed to ${label} transfer:`, err);
      // 回滚只还原本操作改动的字段：不能用操作前的完整旧快照覆盖
      // 等待期间由 socket 推送的新进度/终态（会抹掉 transferredBytes 等新字段）。
      const latest = transfersRef.current[id];
      if (latest && latest.updatedAt === task.updatedAt && latest.sessionId === task.sessionId) {
        const rollback: Record<string, unknown> = {};
        for (const key of Object.keys(patch) as Array<keyof TransferTask>) {
          rollback[key] = task[key];
        }
        dispatch({ type: 'transfer/upsert', task: { ...latest, ...rollback } });
      }
      setTransferError(`${label}失败：${toDisplayError(err, '请稍后重试')}`);
      setPaneRefreshToken(token => token + 1);
    }
  }, [sessionId]);

  const handlePause = useCallback(
    (id: string) => runQueueOperation(id, { state: 'paused' }, pauseTransfer, '暂停'),
    [runQueueOperation],
  );
  const handleResume = useCallback(
    (id: string) => runQueueOperation(id, { state: 'queued' }, resumeTransfer, '继续'),
    [runQueueOperation],
  );
  const handleCancel = useCallback(
    (id: string) => runQueueOperation(id, { state: 'cancelled' }, cancelTransfer, '停止'),
    [runQueueOperation],
  );
  const handleRetry = useCallback(
    (id: string) => runQueueOperation(id, { state: 'queued', bytesPerSecond: 0 }, retryTransfer, '重试'),
    [runQueueOperation],
  );
  // 删除成功后记录任务 ID，避免旧队列快照重新显示它。
  // 任何状态均可一键删除（force=true 自动先停止再删除 .part）。
  const handleRemove = useCallback(async (id: string) => {
    const task = transfersRef.current[id];
    if (!task) return;
    const ownerSessionId = task.sessionId || sessionId;
    const isActive = task.state === 'running' || task.state === 'queued' || task.state === 'retrying' || task.state === 'paused';
    try {
      if (ownerSessionId) {
        await removeTransfer(ownerSessionId, id, { force: isActive });
      }
      removedTransfers.current.add(id);
      dispatch({ type: 'transfer/removed', id });
      setTransferError('');
    } catch (err) {
      console.error('Failed to remove transfer:', err);
      setTransferError(`删除失败：${toDisplayError(err, '请稍后重试')}`);
    }
  }, [sessionId]);

  const handlePauseAll = useCallback(() => {
    const ids = Object.values(transfersRef.current)
      .filter(task => task.state === 'running' || task.state === 'queued' || task.state === 'retrying')
      .map(task => task.id);
    void Promise.allSettled(ids.map(handlePause));
  }, [handlePause]);

  const handleResumeAll = useCallback(() => {
    const ids = Object.values(transfersRef.current)
      .filter(task => task.state === 'paused')
      .map(task => task.id);
    void Promise.allSettled(ids.map(handleResume));
  }, [handleResume]);

  const handleRetryFailed = useCallback(async () => {
    setTransferError('');
    const failed = Object.values(transfersRef.current).filter(task => task.state === 'failed');
    for (const task of failed) await handleRetry(task.id);
  }, [handleRetry]);

  const handleCancelAll = useCallback(() => {
    const ids = Object.values(transfersRef.current)
      .filter(task => ['queued', 'running', 'paused', 'retrying'].includes(task.state))
      .map(task => task.id);
    if (ids.length === 0) return;
    if (!window.confirm(english
      ? `Stop all unfinished transfers (${ids.length})? Completed data will be kept.`
      : `确定停止全部 ${ids.length} 个未完成的传输任务吗？已完成的数据不会删除。`)) return;
    void Promise.allSettled(ids.map(handleCancel));
  }, [english, handleCancel]);

  const handleClearCompleted = useCallback(async () => {
    const completed = Object.values(state.transfers)
      .filter(task => task.state === 'completed' || task.state === 'cancelled');
    const sessionIds = new Set(completed.map(task => task.sessionId || sessionId).filter(Boolean) as string[]);
    const results = await Promise.allSettled([...sessionIds].map(ownerSessionId => clearCompletedTransfers(ownerSessionId)));
    for (const result of results) {
      if (result.status === 'rejected') {
        setTransferError(`清除失败：${toDisplayError(result.reason, '请稍后重试')}`);
        continue;
      }
      for (const id of result.value.removed) {
        removedTransfers.current.add(id);
        dispatch({ type: 'transfer/removed', id });
      }
    }
  }, [state.transfers, sessionId]);

  const handleSyncApply = (paths: string[], reverse: boolean) => reverse
    ? transferBetween(rightEndpoint, paths, leftEndpoint, state.local.path, true)
    : transferBetween(leftEndpoint, paths, rightEndpoint, state.remote.path, true);

  // SearchPanel onNavigate wrappers (only passes path, pane handlers need more args)
  const handleSearchNavigateLocal = useCallback(
    (path: string) => handleLocalNavigate(path, [], true),
    [handleLocalNavigate],
  );

  const handleSearchNavigateRemote = useCallback(
    (path: string) => handleRemoteNavigate(path, [], true),
    [handleRemoteNavigate],
  );

  // 本地工作台没有 SSH 会话，但本地文件窗格仍应直接可用。
  const connected = Boolean(state.activeProfileId || sessionId || endpoints.some(endpoint => endpoint.id === 'local'));

  // 任务数组 memo：仅 transfers 变化时重建，
  // 保证 TransferQueue 的过滤 useMemo 与 TaskRow 的 React.memo 生效
  const transferTasks = useMemo(
    () => Object.values(state.transfers),
    [state.transfers],
  );

  useEffect(() => {
    onTransferIndicatorsChange?.({ active: state.summary.active, failed: state.summary.failed });
  }, [onTransferIndicatorsChange, state.summary.active, state.summary.failed]);

  // Auto-navigate panes to default paths when connected / endpoint switched
  useEffect(() => {
    if (!connected) return;
    if (leftEndpoint && !state.local.path) {
      dispatch({
        type: 'pane/navigate',
        side: 'local',
        path: endpointPathOrDefault(
          endpointPathsRef.current,
          leftEndpoint,
          leftEndpoint === 'local' ? LOCAL_DRIVES_ROOT : endpointHome(leftEndpoint),
        ),
        entries: [],
        loading: true,
      });
    }
    if (rightEndpoint && !state.remote.path) {
      dispatch({
        type: 'pane/navigate',
        side: 'remote',
        path: endpointPathOrDefault(
          endpointPathsRef.current,
          rightEndpoint,
          rightEndpoint === 'local' ? LOCAL_DRIVES_ROOT : endpointHome(rightEndpoint),
        ),
        entries: [],
        loading: true,
      });
    }
  }, [connected, state.local.path, state.remote.path, leftEndpoint, rightEndpoint]);

  // 端点切换时先保存离开端点的路径，再恢复进入端点的上次路径。
  useEffect(() => {
    const prev = prevEndpointsRef.current;
    if (prev.left !== leftEndpoint) {
      if (prev.left) rememberEndpointPath(endpointPathsRef.current, prev.left, state.local.path);
      dispatch({ type: 'pane/deselectAll', side: 'local' });
      if (leftEndpoint) {
        dispatch({
          type: 'pane/navigate',
          side: 'local',
          path: endpointPathOrDefault(
            endpointPathsRef.current,
            leftEndpoint,
            leftEndpoint === 'local' ? LOCAL_DRIVES_ROOT : endpointHome(leftEndpoint),
          ),
          entries: [],
          loading: true,
        });
      }
    }
    if (prev.right !== rightEndpoint) {
      if (prev.right) rememberEndpointPath(endpointPathsRef.current, prev.right, state.remote.path);
      dispatch({ type: 'pane/deselectAll', side: 'remote' });
      if (rightEndpoint) {
        dispatch({
          type: 'pane/navigate',
          side: 'remote',
          path: endpointPathOrDefault(
            endpointPathsRef.current,
            rightEndpoint,
            rightEndpoint === 'local' ? LOCAL_DRIVES_ROOT : endpointHome(rightEndpoint),
          ),
          entries: [],
          loading: true,
        });
      }
    }
    prevEndpointsRef.current = { left: leftEndpoint, right: rightEndpoint };
  }, [leftEndpoint, rightEndpoint]);

  // 盘符列表层级（此电脑）没有可搜索的本地目录，禁用搜索入口
  const searchBlocked =
    (!leftEndpoint || (leftEndpoint === 'local' && isLocalDrivesRoot(state.local.path)))
    && (!rightEndpoint || (rightEndpoint === 'local' && isLocalDrivesRoot(state.remote.path)));
  const leftReady = Boolean(leftEndpoint && state.local.path && !state.local.loading && !state.local.error
    && (leftEndpoint !== 'local' || !isLocalDrivesRoot(state.local.path)));
  const rightReady = Boolean(rightEndpoint && state.remote.path && !state.remote.loading && !state.remote.error
    && (rightEndpoint !== 'local' || !isLocalDrivesRoot(state.remote.path)));
  const pairedEndpoints = Boolean(leftEndpoint && rightEndpoint && leftEndpoint !== rightEndpoint);
  const leftEndpointObj = endpoints.find(endpoint => endpoint.id === leftEndpoint);
  const rightEndpointObj = endpoints.find(endpoint => endpoint.id === rightEndpoint);
  const leftLabel = endpointName(leftEndpointObj, leftEndpoint, english);
  const rightLabel = endpointName(rightEndpointObj, rightEndpoint, english);
  const leftPath = english && leftEndpoint === 'local' && isLocalDrivesRoot(state.local.path) ? 'This PC' : state.local.path;
  const rightPath = english && rightEndpoint === 'local' && isLocalDrivesRoot(state.remote.path) ? 'This PC' : state.remote.path;
  const clusterEndpoints = endpoints.filter(endpoint => endpoint.id !== 'local');
  const disconnectedEndpoints = clusterEndpoints.filter(ep => ep.connectionState && ep.connectionState !== 'connected');
  const connectedClusterCount = clusterEndpoints.length - disconnectedEndpoints.length;

  return (
    <FileTransferDrawer
      open={state.drawerOpen}
      maximized={state.maximized}
      visible={visible}
      onClose={handleClose}
      onToggleMaximize={handleToggleMaximize}
    >
      <div className="flex flex-col h-full">
        {/* Status bar（固定单行高度，传输提示内联渲染不造成界面上下跳动） */}
        <div className="px-4 h-9 border-b border-scholar-700/50 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-xs text-scholar-400 shrink-0">
              {clusterEndpoints.length > 0
                ? disconnectedEndpoints.length > 0
                  ? `${connectedClusterCount}/${clusterEndpoints.length} 个集群已连接 · ${disconnectedEndpoints.length} 个断开`
                  : `${clusterEndpoints.length} 个集群存储已连接`
                : '本地文件'}
            </span>
            {disconnectedEndpoints.length > 0 && onReconnectEndpoint && (
              <div className="flex items-center gap-1.5 shrink-0">
                {disconnectedEndpoints.map(ep => {
                  const reconnecting = ep.connectionState === 'reconnecting';
                  return (
                    <button
                      key={ep.id}
                      type="button"
                      disabled={reconnecting}
                      onClick={() => onReconnectEndpoint(ep.id)}
                      className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/12 px-2 py-0.5 text-[11px] font-medium text-[var(--color-warn)] hover:bg-amber-500/20 disabled:opacity-60"
                      title={english ? `Reconnect to ${ep.label}` : `恢复 ${ep.label} 连接`}
                      data-testid={`ft-reconnect-${ep.id}`}
                    >
                      {reconnecting ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
                      <span>{english
                        ? (reconnecting ? `Reconnecting to ${ep.label}…` : `Reconnect to ${ep.label}`)
                        : (reconnecting ? `正在重连 ${ep.label}…` : `恢复连接 ${ep.label}`)}</span>
                    </button>
                  );
                })}
              </div>
            )}
            {transferNotice && !transferError && (
              <span className="file-transfer-inline-notice" role="status">
                <span>{transferNotice}</span>
                <button type="button" onClick={() => setTransferNotice('')} aria-label="关闭传输提示">×</button>
              </span>
            )}
          </div>
          <span className="text-xs text-scholar-500 tabular-nums shrink-0">
            {state.summary.active > 0
              ? `${state.summary.active} 个进行中 · ${Math.round(state.summary.progress * 100)}%`
              : ''}
          </span>
        </div>
        {transferError && (
          <div className="px-4 py-1.5 border-b border-red-500/30 bg-red-500/10 text-xs text-red-300 flex items-center justify-between gap-3 shrink-0">
            <span className="break-words" role="alert">{transferError}</span>
            <button type="button" className="shrink-0 hover:text-white" onClick={() => setTransferError('')} aria-label="关闭错误">×</button>
          </div>
        )}

        {/* Toolbar for search/sync/swap（选择路径模式下隐藏） */}
        {connected && !pickFolder && (
          <div className="file-transfer-toolbar">
            {onConnectStorage && <button type="button" className="toolbar-btn" onClick={onConnectStorage}>连接集群存储</button>}
            <button
              type="button"
              className="toolbar-btn"
              onClick={swapLeftRightPanes}
              disabled={!pairedEndpoints}
              title="互换左右两侧窗格的标签端点"
              data-testid="toolbar-swap-btn"
            >
              <ArrowLeftRight size={14} /> 互换左右
            </button>
            <button
              className="toolbar-btn"
              onClick={() => setSearchOpen((o) => !o)}
              disabled={searchBlocked}
              data-testid="toolbar-search-btn"
            >
              <Search size={14} /> 搜索
            </button>
            <button
              className="toolbar-btn"
              onClick={() => setSyncOpen((o) => !o)}
              disabled={!pairedEndpoints || !leftReady || !rightReady}
              title="请在两个不同的存储端点打开目录"
              data-testid="toolbar-sync-btn"
            >
              <GitCompareArrows size={14} /> 比较目录
            </button>
            <button type="button" className="toolbar-btn" disabled={!endpoints.some(endpoint => endpoint.id !== 'local')}
              onClick={() => { setTransferError(''); setQueueReload(count => count + 1); }}>
              <RefreshCw size={14} /> 刷新队列
            </button>
          </div>
        )}

        {editSessions.length > 0 && (
          <div className="remote-edit-session-strip" aria-label="远程编辑会话">
            {editSessions.map(editSession => (
              <div
                key={editSession.id}
                className="remote-edit-session-item"
                data-state={editSession.state}
              >
                <span data-user-content="true" className="remote-edit-session-name" title={editSession.remotePath}>
                  {editSession.remotePath.split('/').pop() || editSession.remotePath}
                </span>
                <span className="remote-edit-session-state">
                  {{
                    downloading: '正在下载',
                    opening: '正在打开',
                    editing: editSession.dirty ? '有修改' : '编辑中',
                    uploading: '正在同步',
                    synced: '已同步',
                    failed: editSession.dirty ? '同步失败' : '打开失败',
                  }[editSession.state]}
                </span>
                {editSession.state === 'failed' && (
                  <>
                    <button type="button" onClick={() => void retryEditSession(editSession)}>
                      {editSession.dirty ? '重试上传' : '重试打开'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void window.traceDesktop?.localFiles.open(editSession.localPath)}
                    >打开本地副本</button>
                  </>
                )}
                <button
                  type="button"
                  className="remote-edit-session-dismiss"
                  title="移除会话"
                  aria-label="移除会话"
                  onClick={() => void discardEditSession(editSession)}
                >×</button>
              </div>
            ))}
            {editSessions.length > 1 && (
              <button
                type="button"
                className="remote-edit-clear-all"
                onClick={() => {
                  for (const s of editSessions) void discardEditSession(s);
                }}
              >
                全部清除
              </button>
            )}
          </div>
        )}

        {/* Main content area */}
        <div className={`flex-1 flex min-h-0${pickFolder ? '' : ' file-transfer-panes'}`}>
          {connected ? (
            pickFolder ? (
              /* 选择路径模式：仅远程窗格 */
              <div className="flex-1 relative flex flex-col">
                <RemoteFilePane
                  key={rightEndpoint}
                  sessionId={rightEndpoint}
                  fallbackPath={endpointHome(rightEndpoint)}
                  paneState={state.remote}
                  onNavigate={handleRemoteNavigate}
                  onSelect={handleRemoteSelect}
                  onDeselectAll={handleRemoteDeselectAll}
                  onDrop={handleDropOnRight}
                  onTransfer={handleRightTransfer}
                  onCopyFiles={copyFromRight}
                  onPasteFiles={pasteIntoRight}
                  clipboardAvailable={Boolean(fileClipboard)}
                  onOpenFile={handleRightRemoteOpenFile}
                  onPreviewFile={handleRightRemotePreviewFile}
                  onFileDoubleClick={handlePickFileDoubleClick}
                  refreshToken={paneRefreshToken}
                />
              </div>
            ) : (
            <>
              {/* Xftp 风格双窗格：左右独立视觉色标，标签绝不变灰，支持同侧排序和跨侧拖动切换 */}
              <div className="file-transfer-pane-slot xftp-pane-slot-left flex-1 min-w-0 border-r border-scholar-700/60 relative flex flex-col">
                <XftpPaneTabBar
                  side="left"
                  endpoints={leftTabs}
                  value={leftEndpoint}
                  otherValue={rightEndpoint}
                  onSelect={selectLeftEndpoint}
                  onDragStart={endpointId => setDraggingTab({ side: 'left', endpointId })}
                  onDragEnd={() => setDraggingTab(null)}
                  onDropOnTab={(targetId, payload) => handleTabDrop('left', targetId, payload)}
                  onDropOnBar={(payload) => handleTabDrop('left', undefined, payload)}
                />
                {leftEndpointObj && leftEndpointObj.id !== 'local' && leftEndpointObj.connectionState && leftEndpointObj.connectionState !== 'connected' && (
                  <div className="px-3 py-1.5 border-b border-amber-500/35 bg-amber-500/10 flex items-center justify-between gap-2 text-[11px] text-[var(--color-warn)] shrink-0">
                    <span className="inline-flex items-center gap-1.5 truncate">
                      {leftEndpointObj.connectionState === 'reconnecting'
                        ? <Loader2 size={12} className="animate-spin shrink-0" />
                        : <WifiOff size={12} className="shrink-0" />}
                      <span className="truncate">
                        {leftEndpointObj.connectionState === 'reconnecting'
                          ? (english ? `Reconnecting to ${leftLabel}…` : `${leftEndpointObj.label} 正在自动恢复连接…`)
                          : (english ? `${leftLabel} disconnected` : `${leftEndpointObj.label} 连接已断开`)}
                      </span>
                    </span>
                    {onReconnectEndpoint && (
                      <button
                        type="button"
                        disabled={leftEndpointObj.connectionState === 'reconnecting'}
                        onClick={() => onReconnectEndpoint(leftEndpointObj.id)}
                        className="shrink-0 rounded border border-current/40 px-2 py-0.5 font-medium hover:bg-black/10 disabled:opacity-60"
                      >
                        {leftEndpointObj.connectionState === 'reconnecting' ? '重连中' : '立即重连'}
                      </button>
                    )}
                  </div>
                )}
                {pairedEndpoints && <button type="button" className="file-transfer-send file-transfer-send-left"
                  title={`${english ? 'Send to' : '发送到'} ${rightLabel} · ${rightPath}`}
                  disabled={!leftReady || !rightReady || state.local.selected.size === 0}
                  onClick={() => handleLeftTransfer([...state.local.selected])}>
                  <ArrowRight size={14} /> 发送至右侧{state.local.selected.size > 0 && `（${state.local.selected.size}）`}
                </button>}
                <div className="flex-1 min-h-0 relative">
                  {!leftEndpoint ? (
                    <div className="file-transfer-empty">
                      <HardDrive size={26} className="opacity-50" />
                      <span>左侧暂无标签</span>
                      <span className="text-xs text-scholar-500">可将右侧标签拖至此处，或连接新的集群存储</span>
                      {onConnectStorage && (
                        <button type="button" className="file-transfer-retry-btn" onClick={onConnectStorage}>
                          连接集群存储
                        </button>
                      )}
                    </div>
                  ) : leftEndpoint === 'local' ? (
                    <LocalFilePane
                      paneState={state.local}
                      onNavigate={handleLocalNavigate}
                      onSelect={handleLocalSelect}
                      onDeselectAll={handleLocalDeselectAll}
                      onDrop={handleDropOnLeft}
                      onTransfer={pairedEndpoints && rightReady ? handleLeftTransfer : undefined}
                      onCopyFiles={copyFromLeft}
                      onCutFiles={cutFromLeft}
                      onPasteFiles={pasteIntoLeft}
                      clipboardAvailable={Boolean(fileClipboard)}
                      onOpenFile={handleLocalOpen}
                      onPreviewFile={handleLocalPreviewFile}
                      refreshToken={paneRefreshToken}
                    />
                  ) : (
                    <RemoteFilePane
                      key={leftEndpoint}
                      sessionId={leftEndpoint}
                      fallbackPath={endpointHome(leftEndpoint)}
                      paneState={state.local}
                      onNavigate={handleLocalNavigate}
                      onSelect={handleLocalSelect}
                      onDeselectAll={handleLocalDeselectAll}
                      onDrop={handleDropOnLeft}
                      onTransfer={pairedEndpoints && rightReady ? handleLeftTransfer : undefined}
                      onCopyFiles={copyFromLeft}
                      onCutFiles={cutFromLeft}
                      onPasteFiles={pasteIntoLeft}
                      clipboardAvailable={Boolean(fileClipboard)}
                      onOpenFile={handleLeftRemoteOpenFile}
                      onPreviewFile={handleLeftRemotePreviewFile}
                      refreshToken={paneRefreshToken}
                    />
                  )}
                  {/* Search panel overlaid on left pane */}
                  {searchOpen && leftEndpoint && (
                    <SearchPanel
                      open={searchOpen}
                      root={state.local.path}
                      side="local"
                      sessionId={leftEndpoint === 'local' ? undefined : leftEndpoint}
                      onClose={() => setSearchOpen(false)}
                      onNavigate={handleSearchNavigateLocal}
                    />
                  )}
                </div>
              </div>
              <div className="file-transfer-pane-slot xftp-pane-slot-right flex-1 min-w-0 relative flex flex-col">
                <XftpPaneTabBar
                  side="right"
                  endpoints={rightTabs}
                  value={rightEndpoint}
                  otherValue={leftEndpoint}
                  onSelect={selectRightEndpoint}
                  onDragStart={endpointId => setDraggingTab({ side: 'right', endpointId })}
                  onDragEnd={() => setDraggingTab(null)}
                  onDropOnTab={(targetId, payload) => handleTabDrop('right', targetId, payload)}
                  onDropOnBar={(payload) => handleTabDrop('right', undefined, payload)}
                />
                {rightEndpointObj && rightEndpointObj.id !== 'local' && rightEndpointObj.connectionState && rightEndpointObj.connectionState !== 'connected' && (
                  <div className="px-3 py-1.5 border-b border-amber-500/35 bg-amber-500/10 flex items-center justify-between gap-2 text-[11px] text-[var(--color-warn)] shrink-0">
                    <span className="inline-flex items-center gap-1.5 truncate">
                      {rightEndpointObj.connectionState === 'reconnecting'
                        ? <Loader2 size={12} className="animate-spin shrink-0" />
                        : <WifiOff size={12} className="shrink-0" />}
                      <span className="truncate">
                        {rightEndpointObj.connectionState === 'reconnecting'
                          ? (english ? `Reconnecting to ${rightLabel}…` : `${rightEndpointObj.label} 正在自动恢复连接…`)
                          : (english ? `${rightLabel} disconnected` : `${rightEndpointObj.label} 连接已断开`)}
                      </span>
                    </span>
                    {onReconnectEndpoint && (
                      <button
                        type="button"
                        disabled={rightEndpointObj.connectionState === 'reconnecting'}
                        onClick={() => onReconnectEndpoint(rightEndpointObj.id)}
                        className="shrink-0 rounded border border-current/40 px-2 py-0.5 font-medium hover:bg-black/10 disabled:opacity-60"
                      >
                        {rightEndpointObj.connectionState === 'reconnecting' ? '重连中' : '立即重连'}
                      </button>
                    )}
                  </div>
                )}
                {pairedEndpoints && <button type="button" className="file-transfer-send file-transfer-send-right"
                  title={`${english ? 'Send to' : '发送到'} ${leftLabel} · ${leftPath}`}
                  disabled={!leftReady || !rightReady || state.remote.selected.size === 0}
                  onClick={() => handleRightTransfer([...state.remote.selected])}>
                  <ArrowLeft size={14} /> 发送至左侧{state.remote.selected.size > 0 && `（${state.remote.selected.size}）`}
                </button>}
                <div className="flex-1 min-h-0 relative">
                  {!rightEndpoint ? (
                    <div className="file-transfer-empty">
                      <Server size={26} className="opacity-50" />
                      <span>尚未连接集群存储</span>
                      <span className="text-xs text-scholar-500">连接集群后标签将自动出现在右侧；支持拖拽标签在左右窗格间自由移动</span>
                      {onConnectStorage && (
                        <button type="button" className="file-transfer-retry-btn" onClick={onConnectStorage}>
                          连接集群存储
                        </button>
                      )}
                    </div>
                  ) : rightEndpoint === 'local' ? (
                    <LocalFilePane
                      paneState={state.remote}
                      onNavigate={handleRemoteNavigate}
                      onSelect={handleRemoteSelect}
                      onDeselectAll={handleRemoteDeselectAll}
                      onDrop={handleDropOnRight}
                      onTransfer={pairedEndpoints && leftReady ? handleRightTransfer : undefined}
                      onCopyFiles={copyFromRight}
                      onCutFiles={cutFromRight}
                      onPasteFiles={pasteIntoRight}
                      clipboardAvailable={Boolean(fileClipboard)}
                      onOpenFile={handleLocalOpen}
                      onPreviewFile={handleLocalPreviewFile}
                      refreshToken={paneRefreshToken}
                    />
                  ) : (
                    <RemoteFilePane
                      key={rightEndpoint}
                      sessionId={rightEndpoint}
                      fallbackPath={endpointHome(rightEndpoint)}
                      paneState={state.remote}
                      onNavigate={handleRemoteNavigate}
                      onSelect={handleRemoteSelect}
                      onDeselectAll={handleRemoteDeselectAll}
                      onDrop={handleDropOnRight}
                      onTransfer={pairedEndpoints && leftReady ? handleRightTransfer : undefined}
                      onCopyFiles={copyFromRight}
                      onCutFiles={cutFromRight}
                      onPasteFiles={pasteIntoRight}
                      clipboardAvailable={Boolean(fileClipboard)}
                      onOpenFile={handleRightRemoteOpenFile}
                      onPreviewFile={handleRightRemotePreviewFile}
                      refreshToken={paneRefreshToken}
                    />
                  )}
                  {/* Search panel overlaid on right pane */}
                  {searchOpen && rightEndpoint && (
                    <SearchPanel
                      open={searchOpen}
                      root={state.remote.path}
                      side="remote"
                      sessionId={rightEndpoint === 'local' ? undefined : rightEndpoint}
                      onClose={() => setSearchOpen(false)}
                      onNavigate={handleSearchNavigateRemote}
                    />
                  )}
                </div>
              </div>
            </>
            )
          ) : (
            /* Not connected — show host manager */
            <div className="flex-1">
              <HostManager
                onConnect={handleConnect}
                connectionState={state.connectionState}
              />
            </div>
          )}
        </div>

        {/* 选择路径模式的底部确认栏（按 kind 限制可选条目类型） */}
        {pickFolder && connected && (
          <PickConfirmBar
            kind={pickFolder.kind ?? 'any'}
            currentPath={state.remote.path}
            selectedEntry={pickSelectedEntry}
            onPick={pickFolder.onPick}
            onCancel={pickFolder.onCancel}
          />
        )}

        {/* Transfer Queue（选择路径模式下隐藏） */}
        {!pickFolder && (
        <TransferQueue
          tasks={transferTasks}
          summary={state.summary}
          onPause={handlePause}
          onResume={handleResume}
          onCancel={handleCancel}
          onRetry={handleRetry}
          onRetryFailed={handleRetryFailed}
          onRemove={handleRemove}
          onPauseAll={handlePauseAll}
          onResumeAll={handleResumeAll}
          onCancelAll={handleCancelAll}
          onClearCompleted={handleClearCompleted}
        />
        )}

        {/* Conflict dialog */}
        <ConflictDialog
          conflict={state.conflict}
          onResolve={handleConflictResolve}
          onClose={handleConflictClose}
        />

        {/* Sync Planner */}
        {syncOpen && pairedEndpoints && leftReady && rightReady && (
          <SyncPlannerDialog
            open={syncOpen}
            onClose={() => setSyncOpen(false)}
            onApply={handleSyncApply}
            leftEntries={state.local.entries}
            rightEntries={state.remote.entries}
            leftLabel={`${leftLabel} · ${leftPath}`}
            rightLabel={`${rightLabel} · ${rightPath}`}
            leftIsLocal={leftEndpoint === 'local'}
            rightIsLocal={rightEndpoint === 'local'}
          />
        )}

        {/* File Preview */}
        {previewTarget && (
          <FilePreview
            file={previewTarget.file}
            source={previewTarget.source}
            sessionId={previewTarget.endpoint ?? sessionId ?? undefined}
            onClose={() => setPreviewTarget(null)}
            onOpen={() => {
              if (previewTarget.source === 'remote') {
                void handleRemoteOpen(
                  previewTarget.file,
                  previewTarget.endpoint ?? sessionId ?? '',
                );
              }
              else handleLocalOpen(previewTarget.file);
            }}
          />
        )}
      </div>
    </FileTransferDrawer>
  );
}

function endpointName(endpoint: EndpointOption | undefined, fallback: string, english: boolean) {
  if (english && endpoint?.id === 'local' && endpoint.label === '本地') return 'Local';
  if (english && endpoint?.label === '计算资源') return 'Compute resource';
  return endpoint?.label ?? fallback;
}

/** Xftp 风格可拖动端点标签栏：左右独立视觉色标，永不灰置，支持同侧排序与跨侧拖放切换 */
function XftpPaneTabBar({
  side,
  endpoints,
  value,
  otherValue,
  onSelect,
  onDragStart,
  onDragEnd,
  onDropOnTab,
  onDropOnBar,
}: {
  side: 'left' | 'right';
  endpoints: EndpointOption[];
  value: string;
  otherValue: string;
  onSelect: (id: string) => void;
  onDragStart: (endpointId: string) => void;
  onDragEnd: () => void;
  onDropOnTab: (targetId: string, payload?: { side: 'left' | 'right'; endpointId: string }) => void;
  onDropOnBar: (payload?: { side: 'left' | 'right'; endpointId: string }) => void;
}) {
  const english = useWorkflowLocale() === 'en-US';
  const [dragOverBar, setDragOverBar] = useState(false);
  const [dragOverTabId, setDragOverTabId] = useState<string | null>(null);

  const readPayload = (dt: DataTransfer): { side: 'left' | 'right'; endpointId: string } | undefined => {
    try {
      const raw = dt.getData('application/x-trace-xftp-tab');
      if (raw) return JSON.parse(raw);
    } catch { /* ignore */ }
    return undefined;
  };

  return (
    <div
      className={`xftp-tab-bar xftp-tab-bar-${side}${dragOverBar ? ' is-drag-over' : ''}`}
      data-testid={`xftp-tab-bar-${side}`}
      onDragOver={e => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        setDragOverBar(true);
      }}
      onDragLeave={() => {
        setDragOverBar(false);
        setDragOverTabId(null);
      }}
      onDrop={e => {
        e.preventDefault();
        setDragOverBar(false);
        setDragOverTabId(null);
        onDropOnBar(readPayload(e.dataTransfer));
      }}
    >
      <span className={`xftp-side-badge xftp-side-badge-${side}`}>
        {side === 'left' ? '左侧 · 本地/源' : '右侧 · 集群/目标'}
      </span>
      <div className="xftp-tab-list">
        {endpoints.length === 0 ? (
          <span className="text-[11px] text-scholar-500 px-1.5">
            {side === 'right' ? '暂无集群（拖入标签或连接集群）' : '暂无标签（可将右侧标签拖入）'}
          </span>
        ) : endpoints.map(ep => {
          const active = ep.id === value;
          const isDropTarget = dragOverTabId === ep.id;
          return (
            <button
              key={ep.id}
              type="button"
              draggable
              data-xftp-tab="true"
              data-side={side}
              data-endpoint={ep.id}
              aria-pressed={active}
              onClick={() => onSelect(ep.id)}
              onDragStart={e => {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('application/x-trace-xftp-tab', JSON.stringify({ side, endpointId: ep.id }));
                onDragStart(ep.id);
              }}
              onDragEnd={() => {
                setDragOverBar(false);
                setDragOverTabId(null);
                onDragEnd();
              }}
              onDragOver={e => {
                e.preventDefault();
                e.stopPropagation();
                setDragOverTabId(ep.id);
              }}
              onDrop={e => {
                e.preventDefault();
                e.stopPropagation();
                setDragOverBar(false);
                setDragOverTabId(null);
                onDropOnTab(ep.id, readPayload(e.dataTransfer));
              }}
              title={english ? `${endpointName(ep, ep.id, true)} (drag to reorder or move to the other pane)` : `${ep.label}（可同侧拖动排序，或拖到另一侧窗格自由切换）`}
              className={`xftp-tab xftp-tab-${side}${active ? ' is-active' : ''}${isDropTarget ? ' is-drop-target' : ''}`}
            >
              <GripVertical size={11} className="xftp-tab-grip" aria-hidden="true" />
              {ep.id === 'local' ? (
                <HardDrive size={12} className="shrink-0" />
              ) : (
                <>
                  <span
                    className={`inline-block h-1.5 w-1.5 rounded-full shrink-0 ${
                      ep.connectionState === 'disconnected'
                        ? 'bg-red-400'
                        : ep.connectionState === 'reconnecting'
                          ? 'bg-amber-400 animate-pulse'
                          : 'bg-emerald-400'
                    }`}
                  />
                  <Server size={12} className="shrink-0" />
                </>
              )}
              <span data-user-content="true" className="truncate">{endpointName(ep, ep.id, english)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
