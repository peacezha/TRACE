import { describe, expect, it, vi } from 'vitest';
import {
  createReasoningAwareFetch,
  ensureReasoningContentInMessages,
  isMissingReasoningContentError,
  needsReasoningContentPassback,
} from './thinkingCompat';

function sseResponse(events: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const evt of events) {
        controller.enqueue(encoder.encode(evt));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

describe('thinkingCompat', () => {
  it('identifies thinking-mode providers, hosts and models without affecting standard OpenAI', () => {
    expect(needsReasoningContentPassback({ provider: 'deepseek', model: 'deepseek-v4-pro' })).toBe(true);
    expect(needsReasoningContentPassback({ provider: 'deepseek', model: 'deepseek-flash' })).toBe(true);
    expect(needsReasoningContentPassback({ provider: 'moonshot', model: 'kimi-k3.1-pro' })).toBe(true);
    expect(needsReasoningContentPassback({
      provider: 'custom-openai',
      baseUrl: 'https://relay.example.com/v1',
      model: 'deepseek-reasoner',
    })).toBe(true);
    expect(needsReasoningContentPassback({
      provider: 'openai',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'custom-model',
    })).toBe(true);
    expect(needsReasoningContentPassback({
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
    })).toBe(false);
    expect(needsReasoningContentPassback({ provider: 'gemini', model: 'gemini-2.5-pro' })).toBe(false);
  });

  it('recognizes DeepSeek / thinking mode missing reasoning_content HTTP 400 errors', () => {
    expect(isMissingReasoningContentError(
      400,
      '{"error":{"message":"The `reasoning_content` in the thinking mode must be passed back to the API. (request_id: 7846f47d-1179-4988-b3ad-bfd67c95afca)"}}',
    )).toBe(true);
    expect(isMissingReasoningContentError(401, 'reasoning_content must be passed back')).toBe(false);
    expect(isMissingReasoningContentError(400, 'invalid model')).toBe(false);
  });

  it('preserves existing reasoning_content, restores cached reasoning by tool_call_id, and backfills empty string when required', () => {
    const byToolCall = new Map<string, string>([['call_1', 'Step 1 thinking trace']]);
    const input = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'old turn answer' },
      { role: 'assistant', content: 'already has reasoning', reasoning_content: 'keep me' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'run', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'call_1', content: 'ok' },
    ];
    const { messages, changed } = ensureReasoningContentInMessages(input, {
      fallbackReasoningByToolCallId: byToolCall,
      ensureAllAssistants: true,
    });
    expect(changed).toBe(true);
    expect((messages[2] as any).reasoning_content).toBe('');
    expect((messages[3] as any).reasoning_content).toBe('keep me');
    expect((messages[4] as any).reasoning_content).toBe('Step 1 thinking trace');
    expect((messages[5] as any).reasoning_content).toBeUndefined();
  });

  it('captures real reasoning_content from SSE stream and injects it into the next tool-call follow-up request', async () => {
    const capturedBodies: any[] = [];
    const baseFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body || '{}'));
      capturedBodies.push(parsed);
      if (capturedBodies.length === 1) {
        return sseResponse([
          'data: {"choices":[{"delta":{"role":"assistant","reasoning_content":"First I will inspect "},"finish_reason":""}]}\n\n',
          'data: {"choices":[{"delta":{"reasoning_content":"the cluster files."},"finish_reason":null}]}\n\n',
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_42","type":"function","function":{"name":"run_command","arguments":"{\\"command\\":\\"ls\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
          'data: [DONE]\n\n',
        ]);
      }
      return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'Done.' } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const wrappedFetch = createReasoningAwareFetch(baseFetch as unknown as typeof fetch, {
      alwaysEnsureAssistants: true,
      trackStreamReasoning: true,
    });

    // Step 1: prior-turn plain assistant message without reasoning_content -> gets ""
    const res1 = await wrappedFetch('https://api.deepseek.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': '99' },
      body: JSON.stringify({
        model: 'deepseek-v4-pro',
        stream: true,
        messages: [
          { role: 'user', content: 'turn 1' },
          { role: 'assistant', content: 'previous reply' },
          { role: 'user', content: 'list files' },
        ],
      }),
    });
    expect(capturedBodies[0].messages[1].reasoning_content).toBe('');
    // Consume the SSE stream completely (as AI SDK / LangChain does)
    const rawSse = await res1.text();
    expect(rawSse).toContain('call_42');

    // Step 2: LangChain / SDK drops reasoning_content on the assistant tool_calls message
    await wrappedFetch('https://api.deepseek.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'deepseek-v4-pro',
        messages: [
          { role: 'user', content: 'list files' },
          { role: 'assistant', content: null, tool_calls: [{ id: 'call_42', type: 'function', function: { name: 'run_command', arguments: '{"command":"ls"}' } }] },
          { role: 'tool', tool_call_id: 'call_42', content: 'a.txt\nb.txt' },
        ],
      }),
    });
    expect(capturedBodies[1].messages[1].reasoning_content).toBe('First I will inspect the cluster files.');
  });

  it('auto-recovers on HTTP 400 missing reasoning_content from an unknown proxy by retrying once with backfilled assistant messages', async () => {
    const capturedBodies: any[] = [];
    const baseFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body || '{}'));
      capturedBodies.push(parsed);
      const missing = parsed.messages.some((m: any) => m.role === 'assistant' && typeof m.reasoning_content !== 'string');
      if (missing) {
        return new Response(JSON.stringify({
          error: {
            message: 'The `reasoning_content` in the thinking mode must be passed back to the API. (request_id: e4472329-ef32-451a-ac58-992f6d7d6176)',
          },
        }), { status: 400, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({
        choices: [{ message: { role: 'assistant', content: 'Recovered ok', reasoning_content: 'thought' } }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const wrappedFetch = createReasoningAwareFetch(baseFetch as unknown as typeof fetch, {
      alwaysEnsureAssistants: false,
      trackStreamReasoning: true,
    });

    const res = await wrappedFetch('https://unknown-proxy.example.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'mystery-thinking-model',
        messages: [
          { role: 'user', content: 'hello' },
          { role: 'assistant', content: 'hi there' },
          { role: 'user', content: 'continue' },
        ],
      }),
    });

    expect(res.status).toBe(200);
    expect(baseFetch).toHaveBeenCalledTimes(2);
    expect(capturedBodies[0].messages[1].reasoning_content).toBeUndefined();
    expect(capturedBodies[1].messages[1].reasoning_content).toBe('');

    // Subsequent call should proactively include reasoning_content on the very first attempt
    await wrappedFetch('https://unknown-proxy.example.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'mystery-thinking-model',
        messages: [
          { role: 'user', content: 'next' },
          { role: 'assistant', content: 'Recovered ok' },
          { role: 'user', content: 'and more' },
        ],
      }),
    });
    expect(baseFetch).toHaveBeenCalledTimes(3);
    // Restored exact real reasoning captured from the JSON response!
    expect(capturedBodies[2].messages[1].reasoning_content).toBe('thought');
  });

  it('normalizes unsupported tool_choice in thinking mode proactively and retries on HTTP 400 tool_choice rejection', async () => {
    const capturedBodies: any[] = [];
    const baseFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body || '{}'));
      capturedBodies.push(parsed);
      if (parsed.tool_choice === 'required') {
        return new Response(JSON.stringify({
          error: { message: 'Thinking mode does not support this tool_choice (request_id: test-1)' },
        }), { status: 400, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({
        choices: [{ message: { role: 'assistant', content: 'ok' } }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const proactiveFetch = createReasoningAwareFetch(baseFetch as unknown as typeof fetch, {
      alwaysEnsureAssistants: true,
    });
    const res1 = await proactiveFetch('https://api.deepseek.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'deepseek-flash',
        messages: [{ role: 'user', content: 'hi' }],
        tools: [{ type: 'function', function: { name: 'run_command' } }],
        tool_choice: 'required',
      }),
    });
    expect(res1.status).toBe(200);
    expect(capturedBodies[0].tool_choice).toBe('auto');

    const reactiveFetch = createReasoningAwareFetch(baseFetch as unknown as typeof fetch, {
      alwaysEnsureAssistants: false,
    });
    const res2 = await reactiveFetch('https://proxy.example.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'custom-thinking',
        messages: [{ role: 'user', content: 'hi' }],
        tools: [{ type: 'function', function: { name: 'run_command' } }],
        tool_choice: 'required',
      }),
    });
    expect(res2.status).toBe(200);
    expect(capturedBodies[1].tool_choice).toBe('required');
    expect(capturedBodies[2].tool_choice).toBe('auto');
  });
});
