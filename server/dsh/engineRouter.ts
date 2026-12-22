// dsh 引擎路由：决定 /api/ai/stream 的 agent 请求走 dsh sidecar 还是 TRACE 自有
// legacy 引擎（runAgent）。纯函数，不感知 sidecar 可用性——可用性由调用方
// （ensureSidecar）另行检查，不可用时回退 legacy。
// v0.4.57 起默认收敛到 TRACE 原生引擎（统一的 prompt / ask / confirm / plan 语义，
// 且支持全部 provider）；dsh 仅作为显式回滚通道保留（用户设置 dsh 或 TRACE_AI_ENGINE=dsh）。

export interface SelectDshEngineOptions {
  /** 环境变量 TRACE_AI_ENGINE 一类显式覆盖：'dsh' | 'legacy' */
  envEngine?: string;
  mode: string;
  hasWorkflowRunContext: boolean;
  needsStructuredPlan?: boolean;
  provider: string;
  /** Team credentials are available only to the desktop HTTP transport. */
  usesTeamDeepSeek?: boolean;
  /** 用户设置：auto / native / dsh。 */
  requestedEngine?: string;
}

export type AiEngineKind = 'dsh' | 'legacy';

export interface EngineSelection {
  engine: AiEngineKind;
  reason: string;
}

export function selectDshEngine(opts: SelectDshEngineOptions): EngineSelection {
  // env=legacy 是一票否决；env=dsh 只是倾向，仍受下列规则约束。
  if (opts.envEngine === 'legacy') return { engine: 'legacy', reason: 'env override' };
  // 正式流程（workflow run）有自有关键路径与结构化状态工具，dsh 暂不接。
  if (opts.hasWorkflowRunContext) return { engine: 'legacy', reason: 'workflow run context' };
  // 当前 dsh sidecar 只正确配置 DeepSeek 官方 provider。其他提供方必须走
  // 内置适配器；env=dsh 也不能绕过能力约束，否则会拿 DeepSeek 路由调用错误 Key。
  if (opts.provider !== 'deepseek') return { engine: 'legacy', reason: 'provider not supported by dsh' };
  if (opts.usesTeamDeepSeek) return { engine: 'legacy', reason: 'dsh requires a personal DeepSeek key' };
  if (opts.mode !== 'agent') return { engine: 'legacy', reason: 'non-agent mode' };
  if (opts.requestedEngine === 'native') return { engine: 'legacy', reason: 'user selected native' };
  // 结构化计划需要原生引擎的审批与恢复协议。
  if (opts.needsStructuredPlan) return { engine: 'legacy', reason: 'structured plan review' };
  if (opts.requestedEngine === 'dsh') return { engine: 'dsh', reason: 'user selected dsh' };
  if (opts.envEngine === 'dsh') return { engine: 'dsh', reason: 'env override' };
  return { engine: 'legacy', reason: 'default (native engine since v0.4.57)' };
}

export interface AgentRouteInput extends SelectDshEngineOptions {
  connected: boolean;
  nativeOnly: boolean;
  resumePlan?: unknown;
  planReview?: string;
  planningPolicy?: string;
}

function hasOpenPlan(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const plan = value as { status?: string; steps?: Array<{ status?: string }> };
  return plan.status !== 'cancelled' && Array.isArray(plan.steps)
    && plan.steps.some(step => step && step.status !== 'done' && step.status !== 'skipped');
}

/** Resolve capabilities once before dispatch. An active plan stays with the executor that can
 * restore its review, evidence and checkpoint, including when the user changes engine mid-task. */
export function selectAgentEngine(input: AgentRouteInput): {
  engine: 'native' | 'dsh' | 'langgraph';
  reason: string;
} {
  if (!input.connected) return { engine: 'native', reason: 'local' };
  if (input.nativeOnly || input.envEngine === 'legacy') return { engine: 'native', reason: 'native only' };
  if (input.hasWorkflowRunContext) return { engine: 'native', reason: 'workflow' };
  if (hasOpenPlan(input.resumePlan) || input.needsStructuredPlan || input.planReview === 'always'
    || input.planningPolicy === 'always') return { engine: 'native', reason: 'structured plan review' };
  if (input.requestedEngine === 'langgraph') {
    const supported = input.provider !== 'kimi-oauth' && input.provider !== 'gemini';
    return supported ? { engine: 'langgraph', reason: 'user selected langgraph' }
      : { engine: 'native', reason: 'provider' };
  }
  const selection = selectDshEngine(input);
  return selection.engine === 'dsh' ? { engine: 'dsh', reason: selection.reason }
    : { engine: 'native', reason: selection.reason };
}
