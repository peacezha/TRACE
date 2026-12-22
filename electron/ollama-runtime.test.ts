import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { link, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import AdmZip from 'adm-zip';
import { createRuntime, findRuntime, RUNTIME_BYTES, RUNTIME_VERSION } from './ollama-runtime.cjs';

let root: string;
let target: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'TRACE 运行时 & '));
  target = path.join(root, 'ollama-' + RUNTIME_VERSION);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
});

function archive(extra?: string, omitLib = false) {
  const zip = new AdmZip();
  zip.addFile('ollama.exe', Buffer.from('dummy'));
  if (!omitLib) zip.addFile('lib/ollama/ggml.dll', Buffer.from('lib'));
  zip.addFile('lib/ollama/llama-server.exe', Buffer.from('test'));
  if (extra) zip.addFile('extra', Buffer.from('!')).entryName = extra;
  return zip.toBuffer();
}

const zip = archive();
const cdn = 'https://release-assets.githubusercontent.com/asset?token=private';
const python = process.platform === 'win32' ? undefined : '/usr/bin/python3';
const hasPython = existsSync(python || 'vendor/python-runtime/python.exe');

function reply(statusCode: number, body: Buffer | Buffer[] = [], headers: Record<string, string> = {}) {
  return Object.assign(Readable.from(Array.isArray(body) ? body : [body]), { statusCode, headers });
}

function fixture(body = zip, responses = [reply(200, body)]) {
  const get = vi.fn((_url, _options, callback) => {
    const response = responses.shift();
    if (!response) throw new Error('Unexpected extra request');
    callback(response);
    return new EventEmitter();
  });
  const runtime = createRuntime({
    bytes: body.length, sha256: createHash('sha256').update(body).digest('hex'),
    unpacked: new AdmZip(body).getEntries().reduce((sum, entry) => sum + entry.header.size, 0),
    get: get as unknown as typeof import('node:https').get, python,
  });
  return { ...runtime, get };
}

describe('portable Windows Ollama download', () => {
  it('pins a single official asset and never creates files during probes', async () => {
    expect([RUNTIME_BYTES, RUNTIME_VERSION]).toEqual([1770695005, '0.40.22']);
    expect(await findRuntime(root)).toBeUndefined();
    expect(await readdir(root)).toEqual([]);
    const { installRuntime, get } = fixture(zip, [reply(404)]);
    await expect(installRuntime(root)).rejects.toThrow('下载中断');
    expect(get.mock.calls[0][0].href).toBe('https://github.com/ollama/ollama/releases/download/v0.40.22/ollama-windows-amd64.zip');
    expect(get.mock.calls[0][1].headers).toEqual({ 'User-Agent': 'TRACE-Lab', 'Accept-Encoding': 'identity' });
  });

  it.each([
    'http://github.com/file', 'https://github.com.evil.test/file', 'https://github.com:8443/file',
    'https://user:password@github.com/file', 'https://127.0.0.1/file', 'file:///C:/file',
  ])('blocks redirect to %s before contacting it', async location => {
    const { installRuntime, get } = fixture(zip, [reply(302, [], { location })]);
    await expect(installRuntime(root)).rejects.toThrow('下载中断');
    expect(get).toHaveBeenCalledOnce();
    expect(existsSync(target)).toBe(false);
  });

  it('limits redirect loops and does not expose signed URLs', async () => {
    const { installRuntime, get } = fixture(zip, Array.from({ length: 8 }, () => reply(307, [], { location: cdn })));
    await expect(installRuntime(root, { text: (_zh: string, en: string) => en }))
      .rejects.toThrow(/^Ollama download interrupted\. Check your connection and retry\.$/);
    expect(get).toHaveBeenCalledTimes(6);
  });

  it.each([
    [206, { 'content-range': 'bytes 0-5/6' }, zip],
    [200, { 'content-length': String(zip.length + 1) }, zip],
    [200, { 'content-encoding': 'gzip' }, zip],
    [200, {}, Buffer.concat([zip, Buffer.from('extra')])],
  ] as const)('rejects malformed or oversized transfers (%i %j)', async (status, headers, body) => {
    const { installRuntime } = fixture(zip, [reply(status, body, headers)]);
    await expect(installRuntime(root)).rejects.toThrow('下载中断');
    expect(existsSync(target)).toBe(false);
  });

  it('rejects pre-cancelled or concurrent installs, then permits a retry', async () => {
    const { installRuntime, get } = fixture(zip, [reply(404)]);
    await expect(installRuntime(root, { signal: AbortSignal.abort() })).rejects.toThrow('取消');
    const controller = new AbortController();
    const first = installRuntime(root, { signal: controller.signal, onProgress: () => controller.abort() });
    await expect(installRuntime(root)).rejects.toThrow('正在安装');
    await expect(first).rejects.toThrow('取消');
    expect(get).not.toHaveBeenCalled();
    await expect(installRuntime(root)).rejects.toThrow('下载中断');
    expect(get).toHaveBeenCalledOnce();
  });

  it('leaves unrecognized runtime and model files untouched', async () => {
    const { installRuntime, findRuntime, get } = fixture();
    await mkdir(target);
    await writeFile(path.join(target, 'ollama.exe'), 'mine');
    await writeFile(path.join(root, 'storage.json'), 'saved preference');
    expect(await findRuntime(root)).toBeUndefined();
    await expect(installRuntime(root)).rejects.toThrow('已有其他文件');
    expect(await readFile(path.join(target, 'ollama.exe'), 'utf8')).toBe('mine');
    expect(await readFile(path.join(root, 'storage.json'), 'utf8')).toBe('saved preference');
    expect(get).not.toHaveBeenCalled();
  });

  it('refuses to append to a hard link inside an interrupted download', async () => {
    const { installRuntime, get } = fixture(zip, [reply(200, zip.subarray(0, 12))]);
    await expect(installRuntime(root)).rejects.toThrow('下载中断');
    const partial = path.join(root, '.ollama-' + RUNTIME_VERSION + '.download', 'runtime.zip.part');
    const other = path.join(root, 'existing-model');
    await link(partial, other);
    await expect(installRuntime(root)).rejects.toThrow('已有其他文件');
    expect(await readFile(other)).toEqual(zip.subarray(0, 12));
    expect(get).toHaveBeenCalledOnce();
  });

  it('stops the response stream on cancellation during download', async () => {
    const stream = reply(200, [zip.subarray(0, 15), zip.subarray(15)]);
    const { installRuntime } = fixture(zip, [stream]);
    const controller = new AbortController();
    await expect(installRuntime(root, {
      signal: controller.signal,
      onProgress({ completed }) { if (completed) controller.abort(); },
    })).rejects.toThrow('取消');
    expect(stream.destroyed).toBe(true);
    expect(existsSync(target)).toBe(false);
  });
});

// Use the app's isolated Python on Windows to verify real ZIP handling. The
// fixtures are tiny inert text files, never downloaded or executed.
describe.runIf(hasPython)('portable Ollama verification and atomic extraction', () => {
  it('resumes through a CDN, reports actual byte counts and publishes only after extraction', async () => {
    const offset = 53;
    const { installRuntime, findRuntime, get } = fixture(zip, [
      reply(200, zip.subarray(0, offset)), reply(302, [], { location: cdn }),
      reply(206, zip.subarray(offset), {
        'content-range': 'bytes ' + offset + '-' + (zip.length - 1) + '/' + zip.length,
        'content-length': String(zip.length - offset),
      }),
    ]);
    await expect(installRuntime(root)).rejects.toThrow('下载中断');
    expect(await findRuntime(root)).toBeUndefined();
    const events: object[] = [];
    const published: boolean[] = [];
    const exe = await installRuntime(root, { onProgress(event: object) {
      events.push(event);
      published.push(existsSync(target));
    } });
    expect(exe).toBe(path.join(target, 'ollama.exe'));
    expect(await readFile(exe, 'utf8')).toBe('dummy');
    expect(await findRuntime(root)).toBe(exe);
    expect(await installRuntime(root)).toBe(exe);
    expect(get).toHaveBeenCalledTimes(3);
    expect(get.mock.calls.slice(1).map(([, options]) => options.headers.Range)).toEqual(['bytes=53-', 'bytes=53-']);
    expect(get.mock.calls[2][0].href).toBe(cdn);
    expect(events).toEqual(expect.arrayContaining([
      { status: 'runtime-download', completed: offset, total: zip.length },
      { status: 'runtime-download', completed: zip.length, total: zip.length },
      { status: 'runtime-verify', completed: zip.length, total: zip.length },
      { status: 'runtime-extract', completed: 12, total: 12 },
    ]));
    expect(published.every(value => !value)).toBe(true);
    expect((await readdir(root, { recursive: true })).some(name => /staging|\.part$/.test(name))).toBe(false);
    await rm(path.join(target, 'lib', 'ollama', 'ggml.dll'));
    expect(await findRuntime(root)).toBeUndefined();
  });

  it('can recover when a server ignores Range and retransmits from byte zero', async () => {
    const { installRuntime } = fixture(zip, [
      reply(200, zip.subarray(0, 32)), reply(200, [zip.subarray(0, 20), zip.subarray(20)]),
    ]);
    await expect(installRuntime(root)).rejects.toThrow('下载中断');
    expect(await installRuntime(root)).toBe(path.join(target, 'ollama.exe'));
  });

  it('discards failed SHA-256 downloads before retry and never extracts corrupt bytes', async () => {
    const bad = Buffer.from(zip);
    bad[0] ^= 1;
    const { installRuntime, get } = fixture(zip, [reply(200, bad), reply(200, zip)]);
    const onProgress = vi.fn();
    await expect(installRuntime(root, { onProgress })).rejects.toThrow('SHA-256');
    expect(onProgress).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'runtime-extract' }));
    expect(existsSync(target)).toBe(false);
    expect(await installRuntime(root)).toBe(path.join(target, 'ollama.exe'));
    expect(get.mock.calls[1][1].headers.Range).toBeUndefined();
  });

  it.each(['runtime-verify', 'runtime-extract'])('cancels %s without publishing and reuses the cache', async phase => {
    const { installRuntime, get } = fixture();
    const controller = new AbortController();
    await expect(installRuntime(root, {
      signal: controller.signal,
      onProgress: ({ status }: { status: string }) => { if (status === phase) controller.abort(); },
    })).rejects.toThrow('取消');
    expect(existsSync(target)).toBe(false);
    expect((await readdir(root)).some(name => name.includes('staging'))).toBe(false);
    expect(await installRuntime(root)).toBe(path.join(target, 'ollama.exe'));
    expect(get).toHaveBeenCalledOnce();
  });

  it.each(['lib/ollama/../../../escape', 'lib/ollama/out:ads', 'lib/ollama/NUL.txt', 'lib/ollama/..\\escape', 'ollama.exe'])(
    'rejects unsafe or duplicate archive members (%s)', async member => {
      const { installRuntime } = fixture(archive(member));
      await expect(installRuntime(root)).rejects.toThrow('解压失败');
      expect(existsSync(target)).toBe(false);
      expect(existsSync(path.join(root, 'escape'))).toBe(false);
      expect((await readdir(root)).some(name => name.includes('staging'))).toBe(false);
    });

  it('rejects an archive that lacks runtime libraries', async () => {
    const { installRuntime } = fixture(archive(undefined, true));
    await expect(installRuntime(root)).rejects.toThrow('解压失败');
    expect(existsSync(target)).toBe(false);
  });

  it('refuses symbolic link entries even within the approved library tree', async () => {
    const zipWithLink = new AdmZip(zip);
    zipWithLink.addFile('lib/ollama/alias', Buffer.from('target')).attr = (0o120777 * 65536);
    const { installRuntime } = fixture(zipWithLink.toBuffer());
    await expect(installRuntime(root)).rejects.toThrow('解压失败');
    expect(existsSync(target)).toBe(false);
  });
});
