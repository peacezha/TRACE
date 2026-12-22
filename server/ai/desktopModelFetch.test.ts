import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { generateText } from 'ai';
import { buildModel } from './agentRunner';
import { completeAI, normalizeAIProfile, streamAICompletion } from './providerAdapters';
import { desktopModelFetch } from './desktopModelFetch';
import { OLLAMA_BASE_URL, STEP_PLAN_BASE_URL, STEP_PLAN_MARKER } from '../../shared/aiProviderConfig';

const vault = vi.hoisted(() => vi.fn(() => 'fixture-vault-key'));
vi.mock('./stepCredential', () => ({ readStepCredential: vault }));
const step = () => normalizeAIProfile({ provider: 'step-plan', model: 'step-3.7-flash',
  apiKey: STEP_PLAN_MARKER, baseUrl: 'https://invalid.test/v1' });
const local = () => normalizeAIProfile({ provider: 'ollama', model: 'qwen3.5:9b',
  apiKey: 'old-credential', baseUrl: 'https://invalid.test/v1' });
const messages = [{ role: 'user' as const, content: 'sample question' }];
const reply = () => Response.json({ object: 'chat.completion', model: 'fixture',
  choices: [{ index: 0, message: { role: 'assistant', content: 'Test response' }, finish_reason: 'stop' }] });
const mock = vi.fn(async (_url: string, _init: RequestInit) => reply());
const post = (model: string) => ({ method: 'POST', body: JSON.stringify({ messages, model, tools: [{ type: 'function' }] }) });
const localEndpoint = OLLAMA_BASE_URL + '/chat/completions';
const stepEndpoint = STEP_PLAN_BASE_URL + '/chat/completions';

beforeEach(() => {
  vi.stubEnv('TRACE_DESKTOP_TOKEN', 'fake-desktop');
  vi.stubEnv('TRACE_PUBLIC_WORKER', '');
  vi.stubGlobal('fetch', mock);
  mock.mockReset();
  mock.mockImplementation(async () => reply());
  vault.mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('desktop inference transport', () => {
  it('sends the key only to the fixed Step Plan endpoint, without redirects', async () => {
    const profile = step();
    expect(profile.baseUrl).toBe(STEP_PLAN_BASE_URL);
    expect(normalizeAIProfile({ ...profile, apiKey: 'raw' }).apiKey).toBe('');
    const transport = desktopModelFetch(profile);
    await expect(transport('https://invalid.test/v1/chat/completions', post(profile.model))).rejects.toThrow();
    await expect(transport(stepEndpoint, post('other-model'))).rejects.toThrow();
    expect(vault).not.toHaveBeenCalled();
    expect(mock).not.toHaveBeenCalled();
    await completeAI({ messages, profile });
    expect(mock).toHaveBeenCalledOnce();
    const [url, init] = mock.mock.calls[0];
    expect(url).toBe(stepEndpoint);
    expect(init.redirect).toBe('error');
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer fixture-vault-key');
    expect(init.body).not.toContain('fixture-vault-key');
  });
  it('fails closed when the key is removed or the caller is a public worker', async () => {
    vault.mockReturnValueOnce('');
    await expect(completeAI({ messages, profile: step() })).rejects.toThrow(/重新配置/);
    vi.stubEnv('TRACE_PUBLIC_WORKER', '1');
    for (const profile of [step(), local()]) await expect(completeAI({ messages, profile })).rejects.toThrow(/桌面端/);
    expect(mock).not.toHaveBeenCalled();
  });
  it('does not expose upstream error bodies and supports streaming', async () => {
    mock.mockResolvedValueOnce(Response.json({ error: { message: 'fixture-vault-key' } }, { status: 401 }));
    await expect(completeAI({ messages, profile: step() })).rejects.toThrow(/^Step Plan HTTP 401 · 请检查 Step Plan 密钥和订阅权限。$/);
    mock.mockResolvedValueOnce(new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } }));
    const events: any[] = [];
    await streamAICompletion({ messages, profile: step() }, event => events.push(event));
    expect(events.some(e => e.content === 'ok')).toBe(true);
  });
  it('validates the local model before passing chat text and drops tools on plain models', async () => {
    const profile = local();
    expect(profile.baseUrl).toBe(OLLAMA_BASE_URL);
    expect(profile.apiKey).toBe('ollama');
    mock.mockResolvedValueOnce(Response.json({ capabilities: ['completion'] }));
    await desktopModelFetch(profile)(localEndpoint, post(profile.model));
    expect(mock.mock.calls.map(c => c[0])).toEqual(['http://127.0.0.1:11434/api/show', localEndpoint]);
    expect(JSON.parse(mock.mock.calls[0][1].body as string)).toEqual({ model: profile.model });
    const [, init] = mock.mock.calls[1];
    expect(new Headers(init.headers).has('authorization')).toBe(false);
    expect(init.redirect).toBe('error');
    expect(JSON.parse(init.body as string)).toEqual({ messages, model: profile.model });
    expect(vault).not.toHaveBeenCalled();
  });
  it.each([{ remote_host: 'example.com' }, { remote_model: 'abc' }, { capabilities: ['embedding'] }])(
    'does not send local chat to remote or incompatible tags %o', async info => {
      mock.mockResolvedValueOnce(Response.json({ capabilities: ['completion'], ...info }));
      await expect(completeAI({ profile: local(), messages })).rejects.toThrow(/本地对话模型/);
      expect(mock).toHaveBeenCalledOnce();
      expect(mock.mock.calls[0][1].body).not.toContain('sample question');
      expect(normalizeAIProfile({ provider: 'ollama', model: 'x:cloud' }).model).toBe('');
    });
  it.each([
    { profile: step(), first: 'step-5', second: 'step-3.7-flash' },
    { profile: local(), first: 'qwen3.5:4b', second: 'qwen3.5:9b' },
  ])('keeps the $profile.provider transport bound to the selected model when switching and switching back', async ({ profile, first, second }) => {
    const models = [first, second, first];
    const isLocal = profile.provider === 'ollama';
    for (const model of models) {
      if (isLocal) mock.mockResolvedValueOnce(Response.json({ capabilities: ['completion', 'tools'] }));
      const result = await generateText({ model: buildModel({ ...profile, model }), messages, maxRetries: 0 });
      expect(result.text).toBe('Test response');
    }
    const sent = mock.mock.calls.map(([url, init]) => [url, JSON.parse(init.body as string).model]);
    expect(sent).toEqual(models.flatMap(model => isLocal
      ? [['http://127.0.0.1:11434/api/show', model], [localEndpoint, model]]
      : [[stepEndpoint, model]]));
    expect(vault).toHaveBeenCalledTimes(isLocal ? 0 : models.length);
  });
  it.each([step(), local()])('uses the same transport in the native agent for $provider', async profile => {
    if (profile.provider === 'ollama') mock.mockResolvedValueOnce(Response.json({ capabilities: ['completion', 'tools'] }));
    const result = await generateText({ model: buildModel(profile), messages, maxRetries: 0 });
    expect(result.text).toBe('Test response');
    expect(mock.mock.calls.at(-1)?.[0]).toBe(profile.baseUrl + '/chat/completions');
    expect(vault).toHaveBeenCalledTimes(profile.provider === 'ollama' ? 0 : 1);
  });
});
