// 在途 AI 运行登记处：让 AI 任务脱离单次 HTTP 连接存活。
// 前端切换对话/窗口时不再中止任务：服务端继续跑，事件进缓冲；
// 终态（done/error）时先持久化最终答复进对话存档，再标记终态并广播 ai:resumed；
// 前端回到该对话时可 attach 重放缓冲并继续实时接收，也可通过 listActiveRuns 感知所有后台任务状态。
export interface ActiveRunEvent {
  type: string;
  [key: string]: unknown;
}

export interface ActiveRunThoughtStep {
  step: number;
  content: string;
}

export interface ActiveRun {
  /** One client submission can have multiple HTTP connections, but only one executor. */
  turnId?: string;
  inputHash?: string;
  ending?: boolean;
  requestId: string;
  conversationId?: string;
  conversationContextId?: string;
  sessionId?: string;
  engine?: 'native' | 'dsh' | 'langgraph';
  dshSessionId?: string;
  abort: AbortController;
  events: ActiveRunEvent[];
  latestPlan?: ActiveRunEvent;
  latestAsk?: ActiveRunEvent;
  pendingInteractions: Map<string, ActiveRunEvent>;
  text: string;
  thoughtSteps: ActiveRunThoughtStep[];
  /** 仅记录因 MAX_BUFFERED_EVENTS 截断而被挤出 events 的历史正文与思考，供 attach 重放不丢前文。 */
  evictedText: string;
  evictedThoughtSteps: ActiveRunThoughtStep[];
  activeReasoningStep: number;
  reasoningBoundaryPending: boolean;
  startedAt: number;
  finishedAt?: number;
  detached: boolean;
  terminal: 'done' | 'error' | null;
  terminalText: string;
  listeners: Set<(event: ActiveRunEvent) => void>;
}

export interface ActiveRunSummary {
  requestId: string;
  conversationId?: string;
  conversationContextId?: string;
  sessionId?: string;
  running: boolean;
  terminal: 'done' | 'error' | null;
  startedAt: number;
  finishedAt?: number;
  textPreview: string;
}

const MAX_BUFFERED_EVENTS = 500;
const TERMINAL_TTL_MS = 15 * 60_000;

const runs = new Map<string, ActiveRun>();
const turns = new Map<string, ActiveRun>();
// A stop may reach the server while the original POST body is still uploading.
const cancelledBeforeStart = new Map<string, number>();
const MAX_EARLY_STOPS = 1024;

export function clientTurnId(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value)
    ? value.toLowerCase() : undefined;
}

export function findRunByTurn(turnId: string): ActiveRun | undefined {
  return turns.get(turnId);
}

export function rememberEarlyStop(turnId: string): void {
  if (turns.has(turnId)) return;
  cancelledBeforeStart.set(turnId, Date.now() + TERMINAL_TTL_MS);
  if (cancelledBeforeStart.size > MAX_EARLY_STOPS) {
    cancelledBeforeStart.delete(cancelledBeforeStart.keys().next().value!);
  }
}

export function stoppedBeforeStart(turnId: string): boolean {
  const until = cancelledBeforeStart.get(turnId);
  if (until === undefined) return false;
  if (Date.now() < until) return true;
  cancelledBeforeStart.delete(turnId);
  return false;
}

export function registerActiveRun(input: {
  turnId?: string;
  inputHash?: string;
  requestId: string;
  conversationId?: string;
  conversationContextId?: string;
  sessionId?: string;
  abort: AbortController;
}): ActiveRun {
  const run: ActiveRun = {
    turnId: input.turnId,
    inputHash: input.inputHash,
    requestId: input.requestId,
    conversationId: input.conversationId,
    conversationContextId: input.conversationContextId,
    sessionId: input.sessionId,
    abort: input.abort,
    events: [],
    pendingInteractions: new Map(),
    text: '',
    thoughtSteps: [],
    evictedText: '',
    evictedThoughtSteps: [],
    activeReasoningStep: 0,
    reasoningBoundaryPending: false,
    startedAt: Date.now(),
    detached: false,
    terminal: null,
    terminalText: '',
    listeners: new Set(),
  };
  if (run.turnId) {
    if (turns.has(run.turnId) || stoppedBeforeStart(run.turnId)) throw new Error('Turn already registered or cancelled');
    turns.set(run.turnId, run);
  }
  runs.set(run.requestId, run);
  return run;
}

export function getActiveRun(requestId: string): ActiveRun | undefined {
  return runs.get(requestId);
}

export function findActiveRunByConversation(
  conversationId?: string,
  conversationContextId?: string,
): ActiveRun | undefined {
  for (const run of runs.values()) {
    if (run.terminal) continue;
    if (conversationId && run.conversationId === conversationId) return run;
    if (conversationContextId && run.conversationContextId === conversationContextId) return run;
  }
  return undefined;
}

/** 查询某对话最近一次（仍在运行或刚刚结束且仍在 TTL 内的）运行记录，用于切回对话时同步最新终态。 */
export function findLatestRunByConversation(
  conversationId?: string,
  conversationContextId?: string,
): ActiveRun | undefined {
  const active = findActiveRunByConversation(conversationId, conversationContextId);
  if (active) return active;
  let latest: ActiveRun | undefined;
  for (const run of runs.values()) {
    const matched = (conversationId && run.conversationId === conversationId)
      || (conversationContextId && run.conversationContextId === conversationContextId);
    if (!matched) continue;
    if (!latest || (run.finishedAt ?? run.startedAt) > (latest.finishedAt ?? latest.startedAt)) {
      latest = run;
    }
  }
  return latest;
}

/** 列出当前所有在途及近期完成（TTL 内）的后台 AI 运行摘要，供前端侧栏显示运行态与后台完成同步。 */
export function listActiveRunSummaries(): ActiveRunSummary[] {
  const out: ActiveRunSummary[] = [];
  for (const run of runs.values()) {
    out.push({
      requestId: run.requestId,
      conversationId: run.conversationId,
      conversationContextId: run.conversationContextId,
      sessionId: run.sessionId,
      running: !run.terminal,
      terminal: run.terminal,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      textPreview: (run.terminalText || run.text).slice(-200),
    });
  }
  return out.sort((a, b) => b.startedAt - a.startedAt);
}

function appendThoughtStep(
  list: ActiveRunThoughtStep[],
  step: number,
  chunk: string,
): void {
  if (!chunk) return;
  const existing = list.find(item => item.step === step);
  if (existing) {
    existing.content += chunk;
  } else {
    list.push({ step, content: chunk });
  }
}

/** 事件先落缓冲（供 attach 重放），再推给当前 attach 的订阅者。 */
export function pushRunEvent(run: ActiveRun, event: ActiveRunEvent): void {
  if (run.terminal || run.ending) return;
  if (event.type === 'done' || event.type === 'error' || event.type === 'workflow_run_missing') {
    run.ending = true;
    run.pendingInteractions.clear();
  }
  if ((event.type === 'plan' || event.type === 'plan_update') && event.plan) run.latestPlan = event;
  if (event.type === 'dsh_session' && typeof event.sessionId === 'string' && event.sessionId.trim()) {
    run.dshSessionId = event.sessionId.trim();
  }
  if (event.type === 'dsh_todo' && Array.isArray(event.todos) && event.todos.length > 0) {
    const steps = event.todos
      .filter((t: any) => t && typeof t.content === 'string' && t.content.trim())
      .map((t: any, idx: number) => ({
        id: `dsh-todo-${idx + 1}`,
        title: String(t.content).trim(),
        status: t.status === 'completed' ? 'done' : t.status === 'in_progress' ? 'running' : 'pending',
      }));
    if (steps.length > 0) {
      const done = steps.every((s: any) => s.status === 'done');
      run.latestPlan = {
        type: 'plan_update',
        plan: {
          source: 'dsh',
          goal: 'DSH 任务规划',
          brief: `DSH 任务规划 · 共 ${steps.length} 步`,
          status: done ? 'completed' : 'active',
          createdAt: run.startedAt,
          updatedAt: Date.now(),
          steps,
        },
      };
    }
  }
  if (event.type === 'ask') run.latestAsk = event;
  if ((event.type === 'confirm' || event.type === 'ask' || event.type === 'plan_review') && typeof event.id === 'string')
    run.pendingInteractions.set(event.id, event);
  if (event.type === 'confirm_resolved' && typeof event.id === 'string')
    run.pendingInteractions.delete(event.id);
  if (event.type === 'ask_resolved' && typeof event.id === 'string') {
    run.pendingInteractions.delete(event.id);
    if (run.latestAsk?.id === event.id) run.latestAsk = undefined;
  }
  if (event.type === 'plan_review_resolved' && typeof event.id === 'string')
    run.pendingInteractions.delete(event.id);
  if (event.type === 'tool_call' || event.type === 'step') {
    run.reasoningBoundaryPending = true;
  }
  if (event.type === 'reasoning' && typeof event.content === 'string' && event.content) {
    const explicitStep = typeof event.step === 'number' && Number.isFinite(event.step) && event.step > 0
      ? Math.floor(event.step)
      : undefined;
    if (explicitStep) {
      run.activeReasoningStep = explicitStep;
      run.reasoningBoundaryPending = false;
    } else if (run.activeReasoningStep === 0 || run.reasoningBoundaryPending) {
      run.activeReasoningStep += 1;
      run.reasoningBoundaryPending = false;
    }
    // Keep the inferred step number when older chunks are later compacted for replay.
    event = { ...event, step: run.activeReasoningStep };
    appendThoughtStep(run.thoughtSteps, run.activeReasoningStep, String(event.content));
  }
  if (event.type === 'content' && typeof event.content === 'string') run.text += event.content;
  if (event.type === 'done' && event.authoritative === true && typeof event.content === 'string'
    && event.content !== '__ASK__' && event.content !== '__CANCELLED__') {
    run.text = event.content;
  }
  run.events.push(event);
  if (run.events.length > MAX_BUFFERED_EVENTS) {
    const evicted = run.events.splice(0, run.events.length - MAX_BUFFERED_EVENTS);
    for (const old of evicted) {
      if (old.type === 'content' && typeof old.content === 'string') {
        run.evictedText += old.content;
      } else if (old.type === 'reasoning' && typeof old.content === 'string' && old.content) {
        const oldStep = typeof old.step === 'number' && Number.isFinite(old.step) && old.step > 0
          ? Math.floor(old.step)
          : (run.evictedThoughtSteps.at(-1)?.step || 1);
        appendThoughtStep(run.evictedThoughtSteps, oldStep, old.content);
      }
    }
  }
  for (const listener of run.listeners) listener(event);
}

/** Pending confirmations survive log truncation; settled ones never become actionable again. */
export function replayRunEvents(run: ActiveRun): ActiveRunEvent[] {
  // Native ask_user ends the turn with a question for the *next* message. It has
  // no live approval ID, so replay it even after the turn has finished.
  const visible = run.events.filter(event =>
    !['confirm', 'ask', 'plan_review'].includes(event.type)
    || (event.type === 'ask' && !event.id)
    || run.pendingInteractions.get(String(event.id)) === event);
  const included = new Set(visible.map(event => String(event.id || '')));
  const plan = run.latestPlan && !visible.includes(run.latestPlan) ? [run.latestPlan] : [];
  const evictedSnapshots: ActiveRunEvent[] = [];
  for (const step of run.evictedThoughtSteps) {
    if (step.content) evictedSnapshots.push({ type: 'reasoning', content: step.content, step: step.step });
  }
  if (run.evictedText) {
    evictedSnapshots.push({ type: 'content', content: run.evictedText });
  }
  return [
    ...plan,
    ...[...run.pendingInteractions.values()].filter(event => !included.has(String(event.id))),
    ...evictedSnapshots,
    ...visible,
  ];
}

export function markRunDetached(run: ActiveRun): void {
  run.detached = true;
}

export function finishActiveRun(run: ActiveRun, terminal: 'done' | 'error', terminalText: string): void {
  if (run.terminal) return;
  run.pendingInteractions.clear();
  run.terminal = terminal;
  run.terminalText = terminalText;
  run.finishedAt = Date.now();
  setTimeout(() => {
    if (runs.get(run.requestId) === run) runs.delete(run.requestId);
    if (run.turnId && turns.get(run.turnId) === run) turns.delete(run.turnId);
  }, TERMINAL_TTL_MS).unref?.();
}

export function abortActiveRun(run: ActiveRun): void {
  if (!run.terminal && !run.ending) run.abort.abort();
}

/** attach：返回解绑函数；调用方负责先发重放再接入实时事件。 */
export function attachRunListener(run: ActiveRun, listener: (event: ActiveRunEvent) => void): () => void {
  run.listeners.add(listener);
  return () => { run.listeners.delete(listener); };
}
