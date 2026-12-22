import { useSyncExternalStore } from 'react';
import type { LearnProgressEvent } from '@/shared/workflow';
import type { LearnFromPaperResult } from './api';

export interface LearnSessionSnapshot {
  active: boolean;
  jobId: number;
  sourceSummary: string;
  status: string;
  progress: LearnProgressEvent | null;
  elapsed: number;
  error: string;
  completedResult: LearnFromPaperResult | null;
}

type Listener = () => void;

const CLIENT_TIMEOUT_MS = 7 * 60_000;

let state: LearnSessionSnapshot = {
  active: false,
  jobId: 0,
  sourceSummary: '',
  status: '',
  progress: null,
  elapsed: 0,
  error: '',
  completedResult: null,
};

let controller: AbortController | null = null;
let elapsedTimer: ReturnType<typeof setInterval> | null = null;
let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
let nextJobId = 1;
const listeners = new Set<Listener>();

function emit(): void {
  for (const listener of listeners) listener();
}

function patch(partial: Partial<LearnSessionSnapshot>): void {
  state = { ...state, ...partial };
  emit();
}

function clearTimers(): void {
  if (elapsedTimer) { clearInterval(elapsedTimer); elapsedTimer = null; }
  if (timeoutTimer) { clearTimeout(timeoutTimer); timeoutTimer = null; }
}

export function getLearnSessionSnapshot(): LearnSessionSnapshot {
  return state;
}

export function subscribeLearnSession(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLearnSession(): LearnSessionSnapshot {
  return useSyncExternalStore(subscribeLearnSession, getLearnSessionSnapshot, getLearnSessionSnapshot);
}

export function cancelActiveLearnSession(reason?: string): void {
  if (!state.active) return;
  clearTimers();
  const activeController = controller;
  controller = null;
  activeController?.abort();
  patch({
    active: false,
    status: '',
    progress: null,
    error: reason || '',
  });
}

export function consumeCompletedLearnResult(): LearnFromPaperResult | null {
  const result = state.completedResult;
  if (result) patch({ completedResult: null });
  return result;
}

export function clearLearnSessionError(): void {
  if (state.error) patch({ error: '' });
}

/**
 * Run a literature-learning job outside React component lifecycle so tab/view switches
 * never kill in-flight extractions, duplicate submissions are blocked, and AbortController cancels cleanly.
 */
export async function runLearnSessionTask(
  sourceSummary: string,
  initialStatus: string,
  runner: (ctx: {
    signal: AbortSignal;
    setStatus: (status: string) => void;
    setProgress: (event: LearnProgressEvent) => void;
  }) => Promise<LearnFromPaperResult>,
  fallbackError = '文献学习失败',
): Promise<LearnFromPaperResult | null> {
  if (state.active) return null;

  const jobId = nextJobId++;
  const abortController = new AbortController();
  controller = abortController;
  clearTimers();

  const startedAt = Date.now();
  patch({
    active: true,
    jobId,
    sourceSummary,
    status: initialStatus,
    progress: { stage: 'source', label: initialStatus, percent: 4 },
    elapsed: 0,
    error: '',
    completedResult: null,
  });

  elapsedTimer = setInterval(() => {
    if (state.active && state.jobId === jobId) {
      patch({ elapsed: Math.floor((Date.now() - startedAt) / 1000) });
    }
  }, 1000);

  let clientTimedOut = false;
  timeoutTimer = setTimeout(() => {
    if (state.active && state.jobId === jobId) {
      clientTimedOut = true;
      abortController.abort();
    }
  }, CLIENT_TIMEOUT_MS);

  try {
    const result = await runner({
      signal: abortController.signal,
      setStatus: (status) => {
        if (state.active && state.jobId === jobId) patch({ status });
      },
      setProgress: (progress) => {
        if (state.active && state.jobId === jobId) {
          patch({
            progress,
            status: progress.detail ? `${progress.label}（${progress.detail}）` : progress.label,
          });
        }
      },
    });
    if (state.jobId !== jobId || abortController.signal.aborted) return null;
    clearTimers();
    controller = null;
    patch({
      active: false,
      status: '',
      progress: null,
      error: '',
      completedResult: result,
    });
    return result;
  } catch (err: any) {
    if (state.jobId !== jobId) return null;
    clearTimers();
    controller = null;
    if (abortController.signal.aborted && !clientTimedOut) {
      patch({ active: false, status: '', progress: null });
      return null;
    }
    const message = clientTimedOut
      ? '文献学习超过 7 分钟未响应，已自动停止；请重试或缩短输入内容。'
      : (err?.message || fallbackError);
    patch({
      active: false,
      status: '',
      progress: null,
      error: message,
    });
    return null;
  }
}
