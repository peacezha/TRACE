import type { ConnectionState, FileEntry, TransferTask, ConflictPolicy } from '@/shared/fileTransfer';

export interface PaneState {
  path: string;
  entries: FileEntry[];
  selected: Set<string>;
  loading: boolean;
  error?: string;
}

export interface TransferSummary {
  active: number;
  failed: number;
  progress: number;
}

export interface ConflictRequest {
  taskId: string;
  sourcePath: string;
  targetPath: string;
  sourceSize?: number;
  existingSize: number;
  existingModifiedAt: number;
  existingKind?: 'file' | 'directory' | 'symlink';
  /** 批量传输中检测到的同名冲突总数 */
  totalConflicts?: number;
  /** 当前正在确认的是第几个冲突（从 1 开始） */
  conflictIndex?: number;
}

export interface FileTransferState {
  drawerOpen: boolean;
  maximized: boolean;
  activeProfileId: string | null;
  sessionId: string | null;
  connectionState: ConnectionState;
  local: PaneState;
  remote: PaneState;
  transfers: Record<string, TransferTask>;
  summary: TransferSummary;
  conflict: ConflictRequest | null;
}

export type FileTransferAction =
  | { type: 'drawer/open' }
  | { type: 'drawer/close' }
  | { type: 'drawer/toggleMaximize' }
  | { type: 'profile/connected'; profileId: string; sessionId: string }
  | { type: 'profile/disconnected' }
  | { type: 'connection/state'; connectionState: ConnectionState }
  | { type: 'pane/navigate'; side: 'local' | 'remote'; path: string; entries: FileEntry[]; loading?: boolean; error?: string }
  | { type: 'pane/loading'; side: 'local' | 'remote'; loading: boolean }
  | { type: 'pane/error'; side: 'local' | 'remote'; error: string }
  | { type: 'pane/select'; side: 'local' | 'remote'; paths: string[] }
  | { type: 'pane/deselectAll'; side: 'local' | 'remote' }
  | { type: 'transfer/upsert'; task: TransferTask }
  | { type: 'transfer/removed'; id: string }
  | { type: 'transfer/restored'; tasks: TransferTask[] }
  | { type: 'transfer/snapshot'; tasks: TransferTask[] }
  | { type: 'conflict/open'; request: ConflictRequest }
  | { type: 'conflict/resolve'; taskId: string; policy: ConflictPolicy }
  | { type: 'conflict/close' };

function createPaneState(): PaneState {
  return {
    path: '',
    entries: [],
    selected: new Set<string>(),
    loading: false,
    error: undefined,
  };
}

export const initialFileTransferState: FileTransferState = {
  drawerOpen: false,
  maximized: false,
  activeProfileId: null,
  sessionId: null,
  connectionState: 'disconnected',
  local: createPaneState(),
  remote: createPaneState(),
  transfers: {},
  summary: { active: 0, failed: 0, progress: 0 },
  conflict: null,
};

function computeSummary(transfers: Record<string, TransferTask>): TransferSummary {
  let active = 0;
  let failed = 0;
  let totalTransferred = 0;
  let totalBytes = 0;

  for (const task of Object.values(transfers)) {
    if (task.state === 'queued' || task.state === 'running' || task.state === 'retrying') {
      active++;
    } else if (task.state === 'failed') {
      failed++;
    }
    totalTransferred += task.transferredBytes;
    totalBytes += task.totalBytes;
  }

  const progress = totalBytes > 0 ? totalTransferred / totalBytes : 0;

  return { active, failed, progress };
}

const TERMINAL_STATES = new Set<TransferTask['state']>(['completed', 'cancelled']);

/**
 * 判断一条来自 Socket 或 HTTP 快照的任务更新是否比本地状态更新：
 * - 防止批量入队 HTTP 返回的旧 queued/running 覆盖已通过 WebSocket 到达的 completed/cancelled
 * - 允许同一毫秒内字节数推进、速率变化、目标改名或进入终态的更新生效（不再静默丢弃实时进度）
 */
function shouldAcceptTaskUpdate(
  current: TransferTask | undefined,
  incoming: TransferTask,
  allowEqualStateOverride: boolean,
): boolean {
  if (!current) return true;
  if (incoming.sessionId !== current.sessionId) return true;

  const currentTerminal = TERMINAL_STATES.has(current.state);
  const incomingTerminal = TERMINAL_STATES.has(incoming.state);

  // 已完成的任务不得被旧时间戳的非终态快照回退成 queued/running
  if (currentTerminal && !incomingTerminal && incoming.updatedAt <= current.updatedAt) {
    return false;
  }
  // 任何时候推进到终态（completed / cancelled）都必须立刻生效
  if (incomingTerminal && !currentTerminal && incoming.updatedAt >= current.updatedAt) {
    return true;
  }
  if (incoming.updatedAt > current.updatedAt) return true;
  if (incoming.updatedAt < current.updatedAt) return false;

  // updatedAt 相等时：接受进度推进、状态变化、错误/速率更新、或重命名后的目标路径变更
  if (incoming.state !== current.state) return true;
  if (incoming.transferredBytes > current.transferredBytes) return true;
  if (incoming.bytesPerSecond !== current.bytesPerSecond) return true;
  if (incoming.remotePath !== current.remotePath || incoming.localPath !== current.localPath) return true;
  if (incoming.error !== current.error) return true;
  return allowEqualStateOverride;
}

export function reduceFileTransfer(
  state: FileTransferState,
  action: FileTransferAction,
): FileTransferState {
  switch (action.type) {
    case 'drawer/open':
      return { ...state, drawerOpen: true };

    case 'drawer/close':
      return { ...state, drawerOpen: false };

    case 'drawer/toggleMaximize':
      return { ...state, maximized: !state.maximized };

    case 'profile/connected':
      return {
        ...state,
        activeProfileId: action.profileId,
        sessionId: action.sessionId,
        connectionState: 'connected',
      };

    case 'profile/disconnected':
      return {
        ...state,
        activeProfileId: null,
        sessionId: null,
        connectionState: 'disconnected',
      };

    case 'connection/state':
      return { ...state, connectionState: action.connectionState };

    case 'pane/navigate': {
      const pane = action.side === 'local' ? state.local : state.remote;
      const selected = action.path !== pane.path || action.error
        ? new Set<string>()
        : action.loading
          ? pane.selected
          : new Set(action.entries.filter(entry => pane.selected.has(entry.path)).map(entry => entry.path));
      const updatedPane: PaneState = {
        ...pane,
        path: action.path,
        entries: action.entries,
        loading: action.loading ?? false,
        error: action.error,
        selected,
      };
      return {
        ...state,
        [action.side === 'local' ? 'local' : 'remote']: updatedPane,
      };
    }

    case 'pane/loading': {
      const pane = action.side === 'local' ? state.local : state.remote;
      const updatedPane: PaneState = { ...pane, loading: action.loading };
      return {
        ...state,
        [action.side === 'local' ? 'local' : 'remote']: updatedPane,
      };
    }

    case 'pane/error': {
      const pane = action.side === 'local' ? state.local : state.remote;
      const updatedPane: PaneState = {
        ...pane,
        error: action.error,
        loading: false,
      };
      return {
        ...state,
        [action.side === 'local' ? 'local' : 'remote']: updatedPane,
      };
    }

    case 'pane/select': {
      const pane = action.side === 'local' ? state.local : state.remote;
      const nextSelected = new Set(pane.selected);
      for (const p of action.paths) {
        nextSelected.add(p);
      }
      const updatedPane: PaneState = { ...pane, selected: nextSelected };
      return {
        ...state,
        [action.side === 'local' ? 'local' : 'remote']: updatedPane,
      };
    }

    case 'pane/deselectAll': {
      const pane = action.side === 'local' ? state.local : state.remote;
      const updatedPane: PaneState = { ...pane, selected: new Set<string>() };
      return {
        ...state,
        [action.side === 'local' ? 'local' : 'remote']: updatedPane,
      };
    }

    case 'transfer/upsert': {
      const current = state.transfers[action.task.id];
      if (!shouldAcceptTaskUpdate(current, action.task, true)) return state;
      const nextTransfers = {
        ...state.transfers,
        [action.task.id]: action.task,
      };
      return {
        ...state,
        transfers: nextTransfers,
        summary: computeSummary(nextTransfers),
      };
    }

    case 'transfer/removed': {
      const nextTransfers = { ...state.transfers };
      delete nextTransfers[action.id];
      return {
        ...state,
        transfers: nextTransfers,
        summary: computeSummary(nextTransfers),
      };
    }

    case 'transfer/restored': {
      const nextTransfers = { ...state.transfers };
      for (const task of action.tasks) {
        // Pause incomplete tasks on restore
        const taskToStore =
          task.state === 'running'
            ? { ...task, state: 'paused' as const }
            : task;
        nextTransfers[task.id] = taskToStore;
      }
      return {
        ...state,
        transfers: nextTransfers,
        summary: computeSummary(nextTransfers),
      };
    }

    case 'transfer/snapshot': {
      const nextTransfers = { ...state.transfers };
      let changed = false;
      for (const task of action.tasks) {
        const current = nextTransfers[task.id];
        if (shouldAcceptTaskUpdate(current, task, false)) {
          nextTransfers[task.id] = task;
          changed = true;
        }
      }
      if (!changed) return state;
      return { ...state, transfers: nextTransfers, summary: computeSummary(nextTransfers) };
    }

    case 'conflict/open':
      return { ...state, conflict: action.request };

    case 'conflict/resolve': {
      const task = state.transfers[action.taskId];
      if (!task) return state;
      const updatedTask: TransferTask = {
        ...task,
        conflictPolicy: action.policy,
      };
      const nextTransfers = {
        ...state.transfers,
        [action.taskId]: updatedTask,
      };
      return {
        ...state,
        transfers: nextTransfers,
        conflict: null,
      };
    }

    case 'conflict/close':
      return { ...state, conflict: null };

    default:
      return state;
  }
}
