import { createHash } from 'node:crypto';
import type { Response } from 'express';
import type { AgentCB } from './agentRunner';
import { attachRunListener, replayRunEvents, type ActiveRun, type ActiveRunEvent } from './activeRuns';

/** Retry identity deliberately excludes credentials. It cannot be reused for a changed instruction or target. */
export function turnInputHash(body: Record<string, unknown>, sessionId?: string): string {
  const { profile, apiKey, ...payload } = body;
  const model = profile as { provider?: string; model?: string; baseUrl?: string } | undefined;
  return createHash('sha256').update(JSON.stringify([sessionId, model?.provider, model?.model, model?.baseUrl, payload])).digest('hex');
}

/** Release the HTTP turn even when a provider or a context read ignores cancellation.
 * The runner also receives the same signal, stopping future tool calls. */
export async function executeUntilStopped(signal: AbortSignal, execute: () => Promise<void>): Promise<void> {
  if (signal.aborted) return;
  let stop!: () => void;
  const stopped = new Promise<void>(resolve => { stop = resolve; });
  signal.addEventListener('abort', stop, { once: true });
  try {
    await Promise.race([execute(), stopped]);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

export function openEventStream(res: Response): () => void {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  const heartbeat = setInterval(() => {
    if (!res.writableEnded && !res.destroyed) res.write(': heartbeat\n\n');
  }, 15_000);
  const cleanup = () => clearInterval(heartbeat);
  res.once('close', cleanup);
  return cleanup;
}

export function replayTurn(run: ActiveRun, res: Response): void {
  const stopHeartbeat = openEventStream(res);
  let unsubscribe: (() => void) | undefined;
  const close = () => {
    stopHeartbeat();
    unsubscribe?.();
    if (!res.writableEnded && !res.destroyed) res.end();
  };
  const write = (event: ActiveRunEvent) => {
    if (!res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(event)}\n\n`);
    if (event.type === 'done' || event.type === 'error' || event.type === 'workflow_run_missing') close();
  };
  for (const event of replayRunEvents(run)) write(event);
  if (run.terminal || run.ending) return close();
  unsubscribe = attachRunListener(run, write);
  res.once('close', unsubscribe);
}

/** The two native execution targets use the same event protocol and completion rules. */
export function turnCallbacks(
  requestId: string,
  signal: AbortSignal,
  send: (event: ActiveRunEvent) => void,
  locale: 'zh-CN' | 'en-US',
): AgentCB {
  let responded = false;
  return {
    onText: content => send({ type: 'content', content }),
    onReason: (content, step) => send({ type: 'reasoning', content, ...(step ? { step } : {}) }),
    onToolCall: (name, args) => send({ type: 'tool_call', name, args }),
    onToolResult: (name, result) => send({ type: 'tool_result', name, result }),
    onStep: step => send({ type: 'step', step }),
    onAsk: (question, options, questions) => send({ type: 'ask', question, options, questions }),
    onPlan: plan => send({ type: 'plan', plan }),
    onPlanUpdate: (plan, stepId) => send({ type: 'plan_update', plan, stepId }),
    onSteer: texts => send({ type: 'steer_applied', texts, requestId }),
    onActivity: type => {
      if (responded || type === 'start' || type === 'start-step') return;
      responded = true;
      const message = locale === 'en-US' ? 'The model is responding…' : 'AI 已响应，正在规划和执行…';
      send({ type: 'status', phase: 'working', message, requestId });
    },
    onDone: content => send({ type: 'done', content, requestId, authoritative: true }),
    onErr: error => send({ type: 'error', error, requestId }),
    sig: () => signal,
  };
}
