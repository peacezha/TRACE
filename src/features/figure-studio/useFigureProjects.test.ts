// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ARTBOARD_PRESETS, type FigureProject } from '@/shared/figureStudio';
import { useFigureProjects, type OpenProjectRequest } from './useFigureProjects';

function board(id: string): FigureProject {
  return {
    id, name: id,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    artboard: ARTBOARD_PRESETS[0], journalStyle: 'nature',
    items: [], selectedSkillIds: [], dataSources: [], messages: [],
  };
}

function deferredResponse() {
  let resolve!: (res: Response) => void;
  const promise = new Promise<Response>(done => { resolve = done; });
  return { promise, resolve };
}

const a = board('a');
const b = board('b');
const fetchMock = vi.fn<typeof fetch>();
const requestBody = (index: number) => JSON.parse(String(fetchMock.mock.calls[index][1]?.body));
const rename = (name: string) => (project: FigureProject) => ({ ...project, name });

async function setup(request?: OpenProjectRequest) {
  fetchMock.mockResolvedValueOnce(Response.json({ projects: [a, b] }));
  const hook = renderHook((req?: OpenProjectRequest) => useFigureProjects(req), { initialProps: request });
  await act(async () => {});
  return hook;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchMock.mockReset());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Figure Studio project drafts', () => {
  it('serializes saves per board, chains server revisions and never replaces newer edits or prompts', async () => {
    const { result } = await setup();
    const first = deferredResponse();
    const second = deferredResponse();
    fetchMock.mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(Response.json({ project: { ...b, updatedAt: 'b1' } }))
      .mockReturnValueOnce(second.promise);
    act(() => {
      result.current.change(rename('first'));
      result.current.setPrompt('draft A');
      vi.advanceTimersByTime(700);
      result.current.change(rename('newest'));
      result.current.select('b');
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(requestBody(1)).toMatchObject({ project: { name: 'first' }, expectedUpdatedAt: a.updatedAt });
    await act(async () => {
      result.current.change(rename('other'));
      result.current.setPrompt('draft B');
      vi.advanceTimersByTime(700);
    });
    expect(result.current.draft?.project.name).toBe('other');
    expect(result.current.draft?.dirty).toBe(false);
    await act(async () => first.resolve(Response.json({ project: { ...a, updatedAt: 'a1' } })));
    expect(requestBody(3)).toMatchObject({ project: { name: 'newest' }, expectedUpdatedAt: 'a1' });
    expect(result.current.draft?.prompt).toBe('draft B');
    act(() => result.current.select('a'));
    expect(result.current.draft?.prompt).toBe('draft A');
    expect(result.current.draft?.dirty).toBe(true);
    await act(async () => second.resolve(Response.json({ project: { ...a, updatedAt: 'a2' } })));
    expect(result.current.draft?.project).toMatchObject({ name: 'newest', updatedAt: 'a2' });
    expect(result.current.draft?.dirty).toBe(false);
  });

  it('waits for the in-flight PUT before DELETE and ignores stale project lists', async () => {
    const { result } = await setup();
    const first = deferredResponse();
    fetchMock.mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(Response.json({ projects: [b] }))
      .mockResolvedValueOnce(Response.json({ project: { ...b, updatedAt: 'b1' } }));
    act(() => {
      result.current.change(rename('first'));
      vi.advanceTimersByTime(700);
      result.current.change(rename('will delete'));
      void result.current.remove();
      result.current.select('b');
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    act(() => result.current.change(rename('keep me')));
    await act(async () => first.resolve(Response.json({ project: { ...a, updatedAt: 'a:1' } })));
    expect(fetchMock).toHaveBeenNthCalledWith(3, '/api/figure-studio/projects/a?expectedUpdatedAt=a%3A1', { method: 'DELETE' });
    expect(result.current.projects.map(p => p.name)).toEqual(['keep me']);
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(requestBody(3).project.id).toBe('b');
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('keeps a conflicting draft recoverable as a new project alongside the latest remote version', async () => {
    const { result } = await setup();
    fetchMock.mockResolvedValueOnce(Response.json({
      code: 'figure_project_conflict', error: 'conflict', project: { ...a, name: 'remote' },
    }, { status: 409 }));
    await act(async () => {
      result.current.change(rename('mine'));
      vi.advanceTimersByTime(700);
    });
    expect(result.current.draft?.error).toBe('conflict');
    act(() => {
      result.current.change(rename('still mine'));
      vi.advanceTimersByTime(900);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fetchMock.mockImplementationOnce(async (_, init) => Response.json(JSON.parse(String(init?.body))));
    await act(async () => result.current.retrySave());
    expect(requestBody(2).expectedUpdatedAt).toBeNull();
    expect(requestBody(2).project.id).not.toEqual(a.id);
    expect(result.current.projects.map(p => p.name)).toEqual(['remote', 'b', 'still mine · 副本']);
    expect(result.current.draft?.dirty).toBe(false);
  });

  it('retries an unacknowledged save with the same server version', async () => {
    const { result } = await setup();
    fetchMock.mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(Response.json({ project: { ...a, updatedAt: 'a1' } }));
    await act(async () => {
      result.current.change(rename('draft'));
      vi.advanceTimersByTime(700);
    });
    expect(result.current.draft?.error).toContain('保存确认');
    expect(result.current.draft?.dirty).toBe(true);
    await act(async () => result.current.retrySave());
    expect(requestBody(2)).toEqual(requestBody(1));
    expect(result.current.draft?.dirty).toBe(false);
  });

  it('opens a requested board at startup, ignores outdated loads and merges new boards without refreshing existing drafts', async () => {
    const { result, rerender } = await setup({ id: 'b', nonce: 1 });
    expect(result.current.draft?.project.id).toBe('b');
    rerender({ id: 'a', nonce: 2 });
    expect(result.current.draft?.project.id).toBe('a');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const delayed = deferredResponse();
    fetchMock.mockReturnValueOnce(delayed.promise)
      .mockResolvedValueOnce(Response.json({ projects: [board('d'), a] }))
      .mockResolvedValueOnce(Response.json({ project: { ...a, updatedAt: 'a1' } }));
    act(() => result.current.change(rename('draft')));
    rerender({ id: 'c', nonce: 3 });
    rerender({ id: 'd', nonce: 4 });
    await act(async () => delayed.resolve(Response.json({ projects: [board('c')] })));
    expect(result.current.draft?.project.id).toBe('d');
    expect(result.current.projects.map(p => p.name)).toEqual(['draft', 'b', 'd']);
    expect(requestBody(3).project.name).toBe('draft');
  });

  it('surfaces load errors without creating an empty board, and flushes the last change on unmount', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    const { result, unmount } = await setup();
    expect(result.current.loadError).toBe('offline');
    expect(result.current.projects).toEqual([]);
    await act(async () => result.current.retryLoad());
    fetchMock.mockResolvedValueOnce(Response.json({ project: { ...a, updatedAt: 'a1' } }));
    act(() => result.current.change(rename('last edit')));
    unmount();
    expect(requestBody(2).project.name).toBe('last edit');
  });
});
