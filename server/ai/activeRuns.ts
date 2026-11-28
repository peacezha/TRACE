// 在途 AI 运行登记处：让 AI 任务脱离单次 HTTP 连接存活。
// 前端切换对话/窗口时不再中止任务：服务端继续跑，事件进缓冲；
// 终态（done/error）时先持久化最终答复进对话存档，再标记终态并广播 ai:resumed；
// 前端回到该对话时可 attach 重放缓冲并继续实时接收，也可通过 listActiveRuns 感知所有后台任务状态。
export interface ActiveRunEvent {
  type: string;
  [key: string]: unknown;
}

export interface ActiveRun {
  requestId: string;
  conversationId?: string;
  conversationContextId?: string;
  sessionId?: string;
  engine?: 'native' | 'dsh' | 'langgraph';
  abort: AbortController;
  events: ActiveRunEvent[];
  latestPlan?: ActiveRunEvent;
  latestAsk?: ActiveRunEvent;
  pendingInteractions: Map<string, ActiveRunEvent>;
  text: string;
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

export function registerActiveRun(input: {
  requestId: string;
  conversationId?: string;
  conversationContextId?: string;
  sessionId?: string;
  abort: AbortController;
}): ActiveRun {
  const run: ActiveRun = {
    requestId: input.requestId,
    conversationId: input.conversationId,
    conversationContextId: input.conversationContextId,
    sessionId: input.sessionId,
    abort: input.abort,
    events: [],
    pendingInteractions: new Map(),
    text: '',
    startedAt: Date.now(),
    detached: false,
    terminal: null,
    terminalText: '',
    listeners: new Set(),
  };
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

/** 事件先落缓冲（供 attach 重放），再推给当前 attach 的订阅者。 */
export function pushRunEvent(run: ActiveRun, event: ActiveRunEvent): void {
  if ((event.type === 'plan' || event.type === 'plan_update') && event.plan) run.latestPlan = event;
  if (event.type === 'ask') run.latestAsk = event;
  if ((event.type === 'confirm' || event.type === 'ask' || event.type === 'plan_review') && typeof event.id === 'string')
    run.pendingInteractions.set(event.id, event);
  if (event.type === 'confirm_resolved' && typeof event.id === 'string')
    run.pendingInteractions.delete(event.id);
  if (event.type === 'ask_resolved' && typeof event.id === 'string')
    run.pendingInteractions.delete(event.id);
  if (event.type === 'plan_review_resolved' && typeof event.id === 'string')
    run.pendingInteractions.delete(event.id);
  if (event.type === 'content' && typeof event.content === 'string') run.text += event.content;
  if (event.type === 'done' && event.authoritative === true && typeof event.content === 'string'
    && event.content !== '__ASK__' && event.content !== '__CANCELLED__') {
    run.text = event.content;
  }
  run.events.push(event);
  if (run.events.length > MAX_BUFFERED_EVENTS) {
    run.events.splice(0, run.events.length - MAX_BUFFERED_EVENTS);
  }
  for (const listener of run.listeners) listener(event);
}

/** Pending confirmations survive log truncation; settled ones never become actionable again. */
export function replayRunEvents(run: ActiveRun): ActiveRunEvent[] {
  const visible = run.events.filter(event => !['confirm', 'ask', 'plan_review'].includes(event.type) || run.pendingInteractions.has(String(event.id)));
  const included = new Set(visible.map(event => String(event.id || '')));
  const plan = run.latestPlan && !visible.includes(run.latestPlan) ? [run.latestPlan] : [];
  return [...plan, ...[...run.pendingInteractions.values()].filter(event => !included.has(String(event.id))), ...visible];
}

export function markRunDetached(run: ActiveRun): void {
  run.detached = true;
}

export function finishActiveRun(run: ActiveRun, terminal: 'done' | 'error', terminalText: string): void {
  run.pendingInteractions.clear();
  run.terminal = terminal;
  run.terminalText = terminalText;
  run.finishedAt = Date.now();
  setTimeout(() => {
    if (runs.get(run.requestId) === run) runs.delete(run.requestId);
  }, TERMINAL_TTL_MS).unref?.();
}

export function abortActiveRun(run: ActiveRun): void {
  run.abort.abort();
}

/** attach：返回解绑函数；调用方负责先发重放再接入实时事件。 */
export function attachRunListener(run: ActiveRun, listener: (event: ActiveRunEvent) => void): () => void {
  run.listeners.add(listener);
  return () => { run.listeners.delete(listener); };
}
