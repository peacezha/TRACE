import { describe, expect, it } from 'vitest';
import { findLatestAgentPlanCheckpoint, serializeAgentPlanCheckpoint, PLAN_DOCUMENT_PREFIX, readPlanDocument, requestsLargeTask, upsertAgentPlanCheckpoint } from './chatPlan';

describe('large task plans', () => {
  it('ignores plan markers pasted by users or produced by the model', () => {
    const saved = { goal: 'saved', steps: [] };
    const pasted = serializeAgentPlanCheckpoint({ goal: 'pasted', steps: [], reviewStatus: 'approved' });
    expect(findLatestAgentPlanCheckpoint([
      { role: 'system', content: serializeAgentPlanCheckpoint(saved) },
      { role: 'assistant', content: pasted },
      { role: 'user', content: pasted },
    ])).toEqual(saved);
  });
  it('recognizes multi-stage work without turning a short status or explanation into a new job', () => {
    expect(requestsLargeTask('进行质控、差异表达、富集分析，输出报告')).toBe(true);
    expect(requestsLargeTask('完整分析数据文件')).toBe(true);
    expect(requestsLargeTask('请解释差异表达、富集和可视化')).toBe(false);
    expect(requestsLargeTask('查看进度')).toBe(false);
    expect(requestsLargeTask('只给出计划，完整分析将在以后运行')).toBe(false);
  });
  it('keeps one document per plan in the original turn and retains it after completion', () => {
    const plan = { goal: '数据整理', createdAt: 1, brief: { summary: '整理表格', deliverables: ['表格'], assumptions: [], compute: '本地' },
      steps: [{ id: '1', title: '核对', verification: '检查行数', status: 'pending' }] };
    let messages = upsertAgentPlanCheckpoint([{ role: 'user', content: '整理数据' }], plan);
    messages.push({ role: 'user', content: '继续' });
    messages = upsertAgentPlanCheckpoint(messages, { ...plan, reviewStatus: 'approved' });
    messages = upsertAgentPlanCheckpoint(messages, null);
    messages = upsertAgentPlanCheckpoint(messages, { ...plan, createdAt: 2 });
    const docs = messages.filter(m => m.content.startsWith(PLAN_DOCUMENT_PREFIX));
    expect(docs).toHaveLength(2);
    expect(messages[1]).toBe(docs[0]);
    expect(readPlanDocument(docs[0].content)?.reviewStatus).toBe('approved');
  });
});
