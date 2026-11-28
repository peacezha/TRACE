import { describe, expect, it } from 'vitest';
import {
  buildOutgoingMessages,
  findLatestAgentPlanCheckpoint,
  latestUserMessage,
  prepareMessagesForAiTransport,
  resolveAgentDoneText,
  isAgentDoneCancelled,
  upsertAgentPlanCheckpoint,
} from './chatFlow';

describe('chat flow helpers', () => {
  it('does not mistake a cancelled partial response for completed analysis', () => {
    expect(resolveAgentDoneText('partial in-progress report', '__CANCELLED__')).toBe('');
    expect(isAgentDoneCancelled('partial in-progress report', '__CANCELLED__')).toBe(true);
  });
  it('appends manual user input to the outgoing AI request history', () => {
    const messages = [
      { role: 'user' as const, content: '第一轮问题' },
      { role: 'assistant' as const, content: '第一轮回答' },
    ];

    expect(buildOutgoingMessages(messages, '第二轮问题', true)).toEqual([
      ...messages,
      { role: 'user', content: '第二轮问题' },
    ]);
  });

  it('uses existing history for external triggers without duplicating the last user message', () => {
    const messages = [
      { role: 'assistant' as const, content: '上一轮回答' },
      { role: 'user' as const, content: '帮我解释终端输出' },
    ];

    expect(buildOutgoingMessages(messages, '帮我解释终端输出', false)).toEqual(messages);
  });

  it('finds the latest non-empty user message', () => {
    expect(latestUserMessage([
      { role: 'user', content: '第一轮' },
      { role: 'assistant', content: '回答' },
      { role: 'user', content: '  ' },
      { role: 'user', content: '第二轮' },
    ])).toEqual({ role: 'user', content: '第二轮' });
  });
  it('compacts AI transport history by keeping tool logs truncated and the latest user request', () => {
    const largeText = 'generated lsf script\n'.repeat(800);
    const messages = [
      { role: 'user' as const, content: 'please generate lsf scripts' },
      { role: 'system' as const, content: '[tool_call run_command] {"command":"cat > 01_bwa_index.lsf"}' },
      { role: 'system' as const, content: `[tool_result run_command] ${largeText}` },
      { role: 'assistant' as const, content: largeText },
      { role: 'user' as const, content: 'check these lsf files and leave paths blank' },
    ];

    const prepared = prepareMessagesForAiTransport(messages);
    const serialized = JSON.stringify({ messages: prepared });

    expect(prepared.at(-1)).toEqual({
      role: 'user',
      content: 'check these lsf files and leave paths blank',
    });
    // 工具历史保留（截断后），供模型跨轮参考
    expect(prepared.some(message => message.content.includes('run_command'))).toBe(true);
    expect(serialized.length).toBeLessThan(21_000);
    expect(prepared.some(message => message.content.includes('truncated for transport'))).toBe(true);
  });

  it('keeps a wider continuous context window for the native agent', () => {
    const messages = Array.from({ length: 28 }, (_, index) => ({
      role: (index % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content: `turn-${index}`,
    }));

    const prepared = prepareMessagesForAiTransport(messages);

    expect(prepared).toHaveLength(28);
    expect(prepared[0].content).toBe('turn-0');
    expect(prepared.at(-1)?.content).toBe('turn-27');
  });

  it('persists one hidden Agent plan and restores it after reopening a conversation', () => {
    const first = { goal: '完成分析', steps: [{ id: '1', title: '质控', verification: '检查报告', status: 'running' }] };
    const updated = { ...first, steps: [{ ...first.steps[0], status: 'waiting', summary: '等待作业' }] };
    let messages = upsertAgentPlanCheckpoint([{ role: 'user', content: '开始分析' }], first);
    messages = upsertAgentPlanCheckpoint(messages, updated);

    expect(messages.filter(message => message.content.startsWith('[TRACE_AGENT_PLAN]')).length).toBe(1);
    expect(findLatestAgentPlanCheckpoint(messages)).toEqual(updated);
    expect(prepareMessagesForAiTransport(messages).some(message => message.content.includes('TRACE_AGENT_PLAN'))).toBe(false);
    expect(upsertAgentPlanCheckpoint(messages, null)).toEqual([{ role: 'user', content: '开始分析' }]);
  });

  it('filters noisy step/plan system messages BEFORE slicing so early conversation turns survive', () => {
    const messages = [
      { role: 'user' as const, content: '早期核心目标：分析小麦 RNA-seq 样本' },
      { role: 'assistant' as const, content: '明白，开始分析小麦 RNA-seq。' },
      ...Array.from({ length: 110 }, (_, idx) => ({
        role: 'system' as const,
        content: `[Agent step ${idx + 1}]`,
      })),
      { role: 'user' as const, content: '继续下一步' },
    ];

    const prepared = prepareMessagesForAiTransport(messages);

    expect(prepared.some(m => m.content.includes('早期核心目标'))).toBe(true);
    expect(prepared.some(m => m.content.includes('[Agent step'))).toBe(false);
    expect(prepared.at(-1)?.content).toBe('继续下一步');
  });
});
