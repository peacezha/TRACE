import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateText } from 'ai';
import { TEAM_DEEPSEEK_MARKER, normalizeProviderKey } from '../../shared/aiProviderConfig';
import { buildModel } from './agentRunner';
import { completeAI, normalizeAIProfile, streamAICompletion } from './providerAdapters';
import { desktopModelFetch } from './desktopModelFetch';
import { searchWebDeepSeek } from './webAccess';
import { isTeamDesktop } from './teamDeepSeek';

const send = vi.hoisted(() => vi.fn());
vi.mock('./teamDeepSeek', async original => ({
  ...(await original<typeof import('./teamDeepSeek')>()), postTeamDeepSeek: send,
}));
const messages = [{role: 'user' as const, content: 'fixture'}];
const team = normalizeAIProfile({ provider: 'deepseek', apiKey: TEAM_DEEPSEEK_MARKER });
const endpoint = 'https://api.deepseek.com/v1/chat/completions';
const body = JSON.stringify({messages, model: team.model});
const post = {method:'POST',body};
const reply = () => Response.json({ object: 'chat.completion', model: 'deepseek-flash',
  choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }] });

beforeEach(() => {
  vi.stubEnv('TRACE_DESKTOP_TOKEN','fake-token');
  vi.stubEnv('TRACE_TEAM_DEEPSEEK','1');
  vi.stubEnv('TRACE_PUBLIC_WORKER','');
  vi.stubEnv('TRACE_WEB_MODE','');
  vi.stubGlobal('fetch', vi.fn(async () => reply()));
  send.mockReset().mockImplementation(async () => reply());
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('internal desktop model selection', () => {
  it('routes chat, fast completion, streaming and agent calls without revealing credentials', async () => {
    await completeAI({messages, profile:team});
    await completeAI({messages, profile:{...team,model:'deepseek-v4-pro'},isFastMode:true});
    send.mockResolvedValueOnce(new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n',
      {headers:{'Content-Type':'text/event-stream'}}));
    const events: any[] = [];
    await streamAICompletion({messages,profile:team}, event => events.push(event));
    expect(events.some(event => event.content === 'ok')).toBe(true);
    for (const model of ['deepseek-v4-pro','deepseek-flash','deepseek-v4-pro']) {
      const result = await generateText({model:buildModel({...team, model}),messages,maxRetries:0});
      expect(result.text).toBe('ok');
    }
    expect(send.mock.calls.map(([method,body])=>[method, JSON.parse(body).model])).toEqual([
      ['chat','deepseek-flash'],['chat','deepseek-flash'],['chat','deepseek-flash'],
      ['chat','deepseek-v4-pro'],['chat','deepseek-flash'],['chat','deepseek-v4-pro'],
    ]);
    expect(JSON.stringify(send.mock.calls)).not.toContain(TEAM_DEEPSEEK_MARKER);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('keeps personal endpoints and credentials independent', async () => {
    const baseUrl = 'https://personal.test/v1';
    await completeAI({messages,profile:{...team, apiKey:'personal-key', baseUrl}});
    expect(fetch).toHaveBeenCalledWith(baseUrl+'/chat/completions', expect.objectContaining({
      headers:expect.objectContaining({Authorization:'Bearer personal-key'}),
    }));
    for (const name of ['openai','step-plan','custom-openai','moonshot'] as const) {
      expect(normalizeProviderKey(name, TEAM_DEEPSEEK_MARKER)).toBe('');
    }
    expect(send).not.toHaveBeenCalled();
  });
  it('rejects arbitrary URLs, requests and incompatible models before opening a team key', async () => {
    const transport = desktopModelFetch(team);
    await expect(transport('https://example.com/v1/chat/completions', post)).rejects.toThrow();
    await expect(transport(endpoint+'?redirect=1', post)).rejects.toThrow();
    await expect(transport(endpoint, {...post,method:'GET'})).rejects.toThrow();
    await expect(transport(endpoint, {...post,body:'{}'})).rejects.toThrow();
    await expect(transport(endpoint, {...post,body:JSON.stringify({messages,model:'deepseek-v4-pro'})})).rejects.toThrow();
    for (const profile of [{...team, baseUrl:'https://personal.test/v1'},{...team,model:'unlisted'}]) {
      await expect(completeAI({messages,profile})).rejects.toThrow();
    }
    expect(send).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it('routes search only to the official service', async () => {
    await expect(searchWebDeepSeek({query:'example'}, 'https://other.example', team.apiKey)).rejects.toThrow();
    send.mockResolvedValueOnce(Response.json({results:[]}));
    await searchWebDeepSeek({query:'example'},'https://api.deepseek.com',team.apiKey);
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0]).toBe('search');
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([['TRACE_PUBLIC_WORKER','1'],['TRACE_WEB_MODE','1'],['TRACE_TEAM_DEEPSEEK','0'],['TRACE_DESKTOP_TOKEN','']])(
    'denies access outside the team desktop (%s)', async (name, value) => {
      vi.stubEnv(name, value);
      const actual = await vi.importActual<typeof import('./teamDeepSeek')>('./teamDeepSeek');
      expect(isTeamDesktop()).toBe(false);
      await expect(actual.postTeamDeepSeek('chat', body)).rejects.toThrow();
      expect(fetch).not.toHaveBeenCalled();
    });
  it('cannot enable a normal source checkout by setting environment flags', async () => {
    const actual = await vi.importActual<typeof import('./teamDeepSeek')>('./teamDeepSeek');
    vi.stubEnv('ELECTRON_RUN_AS_NODE', '1');
    await expect(actual.postTeamDeepSeek('chat', body)).rejects.toThrow(/unavailable/);
    expect(fetch).not.toHaveBeenCalled();
  });
});
