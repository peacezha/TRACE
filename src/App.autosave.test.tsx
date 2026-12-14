// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App, { type Message } from './App';
import { LabProvider } from './lab/store';
import type { LoginCredentials } from './loginTrust';

// Keep the real login request, resource selection, task store, save queue and error banner.
// No socket, login or conversation request can leave this test.
const listeners = vi.hoisted(() => new Map<string, (event: unknown) => void>());
vi.mock('socket.io-client', () => ({
  io: () => ({
    on: (name: string, fn: (event: unknown) => void) => listeners.set(name, fn),
    off: (name: string) => listeners.delete(name),
    disconnect: () => {},
  }),
}));
vi.mock('./lab/LabSidebar', () => ({
  default: ({ onAddCluster }: { onAddCluster: () => void }) => <button onClick={onAddCluster}>添加测试集群</button>,
}));
vi.mock('./components/LoginForm', () => ({
  default: ({ onLogin }: { onLogin: (info: LoginCredentials) => void }) => (
    <button onClick={() => onLogin({ host: 'test.invalid', port: '22', username: 'test', password: '', verificationCode: '' })}>
      模拟登录
    </button>
  ),
}));
vi.mock('./components/AIChat', () => ({
  default: ({ sessionId, activeConversationId, messages, onMessagesChange }: {
    sessionId: string; activeConversationId: string | null; messages: Message[]; onMessagesChange: (next: Message[]) => void;
  }) => (
    <button data-id={activeConversationId} onClick={() => onMessagesChange([
      ...messages, { role: 'user', content: '模拟消息 ' + (messages.length + 1) },
    ])}>发送到 {sessionId}</button>
  ),
}));
vi.mock('./lab/LabPanels', () => ({ default: () => null, LabHeader: () => null }));
vi.mock('./components/ClusterConsole', () => ({ default: () => null }));
vi.mock('./components/ComputeBackendDrawer', () => ({ default: () => null }));
vi.mock('./components/ClusterJobStatusBar', () => ({ default: () => null }));
vi.mock('./components/TerminalAI', () => ({ default: () => null }));
vi.mock('./components/JobsPanel', () => ({ default: () => null }));
vi.mock('./components/JobToastStack', () => ({ default: () => null }));
vi.mock('./components/WorkflowPanel', () => ({ default: () => null }));
vi.mock('./components/FlowRunnerDrawer', () => ({ default: () => null }));
vi.mock('./components/WebPanelDrawer', () => ({ default: () => null }));
vi.mock('./components/QQBotSettingsDialog', () => ({ default: () => null }));
vi.mock('./components/UpdateCenterDialog', () => ({ default: () => null }));
vi.mock('./components/PublicClusterFiles', () => ({ default: () => null }));
vi.mock('./features/file-transfer/FilePreview', () => ({ default: () => null }));
vi.mock('./features/file-transfer/FileTransferWorkspace', () => ({ default: () => null }));
vi.mock('./hooks/useAllClusterJobs', () => ({ useAllClusterJobs: () => ({ bySessionId: {} }) }));
vi.mock('./hooks/useJobNotificationCenter', () => ({ useJobNotificationCenter: () => ({ toasts: [] }) }));
vi.mock('./i18n', () => ({ useI18n: () => ({ isEnglish: false, t: (text: string) => text }) }));

const session = 'test-cluster';
const local = 'local-workbench';
const send = '发送到 ' + session;
const banner = 'autosave-failure-banner';
const click = async (name: string) => {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
};
const flushDebounce = () => act(async () => { await vi.advanceTimersByTimeAsync(1_300); });

async function login() {
  const writes: { url: string; method: string; sessionId: string | null; body: { contextKey: string; messages: Message[]; scopeKey?: string } }[] = [];
  let fail = true;
  const request = vi.fn(async (url: string, init: RequestInit = {}) => {
    if (url === '/api/login') return Response.json({ success: true, sessionId: session, home: '/fake' });
    if (url === '/api/ai/active-runs') return Response.json({ success: true, runs: [] });
    if (url === '/api/reconnect') return Response.json({ success: true });
    if (url.startsWith('/api/conversations') && init.body) {
      const sessionId = new Headers(init.headers).get('X-SSH-Session-Id');
      const body = JSON.parse(String(init.body));
      writes.push({ url, sessionId, method: init.method || 'GET', body });
      if (sessionId === session && fail) return Response.json({ success: false, error: 'Failure' }, { status: 500 });
      const id = init.method === 'POST' ? 'remote-record' : url.split('/').at(-1);
      return Response.json({ success: true, conversation: { ...body, id } });
    }
    throw new Error('Unexpected request: ' + url);
  });
  vi.stubGlobal('fetch', request);
  render(<LabProvider><App /></LabProvider>);
  await click('添加测试集群');
  await click('模拟登录');
  expect(screen.getByRole('button', { name: send })).toBeInTheDocument();
  return { writes, request, recover: () => { fail = false; } };
}

describe('conversation autosave in the desktop workspace', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
  });
  afterEach(() => {
    cleanup();
    listeners.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('keeps the failed remote save pending while updating one separate local backup', async () => {
    const { writes, recover } = await login();
    const log = console.error;
    vi.spyOn(console, 'error').mockImplementation((tag, ...args) => {
      if (tag !== '[saveConversation]' && tag !== '[autoSaveConversation]') log(tag, ...args);
    });
    await click(send);
    await flushDebounce();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ url: '/api/conversations', method: 'POST', sessionId: session });
    expect(screen.getByTestId(banner)).toHaveTextContent('集群未确认保存');
    expect(screen.getByTestId(banner)).not.toHaveTextContent(/Failure/i);
    await click('存到本地');
    expect(screen.getByTestId(banner)).toHaveTextContent('原对话仍待同步');
    expect(writes[1]).toMatchObject({ method: 'PUT', sessionId: local, body: { scopeKey: local, messages: writes[0].body.messages } });
    expect(writes[1].url).toMatch(/^\/api\/conversations\/local-backup-[\w-]+$/);
    await click(send);
    await click('更新本地副本');
    expect(writes[2]).toMatchObject({ method: 'PUT', sessionId: local, url: writes[1].url });
    expect(writes[2].body.messages.map(m => m.content)).toEqual(['模拟消息 1', '模拟消息 2']);
    expect(screen.getByTestId(banner)).toHaveTextContent('原对话仍待同步');
    recover();
    await click('重试保存');
    await flushDebounce();
    expect(writes).toHaveLength(4);
    expect(writes[3]).toMatchObject({
      method: 'POST', sessionId: session, url: '/api/conversations',
      body: { contextKey: writes[0].body.contextKey, messages: writes[2].body.messages },
    });
    expect(screen.queryByTestId(banner)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: send })).toHaveAttribute('data-id', 'remote-record');
  });

  it('holds a disconnected draft and flushes it once after the user reconnects', async () => {
    const { writes, recover, request } = await login();
    recover();
    act(() => { listeners.get('cluster:status')!({ sessionId: session, state: 'disconnected' }); });
    await click(send);
    await flushDebounce();
    expect(writes).toHaveLength(0);
    await click('重连并同步');
    await flushDebounce();
    expect(request.mock.calls.filter(([url]) => url === '/api/reconnect')).toHaveLength(1);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ method: 'POST', sessionId: session, body: { messages: [{ content: '模拟消息 1' }] } });
    expect(screen.queryByTestId(banner)).not.toBeInTheDocument();
  });
});
