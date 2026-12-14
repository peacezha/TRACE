import { describe, expect, it, vi } from 'vitest';

import { closeSseReader, readAgentEvents, shouldCancelSseReader } from './sseReaderLifecycle';

describe('SSE reader lifecycle', () => {
  it('does not cancel a reader that reached the normal end of the stream', async () => {
    const reader = {
      cancel: vi.fn(),
      releaseLock: vi.fn(),
    };

    await closeSseReader(reader, 'completed');

    expect(shouldCancelSseReader('completed')).toBe(false);
    expect(reader.cancel).not.toHaveBeenCalled();
    expect(reader.releaseLock).toHaveBeenCalledOnce();
  });

  it('cancels a reader when the stream exits early', async () => {
    const reader = {
      cancel: vi.fn(),
      releaseLock: vi.fn(),
    };

    await closeSseReader(reader, 'timeout');

    expect(shouldCancelSseReader('timeout')).toBe(true);
    expect(reader.cancel).toHaveBeenCalledOnce();
    expect(reader.releaseLock).toHaveBeenCalledOnce();
  });
});

describe('agent stream events', () => {
  it('decodes a split multibyte payload, ignores malformed lines, and stops at the first terminal event', async () => {
    const text = ': heartbeat\r\ndata: invalid\r\ndata:{"type":"content","content":"你好"}\r\ndata: {"type":"error","error":"offline"}\n'
      + 'data: {"type":"done","content":"late response"}\n';
    const bytes = new TextEncoder().encode(text);
    const splitAt = bytes.indexOf(0xe4) + 1;
    const stream = new ReadableStream<Uint8Array>({ start(controller) {
      controller.enqueue(bytes.slice(0, splitAt));
      controller.enqueue(bytes.slice(splitAt));
    } });
    const events = [];
    for await (const event of readAgentEvents(stream.getReader(), () => true)) events.push(event);
    expect(events).toEqual([{ type: 'content', content: '你好' }, { type: 'error', error: 'offline' }]);
  });

  it('recognizes a final event with no trailing newline', async () => {
    const response = new Response('data: {"type":"done","content":"ok"}');
    const events = [];
    for await (const event of readAgentEvents(response.body!.getReader(), () => true)) events.push(event);
    expect(events).toEqual([{type: 'done', content: 'ok'}]);
  });
});
