import { describe, expect, it, vi } from 'vitest';
import {
  abortActiveRun,
  attachRunListener,
  findActiveRunByConversation,
  findLatestRunByConversation,
  finishActiveRun,
  getActiveRun,
  listActiveRunSummaries,
  markRunDetached,
  pushRunEvent,
  registerActiveRun,
  replayRunEvents,
} from './activeRuns';
import { filterConversationsByScope } from '../conversations/localConversations';

describe('activeRuns（后台 AI 运行登记处）', () => {
  it('preserves unanswered questions across log truncation and drops answered questions on replay', () => {
    const run = registerActiveRun({ requestId: 'question-replay', abort: new AbortController() });
    pushRunEvent(run, { type: 'ask', id: 'q', question: 'Which sample?', multiSelect: true });
    for (let i = 0; i < 600; i++) pushRunEvent(run, { type: 'status', i });
    expect(replayRunEvents(run)[0]).toMatchObject({ type: 'ask', id: 'q', multiSelect: true });
    pushRunEvent(run, { type: 'ask_resolved', id: 'q', reason: 'answered' });
    expect(replayRunEvents(run).some(event => event.type === 'ask')).toBe(false);
    expect(run.latestAsk).toBeUndefined();
    finishActiveRun(run, 'done', 'answered');
  });
  it('replays a native question and its options after the stream ends', () => {
    const run = registerActiveRun({ requestId: 'next-turn-question', abort: new AbortController() });
    const ask = { type: 'ask', question: '选择输出格式', options: ['CSV', 'TSV'] };
    pushRunEvent(run, ask);
    pushRunEvent(run, { type: 'done', content: '__ASK__' });
    finishActiveRun(run, 'done', '');
    expect(replayRunEvents(run)).toEqual([ask, { type: 'done', content: '__ASK__' }]);
  });
  it('preserves actionable approvals across truncation but never replays settled approvals', () => {
    const run = registerActiveRun({ requestId: 'approval-replay', abort: new AbortController() });
    pushRunEvent(run, { type: 'confirm', id: 'a', command: 'bkill 123' });
    for (let i = 0; i < 600; i++) pushRunEvent(run, { type: 'status', i });
    expect(replayRunEvents(run)[0]).toMatchObject({ type: 'confirm', id: 'a' });
    pushRunEvent(run, { type: 'confirm_resolved', id: 'a', reason: 'expired' });
    expect(replayRunEvents(run).some(event => event.type === 'confirm')).toBe(false);
    finishActiveRun(run, 'error', 'expired');
  });
  it('stores the recovered authoritative answer instead of a partial streamed preview', () => {
    const run = registerActiveRun({ requestId: 'recovered-r44', abort: new AbortController() });
    pushRunEvent(run, { type: 'content', content: 'partial' });
    pushRunEvent(run, { type: 'done', content: 'complete recovered answer', authoritative: true });
    expect(run.text).toBe('complete recovered answer');
  });
  it('registers, buffers events, and accumulates visible text', () => {
    const run = registerActiveRun({ requestId: 'r1', conversationId: 'c1', abort: new AbortController() });
    pushRunEvent(run, { type: 'status', message: 'preparing' });
    pushRunEvent(run, { type: 'content', content: '你好' });
    pushRunEvent(run, { type: 'content', content: '，世界' });
    expect(run.text).toBe('你好，世界');
    expect(run.events).toHaveLength(3);
    expect(run.terminal).toBeNull();
  });

  it('finds the running run by conversation id and skips finished ones', () => {
    const run = registerActiveRun({ requestId: 'r2', conversationId: 'c2', abort: new AbortController() });
    expect(findActiveRunByConversation('c2')?.requestId).toBe('r2');
    finishActiveRun(run, 'done', '完成');
    expect(findActiveRunByConversation('c2')).toBeUndefined();
    expect(getActiveRun('r2')?.terminal).toBe('done');
  });

  it('caps the replay buffer so a long run does not grow memory forever', () => {
    const run = registerActiveRun({ requestId: 'r3', abort: new AbortController() });
    for (let i = 0; i < 600; i += 1) pushRunEvent(run, { type: 'status', i });
    expect(run.events.length).toBe(500);
  });

  it('notifies attach listeners with live events', () => {
    const run = registerActiveRun({ requestId: 'r4', abort: new AbortController() });
    const seen: string[] = [];
    const detach = attachRunListener(run, event => seen.push(event.type));
    pushRunEvent(run, { type: 'content', content: 'x' });
    detach();
    pushRunEvent(run, { type: 'content', content: 'y' });
    expect(seen).toEqual(['content']);
  });

  it('marks detach and aborts explicitly', () => {
    const abort = new AbortController();
    const run = registerActiveRun({ requestId: 'r5', abort });
    markRunDetached(run);
    expect(run.detached).toBe(true);
    expect(abort.signal.aborted).toBe(false); // 断连不再中止
    abortActiveRun(run);
    expect(abort.signal.aborted).toBe(true); // 显式停止仍生效
  });

  it('tracks runs by conversationContextId, exposes summaries, and finds recently finished runs on return', () => {
    const abortA = new AbortController();
    const abortB = new AbortController();
    const runA = registerActiveRun({ requestId: 'bg-a', conversationId: 'conv-bg-a', conversationContextId: 'ctx-bg-a', abort: abortA });
    const runB = registerActiveRun({ requestId: 'bg-b', conversationContextId: 'ctx-bg-b', abort: abortB });

    // 即使新对话尚未拿到持久化 conversationId，仍可凭 conversationContextId 找回在途运行
    expect(findActiveRunByConversation(undefined, 'ctx-bg-b')?.requestId).toBe('bg-b');

    markRunDetached(runA);
    expect(abortA.signal.aborted).toBe(false);
    pushRunEvent(runA, { type: 'content', content: '后台分析完成结果' });
    finishActiveRun(runA, 'done', '后台分析完成结果');

    // 已完成任务仍可通过 findLatestRunByConversation 在 TTL 内找回终态
    const latestA = findLatestRunByConversation('conv-bg-a');
    expect(latestA?.terminal).toBe('done');
    expect(latestA?.terminalText).toBe('后台分析完成结果');

    // listActiveRunSummaries 同时覆盖在途运行与近期完成摘要
    const summaries = listActiveRunSummaries();
    expect(summaries.find(s => s.requestId === 'bg-b')?.running).toBe(true);
    expect(summaries.find(s => s.requestId === 'bg-a')).toMatchObject({
      running: false,
      terminal: 'done',
      conversationId: 'conv-bg-a',
    });

    finishActiveRun(runB, 'done', 'done');
  });

  it('tracks multi-step thoughtSteps and preserves evicted content/reasoning on replay past 500 events', () => {
    const run = registerActiveRun({ requestId: 'r-thoughts', conversationId: 'conv-t', abort: new AbortController() });
    pushRunEvent(run, { type: 'reasoning', content: '步骤一思考', step: 1 });
    pushRunEvent(run, { type: 'content', content: '前缀输出' });
    pushRunEvent(run, { type: 'tool_call', name: 'run_command', args: { command: 'bjobs' } });
    pushRunEvent(run, { type: 'reasoning', content: '步骤二思考', step: 2 });
    for (let i = 0; i < 520; i += 1) {
      pushRunEvent(run, { type: 'status', i });
    }
    expect(run.thoughtSteps).toEqual([
      { step: 1, content: '步骤一思考' },
      { step: 2, content: '步骤二思考' },
    ]);
    const replayed = replayRunEvents(run);
    expect(replayed.some(e => e.type === 'reasoning' && e.step === 1 && e.content === '步骤一思考')).toBe(true);
    expect(replayed.some(e => e.type === 'reasoning' && e.step === 2 && e.content === '步骤二思考')).toBe(true);
    expect(replayed.some(e => e.type === 'content' && e.content === '前缀输出')).toBe(true);
    finishActiveRun(run, 'done', 'ok');
  });
});

describe('filterConversationsByScope（对话按计算目标过滤）', () => {
  const list = [
    { id: 'a', scopeKey: 'local-workbench' },
    { id: 'b', scopeKey: 'cluster-1' },
    { id: 'c' }, // 旧记录无 scopeKey
  ];
  it('keeps only the active target conversations, legacy records fall back to local workbench', () => {
    expect(filterConversationsByScope(list, 'local-workbench').map(i => i.id)).toEqual(['a', 'c']);
    expect(filterConversationsByScope(list, 'cluster-1').map(i => i.id)).toEqual(['b']);
  });
  it('empty scope returns everything', () => {
    expect(filterConversationsByScope(list, '')).toHaveLength(3);
  });
});
