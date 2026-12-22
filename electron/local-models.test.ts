import { describe, expect, it, vi } from 'vitest';
import { EventEmitter, once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { PassThrough } from 'node:stream';
import { readFileSync } from 'node:fs';
import { createLocalModels, ollamaRequest, registerLocalModels } from './local-models.cjs';
import catalog from './local-model-catalog.json';

const model = 'lfm3:1.7b';
const entry = { name: model, model, size: 1_100_000_000 };
function fixture(overrides: Record<string, any> = {}) {
  const shell = { openExternal: vi.fn() };
  const launch = vi.fn();
  const binary = vi.fn(async () => 'C:\\Programs\\Ollama\\ollama.exe');
  const free = vi.fn(async () => 10_000_000_000);
  const api = {
    version: () => ({ version: '0.40.22' }),
    tags: () => ({ models: [entry] }),
    show: () => ({ capabilities: ['completion', 'tools'] }),
    pull: ({ onEvent }: any) => { onEvent({ status: 'success' }); },
    ...overrides,
  };
  const call = vi.fn(async (path: keyof typeof api, args: any) => api[path](args));
  const service = createLocalModels({ shell, launch, binary, free, call, modelsDir: 'D:\\OllamaModels' });
  return { service, call, shell, launch, binary, free, api };
}

describe('desktop local Ollama management', () => {
  it('only probes on request, coalesces polls and reports the configured model drive', async () => {
    const { service, call, binary, free } = fixture();
    expect(call).not.toHaveBeenCalled();
    const [first, second] = await Promise.all([service.status(), service.status()]);
    expect(first).toMatchObject({
      online: true, installed: true, models: [{ name: model, size: entry.size }],
      version: '0.40.22', freeBytes: 10_000_000_000, modelsDir: 'D:\\OllamaModels',
    });
    expect(first.memoryBytes).toBeGreaterThan(0);
    expect(second).toEqual(first);
    expect(call.mock.calls.map(([name]) => name)).toEqual(['version', 'tags']);
    expect(free).toHaveBeenCalledExactlyOnceWith('D:\\OllamaModels');
    expect(binary).not.toHaveBeenCalled();
  });

  it('detects offline installations and opens only the official installer page on request', async () => {
    const { service, shell, launch } = fixture({ version: () => { throw new Error('offline'); } });
    expect(await service.status()).toMatchObject({ online: false, installed: true, models: [] });
    expect(launch).not.toHaveBeenCalled();
    expect(shell.openExternal).not.toHaveBeenCalled();
    await service.openInstaller();
    expect(shell.openExternal).toHaveBeenCalledExactlyOnceWith('https://ollama.com/download/windows');
    await expect(service.pull(model)).rejects.toThrow('未能连接');
  });

  it('starts the discovered executable once and waits for a valid service to come online', async () => {
    const { service, launch, api } = fixture({ version: () => ({ version: 'not-ollama' }) });
    launch.mockImplementation(() => { api.version = () => ({ version: '1.0.1' }); });
    await Promise.all([service.start(), service.start()]);
    expect(launch).toHaveBeenCalledExactlyOnceWith('C:\\Programs\\Ollama\\ollama.exe');
    expect(await service.status()).toMatchObject({ online: true, version: '1.0.1' });
    await service.start();
    expect(launch).toHaveBeenCalledOnce();
  });

  it('does not execute a command if Ollama is missing', async () => {
    const { service, binary, launch } = fixture({ version: () => ({}) });
    binary.mockResolvedValue(undefined!);
    await expect(service.start()).rejects.toThrow('请先安装');
    expect(launch).not.toHaveBeenCalled();
  });

  it('filters cloud, remote aliases and malformed tags before inspection', async () => {
    const { service, call } = fixture({ tags: () => ({ models: [
      entry, null, { name: 'bad;arg', size: 123 }, { name: 'foo:1b', model: 'foo:1b', size: 123, remote_host: 'https://example.invalid' },
      { name: 'foo:2b', size: 123, remote_model: 'remote' }, { name: 'foo:3b', size: 0 }, { ...entry, name: 'local', model: 'remote:cloud' },
      { name: 'qwen3:cloud', size: 32 }, { name: 'qwen3:9b-cloud', size: 32 },
    ] }) });
    expect((await service.status()).models).toEqual([{ name: model, size: entry.size }]);
    await expect(service.check('qwen3:cloud')).rejects.toThrow('本机模型');
    await expect(service.check('uninstalled:latest')).rejects.toThrow('尚未安装');
    expect(call.mock.calls.find(([path]) => path === 'show')).toBeUndefined();
  });

  it('confirms local chat and tool capabilities using the installed tag', async () => {
    const { service, call, api } = fixture();
    expect(await service.check(model)).toEqual({ tools: true });
    expect(call).toHaveBeenLastCalledWith('show', expect.objectContaining({ body: { model } }));
    api.show = () => ({ capabilities: ['completion'] });
    expect(await service.check(model)).toEqual({ tools: false });
    api.show = () => ({ capabilities: ['embedding'] });
    await expect(service.check(model)).rejects.toThrow('本地对话');
    api.show = () => ({ capabilities: ['completion'], remote_host: 'cloud' });
    await expect(service.check(model)).rejects.toThrow('本地对话');
  });

  it('lists the lightweight presets in display order with their disk and runtime requirements', () => {
    expect(catalog.map(({ name, minVersion }) => [name, minVersion])).toEqual([
      [model, '0.40.13'],
      ['bonsai-2:2b', '0.40.6'],
      ['qwen3.5:0.8b', '0.30.0'],
      ['bonsai-2:4b', '0.40.6'],
      ['bonsai-2:9b', '0.40.6'],
      ['qwen3.5:4b', '0.30.0'],
    ]);
    for (const { bytes } of catalog) {
      expect(Number.isSafeInteger(bytes)).toBe(true);
      expect(bytes).toBeGreaterThan(0);
    }
  });

  it('only downloads approved model names and verifies every completed transfer', async () => {
    const { service, call } = fixture({ tags: () => ({ models: catalog.map(({ name, bytes }) => ({ name, size: bytes })) }) });
    for (const invalid of ['lfm3', 'lfm3:cloud', model + '\n', 'evil/foo:latest', model + ';touch', 'qwen3.5:9b', {}, undefined]) {
      await expect(service.pull(invalid)).rejects.toThrow('列表中的模型');
    }
    expect(call).not.toHaveBeenCalled();
    for (const { name } of catalog) {
      await service.pull(name);
      expect(call).toHaveBeenCalledWith('pull', expect.objectContaining({ body: { model: name, stream: true } }));
      expect(call).toHaveBeenLastCalledWith('show', expect.objectContaining({ body: { model: name } }));
    }
    expect((await service.status()).progress).toBeUndefined();
  });

  it.each([
    [model, '0.40.9', '0.40.13'],
    ['bonsai-2:2b', '0.40.5', '0.40.6'],
    ['qwen3.5:0.8b', '0.29.9', '0.30.0'],
  ])('blocks downloads of %s until Ollama reaches its minimum version', async (name, older, minimum) => {
    const models: { name: string; size: number }[] = [];
    const pull = vi.fn(({ onEvent }) => {
      models.push({ name, size: 1e9 });
      onEvent({ status: 'success' });
    });
    const { service, api } = fixture({ version: () => ({ version: older }), tags: () => ({ models }), pull });
    await expect(service.pull(name)).rejects.toThrow(minimum);
    await expect(service.install(name)).rejects.toThrow(minimum);
    expect(pull).not.toHaveBeenCalled();
    expect((await service.status()).progress).toBeUndefined();
    api.version = () => ({ version: minimum });
    await service.pull(name);
    expect(pull).toHaveBeenCalledOnce();
  });

  it('tracks real chunk bytes, handles cancellation, and allows retry', async () => {
    const hanging = vi.fn(({ signal, onEvent }) => new Promise((_resolve, reject) => {
      onEvent({ status: 'pulling 76b3', total: 1000, completed: 777 });
      signal.addEventListener('abort', () => reject(signal.reason));
    }));
    const { service, api } = fixture({ pull: hanging });
    const done = expect(service.pull(model)).rejects.toThrow('已取消');
    await vi.waitFor(() => expect(hanging).toHaveBeenCalledOnce());
    await expect(service.pull('bonsai-2:2b')).rejects.toThrow('已有模型');
    expect((await service.status()).progress).toEqual({ model, status: 'pulling 76b3', total: 1000, completed: 777 });
    await service.cancel();
    await done;
    expect((await service.status()).progress).toBeUndefined();
    api.pull = ({ onEvent }: any) => onEvent({ status: 'success' });
    await service.pull(model);
  });

  it('reports truncated, failed, or missing downloads without forwarding arbitrary daemon text', async () => {
    const { service, api } = fixture({ pull: ({ onEvent }: any) => onEvent({ status: 'pulling' }) });
    await expect(service.pull(model)).rejects.toThrow('下载中断');
    api.pull = ({ onEvent }: any) => onEvent({ error: 'No space left on device: C:\\sensitive' });
    await expect(service.pull(model)).rejects.toThrow(/^磁盘空间不足，请清理模型所在磁盘。$/);
    api.pull = ({ onEvent }: any) => onEvent({ status: 'success' });
    api.tags = () => ({ models: [] });
    await expect(service.pull(model)).rejects.toThrow('尚未安装');
    expect((await service.status()).progress).toBeUndefined();
  });
});

describe('local model request isolation', () => {
  function fakeResponse(statusCode: number, chunks: string[]) {
    const response = Object.assign(new PassThrough(), { statusCode });
    const req = Object.assign(new EventEmitter(), { setTimeout: vi.fn(), end: vi.fn() });
    const request = vi.fn((_options, receive) => {
      receive(response);
      for (const chunk of chunks) response.write(chunk);
      response.end();
      return req;
    });
    return { request, req, response };
  }

  it('restricts transport to loopback and parses split NDJSON events including a final line without newline', async () => {
    const { request, req } = fakeResponse(200, ['{"status":"pull', 'ing"}\r\n\n{"status":"success"}']);
    const onEvent = vi.fn();
    const body = { model, stream: true };
    await ollamaRequest('pull', { request, body, onEvent });
    const options = request.mock.calls[0][0];
    expect(options).toMatchObject({ hostname: '127.0.0.1', port: 11434, path: '/api/pull', method: 'POST' });
    expect(options.agent.options.proxyEnv).toEqual({});
    expect(req.end).toHaveBeenCalledWith(JSON.stringify(body));
    expect(onEvent.mock.calls).toEqual([[{ status: 'pulling' }], [{ status: 'success' }]]);
  });

  it('rejects redirects, invalid JSON and oversized progress events', async () => {
    const redirect = fakeResponse(307, []);
    await expect(ollamaRequest('tags', redirect)).rejects.toThrow('HTTP 307');
    expect(redirect.request).toHaveBeenCalledOnce();
    expect(redirect.response.destroyed).toBe(true);
    await expect(ollamaRequest('tags', fakeResponse(200, ['{}']))).resolves.toEqual({});
    await expect(ollamaRequest('tags', fakeResponse(200, ['invalid']))).rejects.toThrow();
    await expect(ollamaRequest('pull', { ...fakeResponse(200, ['x'.repeat(65537)]), onEvent: vi.fn() })).rejects.toThrow('Oversized');
  });

  it('disconnects an active HTTP stream on cancel without using the system Ollama port', async () => {
    let closed = false;
    const server = http.createServer((req, res) => {
      req.resume();
      if (req.url === '/api/version') res.end('{"version":"1.0.0"}');
      else if (req.url === '/api/tags') res.end('{"models":[]}');
      else if (req.url === '/api/pull') {
        res.on('close', () => { closed = true; });
        res.write('{"status":"pulling part","total":200,"completed":5}\n');
      } else res.writeHead(404).end();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    const request = (options, receive) => http.request({ ...options, port }, receive);
    const service = createLocalModels({
      call: (endpoint, options) => ollamaRequest(endpoint, { ...options, request }),
      free: async () => 1e10, binary: async () => undefined,
    });
    try {
      const result = expect(service.pull(model)).rejects.toThrow('已取消');
      await vi.waitFor(async () => expect((await service.status()).progress?.completed).toBe(5));
      await service.cancel();
      await result;
      await vi.waitFor(() => expect(closed).toBe(true));
    } finally {
      await service.cancel();
      server.close();
      server.closeAllConnections();
    }
  });

  it('allows only the app main frame at the original app port', async () => {
    const handlers: Record<string, any> = {};
    const ipcMain = { handle: (name, fn) => { handlers[name] = fn; } };
    const shell = { openExternal: vi.fn() };
    const mainFrame = { url: 'http://127.0.0.1:3007/tasks' };
    const sender = { mainFrame };
    const getWindow = () => ({ webContents: sender, isDestroyed: () => false });
    registerLocalModels({ ipcMain, shell, getWindow, port: 3007 });
    const opener = handlers['trace:localModels:openInstaller'];
    expect(() => opener({ sender: {}, senderFrame: mainFrame })).toThrow('Unauthorized');
    expect(() => opener({ sender, senderFrame: { ...mainFrame } })).toThrow('Unauthorized');
    expect(() => opener({ sender, senderFrame: null })).toThrow('Unauthorized');
    mainFrame.url = 'http://127.0.0.1:3008';
    expect(() => opener({ sender, senderFrame: mainFrame })).toThrow('Unauthorized');
    mainFrame.url = 'http://127.0.0.1:3007/';
    opener({ sender, senderFrame: mainFrame }, 'https://untrusted.invalid/');
    expect(shell.openExternal).toHaveBeenCalledExactlyOnceWith('https://ollama.com/download/windows');
    const bridge = readFileSync('electron/preload.cjs', 'utf8');
    for (const channel of Object.keys(handlers)) expect(bridge).toContain(channel);
  });
});

