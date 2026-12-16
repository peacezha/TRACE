import {
  AGENT_ACTIVE_EXECUTION_LIMIT_MS,
  AGENT_WALL_SAFETY_LIMIT_MS,
  AgentTurnClock,
} from '@/shared/agentTurnClock';

export type SseReaderCloseReason = 'completed' | 'stale-run' | 'timeout' | 'error';

type MinimalReadableStreamReader = {
  cancel: () => Promise<unknown> | unknown;
  releaseLock: () => void;
};

export function shouldCancelSseReader(reason: SseReaderCloseReason): boolean {
  return reason !== 'completed';
}

export async function closeSseReader(
  reader: MinimalReadableStreamReader | null | undefined,
  reason: SseReaderCloseReason,
): Promise<void> {
  if (!reader) return;
  if (shouldCancelSseReader(reason)) {
    try { await reader.cancel(); } catch {}
  }
  try { reader.releaseLock(); } catch {}
}

const TERMINAL_EVENTS = new Set(['done', 'error', 'ask_done', 'ssh_dead', 'workflow_run_missing']);
const IDLE_TIMEOUT_MS = 90_000;

export class InterruptedAgentStream extends Error {}

// The live POST and replay GET both stream one JSON object per SSE data line.
// Retain split UTF-8 sequences and accept the last data line even without a final LF.
export async function* readAgentEvents(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  isCurrent: () => boolean,
) {
  const decoder = new TextDecoder();
  const clock = new AgentTurnClock();
  let buffer = '';
  while (isCurrent()) {
    const elapsed = clock.snapshot();
    if (
      (!elapsed.waitingHuman && elapsed.activeMs > AGENT_ACTIVE_EXECUTION_LIMIT_MS + 60_000)
      || elapsed.wallMs > AGENT_WALL_SAFETY_LIMIT_MS + 60_000
    ) {
      throw new InterruptedAgentStream('stream deadline exceeded');
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let result: ReadableStreamReadResult<Uint8Array>;
    try {
      result = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new InterruptedAgentStream('stream idle')), IDLE_TIMEOUT_MS);
        }),
      ]);
    } catch (err) {
      if (!isCurrent()) return;
      throw new InterruptedAgentStream(err instanceof Error ? err.message : 'stream disconnected');
    } finally {
      clearTimeout(timer);
    }
    buffer += decoder.decode(result.value, { stream: !result.done });
    const lines = buffer.split('\n');
    buffer = result.done ? '' : lines.pop() || '';
    for (const line of lines) {
      if (!isCurrent()) return;
      if (!line.startsWith('data:')) continue;
      let event;
      try { event = JSON.parse(line.slice(5)); } catch { continue; }
      if (typeof event?.type !== 'string') continue;
      clock.observe(event);
      yield event;
      if (TERMINAL_EVENTS.has(event.type)) return;
    }
    if (result.done) throw new InterruptedAgentStream('stream closed before completion');
  }
}
