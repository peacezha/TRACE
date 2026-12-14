import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { ARTBOARD_PRESETS, type FigureProject } from '@/shared/figureStudio';
import { FigureProjectConflict, listFigureProjects, removeFigureProject, saveFigureProject } from './api';

export interface OpenProjectRequest {
  id: string;
  nonce: number;
}

type Draft = {
  project: FigureProject;
  version: string | null;
  prompt: string;
  dirty: boolean;
  timer?: ReturnType<typeof setTimeout>;
  pending?: Promise<void>;
  deleting?: boolean;
  error?: string;
  conflict?: FigureProjectConflict;
};

function draftFor(project: FigureProject, version: string | null = project.updatedAt): Draft {
  return { project, version, prompt: '', dirty: false };
}

function newBoard(name: string, source?: FigureProject): FigureProject {
  const now = new Date().toISOString();
  return {
    artboard: { ...ARTBOARD_PRESETS[0] },
    journalStyle: 'sf-estuary',
    selectedSkillIds: [],
    dataSources: [],
    items: [],
    messages: [],
    ...source,
    id: `fig-${crypto.randomUUID()}`,
    name,
    createdAt: now,
    updatedAt: now,
  };
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : '绘图服务请求失败';
}

// Every board owns its debounce, server revision and in-flight write. A reply only
// acknowledges a snapshot; even the next keystroke can already be a newer draft.
export function useFigureProjects(request?: OpenProjectRequest | null) {
  const [drafts] = useState(() => new Map<string, Draft>());
  const current = useRef<Draft | undefined>(undefined);
  const selection = useRef(0);
  const [, refresh] = useReducer(n => n + 1, 0);
  const [loadError, setLoadError] = useState('');
  const [attempt, retryLoad] = useReducer(n => n + 1, 0);

  const flush = useCallback((draft: Draft) => {
    clearTimeout(draft.timer);
    if (draft.pending || !draft.dirty || draft.deleting || draft.conflict) return draft.pending;
    draft.error = undefined;
    draft.pending = (async () => {
      try {
        while (draft.dirty && !draft.deleting) {
          const snapshot = draft.project;
          const saved = await saveFigureProject(snapshot, draft.version);
          draft.version = saved.updatedAt;
          if (snapshot === draft.project) {
            draft.dirty = false;
            draft.project = { ...snapshot, updatedAt: saved.updatedAt };
          }
        }
      } catch (err) {
        draft.error = errorMessage(err);
        if (err instanceof FigureProjectConflict) draft.conflict = err;
      } finally {
        draft.pending = undefined;
        refresh();
      }
    })();
    refresh();
    return draft.pending;
  }, []);

  const select = useCallback((id: string) => {
    const next = drafts.get(id);
    if (!next || next.deleting) return;
    selection.current++;
    setLoadError('');
    if (current.current && current.current !== next) void flush(current.current);
    current.current = next;
    refresh();
  }, [drafts, flush]);

  useEffect(() => {
    const token = ++selection.current;
    const id = request?.id;
    if (id && drafts.has(id)) {
      select(id);
      return;
    }
    setLoadError('');
    void listFigureProjects().then(list => {
      if (selection.current !== token) return;
      // Opening a board from another workspace must not replace unsaved drafts.
      for (const project of list) {
        if (!drafts.has(project.id)) drafts.set(project.id, draftFor(project));
      }
      if (!drafts.size) {
        const board = newBoard('未命名科研画板');
        drafts.set(board.id, draftFor(board, null));
      }
      if (id && drafts.has(id)) select(id);
      else {
        if (!current.current) select(drafts.keys().next().value!);
        if (id) setLoadError('找不到指定画板，可能已被删除。');
      }
    }).catch(err => {
      if (selection.current === token) setLoadError(errorMessage(err));
    });
    return () => { selection.current++; };
  }, [attempt, request?.id, request?.nonce, drafts, select]);

  useEffect(() => {
    const flushAll = () => {
      for (const draft of drafts.values()) void flush(draft);
    };
    const warnUnsaved = (event: BeforeUnloadEvent) => {
      if (![...drafts.values()].some(d => d.dirty)) return;
      flushAll();
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warnUnsaved);
    window.addEventListener('pagehide', flushAll);
    return () => {
      window.removeEventListener('beforeunload', warnUnsaved);
      window.removeEventListener('pagehide', flushAll);
      flushAll();
    };
  }, [drafts, flush]);

  const draft = current.current;
  const change = useCallback((updater: (project: FigureProject) => FigureProject) => {
    if (!draft || current.current !== draft || draft.deleting) return;
    draft.project = updater(draft.project);
    draft.dirty = true;
    clearTimeout(draft.timer);
    if (!draft.pending && !draft.conflict) draft.timer = setTimeout(() => void flush(draft), 700);
    refresh();
  }, [draft, flush]);

  function create(copy?: Draft) {
    const board = copy
      ? newBoard(`${copy.project.name} · 副本`, copy.project)
      : newBoard(`科研绘图画板 ${drafts.size + 1}`);
    const entry = draftFor(board, null);
    entry.dirty = true;
    if (copy) {
      entry.prompt = copy.prompt;
      const remote = copy.conflict?.project;
      if (remote) drafts.set(copy.project.id, draftFor(remote));
      else drafts.delete(copy.project.id);
    }
    drafts.set(board.id, entry);
    select(board.id);
    void flush(entry);
  }

  async function remove() {
    if (!draft || draft.deleting || draft.conflict || drafts.size < 2) return;
    draft.deleting = true;
    clearTimeout(draft.timer);
    refresh();
    try {
      await draft.pending;
      if (draft.conflict) return;
      if (draft.version) await removeFigureProject(draft.project.id, draft.version);
      drafts.delete(draft.project.id);
      if (current.current === draft) select(drafts.keys().next().value!);
    } catch (err) {
      if (err instanceof FigureProjectConflict) draft.conflict = err;
      draft.error = `删除失败：${errorMessage(err)}`;
    } finally {
      draft.deleting = false;
      refresh();
    }
  }

  return {
    projects: [...drafts.values()].map(d => d.project),
    draft, select, change, create, remove, loadError, retryLoad,
    setPrompt(text: string) {
      if (!draft) return;
      draft.prompt = text;
      refresh();
    },
    dismissError() {
      if (draft) draft.error = undefined;
      refresh();
    },
    retrySave() {
      if (!draft) return;
      if (draft.conflict) create(draft);
      else void flush(draft);
    },
  };
}
