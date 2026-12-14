import { afterEach, describe, expect, it, vi } from 'vitest';
import { cancelLegacyJobResumes, maybeResumeLegacyAgent, type LegacyResumeDeps } from './legacyJobResumer';
import type { AgentCtx, AgentCB } from './agentRunner';
import type { AIMessage, AIProfile } from './types';
import type { JobAgentBinding } from '../dsh/jobAgentBindings';

const profile: AIProfile = { provider: 'deepseek', model: 'deepseek-chat', apiKey: 'sk-test' };

function makeBinding(overrides: Partial<JobAgentBinding> = {}): JobAgentBinding {
  return {
    jobId: '424242',
    sshSessionId: 'ssh-1',
    conversationKey: 'ssh-1:saved-conv-1',
    dshSessionId: '',
    engine: 'legacy',
    conversationId: 'conv-1',
    locale: 'zh-CN',
    submittedAt: Date.now(),
    resumeCount: 0,
    ...overrides,
  };
}

type RunAgentMock = (ctx: AgentCtx, cb: AgentCB, messages: AIMessage[]) => Promise<void>;

function makeDeps(overrides: Partial<LegacyResumeDeps> = {}): LegacyResumeDeps & {
  runAgent: ReturnType<typeof vi.fn<RunAgentMock>>;
  exec: ReturnType<typeof vi.fn>;
} {
  const exec = vi.fn(async (cmd: string) => (cmd.startsWith('bpeek') ? 'job output tail line' : ''));
  const runAgent = vi.fn<RunAgentMock>(async (_ctx, cb) => cb.onDone('任务完成。'));
  const deps: LegacyResumeDeps = {
    getBinding: vi.fn(() => makeBinding()),
    markResumed: vi.fn(),
    getSession: vi.fn(() => ({ home: '/home/u', exec })),
    loadProfile: vi.fn(() => profile),
    appendConversation: vi.fn(async () => true),
    emitToUi: vi.fn(),
    notify: vi.fn(async () => undefined),
    onJobsSubmitted: vi.fn(),
    runAgent,
    ...overrides,
  };
  return Object.assign(deps, { exec, runAgent: deps.runAgent as ReturnType<typeof vi.fn<RunAgentMock>> });
}

afterEach(() => {
  delete process.env.TRACE_JOB_RESUME;
});

describe('maybeResumeLegacyAgent', () => {
  it('does nothing when TRACE_JOB_RESUME=off', async () => {
    const deps = makeDeps();
    process.env.TRACE_JOB_RESUME = 'off';
    await maybeResumeLegacyAgent({ sessionId: 'ssh-1', jobId: '424242', status: 'DONE' }, deps);
    expect(deps.getBinding).not.toHaveBeenCalled();
    expect(deps.runAgent).not.toHaveBeenCalled();
  });

  it('does nothing when there is no binding or the binding is not legacy', async () => {
    const noBinding = makeDeps({ getBinding: vi.fn(() => undefined) });
    await maybeResumeLegacyAgent({ sessionId: 'ssh-1', jobId: '424242', status: 'DONE' }, noBinding);
    expect(noBinding.runAgent).not.toHaveBeenCalled();

    const dshBinding = makeDeps({ getBinding: vi.fn(() => makeBinding({ engine: 'dsh', dshSessionId: 'dsh-1' })) });
    await maybeResumeLegacyAgent({ sessionId: 'ssh-1', jobId: '424242', status: 'DONE' }, dshBinding);
    expect(dshBinding.runAgent).not.toHaveBeenCalled();
    expect(dshBinding.markResumed).not.toHaveBeenCalled();
  });

  it('stops at the per-job resume cap', async () => {
    const deps = makeDeps({ getBinding: vi.fn(() => makeBinding({ resumeCount: 3 })) });
    await maybeResumeLegacyAgent({ sessionId: 'ssh-1', jobId: '424242', status: 'DONE' }, deps);
    expect(deps.runAgent).not.toHaveBeenCalled();
    expect(deps.markResumed).not.toHaveBeenCalled();
  });

  it('skips quietly when the cluster session is offline or no AI profile is available', async () => {
    const offline = makeDeps({ getSession: vi.fn(() => undefined) });
    await maybeResumeLegacyAgent({ sessionId: 'ssh-1', jobId: '424242', status: 'DONE' }, offline);
    expect(offline.runAgent).not.toHaveBeenCalled();
    expect(offline.markResumed).not.toHaveBeenCalled();

    const noProfile = makeDeps({ loadProfile: vi.fn(() => undefined) });
    await maybeResumeLegacyAgent({ sessionId: 'ssh-1', jobId: '424242', status: 'DONE' }, noProfile);
    expect(noProfile.runAgent).not.toHaveBeenCalled();
    expect(noProfile.markResumed).not.toHaveBeenCalled();
  });

  it('runs the full wake-up flow and echoes results into the conversation', async () => {
    const deps = makeDeps({
      getBinding: vi.fn(() => makeBinding({ confirmationPolicy: 'state_changes' })),
    });
    await maybeResumeLegacyAgent({ sessionId: 'ssh-1', jobId: '424242', status: 'DONE' }, deps);

    expect(deps.exec).toHaveBeenCalledWith('bpeek 424242 | tail -60', 20_000);
    expect(deps.runAgent).toHaveBeenCalledTimes(1);
    const [ctx, , messages] = deps.runAgent.mock.calls[0] as unknown as [AgentCtx, AgentCB, AIMessage[]];
    expect(ctx.sid).toBe('ssh-1');
    expect(ctx.conversationId).toBe('conv-1');
    expect(ctx.conversationKey).toBe('ssh-1:saved-conv-1');
    expect(ctx.locale).toBe('zh-CN');
    expect(ctx.runtimeConfig).toMatchObject({ confirmationPolicy: 'state_changes' });
    // 无人值守：危险命令确认一律拒绝
    await expect(ctx.confirmCommand?.('bkill 1', {})).resolves.toBe(false);
    const wake = messages[0].content;
    expect(wake).toContain('424242');
    expect(wake).toContain('DONE');
    expect(wake).toContain('输出摘要');
    expect(wake).toContain('job output tail line');

    expect(deps.appendConversation).toHaveBeenCalledWith('conv-1', [
      { role: 'user', content: '【系统】作业 424242 已结束（DONE），已自动继续处理。' },
      { role: 'assistant', content: '任务完成。' },
    ], 'ssh-1');
    expect(deps.emitToUi).toHaveBeenCalledWith('ssh-1', {
      type: 'ai:resumed',
      conversationId: 'conv-1',
      jobId: '424242',
      preview: '任务完成。',
    });
    expect(deps.notify).toHaveBeenCalledWith('作业完成，AI 已继续处理', '任务完成。');
    expect(deps.markResumed).toHaveBeenCalledWith('424242', 'ssh-1');
  });

  it('forwards jobs submitted during the wake turn to onJobsSubmitted', async () => {
    const deps = makeDeps({
      runAgent: vi.fn<RunAgentMock>(async (ctx, cb) => {
        ctx.onJobsSubmitted?.(['777']);
        cb.onDone('已提交后续作业 777。');
      }),
    });
    await maybeResumeLegacyAgent({ sessionId: 'ssh-1', jobId: '424242', status: 'DONE' }, deps);
    expect(deps.onJobsSubmitted).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: '424242', engine: 'legacy' }),
      ['777'],
    );
    expect(deps.markResumed).toHaveBeenCalledTimes(1);
  });

  it('surfaces the pending question when the agent stops to ask the user', async () => {
    const deps = makeDeps({
      runAgent: vi.fn<RunAgentMock>(async (_ctx, cb) => {
        cb.onText('已验证上一步产物；需要确认最终输出位置。');
        cb.onAsk('输出目录选哪个？', ['沿用本次 RUN/results','改用指定输出目录']);
        cb.onDone('__ASK__');
      }),
    });
    await maybeResumeLegacyAgent({ sessionId: 'ssh-1', jobId: '424242', status: 'DONE' }, deps);
    expect(deps.appendConversation).toHaveBeenCalledWith('conv-1', [
      { role: 'user', content: '【系统】作业 424242 已结束（DONE），已自动继续处理。' },
      { role: 'assistant', content: expect.stringContaining('需要你确认') },
    ], 'ssh-1');
    const answer = vi.mocked(deps.appendConversation!).mock.calls[0][1][1].content;
    expect(answer).toContain('已验证上一步产物');
    expect(answer).toContain('1. 沿用本次 RUN/results');
    expect(answer).toContain('2. 改用指定输出目录');
    expect(deps.markResumed).toHaveBeenCalledTimes(1);
  });

  it('空文本时用真实状态合成交代(新提交作业优先),不再写占位符', async () => {
    const deps = makeDeps({
      runAgent: vi.fn<RunAgentMock>(async (ctx, cb) => {
        ctx.onJobsSubmitted?.(['76197138']);
        cb.onDone('');
      }),
    });
    await maybeResumeLegacyAgent({ sessionId: 'ssh-1', jobId: '424242', status: 'DONE' }, deps);
    expect(deps.appendConversation).toHaveBeenCalledWith('conv-1', [
      { role: 'user', content: '【系统】作业 424242 已结束（DONE），已自动继续处理。' },
      { role: 'assistant', content: '(作业 424242 已结束，后台监控已自动续跑本轮。)已验证上一步产出并提交后续作业 76197138，后台监控会继续接管，作业结束后自动推进。' },
    ], 'ssh-1');
    expect(deps.onJobsSubmitted).toHaveBeenCalled();
    expect(deps.markResumed).toHaveBeenCalledTimes(1);
  });

  it('空文本且无新作业时给出计划进度说明', async () => {
    const deps = makeDeps({
      runAgent: vi.fn<RunAgentMock>(async (_ctx, cb) => {
        cb.onPlan({ goal: 'x', steps: [{ status: 'done' }, { status: 'running' }] });
        cb.onDone('');
      }),
    });
    await maybeResumeLegacyAgent({ sessionId: 'ssh-1', jobId: '424242', status: 'DONE' }, deps);
    const appended = deps.appendConversation.mock.calls[0][1] as Array<{ role: string; content: string }>;
    expect(appended[1].content).toContain('当前计划进度 1/2');
    expect(appended[1].content).not.toContain('续跑未产生文本');
  });

  it('writes a failure note when the agent run errors, and still marks the attempt', async () => {
    const deps = makeDeps({
      runAgent: vi.fn<RunAgentMock>(async (_ctx, cb) => cb.onErr('provider timeout')),
    });
    await maybeResumeLegacyAgent({ sessionId: 'ssh-1', jobId: '424242', status: 'EXIT' }, deps);
    expect(deps.appendConversation).toHaveBeenCalledWith('conv-1', [
      { role: 'user', content: '【系统】作业 424242 已结束（EXIT），已自动继续处理。' },
      { role: 'assistant', content: '(自动续跑失败：provider timeout)' },
    ], 'ssh-1');
    expect(deps.markResumed).toHaveBeenCalledWith('424242', 'ssh-1');
  });

  it('uses English prompts and messages when the binding locale is en-US', async () => {
    const deps = makeDeps({ getBinding: vi.fn(() => makeBinding({ locale: 'en-US' })) });
    await maybeResumeLegacyAgent({ sessionId: 'ssh-1', jobId: '424242', status: 'DONE' }, deps);
    const messages = deps.runAgent.mock.calls[0][2] as AIMessage[];
    expect(messages[0].content).toContain('has finished');
    expect(deps.appendConversation).toHaveBeenCalledWith('conv-1', [
      { role: 'user', content: '[System] Job 424242 finished (DONE); the conversation was resumed automatically.' },
      { role: 'assistant', content: '任务完成。' },
    ], 'ssh-1');
    expect(deps.notify).toHaveBeenCalledWith('Job finished, AI resumed', '任务完成。');
  });

  it('serializes concurrent resumes for the same conversation', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    const deps = makeDeps({
      runAgent: vi.fn<RunAgentMock>(async (_ctx, cb) => {
        await gate;
        cb.onDone('任务完成。');
      }),
    });

    const first = maybeResumeLegacyAgent({ sessionId: 'ssh-1', jobId: '424242', status: 'DONE' }, deps);
    await vi.waitFor(() => expect(deps.runAgent).toHaveBeenCalledTimes(1));

    // 同一 conversationKey 的第二个唤醒撞上互斥锁：直接返回
    await maybeResumeLegacyAgent({ sessionId: 'ssh-1', jobId: '424242', status: 'DONE' }, deps);
    expect(deps.runAgent).toHaveBeenCalledTimes(1);
    expect(deps.markResumed).not.toHaveBeenCalled();

    release();
    await first;
    expect(deps.markResumed).toHaveBeenCalledTimes(1);
  });

  it('never throws even when a step blows up', async () => {
    const deps = makeDeps({
      getBinding: vi.fn(() => { throw new Error('store corrupted'); }),
    });
    await expect(maybeResumeLegacyAgent({ sessionId: 'ssh-1', jobId: '424242', status: 'DONE' }, deps))
      .resolves.toBeUndefined();
  });

  it('queues a distinct completed job instead of dropping it while the first wake turn runs', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const deps = makeDeps({ runAgent: vi.fn<RunAgentMock>(async (_ctx, cb) => { await gate; cb.onDone('已验收并推进。'); }) });
    const first = maybeResumeLegacyAgent({ sessionId: 'ssh-1', jobId: '1', status: 'DONE' }, deps);
    await vi.waitFor(() => expect(deps.runAgent).toHaveBeenCalledTimes(1));
    const second = maybeResumeLegacyAgent({ sessionId: 'ssh-1', jobId: '2', status: 'DONE' }, deps);
    release();
    await Promise.all([first, second]);
    expect(deps.runAgent).toHaveBeenCalledTimes(2);
    expect(deps.markResumed).toHaveBeenCalledWith('1', 'ssh-1');
    expect(deps.markResumed).toHaveBeenCalledWith('2', 'ssh-1');
  });
  it('restores the original goal, scientific parameters and plan checkpoint and persists the advanced plan', async () => {
    const plan = { goal: 'FASTQ to report', steps: [{ id: '1', title: 'Alignment', verification: 'BAM quickcheck', status: 'waiting' }] };
    const deps = makeDeps({
      loadConversation: vi.fn(async () => ({ messages: [
        { role: 'user' as const, content: '从 FASTQ 分析到报告，MAPQ=20。' },
        { role: 'system' as const, content: '[TRACE_AGENT_PLAN] ' + JSON.stringify(plan) },
      ] })),
      runAgent: vi.fn<RunAgentMock>(async (ctx, cb, messages) => {
        expect(ctx.resumePlan).toEqual(plan);
        expect(messages[0].content).toContain('MAPQ=20');
        cb.onPlanUpdate?.({ ...plan, createdAt: 1, updatedAt: 2, steps: [{ ...plan.steps[0], status: 'done' }] } as any, '1');
        cb.onDone('已验收比对并继续下游。');
      }),
    });
    await maybeResumeLegacyAgent({ sessionId: 'ssh-1', jobId: '123', status: 'DONE' }, deps);
    expect(deps.loadConversation).toHaveBeenCalledWith('conv-1', 'ssh-1');
    expect(deps.appendConversation).toHaveBeenCalledWith('conv-1', expect.arrayContaining([
      expect.objectContaining({ role: 'system', content: expect.stringContaining('"status":"done"') }),
    ]), 'ssh-1');
  });

  it('skips starting an automatic resume when the conversation already has a foreground user run', async () => {
    const deps = makeDeps({
      isConversationBusy: vi.fn(() => true),
    });
    await maybeResumeLegacyAgent({ sessionId: 'ssh-1', jobId: '424242', status: 'DONE' }, deps);
    expect(deps.runAgent).not.toHaveBeenCalled();
    expect(deps.appendConversation).not.toHaveBeenCalled();
  });

  it('yields cleanly without writing a failure note when cancelled by a foreground user follow-up', async () => {
    let seenSignal: AbortSignal | undefined;
    const deps = makeDeps({
      runAgent: vi.fn<RunAgentMock>(async (_ctx, cb) => {
        seenSignal = cb.sig();
        await new Promise<void>(resolve => {
          if (seenSignal?.aborted) { resolve(); return; }
          seenSignal?.addEventListener('abort', () => resolve(), { once: true });
        });
        cb.onErr('aborted');
      }),
    });
    const resumePromise = maybeResumeLegacyAgent({ sessionId: 'ssh-1', jobId: '424242', status: 'DONE' }, deps);
    await vi.waitFor(() => expect(deps.runAgent).toHaveBeenCalledTimes(1));

    const cancelled = cancelLegacyJobResumes({ conversationId: 'conv-1' });
    expect(cancelled).toBe(1);
    await resumePromise;

    expect(seenSignal?.aborted).toBe(true);
    expect(deps.appendConversation).not.toHaveBeenCalled();
    expect(deps.markResumed).not.toHaveBeenCalled();
  });
});
