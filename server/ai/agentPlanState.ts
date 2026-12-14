import { findLatestAgentPlanCheckpoint, readPlanBrief, type PlanBrief, type PlanReviewStatus } from '../../shared/chatPlan';

export type AgentPlanStepStatus = 'pending' | 'running' | 'waiting' | 'done' | 'failed' | 'skipped';

export interface AgentPlanStep {
  id: string;
  title: string;
  verification: string;
  status: AgentPlanStepStatus;
  summary?: string;
  evidence?: string[];
  startedAt?: number;
  finishedAt?: number;
}

export interface AgentExecutionPlan {
  goal: string;
  brief?: PlanBrief;
  reviewStatus?: PlanReviewStatus;
  steps: AgentPlanStep[];
  createdAt: number;
  updatedAt: number;
  /** 计划级状态：用户取消审批后为 cancelled（步骤保持原样，供界面展示已取消标记）。 */
  status?: 'active' | 'cancelled';
}

export class AgentPlanState {
  private value: AgentExecutionPlan | null = null;

  restore(value: unknown): AgentExecutionPlan | null {
    if (!value || typeof value !== 'object') return null;
    const raw = value as Partial<AgentExecutionPlan>;
    if (!String(raw.goal || '').trim() || !Array.isArray(raw.steps)) return null;
    const validStatuses = new Set<AgentPlanStepStatus>(['pending', 'running', 'waiting', 'done', 'failed', 'skipped']);
    if (raw.steps.length > 12 || raw.steps.some(step => !step || typeof step !== 'object')) return null;
    const steps = raw.steps.map((step, index) => {
      const item = step as Partial<AgentPlanStep>;
      const status = validStatuses.has(item.status as AgentPlanStepStatus) ? item.status as AgentPlanStepStatus : 'pending';
      return {
        id: String(item.id || index + 1).slice(0, 30),
        title: String(item.title || '').trim().slice(0, 300),
        verification: String(item.verification || '').trim().slice(0, 500),
        status,
        summary: item.summary ? String(item.summary).slice(0, 4000) : undefined,
        evidence: Array.isArray(item.evidence) ? item.evidence.map(String).slice(0, 30) : undefined,
        startedAt: Number.isFinite(item.startedAt) ? Number(item.startedAt) : undefined,
        finishedAt: Number.isFinite(item.finishedAt) ? Number(item.finishedAt) : undefined,
      };
    }).filter(step => step.title && step.verification);
    if (!steps.length || steps.length !== raw.steps.length || new Set(steps.map(step => step.id)).size !== steps.length
      || steps.filter(step => step.status === 'running').length > 1) return null;
    const now = Date.now();
    this.value = {
      goal: String(raw.goal).trim().slice(0, 500),
      steps,
      ...(readPlanBrief(raw.brief) ? { brief: readPlanBrief(raw.brief) } : {}),
      ...(['approved', 'edited', 'pending', 'expired'].includes(raw.reviewStatus || '') ? { reviewStatus: raw.reviewStatus } : {}),
      createdAt: Number.isFinite(raw.createdAt) ? Number(raw.createdAt) : now,
      updatedAt: Number.isFinite(raw.updatedAt) ? Number(raw.updatedAt) : now,
      status: raw.status === 'cancelled' ? 'cancelled' : 'active',
    };
    return this.snapshot();
  }

  set(goal: string, steps: Array<{ title: string; verification: string }>, now = Date.now(), brief?: PlanBrief): AgentExecutionPlan {
    if (this.value) throw new Error('计划已经创建；请更新已有步骤，不要重复创建计划。');
    const cleanSteps = steps
      .map((step, index) => ({
        id: String(index + 1),
        title: String(step.title || '').trim().slice(0, 300),
        verification: String(step.verification || '').trim().slice(0, 500),
        status: 'pending' as const,
      }))
      .filter(step => step.title && step.verification);
    if (!String(goal || '').trim() || !cleanSteps.length || cleanSteps.length > 12 || cleanSteps.length !== steps.length) {
      throw new Error('计划需要明确的目标，以及 1 至 12 个包含验证方法的有效步骤。');
    }
    this.value = {
      goal: String(goal || '').trim().slice(0, 500),
      steps: cleanSteps,
      ...(brief ? { brief } : {}),
      createdAt: now,
      updatedAt: now,
      status: 'active',
    };
    return this.snapshot()!;
  }

  markReview(reviewStatus: PlanReviewStatus): AgentExecutionPlan {
    if (!this.value) throw new Error('尚未创建计划。');
    this.value.reviewStatus = reviewStatus;
    this.value.updatedAt = Date.now();
    return this.snapshot()!;
  }

  get(): AgentExecutionPlan | null {
    return this.snapshot();
  }

  get reviewStatus() { return this.value?.reviewStatus; }
  get cancelled() { return this.value?.status === 'cancelled'; }

  hasPlan(): boolean {
    return this.value !== null;
  }

  activeStep(): AgentPlanStep | null {
    return this.value?.steps.find(step => step.status === 'running') ?? null;
  }

  update(
    id: string,
    status: Exclude<AgentPlanStepStatus, 'pending'>,
    details: { summary?: string; evidence?: string[] } = {},
    now = Date.now(),
  ): AgentExecutionPlan {
    if (!this.value) throw new Error('尚未创建计划。');
    if (this.cancelled || this.reviewStatus === 'pending' || this.reviewStatus === 'expired') {
      throw new Error('计划已取消或尚未获批，无法更新执行进度。');
    }
    const step = this.value.steps.find(item => item.id === String(id));
    if (!step) throw new Error(`计划步骤不存在: ${id}`);

    const allowed: Record<AgentPlanStepStatus, AgentPlanStepStatus[]> = {
      pending: ['running', 'skipped'],
      running: ['waiting', 'done', 'failed'],
      waiting: ['running', 'done', 'failed', 'skipped'],
      failed: ['running', 'skipped'],
      done: [],
      skipped: [],
    };
    if (!allowed[step.status].includes(status)) {
      throw new Error(`非法步骤状态转换: ${step.status} -> ${status}`);
    }
    if (status === 'running') {
      const other = this.value.steps.find(item => item.id !== step.id && item.status === 'running');
      if (other) throw new Error(`步骤 ${other.id} 仍在执行，请先完成或暂停它。`);
      step.startedAt ??= now;
      delete step.finishedAt;
    }
    if (status === 'done' && !String(details.summary || '').trim()) {
      throw new Error('完成步骤时必须提供基于真实输出的 summary。');
    }

    step.status = status;
    if (details.summary !== undefined) step.summary = String(details.summary).trim().slice(0, 4000);
    if (details.evidence !== undefined) {
      step.evidence = details.evidence.map(String).map(item => item.trim()).filter(Boolean).slice(0, 30);
    }
    if (status === 'done' || status === 'failed' || status === 'skipped') step.finishedAt = now;
    this.value.updatedAt = now;
    return this.snapshot()!;
  }

  isComplete(): boolean {
    if (this.value?.status === 'cancelled') return true;
    return !!this.value && this.value.steps.every(step => step.status === 'done' || step.status === 'skipped');
  }

  /** 用户取消计划审批：计划整体标记 cancelled（不逐步骤改动，保留取消前的现场供展示）。 */
  cancel(now = Date.now()): AgentExecutionPlan | null {
    if (!this.value) return null;
    this.value.status = 'cancelled';
    this.value.updatedAt = now;
    return this.snapshot();
  }

  /**
   * 计划审批"编辑后批准"：整体替换步骤列表（仅允许在还没有 running 步骤时调用，
   * 审批发生在执行前，天然满足）。返回新快照。
   */
  replaceSteps(steps: Array<{ title: string; verification: string }>, now = Date.now(), brief?: PlanBrief): AgentExecutionPlan {
    if (!this.value) throw new Error('尚未创建计划。');
    if (this.activeStep()) throw new Error('已有步骤在执行中，不能整体替换计划步骤。');
    const previous = this.value;
    this.value = null;
    try {
      this.set(previous.goal, steps, now, brief ?? previous.brief);
      this.value!.createdAt = previous.createdAt;
      this.value!.reviewStatus = previous.reviewStatus;
      return this.snapshot()!;
    } catch (error) {
      this.value = previous;
      throw error;
    }
  }

  recordActiveEvidence(items: string[], now = Date.now()): AgentExecutionPlan | null {
    const step = this.activeStep();
    if (!step || !this.value) return this.snapshot();
    const existing = step.evidence ?? [];
    step.evidence = [...existing, ...items.map(String).map(item => item.trim()).filter(Boolean)]
      .slice(-30)
      .map(item => item.slice(0, 2000));
    this.value.updatedAt = now;
    return this.snapshot();
  }

  reset(): void {
    if (!this.cancelled && this.activeStep()) throw new Error('当前仍有 running 步骤，必须先标记 waiting/failed/done 才能重置计划。');
    this.value = null;
  }

  private snapshot(): AgentExecutionPlan | null {
    if (!this.value) return null;
    return JSON.parse(JSON.stringify(this.value)) as AgentExecutionPlan;
  }
}

/** A client can lose its plan ref after reopening a conversation. Only explicit continuation
 * can recover the saved system checkpoint. Plain assistant/user text is never an approval. */
export function resolveTurnPlan(
  input: unknown,
  history: Array<{ role: string; content: string }>,
  query: string,
): AgentExecutionPlan | undefined {
  const continuing = /^(?:请|帮我|麻烦)?(?:继续(?:执行|处理|运行|分析)?|接着做|下一步|按计划执行|恢复任务|continue|resume|next step|go ahead)[!！。.?？\s]*$/i.test(query.trim());
  const checkpoint = input ?? (continuing
    ? findLatestAgentPlanCheckpoint(history.filter(message => message.role === 'system'))
    : null);
  if (!checkpoint) return;
  const state = new AgentPlanState();
  const plan = state.restore(checkpoint);
  if (!plan) throw new Error('无法恢复不完整的任务计划，请检查计划步骤后重试。');
  if (!state.isComplete()) return plan;
}

export function nextPlanHints(plan?: AgentExecutionPlan): string[] {
  if (!plan) return [];
  const step = plan.steps.find(item => item.status === 'running')
    ?? plan.steps.find(item => item.status !== 'done' && item.status !== 'skipped');
  return step ? [step.title, plan.goal] : [];
}
