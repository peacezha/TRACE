import { describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createLocalModels } from './local-models.cjs';
import { managedOllama } from './managed-ollama.cjs';

const model = 'lfm3:1.7b';
const entry = { name: model, size: 1.1e9 };
const exe = 'C:\\TRACE\\ollama\\ollama.exe';
const dir = 'D:\\models';
function fixture(online = false) {
  const state = { online, version: '0.40.22', available: false, models: [] as Record<string, unknown>[], tools: false };
  const managed = {
    root: 'C:\\TRACE\\ollama', bytes: 1770695005,
    find: vi.fn(async () => state.available ? exe : undefined),
    directory: vi.fn(async () => dir),
    select: vi.fn(),
    install: vi.fn(async (_signal: AbortSignal, progress: (info: object) => void) => {
      progress({ status: 'runtime-extract' });
      state.available = true;
      return exe;
    }),
  };
  const child = Object.assign(new EventEmitter(), { kill: vi.fn() });
  const launch = vi.fn(async () => { state.online = true; return child; });
  const binary = vi.fn(async (): Promise<string | undefined> => undefined);
  const free = vi.fn(async (_path: string) => 16e9);
  const warm = vi.fn(async (_signal: AbortSignal): Promise<any> => ({ model, done: true, done_reason: 'load' }));
  const call = vi.fn(async (name: string, args: any) => {
    if (!state.online) throw new Error('offline');
    switch (name) {
      case 'version': return { version: state.version };
      case 'tags': return { models: state.models };
      case 'show': return { capabilities: state.tools ? ['completion','tools'] : ['completion'] };
      case 'pull':
        args.onEvent({ status: 'success' });
        state.models = [entry];
        return;
      case 'chat': return warm(args.signal);
      default: throw new Error('Unexpected request');
    }
  });
  const service = createLocalModels({ binary, launch, free, call, managed });
  const calls = (name: string) => call.mock.calls.filter(([n]) => n === name).map(([, args]) => args.body);
  return { service, managed, launch, binary, free, child, state, warm, calls };
}

describe('one click local installation', () => {
  it('installs once into app storage, starts with the selected directory and loads without user data', async () => {
    const { service, managed, calls, launch, child, state } = fixture();
    expect(await service.status()).toMatchObject({ canChooseFolder: true, autoInstall: true, modelsDir: dir });
    await service.chooseFolder();
    expect(managed.select).toHaveBeenCalledWith(dir);
    expect(await service.install(model)).toEqual({ tools: false });
    expect(launch).toHaveBeenCalledExactlyOnceWith(exe, dir);
    expect(calls('chat')).toEqual([{ model, messages: [], stream: false, keep_alive: '5m' }]);
    expect(await service.status()).toMatchObject({ online: true, canChooseFolder: false, modelsDir: dir });
    await expect(service.chooseFolder()).rejects.toThrow('无法更换');
    state.tools = true;
    expect(await service.install(model)).toEqual({ tools: true });
    expect(managed.install).toHaveBeenCalledOnce();
    expect(calls('pull')).toEqual([{ model, stream: true }]);
    service.dispose();
    expect(child.kill).toHaveBeenCalledOnce();
  });

  it('reuses an installed system Ollama and leaves it running on quit', async () => {
    const { service, managed, launch, binary, child } = fixture();
    binary.mockResolvedValue('system.exe');
    await service.install(model);
    expect(launch).toHaveBeenCalledExactlyOnceWith('system.exe');
    expect(managed.install).not.toHaveBeenCalled();
    service.dispose();
    expect(child.kill).not.toHaveBeenCalled();
  });

  it('refuses to replace remote aliases and does not fetch user supplied tags', async () => {
    const { service, state, calls } = fixture(true);
    state.models = [entry, { name: 'registry.ollama.ai/library/LFM3:1.7B', size: 200, remote_model: 'cloud' }];
    expect((await service.status()).models).toEqual([]);
    await expect(service.install(model)).rejects.toThrow('请选择');
    await expect(service.install('unknown:latest')).rejects.toThrow('请选择');
    expect(calls('pull')).toEqual([]);
    expect(calls('show')).toEqual([]);
    expect(calls('chat')).toEqual([]);
  });

  it('reuses a qualified installed tag and retries loading without downloading again', async () => {
    const { service, state, calls, warm } = fixture(true);
    state.models = [{ name: 'registry.ollama.ai/library/LFM3:1.7B', size: 1234 }];
    warm.mockRejectedValueOnce(new Error('out of memory'));
    await expect(service.install(model)).rejects.toThrow('未能加载');
    warm.mockResolvedValueOnce({ done: true, model: 'unexpected' });
    await expect(service.install(model)).rejects.toThrow('未能加载');
    await service.install(model);
    expect(calls('pull')).toEqual([]);
    expect(calls('chat')).toHaveLength(3);
  });

  it.each([model, 'qwen3.5:9b'])('uses an installed %s on older Ollama without a download', async name => {
    const { service, state, calls, warm, managed } = fixture(true);
    state.version = '0.40.9';
    state.models = [{ name, size: 1e9 }];
    warm.mockResolvedValueOnce({ done: true, model: name, done_reason: 'load' });
    await expect(service.install(name)).resolves.toEqual({ tools: false });
    expect(calls('pull')).toEqual([]);
    expect(managed.install).not.toHaveBeenCalled();
    expect(calls('show')).toEqual([{ model: name }]);
    expect(calls('chat')).toEqual([{ model: name, messages: [], stream: false, keep_alive: '5m' }]);
  });

  it('checks free space before downloading a missing runtime or model', async () => {
    const { service, managed, launch, free } = fixture();
    free.mockResolvedValueOnce(3e9);
    await expect(service.install(model)).rejects.toThrow('4.3 GB');
    free.mockImplementation(async folder => folder === dir ? 3.1e9 : 5e9);
    await expect(service.install('bonsai-2:9b')).rejects.toThrow('可用空间不足');
    expect(managed.install).not.toHaveBeenCalled();
    expect(launch).not.toHaveBeenCalled();
  });

  it('never starts an unverified runtime or downloads during startup recovery', async () => {
    const { service, managed, launch } = fixture();
    await expect(service.start()).rejects.toThrow('请先安装');
    expect(managed.install).not.toHaveBeenCalled();
    managed.install.mockRejectedValueOnce(new Error('checksum mismatch'));
    await expect(service.install(model)).rejects.toThrow('checksum mismatch');
    expect(launch).not.toHaveBeenCalled();
    expect((await service.status()).progress).toBeUndefined();
  });

  it('exposes runtime progress, serializes requests and cancels before launch', async () => {
    const { service, managed, launch } = fixture();
    managed.install.mockImplementationOnce(async (signal, progress) => {
      progress({ status: 'runtime-download', total: 30, completed: 10 });
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      return exe;
    });
    const installing = service.install(model);
    await vi.waitFor(() => expect(managed.install).toHaveBeenCalledOnce());
    expect((await service.status()).progress).toEqual({ model, status: 'runtime-download', total: 30, completed: 10 });
    await expect(service.install(model)).rejects.toThrow('已有模型');
    await expect(service.chooseFolder()).rejects.toThrow('已有模型');
    await service.cancel();
    await expect(installing).rejects.toThrow('已取消');
    expect(launch).not.toHaveBeenCalled();
    expect((await service.status()).canChooseFolder).toBe(true);
  });

  it('cancels even during a warm load, then lets the user retry', async () => {
    const { service, warm, calls } = fixture(true);
    warm.mockImplementationOnce(signal => new Promise((_, reject) => signal.addEventListener('abort', reject)));
    const installing = service.install(model);
    await vi.waitFor(() => expect(warm).toHaveBeenCalledOnce());
    expect((await service.status()).progress.status).toBe('loading');
    await service.cancel();
    await expect(installing).rejects.toThrow('已取消');
    await service.install(model);
    expect(calls('pull')).toHaveLength(1);
  });

  it('persists only the native folder selection across restarts and preserves it on cancel', async () => {
    const userData = await mkdtemp(path.join(os.tmpdir(), 'trace-ollama-pref-'));
    try {
      const dialog = { showOpenDialog: vi.fn().mockResolvedValueOnce({ filePaths: [userData] })
        .mockResolvedValueOnce({ canceled: true }).mockResolvedValueOnce({ filePaths: ['relative'] }) };
      const options = { userData, dialog, getWindow: () => null, text: (s: string) => s, runtime: {}, platform: 'win32', arch: 'x64' };
      expect(managedOllama({ ...options, arch: 'arm64' })).toBeUndefined();
      await managedOllama(options).select(dir);
      await managedOllama(options).select(dir);
      await expect(managedOllama(options).select(dir)).rejects.toThrow('本机可写目录');
      expect(await managedOllama(options).directory()).toBe(userData);
    } finally {
      await rm(userData, { recursive: true, force: true });
    }
  });
});

