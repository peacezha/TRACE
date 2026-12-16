import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apply } from '../../vendor/dsh-plugin/index.js';
const temporary: string[] = [];
afterEach(() => { vi.unstubAllGlobals(); for (const dir of temporary.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

function bridgeTools(approval?: any) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace_lab-approval-test-')); temporary.push(dir);
  const bridgeStateFile = path.join(dir, 'bridge.json');
  const update = (baseUrl: string, token = 'mock-only') =>
    fs.writeFileSync(bridgeStateFile, JSON.stringify({ token, baseUrl }));
  update('http://127.0.0.1:3999');
  const tools: Record<string, any> = {};
  const events: Record<string, any> = {};
  apply({
    tools: { register: (tool: any) => { tools[tool.name] = tool; } },
    systemPrompt: { section: () => {} },
    get: () => approval,
    on: (key: string, handler: any) => { events[key] = handler; },
  }, { bridgeStateFile, traceBaseUrl: 'http://127.0.0.1:3017', allowedGetPrefixes: ['/api'] });
  const exec = { agent: { id: 'mock-session', session: { id: 'mock-session', events: [] } } };
  return { tools, events, update, exec };
}

function commandTool(approval: any) {
  return bridgeTools(approval).tools.run_command;
}

describe('TRACE DSH plugin output contracts', () => {
  it('repairs the DSH never=auto-reject mismatch without bypassing the one-shot user decision', async () => {
    let policy = 'never';
    const approval = { effectivePolicy: () => policy, setPolicy: vi.fn((_agent, value) => { policy = value; }),
      request: vi.fn(async () => { expect(policy).toBe('ask'); return 'allowed-once'; }) };
    const fetch = vi.fn(async (_url, init) => {
      const body = JSON.parse(init.body);
      return new Response(JSON.stringify(body.confirmed === true ? { ok: true, output: 'mock job terminated' } : { error: 'confirmation_required', risk: 'destructive' }),
        { status: body.confirmed === true ? 200 : 428 });
    }); vi.stubGlobal('fetch', fetch);
    const tool = commandTool(approval);
    const result = await tool.execute({ command: 'bkill 123' }, { agent: { id: 'mock-session', session: { events: [] } }, callId: 'mock-call' });
    expect(result.ok).toBe(true); expect(approval.setPolicy).toHaveBeenCalledOnce(); expect(approval.request).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetch.mock.calls[1][1].body).confirmed).toBe(true);
  });
  it('does not fabricate user rejection when the approval service is unavailable', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ error: 'confirmation_required', risk: 'destructive' }), { status: 428 }));
    vi.stubGlobal('fetch', fetch);
    const tool = commandTool({ effectivePolicy: () => 'never', request: vi.fn() });
    const result = await tool.execute({ command: 'bkill 123' }, { agent: { id: 'mock-session', session: { events: [] } } });
    expect(result.error).toBe('confirmation_unavailable'); expect(result.confirmation).toBe('unavailable');
    expect(fetch).toHaveBeenCalledOnce();
  });
  it('does not execute a destructive command after an explicit user rejection', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ error: 'confirmation_required', risk: 'destructive' }), { status: 428 }));
    vi.stubGlobal('fetch', fetch);
    const request = vi.fn(async () => 'rejected');
    const result = await commandTool({ effectivePolicy: () => 'ask', request }).execute({ command: 'bkill 123' }, { agent: { id: 'mock-session', session: { events: [] } } });
    expect(result.error).toBe('confirmation_denied'); expect(result.confirmation).toBe('rejected');
    expect(request).toHaveBeenCalledOnce(); expect(fetch).toHaveBeenCalledOnce();
  });
  it('does not spuriously ask for permission on an ordinary network command authorized by the server', async () => {
    const approval = { request: vi.fn() };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, output: 'mock download metadata' }))));
    const result = await commandTool(approval).execute({ command: 'curl -I https://example.org' }, { agent: { id: 'mock-session' } });
    expect(result.ok).toBe(true); expect(approval.request).not.toHaveBeenCalled();
  });
  it('boots all tools with the output contract required by the bundled harness', () => {
    const registered: any[] = [];
    const ctx = { tools: { register: (tool: any) => {
      if (!tool.output?.schema || typeof tool.output.render !== 'function') throw new Error(`Missing output contract: ${tool.name}`);
      registered.push(tool);
    } }, systemPrompt: { section: () => {} }, get: () => undefined, on: () => {} };
    apply(ctx, {});
    expect(registered.length).toBeGreaterThan(7);
    const webApi = registered.find(tool => tool.name === 'call_web_api');
    expect(webApi.output.render({}, { ok: true, text: '真实返回的数据' })).toEqual([{ type: 'text', text: '真实返回的数据' }]);
    expect(webApi.output.render({}, { ok: false, error: 'offline' })[0].text).toContain('offline');
  });
});

describe('DSH desktop bridge transport', () => {
  it('reads every permitted catalog path with only the latest bridge credentials', async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response('本地目录'));
    vi.stubGlobal('fetch', fetch);
    const { tools, exec, update } = bridgeTools();
    const paths = [
      '/api/skills', '/api/skills/search?q=example', '/api/skills/content?source=system&filename=folder%2Fname',
      '/api/workflows', '/api/jobs/scheduler', '/api/jobs/events', '/api/notify/config',
      '/api/webapis', '/api/webapis/tools', '/api/webapis/ncbi-eutils',
    ];
    for (const path of paths) {
      const output = await tools.hpclaw_api_get.execute({ path }, exec);
      expect(output).toMatchObject({ ok: true, reachable: true, status: 200, body: '本地目录' });
      expect(fetch).toHaveBeenLastCalledWith('http://127.0.0.1:3999' + path, expect.objectContaining({
        method: 'GET', headers: { 'X-TRACE-Bridge': 'mock-only' }, redirect: 'error',
      }));
    }
    update('http://127.0.0.1:4001', 'new-mock');
    await tools.hpclaw_api_get.execute({ path: '/api/skills' }, exec);
    expect(fetch).toHaveBeenLastCalledWith('http://127.0.0.1:4001/api/skills', expect.objectContaining({
      headers: { 'X-TRACE-Bridge': 'new-mock' },
    }));
  });

  it('probes /healthz without credentials and uses bridge authorization for allowed health paths', async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ status: 'ok' }));
    vi.stubGlobal('fetch', fetch);
    const { tools, exec } = bridgeTools();
    const health = await tools.hpclaw_server_health.execute({}, exec);
    expect(health).toMatchObject({ reachable: true, status: 200, url: 'http://127.0.0.1:3999/healthz' });
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'GET', redirect: 'error', headers: {} });
    expect(new Headers(fetch.mock.calls[0][1].headers).has('X-TRACE-Bridge')).toBe(false);
    await tools.hpclaw_server_health.execute({ path: '/api/workflows' }, exec);
    expect(fetch.mock.calls[1][1].headers).toEqual({ 'X-TRACE-Bridge': 'mock-only' });
  });

  it('rejects non-catalog GET paths even with an overly broad legacy plugin configuration', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const { tools, exec } = bridgeTools();
    for (const path of [
      'https://example.invalid/api/skills', '//example.invalid/api/skills', '/api/skills/../skills',
      '/api/skills#fragment', '/api/ai/profile', '/api/jobs/events/other', '/api/webapis/anything/extra',
      '/api/webapis/image-proxy?url=test', '/api/webapis/IMAGE-PROXY', '/api/webapis/%69mage-proxy',
      '/api/webapis/invoke', '/api/webapis/probe', '/api/webapis/federated', '/api/bridge/status',
    ]) {
      for (const tool of [tools.hpclaw_server_health, tools.hpclaw_api_get]) {
        expect(await tool.execute({ path }, exec)).toMatchObject({ reachable: false, status: 0 });
      }
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects invalid bridge state for every tool and fails closed on approval', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const { tools, events, update, exec } = bridgeTools();
    for (const host of ['http://example.invalid', 'http://127.0.0.1.invalid', 'http://user@127.0.0.1', 'file:///tmp/']) {
      update(host);
      expect(await tools.hpclaw_server_health.execute({}, exec)).toMatchObject({ reachable: false });
      expect(await tools.hpclaw_api_get.execute({ path: '/api/skills' }, exec)).toMatchObject({ ok: false });
      expect(await tools.run_command.execute({ command: 'pwd' }, exec)).toMatchObject({ error: 'bridge_unreachable' });
      expect(await tools.cluster_fs.execute({ action: 'list', path: '.' }, exec)).toMatchObject({ error: 'bridge_unreachable' });
      expect(await tools.call_web_api.execute({ service: 'demo', endpoint: 'demo' }, exec)).toMatchObject({ error: 'bridge_unreachable' });
      expect(await events['approval/request'](exec)).toBe('unavailable');
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('uses the bound session for every POST and never retries or misdiagnoses 403', async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ error: 'Forbidden: invalid desktop token' }, { status: 403 }));
    vi.stubGlobal('fetch', fetch);
    const { tools, events, exec } = bridgeTools();
    const operations = [
      [tools.run_command, { command: 'pwd' }],
      [tools.cluster_fs, { action: 'list', path: '.' }],
      [tools.call_web_api, { service: 'demo', endpoint: 'demo' }],
    ];
    for (const [tool, args] of operations) {
      const result = await tool.execute(args, exec);
      expect(result).toMatchObject({ ok: false, error: 'forbidden' });
      expect(result.output).toContain('403');
      expect(result.output).not.toMatch(/token|重启|轮转|重试/i);
    }
    expect(await events['approval/request'](exec)).toBe('unavailable');
    const next = vi.fn(() => 'unanswered');
    expect(await events['user-questions/request']({ ...exec, questions: [{ id: 'q', question: 'Demo' }] }, next)).toBe('unanswered');
    expect(fetch.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      '/api/bridge/exec', '/api/bridge/fs/list', '/api/bridge/webapi',
      '/api/bridge/interaction/approval', '/api/bridge/interaction/questions',
    ]);
    for (const [, init] of fetch.mock.calls) {
      expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
      expect(init.headers).toEqual({
        'Content-Type': 'application/json', 'X-TRACE-Bridge': 'mock-only', 'X-TRACE-Dsh-Session': 'mock-session',
      });
    }
    const result = await tools.hpclaw_api_get.execute({ path: '/api/webapis' }, exec);
    expect(result).toMatchObject({ ok: false, reachable: true, status: 403 });
    expect(result.body).not.toMatch(/token|轮转|重启/i);
    expect(fetch).toHaveBeenCalledTimes(6);
  });

  it.each(['dsh_session_not_bound', 'dsh_session_cancelled', 'clarification_read_only', 'no_cluster_session'])(
    'distinguishes %s from unrelated connection and authentication errors', async error => {
      vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error }, { status: 409 })));
      const { tools, exec } = bridgeTools();
      expect(await tools.run_command.execute({ command: 'pwd' }, exec)).toMatchObject({ ok: false, error });
      expect(await tools.cluster_fs.execute({ action: 'list', path: '.' }, exec)).toMatchObject({ ok: false, error });
    },
  );

  it('subscribes to /api/bridge/control/events when ctx.agents is available and cancels main + child agents on cancel SSE', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace_lab-cancel-plugin-'));
    temporary.push(dir);
    const bridgeStateFile = path.join(dir, 'bridge.json');
    fs.writeFileSync(bridgeStateFile, JSON.stringify({ token: 'ctrl-tok', baseUrl: 'http://127.0.0.1:4123' }));

    const mainAgent = { id: 'sess-main', cancel: vi.fn(), session: { header: {} } };
    const childAgent = { id: 'sess-child', cancel: vi.fn(), session: { header: { parentSession: 'sess-main' } } };
    const unrelatedAgent = { id: 'sess-other', cancel: vi.fn(), session: { header: {} } };
    const agents = {
      get: (id: string) => (id === 'sess-main' ? mainAgent : undefined),
      list: () => [mainAgent, childAgent, unrelatedAgent],
    };

    let pushSse!: (chunk: string) => void;
    let closeSse!: () => void;
    let streamAborted = false;
    const encoder = new TextEncoder();
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe('http://127.0.0.1:4123/api/bridge/control/events');
      expect(init?.headers).toMatchObject({ 'X-TRACE-Bridge': 'ctrl-tok', Accept: 'text/event-stream' });
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          pushSse = (text: string) => controller.enqueue(encoder.encode(text));
          closeSse = () => controller.close();
          init?.signal?.addEventListener('abort', () => {
            streamAborted = true;
            try { controller.close(); } catch { /* ignore */ }
          });
        },
      });
      return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    });
    vi.stubGlobal('fetch', fetchMock);

    let disposeEffect: (() => void) | undefined;
    const effect = (fn: () => void | (() => void)) => {
      const cleanup = fn();
      if (typeof cleanup === 'function') disposeEffect = cleanup;
    };
    apply({
      tools: { register: () => {} },
      systemPrompt: { section: () => {} },
      get: () => undefined,
      on: () => {},
      effect,
      inject: (_deps: string[], cb: (agentCtx: any) => void) => cb({ agents, effect }),
    }, { bridgeStateFile });

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    pushSse(': connected\n\ndata: {"type":"cancel","sessionId":"sess-main","cause":"timeout"}\n\n');

    await vi.waitFor(() => {
      expect(mainAgent.cancel).toHaveBeenCalledWith({ kind: 'hook', reason: 'trace-turn-timeout' });
      expect(childAgent.cancel).toHaveBeenCalledWith({ kind: 'parent' });
    });
    expect(unrelatedAgent.cancel).not.toHaveBeenCalled();

    disposeEffect?.();
    expect(streamAborted).toBe(true);
    try { closeSse?.(); } catch { /* already closed by abort */ }
  });
});
