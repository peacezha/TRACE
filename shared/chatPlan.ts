export const AGENT_PLAN_CHECKPOINT = '[TRACE_AGENT_PLAN]';

export function serializeAgentPlanCheckpoint(plan: unknown): string {
  return `${AGENT_PLAN_CHECKPOINT} ${JSON.stringify(plan)}`;
}

export function findLatestAgentPlanCheckpoint(messages: Array<{ role?: string; content: string }>): unknown | null {
  for (let index = messages.length - 1; index >= 0; index--) {
    const { role } = messages[index];
    if (role !== undefined && role !== 'system') continue;
    const content = messages[index].content.trim();
    if (!/^\[(?:TRACE|HPCLAW)_AGENT_PLAN\] /.test(content)) continue;
    const raw = content.slice(content.indexOf(']') + 1).trim();
    if (!raw || raw.length > 50_000) return null;
    try {
      const plan = JSON.parse(raw);
      return plan && typeof plan === 'object' && String(plan.goal || '').trim() && Array.isArray(plan.steps) ? plan : null;
    } catch { return null; }
  }
  return null;
}

export interface PlanBrief {
  summary: string;
  deliverables: string[];
  assumptions: string[];
  compute: string;
}

export type PlanReviewStatus = 'pending' | 'approved' | 'edited' | 'expired';
export interface PlanDocument {
  goal: string;
  createdAt: number;
  brief: PlanBrief;
  reviewStatus?: PlanReviewStatus;
  status?: 'active' | 'cancelled';
  steps: Array<{ title: string; verification: string; status: string }>;
}

export function readPlanBrief(value: unknown): PlanBrief | undefined {
  if (!value || typeof value !== 'object') return;
  const brief = value as Partial<PlanBrief>;
  const list = (items: unknown) => Array.isArray(items) && items.length <= 20 && items.every(item => typeof item === 'string' && item.trim() && item.trim().length <= 500)
    ? items.map(item => item.trim()) : undefined;
  const deliverables = list(brief.deliverables), assumptions = list(brief.assumptions);
  if (typeof brief.summary !== 'string' || !brief.summary.trim() || brief.summary.trim().length > 2500 || !deliverables?.length
    || !assumptions || typeof brief.compute !== 'string' || !brief.compute.trim() || brief.compute.trim().length > 1500) return;
  return { summary: brief.summary.trim(), deliverables, assumptions, compute: brief.compute.trim() };
}

export const PLAN_DOCUMENT_PREFIX = '[TRACE_PLAN_DOCUMENT] ';
export function toPlanDocument(value: unknown): PlanDocument | undefined {
  if (!value || typeof value !== 'object') return;
  const plan = value as Partial<PlanDocument>;
  const brief = readPlanBrief(plan.brief);
  if (!brief || typeof plan.goal !== 'string' || !Number.isFinite(plan.createdAt)
    || !Array.isArray(plan.steps) || !plan.steps.length || !plan.steps.every(s => s && typeof s.title === 'string' && typeof s.verification === 'string')) return;
  return { goal: plan.goal, createdAt: plan.createdAt!, brief, status: plan.status, reviewStatus: plan.reviewStatus,
    steps: plan.steps.map(({ title, verification, status }) => ({ title, verification, status })) };
}

export function readPlanDocument(content: string): PlanDocument | undefined {
  if (!content.startsWith(PLAN_DOCUMENT_PREFIX)) return;
  try { return toPlanDocument(JSON.parse(content.slice(PLAN_DOCUMENT_PREFIX.length))); } catch { return; }
}

/** Keep a reviewed document in its original position as the same plan progresses. */
export function savePlanDocument<T extends { role: string; content: string }>(messages: T[], value: unknown): Array<T | { role: 'system'; content: string }> {
  const plan = toPlanDocument(value);
  if (!plan) return messages;
  const entry = { role: 'system' as const, content: PLAN_DOCUMENT_PREFIX + JSON.stringify(plan) };
  const at = messages.findIndex(m => m.role === 'system' && readPlanDocument(m.content)?.createdAt === plan.createdAt);
  if (at < 0) return [...messages, entry];
  return messages.map((item, index) => index === at ? entry : item);
}

/** Short status and explanation requests don't initiate a new analysis. Unmarked tasks
 * can still be recognized as multi-step by the model when it calls set_plan. */
export function requestsLargeTask(text: string): boolean {
  const query = text.trim();
  if (/^(?:(?:请先|请你|请|帮我)\s*)?(?:解释|介绍|什么是|为什么|怎么理解|查看进度|查询状态|仅说明|只解释)|^(?:what is|explain|why|check (?:the )?(?:progress|status))\b/i.test(query)) return false;
  if (/只(?:要|需|做|制定|给出)(?:一份|一个)?(?:计划|方案)|先(?:给|制定).{0,8}(?:计划|方案).{0,8}(?:别|不要|暂不)执行|plan only|do not (?:run|execute)/i.test(query)) return false;
  if (/(?:完整|全套|端到端|全流程|系统性|批量)(?:地|的)?(?:执行|处理|分析|运行|质控|比较|整理)|(?:完成|运行|执行|开展).{0,12}(?:全流程|全套|完整分析)|(?:end.to.end|full.analysis|complete.analysis|multi.stage|batch.process)/i.test(query)) return true;
  const stages = [/质控|质量控制|\bqc\b/i, /差异(?:表达|分析)|deseq|differential expression/i, /富集|enrichment/i,
    /热图|火山图|绘图|可视化|heatmap|volcano|visualiz/i, /生成报告|撰写报告|汇总报告|write.{0,8}report/i,
    /清洗|预处理|preprocess/i, /训练模型|train.{0,10}model/i, /导出|export/i];
  return stages.filter(stage => stage.test(query)).length >= 3 ||
    (/(?:运行|执行|处理|分析|生成|构建|implement|run|build|process)/i.test(query) && (query.match(/(?:^|\n)\s*\d+[.)、．]\s*/g) || []).length >= 3);
}

export function upsertAgentPlanCheckpoint<T extends {role: string; content: string}>(messages: T[], plan: unknown | null) {
  const kept = messages.filter(m => m.role !== 'system' || !m.content.startsWith(AGENT_PLAN_CHECKPOINT + ' '));
  if (!plan) return kept;
  return [...savePlanDocument(kept, plan), { role: 'system' as const, content: serializeAgentPlanCheckpoint(plan) }];
}
