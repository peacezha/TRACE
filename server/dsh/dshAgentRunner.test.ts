import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const harness = {
  calls: [] as string[],
  eventSubs: new Set<(n: { sessionId: string; event: any }) => void>(),
  exitSubs: new Set<(code: number | null, signal: NodeJS.Signals | null) => void>(),
  queryCompletedSubs: new Set<(n: any) => void>(),
  subagentStartedSubs: new Set<(n: any) => void>(),
  subagentFinishedSubs: new Set<(n: any) => void>(),
  activeLeases: 0,
  resumeError: undefined as Error | undefined,
  probe: 'idle' as 'idle' | 'running' | 'unknown',
  promptError: undefined as Error | undefined,
  lastPromptText: undefined as string | undefined,
  lastPromptOpts: undefined as any,
  lastQueryOpts: undefined as any,
};

function emit(sessionId: string, event: any) {
  for (const cb of [...harness.eventSubs]) cb({ sessionId, event });
}

function emitExit(code: number | null, signal: NodeJS.Signals | null = null) {
  for (const cb of [...harness.exitSubs]) cb(code, signal);
}

function emitQueryCompleted(note: any) {
  for (const cb of [...harness.queryCompletedSubs]) cb(note);
}

function emitSubagentStarted(note: any) {
  for (const cb of [...harness.subagentStartedSubs]) cb(note);
}

function emitSubagentFinished(note: any) {
  for (const cb of [...harness.subagentFinishedSubs]) cb(note);
}

const sidecarMocks = {
  stopSidecar: vi.fn(),
};

vi.mock('./dshSidecar', () => ({
  ensureSidecar: vi.fn(async () => ({ ok: true, baseUrl: 'sdk+stdio://local' })),
  getSidecarClient: vi.fn(() => fakeClient),
  getActiveSidecarLeaseCount: vi.fn(() => harness.activeLeases),
  stopSidecar: vi.fn(() => sidecarMocks.stopSidecar()),
  acquireSidecarLease: vi.fn(() => {
    harness.activeLeases++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      harness.activeLeases = Math.max(0, harness.activeLeases - 1);
    };
  }),
}));

const fakeClient = {
  isAlive: true,
  resume: vi.fn(async (_sessionId: string) => {
    harness.calls.push('resume');
    if (harness.resumeError) throw harness.resumeError;
  }),
  setWorkingDirectory: vi.fn(async (sessionId: string, dir: string) => {
    harness.calls.push('set-cwd');
    return dir;
  }),
  prompt: vi.fn(async (opts: { sessionId: string; text: string; images?: any[]; timeZone?: string }) => {
    harness.calls.push('prompt');
    harness.lastPromptText = opts.text;
    harness.lastPromptOpts = opts;
    if (harness.promptError) throw harness.promptError;
    return { messageId: 'msg-1' };
  }),
  query: vi.fn(async (opts: { sessionId: string; text: string; images?: any[]; timeZone?: string }) => {
    harness.calls.push('query');
    harness.lastQueryOpts = opts;
    return { kind: 'command' as const, execution: { commandId: 'cmd-1', result: { kind: 'success', text: 'Compacted 6 history items (~3200 tokens).' } } };
  }),
  probeSession: vi.fn(async (_sessionId: string, _timeoutMs?: number) => harness.probe),
  sessionStatusOf: vi.fn((_sessionId: string) => undefined as 'idle' | 'running' | undefined),
  onSessionEvent: vi.fn((cb: (n: { sessionId: string; event: any }) => void) => {
    harness.eventSubs.add(cb);
    return () => { harness.eventSubs.delete(cb); };
  }),
  onQueryCompleted: vi.fn((cb: (n: any) => void) => {
    harness.queryCompletedSubs.add(cb);
    return () => { harness.queryCompletedSubs.delete(cb); };
  }),
  onSubagentStarted: vi.fn((cb: (n: any) => void) => {
    harness.subagentStartedSubs.add(cb);
    return () => { harness.subagentStartedSubs.delete(cb); };
  }),
  onSubagentFinished: vi.fn((cb: (n: any) => void) => {
    harness.subagentFinishedSubs.add(cb);
    return () => { harness.subagentFinishedSubs.delete(cb); };
  }),
  onExit: vi.fn((cb: (code: number | null, signal: NodeJS.Signals | null) => void) => {
    harness.exitSubs.add(cb);
    return () => { harness.exitSubs.delete(cb); };
  }),
};

import { buildDshPriorTurnsBlock, cancelDshConversationSession, isDshNativeSlashCommand, runDshAgent } from './dshAgentRunner';
import { ensureSidecar } from './dshSidecar';
import {
  clearDshSessionCancelled,
  getDshSessionBinding,
  getDshInteractionHandler,
  isDshSessionCancelled,
  subscribeDshCancelEvents,
} from './bridgeState';
import { initJobAgentBindings } from './jobAgentBindings';

const tempDirs: string[] = [];

afterEach(() => {
  harness.calls.length = 0;
  harness.eventSubs.clear();
  harness.exitSubs.clear();
  harness.queryCompletedSubs.clear();
  harness.subagentStartedSubs.clear();
  harness.subagentFinishedSubs.clear();
  harness.activeLeases = 0;
  harness.resumeError = undefined;
  harness.promptError = undefined;
  harness.probe = 'idle';
  harness.lastPromptText = undefined;
  harness.lastPromptOpts = undefined;
  harness.lastQueryOpts = undefined;
  vi.clearAllMocks();
  vi.useRealTimers();
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function pendingRun(overrides: Record<string, any> = {}) {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'trace_lab-dsh-sdk-'));
  tempDirs.push(dataRoot);
  initJobAgentBindings(dataRoot);
  const sent: any[] = [];
  const abort = new AbortController();
  const promise = runDshAgent({
    send: event => sent.push(event), requestAbort: abort.signal, requestId: 'sdk-test',
    profile: { provider: 'deepseek', model: 'test', apiKey: 'sk-test-only' },
    userText: '继续', locale: 'zh-CN', sshSessionId: 'ssh-test', conversationKey: 'test-sdk',
    dataRoot, pluginSourceDir: '/plugin', skillDirs: [],
    onConfirm: async () => false, onQuestion: async () => null, ...overrides,
  });
  return { promise, sent, abort, dataRoot };
}

/** 等 prompt 真正发出（start() 是异步的）。 */
async function waitForPrompt() {
  await vi.waitFor(() => expect(harness.calls).toContain('prompt'));
}

/** 取 runner 为会话注册的交互处理器（bridgeState 是真实实现）。 */
function interaction(sessionId: string) {
  const handler = getDshInteractionHandler(sessionId);
  if (!handler) throw new Error('no interaction handler registered for ' + sessionId);
  return handler;
}

describe('runDshAgent (sdk channel)', () => {
  it.each([
    [undefined, 'https://api.deepseek.com/anthropic'],
    ['https://api.deepseek.com', 'https://api.deepseek.com/anthropic'],
    ['https://api.deepseek.com/v1/', 'https://api.deepseek.com/anthropic'],
    ['https://api.deepseek.com/anthropic', 'https://api.deepseek.com/anthropic'],
    ['https://gateway.example/tenant-a/v1/', 'https://gateway.example/tenant-a/v1'],
  ])('starts SDK turns with the Messages root for %s', async (baseUrl, expected) => {
    const profile = { provider: 'deepseek', model: 'deepseek-flash', apiKey: 'fake-turn-key', baseUrl };
    const run = pendingRun({ profile });
    await waitForPrompt();
    const sessionId = fakeClient.prompt.mock.calls[0][0].sessionId;
    emit(sessionId, { type: 'turn/end', data: { reason: { kind: 'aborted' } } });
    await run.promise;

    expect(ensureSidecar).toHaveBeenCalledTimes(1);
    expect(ensureSidecar).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'deepseek-official',
      model: profile.model,
      extraEnv: { DEEPSEEK_BASE_URL: expected, DEEPSEEK_API_KEY: profile.apiKey },
    }));
    expect(profile.baseUrl).toBe(baseUrl);
    expect(harness.lastPromptText).not.toContain(profile.apiKey);
    expect(JSON.stringify(run.sent)).not.toContain(profile.apiKey);
    expect(getDshSessionBinding(sessionId)?.resume?.profile).not.toHaveProperty('apiKey');
  });

  it('keeps the official Messages endpoint for a turn using DSH-managed credentials', async () => {
    const run = pendingRun({
      profile: { provider: 'deepseek', model: 'deepseek-flash', baseUrl: 'https://api.deepseek.com/v1' },
    });
    await waitForPrompt();
    const sessionId = fakeClient.prompt.mock.calls[0][0].sessionId;
    emit(sessionId, { type: 'turn/end', data: { reason: { kind: 'aborted' } } });
    await run.promise;
    expect(ensureSidecar).toHaveBeenCalledWith(expect.objectContaining({
      extraEnv: { DEEPSEEK_BASE_URL: 'https://api.deepseek.com/anthropic' },
    }));
  });

  it('does not start a custom gateway with an inherited API key', async () => {
    const run = pendingRun({
      profile: { provider: 'deepseek', model: 'deepseek-flash', baseUrl: 'https://gateway.example/v1' },
    });
    expect(await run.promise).toBe('completed');
    expect(run.sent.at(-1)).toMatchObject({ type: 'error', error: expect.stringContaining('API Key') });
    expect(ensureSidecar).not.toHaveBeenCalled();
  });

  it('falls back to legacy without an active SSH session instead of throwing', async () => {
    const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'trace_lab-dsh-nosession-'));
    tempDirs.push(dataRoot);
    const sent: any[] = [];
    const outcome = await runDshAgent({
      send: event => sent.push(event),
      requestAbort: new AbortController().signal,
      requestId: 'request-no-ssh',
      profile: { provider: 'deepseek', model: 'deepseek-flash', apiKey: 'sk-test-only' },
      userText: '测试',
      locale: 'zh-CN',
      conversationKey: 'conversation-no-ssh',
      dataRoot,
      pluginSourceDir: '/plugin',
      skillDirs: ['/skills'],
      onConfirm: async () => false,
      onQuestion: async () => null,
    });

    expect(outcome).toBe('fallback');
    expect(sent.some(e => e?.type === 'error')).toBe(false);
    expect(ensureSidecar).not.toHaveBeenCalled();
  });

  it('subscribes before prompting and streams assistant message + done', async () => {
    const run = pendingRun();
    await vi.waitFor(() => expect(fakeClient.onSessionEvent).toHaveBeenCalled());
    await waitForPrompt();
    // 全新会话不经过 resume；resume 的复用路径由 mapping 测试覆盖。
    expect(fakeClient.resume).not.toHaveBeenCalled();
    expect(fakeClient.setWorkingDirectory).toHaveBeenCalled();
    emit('dsh-sess-unknown', { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'noise' }] } } });
    const sessionId = fakeClient.prompt.mock.calls[0][0].sessionId;
    emit(sessionId, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '已收到' }] } } });
    emit(sessionId, { type: 'turn/end', data: { reason: { kind: 'completed' } } });
    await run.promise;
    expect(run.sent).toContainEqual({ type: 'content', content: '已收到' });
    expect(run.sent).toContainEqual({ type: 'done', content: '已收到', authoritative: true, requestId: 'sdk-test' });
    expect(harness.lastPromptText).toContain('![描述](路径)');
    expect(harness.lastPromptText).toContain('临时 HTTP 服务');
    expect(harness.lastPromptText).not.toContain('智能体质量契约');
  });

  it('persists the conversation→session mapping and reuses it on the next run', async () => {
    const first = pendingRun({ conversationKey: 'map-test' });
    const dataRoot = first.dataRoot;
    await vi.waitFor(() => expect(fakeClient.onSessionEvent).toHaveBeenCalled());
    await waitForPrompt();
    const sessionId = fakeClient.prompt.mock.calls[0][0].sessionId;
    emit(sessionId, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'ok' }] } } });
    emit(sessionId, { type: 'turn/end', data: { reason: { kind: 'completed' } } });
    await first.promise;
    const map = JSON.parse(fs.readFileSync(path.join(dataRoot, 'dsh-sessions.json'), 'utf8'));
    expect(map['map-test']).toBe(sessionId);

    const second = pendingRun({ conversationKey: 'map-test', dataRoot });
    await vi.waitFor(() => expect(fakeClient.prompt).toHaveBeenCalledTimes(2));
    expect(fakeClient.prompt.mock.calls[1][0].sessionId).toBe(sessionId);
    emit(sessionId, { type: 'turn/end', data: { reason: { kind: 'aborted' } } });
    await second.promise;
  });

  it('creates a fresh session when the mapped one cannot be resumed', async () => {
    const run = pendingRun({ conversationKey: 'resume-fail' });
    harness.resumeError = new Error('session not found');
    await vi.waitFor(() => expect(fakeClient.onSessionEvent).toHaveBeenCalled());
    await waitForPrompt();
    const sessionId = fakeClient.prompt.mock.calls[0][0].sessionId;
    expect(sessionId).toMatch(/^trace_lab-/);
    emit(sessionId, { type: 'turn/end', data: { reason: { kind: 'aborted' } } });
    await run.promise;
  });

  it('never enqueues a duplicate prompt behind a running worker', async () => {
    harness.probe = 'running';
    const run = pendingRun();
    await run.promise;
    expect(harness.calls).not.toContain('prompt');
    expect(run.sent).toContainEqual(expect.objectContaining({
      type: 'error',
      code: 'dsh_session_busy',
      dshSessionId: expect.any(String),
      outcome: 'unverified',
      error: expect.stringContaining('未重复提交'),
    }));
  });

  it('answers a user question through the interaction handler and never resubmits', async () => {
    const onQuestion = vi.fn(async ({ questions }: any) => ({
      answers: [{ id: questions[0].id, selected: ['A', 'B'], custom: 'Keep control' }],
    }));
    const run = pendingRun({ onQuestion });
    await vi.waitFor(() => expect(fakeClient.onSessionEvent).toHaveBeenCalled());
    await waitForPrompt();
    const sessionId = fakeClient.prompt.mock.calls[0][0].sessionId;
    const answer = await interaction(sessionId).onQuestions({
      requestId: 'q-1', sessionId,
      questions: [{ id: 'samples', question: 'Which samples?', multiSelect: true, options: [{ label: 'A', description: 'Preserve the matched control.' }, { label: 'B' }] }],
    });
    expect(answer).toEqual({ answers: [{ id: 'samples', selected: ['A', 'B'], custom: 'Keep control' }] });
    expect(onQuestion).toHaveBeenCalledTimes(1);
    expect(onQuestion.mock.calls[0][0].questions[0].options[0].description).toBe('Preserve the matched control.');
    expect(harness.calls.filter(c => c === 'prompt')).toHaveLength(1);
    emit(sessionId, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '按 A+B 处理完成。' }] } } });
    emit(sessionId, { type: 'turn/end', data: { reason: { kind: 'completed' } } });
    await run.promise;
    expect(run.sent).toContainEqual(expect.objectContaining({ type: 'done', content: '按 A+B 处理完成。' }));
  });

  it('corrects a vague empty-option repair question without showing a fake choice dialog', async () => {
    const onQuestion = vi.fn();
    const run = pendingRun({ onQuestion });
    await vi.waitFor(() => expect(fakeClient.onSessionEvent).toHaveBeenCalled());
    await waitForPrompt();
    const sessionId = fakeClient.prompt.mock.calls[0][0].sessionId;
    const answer = await interaction(sessionId).onQuestions({
      requestId: 'q-vague', sessionId,
      questions: [{ id: 'fix', question: 'step-03 因 BAI 失败，如何修复并继续？', options: [] }],
    });
    expect(onQuestion).not.toHaveBeenCalled();
    expect(answer?.answers[0]).toMatchObject({ selected: [], custom: expect.stringContaining('TRACE_VAGUE_CHOICE_BLOCKED') });
    run.abort.abort();
    await run.promise;
  });

  it('marks clarification answers read-only and instructs explain-before-decide', async () => {
    const onQuestion = vi.fn(async () => ({ answers: [{ id: 'repair', selected: ['CSI'], custom: '有哪些修复方案？' }] }));
    const run = pendingRun({ onQuestion });
    await vi.waitFor(() => expect(fakeClient.onSessionEvent).toHaveBeenCalled());
    await waitForPrompt();
    const sessionId = fakeClient.prompt.mock.calls[0][0].sessionId;
    const answer = await interaction(sessionId).onQuestions({
      requestId: 'q-explain', sessionId,
      questions: [{ id: 'repair', question: 'Which repair method?', options: [{ label: 'CSI' }, { label: 'Realign' }] }],
    });
    expect(answer?.answers[0]).toMatchObject({ selected: [], custom: expect.stringContaining('TRACE_CLARIFICATION_ONLY') });
    expect(getDshSessionBinding(sessionId)?.readOnly).toBe(true);
    run.abort.abort();
    await run.promise;
  });

  it('returns null and finishes cancelled when the user dismisses the question', async () => {
    const run = pendingRun({ onQuestion: async () => null });
    await vi.waitFor(() => expect(fakeClient.onSessionEvent).toHaveBeenCalled());
    await waitForPrompt();
    const sessionId = fakeClient.prompt.mock.calls[0][0].sessionId;
    const answer = await interaction(sessionId).onQuestions({
      requestId: 'q-dismiss', sessionId,
      questions: [{ id: 'sequence', question: '请提供最后一条序列', options: [] }],
    });
    expect(answer).toBeNull();
    await run.promise;
    expect(run.sent).toContainEqual(expect.objectContaining({ type: 'done', content: '__CANCELLED__' }));
  });

  it('stops a stubborn repeated-question loop without inventing consent', async () => {
    const onQuestion = vi.fn();
    const run = pendingRun({ onQuestion });
    await vi.waitFor(() => expect(fakeClient.onSessionEvent).toHaveBeenCalled());
    await waitForPrompt();
    const sessionId = fakeClient.prompt.mock.calls[0][0].sessionId;
    let last: any;
    for (let n = 0; n < 3; n++) {
      last = await interaction(sessionId).onQuestions({
        requestId: 'vague-' + n, sessionId,
        questions: [{ id: 'repair', question: '如何修复并继续？', options: [] }],
      });
    }
    await run.promise;
    expect(onQuestion).not.toHaveBeenCalled();
    expect(last?.answers[0].selected).toEqual([]);
    expect(run.sent).toContainEqual(expect.objectContaining({ type: 'error', outcome: 'unverified', error: expect.stringContaining('没有代你选择') }));
  });

  it('routes approvals through onConfirm and maps the decision to the wire outcome', async () => {
    const onConfirm = vi.fn(async () => true);
    const run = pendingRun({ onConfirm });
    await vi.waitFor(() => expect(fakeClient.onSessionEvent).toHaveBeenCalled());
    await waitForPrompt();
    const sessionId = fakeClient.prompt.mock.calls[0][0].sessionId;
    const outcome = await interaction(sessionId).onApproval({
      requestId: 'ap-1', sessionId, toolName: 'run_command', callId: 'c1',
      reason: 'HPClaw 命令确认\n风险级: destructive\n命令: bkill 123',
    });
    expect(outcome).toBe('allowed-once');
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ command: 'bkill 123', risk: 'destructive' }));
    run.abort.abort();
    await run.promise;
  });

  it('rejects only on explicit rejection; expiry reports an unverified error and finishes', async () => {
    const onConfirm = vi.fn(async () => ({ approved: false, reason: 'expired' as const }));
    const run = pendingRun({ onConfirm });
    await vi.waitFor(() => expect(fakeClient.onSessionEvent).toHaveBeenCalled());
    await waitForPrompt();
    const sessionId = fakeClient.prompt.mock.calls[0][0].sessionId;
    const outcome = await interaction(sessionId).onApproval({
      requestId: 'ap-expired', sessionId, toolName: 'run_command',
      reason: 'HPClaw 命令确认\n风险级: destructive\n命令: bkill 123',
    });
    expect(outcome).toBe('unavailable');
    await run.promise;
    expect(run.sent).toContainEqual(expect.objectContaining({ type: 'error', error: expect.stringContaining('不是用户拒绝') }));
  });

  it('keeps waiting past a 90s idle window while the engine confirms it is still running', async () => {
    vi.useFakeTimers();
    try {
      const run = pendingRun();
      await vi.advanceTimersByTimeAsync(0);
      await waitForPrompt();
      harness.probe = 'running';
      await vi.advanceTimersByTimeAsync(95_000);
      expect(run.sent.filter(e => e.type === 'error')).toEqual([]);
      expect(run.sent.some(e => String(e.message).includes('已确认仍在执行'))).toBe(true);
      run.abort.abort();
      await run.promise;
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports idle-without-end-record as unverified instead of success', async () => {
    vi.useFakeTimers();
    try {
      const run = pendingRun();
      await vi.advanceTimersByTimeAsync(0);
      await waitForPrompt();
      harness.probe = 'idle';
      await vi.advanceTimersByTimeAsync(95_000);
      await run.promise;
      expect(run.sent.filter(e => e.type === 'done')).toHaveLength(0);
      expect(run.sent).toContainEqual(expect.objectContaining({ type: 'error', outcome: 'unverified', error: expect.stringContaining('尚未核验') }));
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports a prompt submission failure as unverified and never retries automatically', async () => {
    harness.promptError = new Error('socket hang up');
    const run = pendingRun();
    await run.promise;
    expect(run.sent).toContainEqual(expect.objectContaining({ type: 'error', outcome: 'unverified', error: expect.stringContaining('未自动重投') }));
  });

  it('registers submitted job bindings from run_command tool results', async () => {
    const onJobsSubmitted = vi.fn();
    const baseUrl = 'https://gateway.example/tenant/v1';
    const run = pendingRun({
      onJobsSubmitted, conversationKey: 'job-bind-test',
      profile: { provider: 'deepseek', model: 'deepseek-flash', baseUrl, apiKey: 'fake-binding-key' },
    });
    await vi.waitFor(() => expect(fakeClient.onSessionEvent).toHaveBeenCalled());
    await waitForPrompt();
    const sessionId = fakeClient.prompt.mock.calls[0][0].sessionId;
    emit(sessionId, { type: 'tool/call', data: { callId: 'submit', name: 'run_command', arguments: '{"command":"bsub < job.lsf"}' } });
    emit(sessionId, { type: 'tool/result', data: { message: { role: 'tool', toolCallId: 'submit', content: [{ type: 'text', text: 'Job <424242> is submitted to queue <normal>.' }] } } });
    expect(onJobsSubmitted).toHaveBeenCalledWith(['424242']);
    emit(sessionId, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '作业已提交并监控。' }] } } });
    emit(sessionId, { type: 'turn/end', data: { reason: { kind: 'completed' } } });
    await run.promise;
    expect(run.sent).toContainEqual(expect.objectContaining({ type: 'done', content: '作业已提交并监控。' }));
    const stored = fs.readFileSync(path.join(run.dataRoot, 'job-agent-bindings.json'), 'utf8');
    expect(stored).not.toContain('fake-binding-key');
    expect(JSON.parse(stored)[0].profile).toEqual({ provider: 'deepseek', model: 'deepseek-flash', baseUrl });
  });

  it('probes actual session state on turn 2 when cached status is still stale running after turn/end', async () => {
    const first = pendingRun({ conversationKey: 'turn2-stale-running' });
    const dataRoot = first.dataRoot;
    await vi.waitFor(() => expect(fakeClient.onSessionEvent).toHaveBeenCalled());
    await waitForPrompt();
    const sessionId = fakeClient.prompt.mock.calls[0][0].sessionId;
    emit(sessionId, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '第一轮完成' }] } } });
    emit(sessionId, { type: 'turn/end', data: { reason: { kind: 'completed' } } });
    await first.promise;

    // 模拟 dsh-agent-loop 先发 turn/end 后发 session.status=idle 的竞态窗口：
    // 缓存仍是 'running'，但 probeSession 实际返回 'idle'，第二次追问必须放行且发精简追问提示。
    fakeClient.sessionStatusOf.mockReturnValue('running');
    harness.probe = 'idle';
    const second = pendingRun({ conversationKey: 'turn2-stale-running', dataRoot, userText: '继续查下目录大小' });
    await vi.waitFor(() => expect(fakeClient.prompt).toHaveBeenCalledTimes(2));
    expect(fakeClient.probeSession).toHaveBeenCalledWith(sessionId, 2_000);
    expect(harness.lastPromptText).toContain('继续查下目录大小');
    expect(harness.lastPromptText).not.toContain('QUESTION POLICY:');
    emit(sessionId, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '第二轮完成' }] } } });
    emit(sessionId, { type: 'turn/end', data: { reason: { kind: 'completed' } } });
    await second.promise;
    expect(second.sent).toContainEqual(expect.objectContaining({ type: 'done', content: '第二轮完成' }));
    expect(second.sent.filter(e => e.type === 'error')).toEqual([]);
  });

  it('recovers automatically with a fresh session if a resumed turn-2 session agent was disposed', async () => {
    const first = pendingRun({ conversationKey: 'turn2-disposed' });
    const dataRoot = first.dataRoot;
    await vi.waitFor(() => expect(fakeClient.onSessionEvent).toHaveBeenCalled());
    await waitForPrompt();
    const firstSessionId = fakeClient.prompt.mock.calls[0][0].sessionId;
    emit(firstSessionId, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'ok' }] } } });
    emit(firstSessionId, { type: 'turn/end', data: { reason: { kind: 'completed' } } });
    await first.promise;

    fakeClient.setWorkingDirectory.mockRejectedValueOnce(new Error(`session agent was disposed outside the server: ${firstSessionId}`));
    const second = pendingRun({ conversationKey: 'turn2-disposed', dataRoot, userText: '第二次追问' });
    await vi.waitFor(() => expect(fakeClient.prompt).toHaveBeenCalledTimes(2));
    const secondSessionId = fakeClient.prompt.mock.calls[1][0].sessionId;
    expect(secondSessionId).not.toBe(firstSessionId);
    emit(secondSessionId, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '已恢复执行' }] } } });
    emit(secondSessionId, { type: 'turn/end', data: { reason: { kind: 'completed' } } });
    await second.promise;
    expect(second.sent).toContainEqual(expect.objectContaining({ type: 'done', content: '已恢复执行' }));
  });

  it('finishes immediately with a clear error and releases the lease if the sidecar exits mid-turn', async () => {
    const run = pendingRun({ conversationKey: 'sidecar-exit-midturn' });
    await waitForPrompt();
    expect(harness.activeLeases).toBe(1);
    const sessionId = fakeClient.prompt.mock.calls[0][0].sessionId;
    emit(sessionId, { type: 'tool/call', data: { callId: 'c1', name: 'run_command', arguments: '{"command":"samtools quickcheck a.bam"}' } });
    emitExit(1, null);
    await run.promise;

    expect(harness.activeLeases).toBe(0);
    expect(harness.exitSubs.size).toBe(0);
    expect(run.sent).toContainEqual(expect.objectContaining({
      type: 'error',
      outcome: 'unverified',
      error: expect.stringContaining('中途退出'),
    }));
  });

  it('prohibits sleep-polling after job submission in both Turn 1 and Turn 2 prompts', async () => {
    const first = pendingRun({ conversationKey: 'no-sleep-rule', userText: '提交分析作业' });
    await waitForPrompt();
    expect(harness.lastPromptText).toContain('sleep');
    const sessionId = fakeClient.prompt.mock.calls[0][0].sessionId;
    emit(sessionId, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '已提交' }] } } });
    emit(sessionId, { type: 'turn/end', data: { reason: { kind: 'completed' } } });
    await first.promise;

    const second = pendingRun({ conversationKey: 'no-sleep-rule', dataRoot: first.dataRoot, userText: '提交下一步作业' });
    await vi.waitFor(() => expect(fakeClient.prompt).toHaveBeenCalledTimes(2));
    expect(harness.lastPromptText).toContain('sleep');
    emit(sessionId, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '已提交下一步' }] } } });
    emit(sessionId, { type: 'turn/end', data: { reason: { kind: 'completed' } } });
    await second.promise;
  });

  it('routes /compact through DSH 0.3.0 session/query verbatim and returns compaction summary on query completion', async () => {
    const run = pendingRun({ conversationKey: 'slash-compact', userText: '  /compact  ' });
    await vi.waitFor(() => expect(harness.calls).toContain('query'));
    expect(harness.lastQueryOpts.text).toBe('/compact');
    expect(fakeClient.prompt).not.toHaveBeenCalled();

    const sessionId = harness.lastQueryOpts.sessionId;
    emit(sessionId, {
      type: 'compaction/summary',
      data: {
        summary: [{ type: 'text', text: '已保留核心作业状态与路径' }],
        shadowedSeqs: [1, 2, 3],
        shadowedTokenCount: 3200,
        model: 'deepseek-flash',
      },
    });
    emitQueryCompleted({
      sessionId,
      commandId: 'cmd-1',
      finalResponse: 'Compacted 6 history items (~3200 tokens).',
      finishReason: 'completed',
    });
    await run.promise;

    expect(run.sent).toContainEqual(expect.objectContaining({
      type: 'compacted',
      count: 3,
      summary: '已保留核心作业状态与路径',
    }));
    expect(run.sent).toContainEqual(expect.objectContaining({
      type: 'done',
      content: expect.stringContaining('已保留核心作业状态与路径'),
    }));
  });

  it('forwards DSH 0.3.0 reasoningEffort, todoReminder, images, timeZone and streams subagent notifications', async () => {
    const images = [{ type: 'image' as const, data: 'AAAA', mimeType: 'image/png' as const, name: 'qc.png' }];
    const run = pendingRun({
      conversationKey: 'dsh-030-features',
      reasoningEffort: 'max',
      todoReminder: true,
      images,
      timeZone: 'Asia/Shanghai',
    });
    await waitForPrompt();
    expect(ensureSidecar).toHaveBeenCalledWith(expect.objectContaining({
      reasoningEffort: 'max',
      todoReminder: true,
    }));
    expect(harness.lastPromptOpts).toMatchObject({
      images,
      timeZone: 'Asia/Shanghai',
    });

    const sessionId = harness.lastPromptOpts.sessionId;
    emitSubagentStarted({ parentSessionId: sessionId, childSessionId: 'child-12345678' });
    emitSubagentFinished({
      parentSessionId: sessionId,
      childSessionId: 'child-12345678',
      agentId: 'child-12345678',
      provider: 'spawn',
      status: 'ok',
      stopReason: 'completed',
      lastAssistantMessage: [{ type: 'text', text: '子任务核查通过' }],
    });
    emit(sessionId, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '主任务已汇总' }] } } });
    emit(sessionId, { type: 'turn/end', data: { reason: { kind: 'completed' } } });
    await run.promise;

    expect(run.sent).toContainEqual(expect.objectContaining({ type: 'dsh_subagent', status: 'started', childSessionId: 'child-12345678' }));
    expect(run.sent).toContainEqual(expect.objectContaining({ type: 'dsh_subagent', status: 'finished', outcome: 'ok', preview: '子任务核查通过' }));
    expect(run.sent).toContainEqual(expect.objectContaining({ type: 'done', content: '主任务已汇总' }));
  });

  it('reuses persisted dshSessionId across reconnects/workspace changes, emits dsh_session, and instructs todo_write planning', async () => {
    const first = pendingRun({
      conversationKey: 'user@hpc.test:22:ctx-durable-uuid-0001',
      sshSessionId: 'ssh-old',
      userText: '帮我规划并执行 RNA-seq 质控与比对流程',
    });
    await waitForPrompt();
    const sessionId = fakeClient.prompt.mock.calls[0][0].sessionId;
    expect(harness.lastPromptText).toContain('todo_write');
    expect(harness.lastPromptText).toContain('任务规划规范');
    expect(first.sent).toContainEqual(expect.objectContaining({ type: 'dsh_session', sessionId }));
    emit(sessionId, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '已制定计划' }] } } });
    emit(sessionId, { type: 'turn/end', data: { reason: { kind: 'completed' } } });
    await first.promise;

    // 集群重连更换了 sshSessionId，但 conversationKey / dshSessionId 持久复用同一 DSH 会话
    const second = pendingRun({
      conversationKey: 'user@hpc.test:22:ctx-durable-uuid-0001',
      sshSessionId: 'ssh-new',
      dshSessionId: sessionId,
      dataRoot: first.dataRoot,
      userText: '继续第二步',
    });
    await vi.waitFor(() => expect(fakeClient.prompt).toHaveBeenCalledTimes(2));
    expect(fakeClient.prompt.mock.calls[1][0].sessionId).toBe(sessionId);
    emit(sessionId, { type: 'turn/end', data: { reason: { kind: 'aborted' } } });
    await second.promise;
  });

  it('reconstructs prior user/assistant turns without letting system tool traces crowd them out', () => {
    const messages = [
      { role: 'user', content: '请分析小麦 RNA-seq 样本 WT vs KO' },
      { role: 'assistant', content: '已制定 3 步计划：1) FastQC 2) HISAT2 比对 3) DESeq2 差异分析。' },
      ...Array.from({ length: 16 }, (_, i) => ({ role: 'system', content: `[AI 执行命令] step-${i} bjobs -w` })),
      { role: 'system', content: '[📋 DSH 任务清单]\n✓ FastQC 质控\n▸ HISAT2 比对' },
      { role: 'user', content: '现在接着跑第三步差异分析' },
    ];
    const block = buildDshPriorTurnsBlock(messages, true, 'fresh');
    expect(block).toContain('请分析小麦 RNA-seq 样本 WT vs KO');
    expect(block).toContain('已制定 3 步计划');
    expect(block).toContain('DSH 任务清单');
    expect(block).not.toContain('现在接着跑第三步差异分析');
  });

  it('recognizes /plan slash commands and binds child subagents to the parent cluster session', async () => {
    expect(isDshNativeSlashCommand('/plan 设计 ChIP-seq 流程')).toBe(true);
    expect(isDshNativeSlashCommand('/计划 设计 ChIP-seq 流程')).toBe(true);

    const run = pendingRun({ conversationKey: 'subagent-bind-test', sshSessionId: 'ssh-parent' });
    await waitForPrompt();
    const parentSid = fakeClient.prompt.mock.calls[0][0].sessionId;
    emitSubagentStarted({ parentSessionId: parentSid, childSessionId: 'child-sub-999' });
    expect(getDshSessionBinding('child-sub-999')?.sshSessionId).toBe('ssh-parent');
    expect(getDshInteractionHandler('child-sub-999')).toBeDefined();

    emitSubagentFinished({
      parentSessionId: parentSid,
      childSessionId: 'child-sub-999',
      agentId: 'child-sub-999',
      provider: 'spawn',
      status: 'ok',
      stopReason: 'completed',
    });
    expect(getDshSessionBinding('child-sub-999')).toBeUndefined();
    emit(parentSid, { type: 'turn/end', data: { reason: { kind: 'aborted' } } });
    await run.promise;
  });

  it('broadcasts real cancel events to DSH plugin on timeout/user abort for main and child sessions', async () => {
    const cancelEvents: Array<{ sessionId: string; cause: string }> = [];
    const unsub = subscribeDshCancelEvents(ev => cancelEvents.push({ sessionId: ev.sessionId, cause: ev.cause }));
    try {
      const run = pendingRun({ conversationKey: 'abort-cancel-broadcast' });
      await waitForPrompt();
      const parentSid = fakeClient.prompt.mock.calls[0][0].sessionId;
      emitSubagentStarted({ parentSessionId: parentSid, childSessionId: 'child-abort-1' });

      run.abort.abort('timeout');
      await run.promise;

      expect(cancelEvents).toContainEqual({ sessionId: parentSid, cause: 'timeout' });
      expect(cancelEvents).toContainEqual({ sessionId: 'child-abort-1', cause: 'timeout' });
      expect(isDshSessionCancelled(parentSid)).toBe(true);
      clearDshSessionCancelled(parentSid);
      clearDshSessionCancelled('child-abort-1');
    } finally {
      unsub();
    }
  });

  it('cancelDshConversationSession verifies idle, falls back to safe sidecar stop only when no other turn is active or forceRestart=true', async () => {
    const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'trace_lab-dsh-cancel-'));
    tempDirs.push(dataRoot);
    fs.writeFileSync(path.join(dataRoot, 'dsh-sessions.json'), JSON.stringify({ 'conv-stuck': 'sid-stuck-1' }));

    // 1. 收到取消后会话迅速转为 idle：不重启 sidecar
    harness.probe = 'idle';
    const r1 = await cancelDshConversationSession({ dataRoot, conversationKey: 'conv-stuck' });
    expect(r1).toEqual({ cancelled: true, dshSessionId: 'sid-stuck-1', status: 'idle', otherTurnsActive: false });
    expect(sidecarMocks.stopSidecar).not.toHaveBeenCalled();

    // 2. 会话仍卡在 running 且有其他活跃对话：默认不误杀 sidecar，返回 cancelling
    harness.probe = 'running';
    harness.activeLeases = 1;
    const r2 = await cancelDshConversationSession({ dataRoot, dshSessionId: 'sid-stuck-1' });
    expect(r2).toEqual({ cancelled: true, dshSessionId: 'sid-stuck-1', status: 'cancelling', otherTurnsActive: true });
    expect(sidecarMocks.stopSidecar).not.toHaveBeenCalled();

    // 3. 显式 forceRestart=true 或无其他活跃对话：安全停止 sidecar 解除阻塞
    const r3 = await cancelDshConversationSession({ dataRoot, dshSessionId: 'sid-stuck-1', forceRestart: true });
    expect(r3).toEqual({ cancelled: true, dshSessionId: 'sid-stuck-1', status: 'restarted', otherTurnsActive: true });
    expect(sidecarMocks.stopSidecar).toHaveBeenCalledTimes(1);

    harness.activeLeases = 0;
    const r4 = await cancelDshConversationSession({ dataRoot, dshSessionId: 'sid-stuck-1' });
    expect(r4).toEqual({ cancelled: true, dshSessionId: 'sid-stuck-1', status: 'restarted', otherTurnsActive: false });
    expect(sidecarMocks.stopSidecar).toHaveBeenCalledTimes(2);
    clearDshSessionCancelled('sid-stuck-1');
  });
});
