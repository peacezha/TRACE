import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Message } from '../App';

export type LabLayoutMode = 'all' | 'focus' | 'results';

export type TaskClusterBinding = {
  profileId: string;
  host: string;
  port: number;
  username: string;
  label?: string;
};

export type LabTask = {
  id: string;
  projectId: string;
  title: string;
  status: 'ready' | 'running' | 'waiting' | 'done';
  notes: string;
  todos: { id: string; text: string; done: boolean }[];
  /** Durable cluster identity this conversation belongs to (survives offline / restarts / reconnects). */
  clusterBinding?: TaskClusterBinding;
  /** ISO timestamp of last confirmed sync to cluster ~/trace_lab_conversations. */
  clusterSyncedAt?: string;
  snapshot?: {
    messages: Message[];
    activeConversationId: string | null;
    conversationContextId: string;
    conversationSummary: string;
    sessionId: string;
    /** Persisted DSH SDK session ID for seamless context continuity on task switch/reconnect. */
    dshSessionId?: string;
  };
  updatedAt: string;
};

export type LabState = {
  schema: 'trace-lab/1';
  projects: { id: string; name: string }[];
  tasks: LabTask[];
  projectId: string;
  taskId: string;
  /** Canonical profileId (`host:port:username`) of the user's default cluster. */
  defaultClusterProfileId?: string;
  storageIdentities?: Record<string, string>;
};

export const STORAGE_KEY = 'trace_lab_workspace_v1';
export const LAYOUT_STORAGE_KEY = 'trace_lab_layout';

export function initialState(): LabState {
  const task: LabTask = {
    id: crypto.randomUUID(),
    projectId: 'quick',
    title: '新的研究任务',
    status: 'ready',
    notes: '',
    todos: [],
    updatedAt: new Date().toISOString(),
  };
  return {
    schema: 'trace-lab/1',
    projects: [{ id: 'quick', name: '默认项目' }],
    tasks: [task],
    projectId: 'quick',
    taskId: task.id,
  };
}

export function readState(): LabState {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (
      s?.schema === 'trace-lab/1'
      && Array.isArray(s.projects)
      && Array.isArray(s.tasks)
      && s.tasks.some((t: LabTask) => t.id === s.taskId)
      && s.projects.some((p: { id: string }) => p.id === s.projectId)
    ) {
      return s;
    }
  } catch {
    // Recover cleanly from corrupt storage
  }
  return initialState();
}

export function readLayoutMode(): LabLayoutMode {
  try {
    const raw = localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (raw === 'focus' || raw === 'results' || raw === 'all') return raw;
  } catch { /* ignore */ }
  return 'all';
}

const SOFT_LOCAL_STORAGE_CHARS = 2_500_000;

/** Tier 1: Compact oversized tool outputs & cached thoughtSteps when localStorage approaches quota. */
function compactStateForQuota(state: LabState): LabState {
  return {
    ...state,
    tasks: state.tasks.map(task => {
      if (!task.snapshot?.messages?.length) return task;
      const isCurrent = task.id === state.taskId;
      const messages = task.snapshot.messages.map(msg => {
        const trimmedContent = msg.role === 'system' && msg.content.length > 400
          ? msg.content.slice(0, 400) + '\n…[trimmed for local cache]'
          : !isCurrent && msg.content.length > 2000
            ? msg.content.slice(0, 2000) + '\n…[trimmed for local cache]'
            : msg.content.length > 8000
              ? msg.content.slice(0, 8000) + '\n…[trimmed for local cache]'
              : msg.content;
        // 完整思维链已持久化在服务端对话存档中，localStorage 快照不再重复占用配额
        const { thoughtSteps: _omit, ...rest } = msg;
        return { ...rest, content: trimmedContent };
      });
      return {
        ...task,
        snapshot: {
          ...task.snapshot,
          messages: isCurrent ? messages.slice(-120) : messages.slice(-30),
        },
      };
    }),
  };
}

/**
 * Tier 2: Aggressive quota fallback so localStorage NEVER gets permanently locked at 5MB.
 * 已落盘（有 activeConversationId）的任务只留最近摘要指针，切回时会从服务端完整载入；
 * 未落盘草稿保留最近 40 条压缩消息，确保用户内容不丢且配额恒定在安全水位内。
 */
function minimalStateForQuota(state: LabState): LabState {
  return {
    ...state,
    tasks: state.tasks.map(task => {
      if (!task.snapshot) return task;
      const isCurrent = task.id === state.taskId;
      const hasPersistedConversation = Boolean(task.snapshot.activeConversationId);
      const keepCount = isCurrent ? (hasPersistedConversation ? 24 : 40) : (hasPersistedConversation ? 4 : 12);
      const maxLen = isCurrent ? 1500 : 400;
      const messages = (task.snapshot.messages || []).slice(-keepCount).map(msg => {
        const { thoughtSteps: _omit, ...rest } = msg;
        return {
          ...rest,
          content: msg.content.length > maxLen ? msg.content.slice(0, maxLen) + '…' : msg.content,
        };
      });
      return {
        ...task,
        snapshot: {
          ...task.snapshot,
          messages,
        },
      };
    }),
  };
}

/** Strip large transient thoughtSteps before the initial JSON.stringify (server archive keeps full chain). */
function stripThoughtStepsForStorage(state: LabState): LabState {
  let changed = false;
  const tasks = state.tasks.map(task => {
    const msgs = task.snapshot?.messages;
    if (!msgs?.length) return task;
    let taskChanged = false;
    const stripped = msgs.map(msg => {
      if (!msg.thoughtSteps || msg.thoughtSteps.length === 0) return msg;
      taskChanged = true;
      const { thoughtSteps: _omit, ...rest } = msg;
      return rest;
    });
    if (!taskChanged) return task;
    changed = true;
    return { ...task, snapshot: { ...task.snapshot!, messages: stripped } };
  });
  return changed ? { ...state, tasks } : state;
}

export function persistLabState(state: LabState): void {
  const prepared = stripThoughtStepsForStorage(state);
  const fullSerialized = JSON.stringify(prepared);
  if (fullSerialized.length <= SOFT_LOCAL_STORAGE_CHARS) {
    try {
      localStorage.setItem(STORAGE_KEY, fullSerialized);
      return;
    } catch {
      // fall through to Tier 1 compaction
    }
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(compactStateForQuota(prepared)));
    return;
  } catch {
    // fall through to Tier 2 minimal snapshot
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(minimalStateForQuota(prepared)));
}

interface LabContextValue {
  state: LabState;
  setState: React.Dispatch<React.SetStateAction<LabState>>;
  error: string;
  layout: LabLayoutMode;
  setLayout: (mode: LabLayoutMode) => void;
  panelsOpen: boolean;
  setPanelsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  togglePanels: () => void;
}

const Context = createContext<LabContextValue>(null!);

const NARROW_DOCK_QUERY = '(max-width: 1180px)';
function isNarrowDockViewport(): boolean {
  return typeof window !== 'undefined' && (window.matchMedia?.(NARROW_DOCK_QUERY).matches ?? false);
}

export function LabProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState(readState);
  const [error, setError] = useState('');
  const [layout, setLayoutState] = useState<LabLayoutMode>(readLayoutMode);
  const [panelsOpen, setPanelsOpen] = useState<boolean>(() => readLayoutMode() !== 'focus' && !isNarrowDockViewport());
  const latestStateRef = useRef(state);
  latestStateRef.current = state;

  const setLayout = useCallback((mode: LabLayoutMode) => {
    setLayoutState(mode);
    const shouldOpen = mode !== 'focus' && !isNarrowDockViewport();
    setPanelsOpen(shouldOpen);
    document.documentElement.dataset.labLayout = mode;
    document.documentElement.dataset.labPanelsOpen = shouldOpen ? 'true' : 'false';
    try { localStorage.setItem(LAYOUT_STORAGE_KEY, mode); } catch { /* ignore */ }
  }, []);

  const togglePanels = useCallback(() => {
    if (isNarrowDockViewport()) {
      setPanelsOpen(prev => {
        const next = !prev;
        if (next && layout === 'focus') {
          setLayoutState('all');
          document.documentElement.dataset.labLayout = 'all';
          try { localStorage.setItem(LAYOUT_STORAGE_KEY, 'all'); } catch { /* ignore */ }
        }
        document.documentElement.dataset.labPanelsOpen = next ? 'true' : 'false';
        return next;
      });
      return;
    }
    setLayout(layout === 'focus' ? 'all' : 'focus');
  }, [layout, setLayout]);

  useEffect(() => {
    const mq = typeof window !== 'undefined' ? window.matchMedia?.(NARROW_DOCK_QUERY) : null;
    if (!mq) return;
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) setPanelsOpen(false);
      else if (layout !== 'focus') setPanelsOpen(true);
    };
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, [layout]);

  useEffect(() => {
    document.documentElement.dataset.labLayout = layout;
    document.documentElement.dataset.labPanelsOpen = panelsOpen ? 'true' : 'false';
  }, [layout, panelsOpen]);

  // Debounce localStorage serialization so streaming chunks & typing never block the main thread.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        persistLabState(latestStateRef.current);
        setError('');
      } catch {
        setError('工作台保存失败，请导出任务备份并检查磁盘空间。');
      }
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [state]);

  useEffect(() => {
    const flush = () => {
      try { persistLabState(latestStateRef.current); } catch { /* ignore */ }
    };
    window.addEventListener('beforeunload', flush);
    return () => window.removeEventListener('beforeunload', flush);
  }, []);

  const contextValue = useMemo<LabContextValue>(
    () => ({ state, setState, error, layout, setLayout, panelsOpen, setPanelsOpen, togglePanels }),
    [state, error, layout, setLayout, panelsOpen, togglePanels],
  );

  return (
    <Context.Provider value={contextValue}>
      {children}
    </Context.Provider>
  );
}

export const useLab = () => useContext(Context);

export function openTask(id: string) {
  setTimeout(() => window.dispatchEvent(new CustomEvent('lab-task-open', { detail: id })), 0);
}

export function createTask(projectId: string, title = '新的研究任务'): LabTask {
  return {
    id: crypto.randomUUID(),
    projectId,
    title,
    status: 'ready',
    notes: '',
    todos: [],
    updatedAt: new Date().toISOString(),
  };
}

export function exportTask(task: LabTask) {
  const blob = new Blob(
    [JSON.stringify({ format: 'trace-lab-task/1', exportedAt: new Date().toISOString(), task }, null, 2)],
    { type: 'application/json' },
  );
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `TRACE-Lab-${task.title.replace(/[\\/:*?"<>|]/g, '_')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
