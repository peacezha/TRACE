import { afterEach, describe, expect, it, vi } from 'vitest';
import { UserQuestions } from './userQuestions';

afterEach(() => vi.useRealTimers());
function fixture(extra = {}) {
  const manager = new UserQuestions(), events: any[] = [];
  const abort = new AbortController();
  const promise = manager.request({ id: 'q1', question: 'Which samples?', options: [{ label: 'A', description: 'Treatment' }, { label: 'B' }],
    signal: abort.signal, send: event => events.push(event), ...extra });
  return { manager, events, promise, abort };
}

describe('one-shot user questions', () => {
  const questions = [
    { id: 'format', question: 'Format?', options: [{ label: 'A' }, { label: 'B' }] },
    { id: 'notes', question: 'Notes?', options: [] },
  ];

  it('validates each field and resolves the whole group once in its original order', async () => {
    const { manager, promise, events } = fixture({ questions });
    const format = { id: 'format', selected: ['A'] };
    const notes = { id: 'notes', selected: [], custom: 'Summary' };
    for (const answers of [[format], [format, format], [{ ...format, selected: ['A', 'B'] }, notes],
      [format, { ...notes, selected: ['A'] }]]) {
      expect(manager.respond('q1', { selected: [], answers }).error).toBe('invalid_question_answer');
    }
    expect(events).toHaveLength(1);
    expect(manager.respond('q1', { selected: [], answers: [notes, format] }).success).toBe(true);
    expect(await promise).toEqual({ selected: [], answers: [format, notes] });
    expect(manager.respond('q1', 'late').success).toBe(false);
    expect(events).toHaveLength(2);
  });

  it('can answer a one-field form using the existing text entry point', async () => {
    const { manager, promise } = fixture({ questions: questions.slice(0, 1), requestId: 'single' });
    expect(manager.respondForRequest('single', 'B').success).toBe(true);
    expect(await promise).toEqual({ selected: [], answers: [{ id: 'format', selected: ['B'] }] });
  });

  it('treats a request for explanation in any field as a clarification of the whole group', async () => {
    const { manager, promise } = fixture({ questions });
    manager.respond('q1', { selected: [], answers: [
      { id: 'format', selected: ['A'] }, { id: 'notes', selected: [], custom: 'Please explain the choices.' },
    ] });
    expect(await promise).toEqual({ selected: [], intent: 'clarification', custom: 'Please explain the choices. (Notes?)' });
  });

  it('records clarification separately and never preserves an execution selection', async () => {
    const { manager, promise, events } = fixture();
    expect(manager.respond('q1', { selected: ['A'], custom: '有哪些修复方案？' }).success).toBe(true);
    expect(await promise).toEqual({ selected: [], custom: '有哪些修复方案？', intent: 'clarification' });
    expect(events[1].answer.intent).toBe('clarification');
  });
  it('registers before emitting, so an immediate answer is accepted', async () => {
    const manager = new UserQuestions();
    const result = manager.request({ id: 'q', question: 'Path?', options: [], signal: new AbortController().signal,
      send: event => { if (event.type === 'ask') expect(manager.respond('q', '/data')).toEqual({ success: true, reason: 'answered' }); } });
    expect(await result).toEqual({ selected: [], custom: '/data' });
  });
  it('retains descriptions, expiry and multiple selections in the actual answer', async () => {
    const { manager, promise, events } = fixture({ multiSelect: true });
    expect(events[0]).toMatchObject({ type: 'ask', id: 'q1', multiSelect: true, optionDetails: [{ label: 'A', description: 'Treatment' }, { label: 'B' }] });
    expect(events[0].expiresAt).toBeGreaterThan(Date.now());
    expect(manager.respond('q1', { selected: ['B', 'A', 'A'], custom: ' explanation ' }).success).toBe(true);
    expect(await promise).toEqual({ selected: ['B', 'A'], custom: 'explanation' });
    expect(manager.respond('q1', { selected: ['A'] })).toMatchObject({ success: false, reason: 'answered' });
    expect(events.filter(event => event.type === 'ask_resolved')).toHaveLength(1);
  });
  it.each([null, { selected: ['C'] }, { selected: ['A', 'B'] }, { selected: [] }, { selected: [42] }, { selected: [], custom: 42 }])('rejects invalid answers without consuming the question: %j', async input => {
    const { manager, promise } = fixture();
    expect(manager.respond('q1', input)).toMatchObject({ success: false, error: 'invalid_question_answer' });
    manager.respond('q1', 'A');
    expect(await promise).toEqual({ selected: ['A'] });
  });
  it('distinguishes expiry from cancellation and retains late-reply receipts', async () => {
    vi.useFakeTimers();
    const { manager, promise, events } = fixture({ timeoutMs: 50 });
    await vi.advanceTimersByTimeAsync(50);
    expect(await promise).toBeNull();
    expect(events[1]).toMatchObject({ type: 'ask_resolved', reason: 'expired', answered: false });
    expect(manager.respond('q1', 'A').reason).toBe('expired');
    const cancelled = fixture(); cancelled.abort.abort();
    expect(await cancelled.promise).toBeNull();
    expect(cancelled.events[1].reason).toBe('cancelled');
  });
  it('does not publish an already aborted question', async () => {
    const signal = new AbortController(); signal.abort();
    const { promise, events } = fixture({ signal: signal.signal });
    expect(await promise).toBeNull(); expect(events.some(event => event.type === 'ask')).toBe(false);
  });
  it('routes a steer text to the pending question of the same request', async () => {
    const { manager, promise } = fixture({ requestId: 'req-9' });
    const stray = new UserQuestions();
    expect(stray.respondForRequest('req-9', '别的请求').success).toBe(false);
    const receipt = manager.respondForRequest('req-9', '换用 IWGSC v2.1');
    expect(receipt).toMatchObject({ success: true, reason: 'answered', id: 'q1' });
    expect(await promise).toEqual({ selected: [], custom: '换用 IWGSC v2.1' });
    // 已定结的问题不再接收同一请求的第二次插话
    expect(manager.respondForRequest('req-9', '再一次').success).toBe(false);
  });
});
