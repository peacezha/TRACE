import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateText, streamText } from 'ai';
import { completeAI, normalizeAIProfile } from './providerAdapters';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startKimiDeviceAuthorization, pollKimiToken, loadKimiOAuth, saveKimiOAuth, clearKimiOAuth, getValidKimiAccessToken } from './kimiOAuth';

let dataRoot: string;
vi.mock('../paths', async importOriginal => ({
  ...await importOriginal<typeof import('../paths')>(),
  dataPath: (name: string) => path.join(dataRoot, name),
}));

const originalFetch = global.fetch;

beforeEach(async () => {
  dataRoot = await mkdtemp(path.join(os.tmpdir(), 'trace_lab-kimi-test-'));
  vi.stubEnv('TRACE_ENCRYPTION_KEY', 'aa'.repeat(32));
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(dataRoot, { recursive: true, force: true });
  vi.unstubAllGlobals();
  global.fetch = originalFetch;
});

describe('kimiOAuth 设备授权流', () => {
  it('start 解析 device_code/user_code/verification_uri', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({
      device_code: 'dc-1', user_code: 'ABCD-1234',
      verification_uri: 'https://kimi.com/activate', interval: 3, expires_in: 600,
    }), { status: 200 }));
    const auth = await startKimiDeviceAuthorization();
    expect(auth.deviceCode).toBe('dc-1');
    expect(auth.userCode).toBe('ABCD-1234');
    expect(auth.verificationUri).toBe('https://kimi.com/activate');
    expect(auth.intervalSeconds).toBe(3);
  });

  it('start 返回不完整时报错而不是静默失败', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ device_code: 'dc-only' }), { status: 200 }));
    await expect(startKimiDeviceAuthorization()).rejects.toThrow(/不完整/);
  });

  it('pending 状态返回 pending，授权成功返回 access_token', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ error: 'authorization_pending' }), { status: 400 }));
    expect(await pollKimiToken('dc-1')).toEqual({ pending: true });

    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({
      access_token: 'at-1', refresh_token: 'rt-1', expires_in: 3600,
    }), { status: 200 }));
    const store = await pollKimiToken('dc-1');
    expect('pending' in store).toBe(false);
    expect((store as { accessToken: string }).accessToken).toBe('at-1');
    expect((store as { refreshToken?: string }).refreshToken).toBe('rt-1');
  });

  it('凭据存储原子写入并可读回（refresh_token 保留）', async () => {
    await saveKimiOAuth({ accessToken: 'at-x', refreshToken: 'rt-x', expiresAt: Date.now() + 100_000 });
    const raw = await readFile(path.join(dataRoot, 'kimi-oauth.json'), 'utf8');
    expect(raw).toContain('enc:v1:');
    expect(raw).not.toContain('at-x');
    expect(raw).not.toContain('rt-x');
    const saved = await loadKimiOAuth();
    expect(saved?.accessToken).toBe('at-x');
    expect(saved?.refreshToken).toBe('rt-x');
  });

  it('shares an in-flight refresh and keeps a refresh token when the server does not rotate it', async () => {
    await saveKimiOAuth({ accessToken: 'old', refreshToken: 'refresh', expiresAt: Date.now() - 1000 });
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ access_token: 'new', expires_in: 3600 }));
    expect(await Promise.all([getValidKimiAccessToken(), getValidKimiAccessToken()])).toEqual(['new', 'new']);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await loadKimiOAuth()).toMatchObject({ accessToken: 'new', refreshToken: 'refresh' });
    await clearKimiOAuth();
    expect(await getValidKimiAccessToken()).toBeNull();
  });

  it.each(['k3.1-pro', 'kimi-for-coding-highspeed'])(
    'uses the server token and runs %s through the real AI SDK', async modelId => {
    await saveKimiOAuth({ accessToken: 'test-bearer', expiresAt: Date.now() + 100_000 });
    const profile = normalizeAIProfile({ provider: 'kimi-oauth', model: modelId, apiKey: 'wrong-key', baseUrl: 'https://wrong.example' });
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ choices: [{ message: { content: 'ok' } }] }));
    await completeAI({ profile, mode: 'autocomplete', messages: [{ role: 'user', content: 'test' }] });
    expect(fetch).toHaveBeenLastCalledWith('https://api.kimi.com/coding/v1/chat/completions', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer test-bearer' }),
    }));
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({
      id: 'msg_test', type: 'message', role: 'assistant', model: profile.model,
      content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 },
    }));
    const { buildModel } = await import('./agentRunner');
    const model = buildModel(profile);
    expect((await generateText({ model, prompt: 'test', maxRetries: 0 })).text).toBe('ok');
    const call = vi.mocked(fetch).mock.calls.at(-1);
    expect(String(call?.[0])).toBe('https://api.kimi.com/coding/v1/messages');
    const headers = new Headers(call?.[1]?.headers);
    expect(headers.get('Authorization')).toBe('Bearer test-bearer');
    expect(headers.get('x-api-key')).toBeNull();
    expect(JSON.parse(String(call?.[1]?.body)).model).toBe(modelId);

    const frame = (type: string, data: object) => 'event: ' + type + '\ndata: ' + JSON.stringify({ type, ...data }) + '\n\n';
    const events = [
      frame('message_start', { message: { id: 'msg_stream', type: 'message', role: 'assistant',
        model: modelId, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 0 } } }),
      frame('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }),
      frame('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'stream ok' } }),
      frame('content_block_stop', { index: 0 }),
      frame('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 2 } }),
      frame('message_stop', {}),
    ].join('');
    vi.mocked(fetch).mockResolvedValueOnce(new Response(events, { headers: { 'Content-Type': 'text/event-stream' } }));
    expect(await streamText({ model, prompt: 'test stream', maxRetries: 0 }).text).toBe('stream ok');
  });
});
