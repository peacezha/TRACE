import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  clientTurnId, findRunByTurn, finishActiveRun, pushRunEvent, registerActiveRun, rememberEarlyStop,
  replayRunEvents, stoppedBeforeStart,
} from './activeRuns';
import { executeUntilStopped, turnCallbacks, turnInputHash } from './turnExecution';
import { resolveAgentTarget } from '../cluster/sessionRequest';
import { restoreConversationWindow } from './contextHelpers';
import { nextPlanHints, resolveTurnPlan } from './agentPlanState';
import { serializeAgentPlanCheckpoint } from '../../shared/chatPlan';
import { clipByTokens, estimateTokens } from './tokenBudget';

describe('agent turn identity and cancellation', () => {
  it('holds a stop that wins the race against the original upload', () => {
    const turnId = randomUUID();
    expect(clientTurnId(turnId)).toBe(turnId);
    expect(clientTurnId('invalid')).toBeUndefined();
    rememberEarlyStop(turnId);
    expect(stoppedBeforeStart(turnId)).toBe(true);
    expect(() => registerActiveRun({ turnId, requestId: 'late', abort: new AbortController() })).toThrow();
  });

  it('keeps one executor and an immutable terminal event for late retries', () => {
    const turnId = randomUUID();
    const run = registerActiveRun({ turnId, requestId: 'retry', abort: new AbortController() });
    expect(() => registerActiveRun({ turnId, requestId: 'duplicate', abort: new AbortController() })).toThrow();
    const cb = turnCallbacks(run.requestId, run.abort.signal, event => pushRunEvent(run, event), 'zh-CN');
    cb.onText('partial');
    cb.onDone('final');
    cb.onText('late data');
    cb.onErr('late error');
    finishActiveRun(run, 'done', run.text);
    finishActiveRun(run, 'error', 'wrong');
    expect(findRunByTurn(turnId)).toMatchObject({ terminal: 'done', terminalText: 'final' });
    expect(replayRunEvents(run).map(event => event.type)).toEqual(['content', 'done']);
  });

  it('releases a cancelled request even when the model never resolves', async () => {
    const abort = new AbortController();
    const execute = vi.fn(() => new Promise<void>(() => {}));
    const pending = executeUntilStopped(abort.signal, execute);
    abort.abort();
    await pending;
    await executeUntilStopped(abort.signal, execute);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('distinguishes changed instructions and targets and excludes provider credentials', () => {
    const body = { messages: ['A'], profile: { model: 'one', apiKey: 'example' } };
    expect(turnInputHash(body)).not.toBe(turnInputHash(body, 'cluster'));
    expect(turnInputHash(body)).not.toBe(turnInputHash({ ...body, messages: ['B'] }));
    expect(turnInputHash(body)).toBe(turnInputHash({ ...body, profile: { model: 'one', apiKey: 'rotated' } }));
  });

  it('requires the selected cluster to be alive even when a different one is active', () => {
    const alive = (id: string) => id === 'B';
    expect(resolveAgentTarget('A', 'B', alive)).toEqual({ kind: 'expired' });
    expect(resolveAgentTarget('local-workbench', 'B', alive)).toEqual({ kind: 'local' });
    expect(resolveAgentTarget(undefined, 'B', alive)).toEqual({ kind: 'cluster', sessionId: 'B' });
  });
});

describe('recovering conversation and plan state', () => {
  const user = (content: string) => ({ role: 'user' as const, content });
  const assistant = (content: string) => ({ role: 'assistant' as const, content });
  it('joins the most recent continuous window and preserves corrections', () => {
    const saved = [user('继续'), assistant('a'), user('继续'), assistant('b')];
    expect(restoreConversationWindow(saved, [user('继续'), assistant('b'), user('c')])).toEqual([...saved, user('c')]);
    const corrected = [user('继续'), assistant('revised'), user('c')];
    expect(restoreConversationWindow(saved, corrected)).toEqual(corrected);
  });

  it('recovers transport truncation only with a matching omitted length', () => {
    const saved = [user('one'), assistant('abcdef')];
    const short = (n: number) => assistant(`abc\n[... ${n} chars truncated for transport ...]`);
    expect(restoreConversationWindow(saved, [short(3), user('two')])).toEqual([...saved, user('two')]);
    expect(restoreConversationWindow(saved, [short(1)])).toEqual([short(1)]);
  });

  it('uses a system checkpoint only for a continuation and targets the next unfinished step', () => {
    const plan = { goal: '汇总', steps: [
      { id: '1', status: 'done', title: '整理', verification: '检查行数' },
      { id: '2', status: 'waiting', title: '绘图', verification: '检查图片尺寸' },
    ] };
    const content = serializeAgentPlanCheckpoint(plan);
    const history = [{ role: 'system', content }];
    expect(resolveTurnPlan(undefined, [user(content)], '继续')).toBeUndefined();
    expect(resolveTurnPlan(undefined, history, '换个问题')).toBeUndefined();
    expect(nextPlanHints(resolveTurnPlan(undefined, history, '继续'))).toEqual(['绘图', '汇总']);
    expect(resolveTurnPlan({ ...plan, status: 'cancelled' }, history, '继续')).toBeUndefined();
    expect(() => resolveTurnPlan({ ...plan, steps: [plan.steps[0], null] }, history, '继续')).toThrow();
  });

  it('accounts for CJK and does not split emoji when clipping context', () => {
    const clipped = clipByTokens('业务📁材料'.repeat(1000), 96);
    expect(estimateTokens(clipped)).toBeLessThanOrEqual(96);
    expect(clipped).not.toMatch(/[\uD800-\uDFFF]/u);
  });
});
