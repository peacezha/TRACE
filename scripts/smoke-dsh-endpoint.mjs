// node scripts/smoke-dsh-endpoint.mjs [path/to/win-unpacked/resources]
// Run the TRACE resolver and the actual DSH adapter without starting a session.
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tsImport } from 'tsx/esm/api';

const dsh = process.argv[2]
  ? path.resolve(process.argv[2], 'trace-dsh')
  : fileURLToPath(new URL('../vendor/dsh', import.meta.url));
const modulePath = path.join(dsh, 'node_modules/@deepseek-ai/dsh-llm-deepseek/lib/index.js');
const host = 'https://api.deepseek.com';
const expected = host + '/anthropic/v1/messages';
const gateway = 'https://gateway.invalid/tenant/v1';
const model = 'deepseek-flash';
const messages = [{ role: 'user', content: [{ type: 'text', text: 'ping' }] }];
const calls = [];

// Intercept before importing the adapter. The stub never calls a network transport.
const original = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  calls.push(String(url));
  assert.equal(init.method, 'POST');
  assert.ok(new Headers(init.headers).has('anthropic-version'));
  const body = JSON.parse(init.body);
  assert.equal(body.model, model);
  assert.equal(body.stream, true);
  assert.deepEqual(body.messages, messages);
  if (url === host + '/v1/messages') {
    return Response.json({ error: { message: 'Not Found' } }, { status: 404 });
  }
  assert.ok(url === expected || url === gateway + '/messages', 'Unexpected DSH endpoint');
  const events = [
    { type: 'message_start', message: { usage: { input_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'pong' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
    { type: 'message_stop' },
  ];
  return new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join(''), {
    headers: { 'content-type': 'text/event-stream' },
  });
};

try {
  const { normalizeDeepSeekBaseUrl } = await tsImport('../server/dsh/dshConfigSafety.ts', import.meta.url);
  const { DeepSeekAdapter, resolveAdapterOptions } = await import(pathToFileURL(modulePath).href);
  async function request(baseURL) {
    const env = new Map([['DEEPSEEK_BASE_URL', { value: baseURL }]]);
    const adapter = new DeepSeekAdapter({
      options: () => resolveAdapterOptions({}, env),
      resolveAuth: () => ({ headers: { 'x-api-key': 'offline-test-only' } }),
      prepareExtensions: () => ({ fields: {}, accept: () => {} }),
      resolveUserId: () => 'offline-test',
      resolveFiles: () => ({}), // No attachment store or user profile.
    });
    let answer = '';
    let finish;
    for await (const event of adapter.stream({ provider: 'deepseek', model, messages })) {
      if (event.type === 'text-delta') answer += event.text;
      if (event.type === 'finish') finish = event.reason.kind;
    }
    assert.equal(answer, 'pong');
    assert.equal(finish, 'stop');
  }

  // Negative control reproduces the failure without calling the real API.
  await assert.rejects(request(host), { code: 'HTTP_404' });
  assert.deepEqual(calls.splice(0), [host + '/v1/messages']);
  const official = [undefined, host, host + '/v1/', host + '/anthropic', host + '/anthropic/v1'];
  for (const input of official) {
    await request(normalizeDeepSeekBaseUrl(input));
    assert.deepEqual(calls.splice(0), [expected]);
  }
  await request(normalizeDeepSeekBaseUrl(gateway));
  assert.deepEqual(calls, [gateway + '/messages']);
  console.log(JSON.stringify({ offline: true, oldPath: 'HTTP_404', expected, official: official.length, customGateway: 'ok', stream: 'ok' }));
} finally {
  globalThis.fetch = original;
}
