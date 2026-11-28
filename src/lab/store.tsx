import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Message } from '../App';

export type LabLayoutMode = 'all' | 'focus' | 'results';

export type LabTask = {
  id: string;
  projectId: string;
  title: string;
  status: 'ready' | 'running' | 'waiting' | 'done';
  notes: string;
  todos: { id: string; text: string; done: boolean }[];
  snapshot?: {
    messages: Message[];
    activeConversationId: string | null;
    conversationContextId: string;
    conversationSummary: string;
    sessionId: string;
  };
  updatedAt: string;
};

export type LabState = {
  schema: 'trace-lab/1';
  projects: { id: string; name: string }[];
  tasks: LabTask[];
  projectId: string;
  taskId: string;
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

/** Compact oversized tool outputs in inactive tasks only when localStorage hits quota. */
function compactStateForQuota(state: LabState): LabState {
  return {
    ...state,
    tasks: state.tasks.map(task => {
      if (!task.snapshot?.messages?.length) return task;
      const isCurrent = task.id === state.taskId;
      const messages = task.snapshot.messages.map(msg => {
        if (msg.role === 'system' && msg.content.length > 600) {
          return { ...msg, content: msg.content.slice(0, 600) + '\n…[trimmed for local cache]' };
        }
        if (!isCurrent && msg.content.length > 4000) {
          return { ...msg, content: msg.content.slice(0, 4000) + '\n…[trimmed for local cache]' };
        }
        return msg;
      });
      return {
        ...task,
        snapshot: {
          ...task.snapshot,
          messages: isCurrent ? messages : messages.slice(-40),
        },
      };
    }),
  };
}

export function persistLabState(state: LabState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Fallback: compact inactive snapshots before failing so user work is not lost.
    localStorage.setItem(STORAGE_KEY, JSON.stringify(compactStateForQuota(state)));
  }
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
    }, 250);
    return () => window.clearTimeout(timer);
  }, [state]);

  useEffect(() => {
    const flush = () => {
      try { persistLabState(latestStateRef.current); } catch { /* ignore */ }
    };
    window.addEventListener('beforeunload', flush);
    return () => window.removeEventListener('beforeunload', flush);
  }, []);

  return (
    <Context.Provider value={{ state, setState, error, layout, setLayout, panelsOpen, setPanelsOpen, togglePanels }}>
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
