const fs = require('node:fs/promises');
const https = require('node:https');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { pipeline } = require('node:stream/promises');

// Keep all four values pinned together to the official Windows x64 release.
const RUNTIME_VERSION = '0.40.22';
const RUNTIME_BYTES = 1770695005;
const UNPACKED_BYTES = 2428098063;
const SHA256 = '8c07d3b7cdc20d8d5a5e129b44f2001e1bd55a06623c448ddcfa91673103f0a8';
const RELEASE = 'https://github.com/ollama/ollama/releases/download/v' + RUNTIME_VERSION + '/ollama-windows-amd64.zip';
const HOSTS = new Set(['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
const VERSION_DIR = 'ollama-' + RUNTIME_VERSION;
const MARKER = '.trace-ollama.sha256';
const active = new Set();

class InstallError extends Error {}

async function info(file) {
  try { return await fs.lstat(file); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function regular(file) {
  const entry = await info(file);
  return entry?.isFile() && entry.nlink === 1 && entry.size > 0;
}

async function marked(dir, sha256) {
  const marker = path.join(dir, MARKER);
  if (!(await info(dir))?.isDirectory()) return false;
  const file = await info(marker);
  return file?.isFile() && file.nlink === 1 && file.size === sha256.length
    && await fs.readFile(marker, 'utf8') === sha256;
}

async function complete(dir) {
  const lib = path.join(dir, 'lib', 'ollama');
  return await regular(path.join(dir, 'ollama.exe'))
    && (await info(path.join(dir, 'lib')))?.isDirectory() && (await info(lib))?.isDirectory()
    && await regular(path.join(lib, 'ggml.dll')) && await regular(path.join(lib, 'llama-server.exe'));
}

async function fetchArchive(get, offset, signal) {
  const headers = { 'User-Agent': 'TRACE-Lab', 'Accept-Encoding': 'identity' };
  if (offset) headers.Range = 'bytes=' + offset + '-';
  let url = new URL(RELEASE);
  for (let hop = 0; hop <= 5; hop++) {
    signal?.throwIfAborted();
    if (url.protocol !== 'https:' || !HOSTS.has(url.hostname) || url.port || url.username || url.password) break;
    const response = await new Promise((resolve, reject) => {
      const req = get(url, { headers, signal, timeout: 60000 }, resolve);
      req.once('error', reject);
      req.once('timeout', () => req.destroy(new Error('Timeout')));
    });
    if (![301, 302, 303, 307, 308].includes(response.statusCode)) return response;
    response.destroy();
    if (!response.headers.location) break;
    url = new URL(response.headers.location, url);
  }
  throw new Error('Invalid GitHub release redirect');
}

async function download(output, offset, { bytes, get }, signal, report) {
  report({ status: 'runtime-download', completed: offset, total: bytes });
  const response = await fetchArchive(get, offset, signal);
  const { headers, statusCode } = response;
  const range = 'bytes ' + offset + '-' + (bytes - 1) + '/' + bytes;
  const start = statusCode === 206 ? offset : 0;
  const validResponse = statusCode === 206
    ? headers['content-range'] === range : statusCode === 200 && !headers['content-range'];
  if (!validResponse
      || (headers['content-length'] != null && Number(headers['content-length']) !== bytes - start)
      || (headers['content-encoding'] && headers['content-encoding'] !== 'identity')) {
    response.destroy();
    throw new Error('Unexpected download response');
  }

  // A server may ignore Range and return the entire asset. Skip the already
  // saved prefix instead of truncating it. SHA-256 covers the combined file.
  let received = start;
  let lastReport = 0;
  await pipeline(response, async function* (source) {
    for await (const chunk of source) {
      const skip = Math.max(0, offset - received);
      received += chunk.length;
      if (received > bytes) throw new Error('Oversized download');
      if (skip >= chunk.length) continue;
      yield chunk.subarray(skip);
      if (received === bytes || Date.now() - lastReport >= 150) {
        lastReport = Date.now();
        report({ status: 'runtime-download', completed: received, total: bytes });
      }
    }
  }, output.createWriteStream({ start: offset }), { signal });
  if (received !== bytes) throw new Error('Incomplete download');
}

async function bundledPython() {
  // Windows installers use extraResources, portable builds unpack vendor/.
  const resources = process.resourcesPath;
  const installed = resources && path.join(resources, 'python-runtime', 'python.exe');
  if (installed && await regular(installed)) return installed;
  const vendor = path.join(__dirname, '..', 'vendor', 'python-runtime', 'python.exe');
  return vendor.replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
}

async function extract(archive, stage, { bytes, unpacked, sha256, python }, signal, report) {
  // Electron can read a helper inside app.asar, whereas Python cannot open
  // such a path. Only the bundled script goes in -c. Paths are separate args.
  const script = await fs.readFile(path.join(__dirname, 'ollama-extract.py'), 'utf8');
  const exe = python || await bundledPython();
  report({ status: 'runtime-verify', completed: 0, total: bytes });
  signal?.throwIfAborted();
  const child = spawn(exe, ['-I', '-S', '-B', '-c', script, archive, stage, sha256, String(bytes), String(unpacked)], {
    windowsHide: true, shell: false, cwd: path.dirname(exe), stdio: ['ignore', 'pipe', 'ignore'],
    env: { SystemRoot: process.env.SystemRoot },
  });
  const kill = () => child.kill();
  signal?.addEventListener('abort', kill, { once: true });
  try {
    // Wait for close even on cancellation so Windows releases the staged files.
    return await new Promise((resolve, reject) => {
      let failure;
      child.once('error', error => { failure = error; });
      child.once('close', code => failure ? reject(failure) : resolve(code));
      createInterface({ input: child.stdout }).on('line', line => {
        if (failure || signal?.aborted || !/^(verify|extract) \d+$/.test(line)) return;
        const [phase, done] = line.split(' ');
        const total = phase === 'verify' ? bytes : unpacked;
        try { report({ status: 'runtime-' + phase, completed: Number(done), total }); }
        catch (error) { failure = error; kill(); }
      });
    });
  } finally {
    signal?.removeEventListener('abort', kill);
  }
}

function createRuntime({ bytes = RUNTIME_BYTES, unpacked = UNPACKED_BYTES, sha256 = SHA256, get = https.get, python = undefined } = {}) {
  const asset = { bytes, unpacked, sha256, get, python };
  async function findRuntime(root) {
    try {
      if (!path.isAbsolute(root) || !(await info(root))?.isDirectory()) return;
      const dir = path.join(root, VERSION_DIR);
      if (await marked(dir, sha256) && await complete(dir)) return path.join(dir, 'ollama.exe');
    } catch { /* A missing or unreadable installation cannot be launched. */ }
  }

  /**
   * @param {string} root
   * @param {{signal?: AbortSignal, text?: (zh: string, en: string) => string,
   *   onProgress?: (progress: {status: string, completed: number, total: number}) => void}} options
   */
  async function installRuntime(root, { signal, text = zh => zh, onProgress = () => {} } = {}) {
    const conflict = () => new InstallError(text('Ollama 运行目录内已有其他文件，请检查后重试。', 'The Ollama runtime folder contains conflicting files. Check it and retry.'));
    if (!path.isAbsolute(root)) throw conflict();
    const key = path.resolve(root).toLowerCase();
    if (active.has(key)) throw new InstallError(text('正在安装 Ollama。', 'Ollama installation is already in progress.'));
    active.add(key);
    let stage;
    try {
      signal?.throwIfAborted();
      const existing = await findRuntime(root);
      if (existing) return existing;
      const dir = path.join(root, VERSION_DIR);
      await fs.mkdir(root, { recursive: true });
      if (!(await info(root)).isDirectory() || await info(dir)) throw conflict();

      // Resume only a download in our own marked cache. Never follow a link,
      // truncate an unrecognized file, or recursively remove the user's root.
      const cache = path.join(root, '.' + VERSION_DIR + '.download');
      if (!await info(cache)) {
        await fs.mkdir(cache);
        await fs.writeFile(path.join(cache, MARKER), sha256, { flag: 'wx' });
      }
      if (!await marked(cache, sha256)) throw conflict();
      const archive = path.join(cache, 'runtime.zip.part');
      const partial = await info(archive);
      if (partial && (!partial.isFile() || partial.nlink !== 1 || partial.size > bytes)) throw conflict();
      if ((partial?.size || 0) < bytes) {
        // Open once, before network I/O. For resume verify the open file is
        // still the exact one inspected above, and write only past its end.
        const output = await fs.open(archive, partial ? 'r+' : 'wx', 0o600);
        try {
          const current = await output.stat();
          if (partial && (partial.ino !== current.ino || partial.dev !== current.dev
              || partial.size !== current.size || current.nlink !== 1)) throw conflict();
          await download(output, partial?.size || 0, asset, signal, onProgress);
        } catch (error) {
          if (error instanceof InstallError || error.code === 'ENOSPC') throw error;
          throw new InstallError(text('Ollama 下载中断，请检查网络连接后重试。', 'Ollama download interrupted. Check your connection and retry.'));
        } finally {
          await output.close();
        }
      }
      signal?.throwIfAborted();
      stage = await fs.mkdtemp(path.join(root, '.ollama-staging-'));
      const code = await extract(archive, stage, asset, signal, onProgress);
      signal?.throwIfAborted();
      if (code === 2) {
        await fs.unlink(archive);
        throw new InstallError(text('Ollama 安装包 SHA-256 校验失败，请重新下载。', 'Ollama SHA-256 verification failed. Download the archive again.'));
      }
      if (code === 4) throw Object.assign(new Error(), { code: 'ENOSPC' });
      if (code !== 0 || !await complete(stage)) {
        throw new InstallError(text('Ollama 解压失败，请检查磁盘空间和写入权限后重试。', 'Ollama extraction failed. Check free space and write permissions, then retry.'));
      }
      await fs.writeFile(path.join(stage, MARKER), sha256, { flag: 'wx' });
      if (await info(dir)) throw conflict();
      signal?.throwIfAborted();
      await fs.rename(stage, dir);
      stage = undefined;
      await fs.unlink(archive).catch(() => {});
      return path.join(dir, 'ollama.exe');
    } catch (error) {
      if (signal?.aborted) throw new InstallError(text('已取消 Ollama 安装。', 'Ollama installation cancelled.'));
      if (error instanceof InstallError) throw error;
      if (error.code === 'ENOSPC') throw new InstallError(text('磁盘空间不足，请清理应用数据所在磁盘。', 'Free up space on the application data drive.'));
      throw new InstallError(text('无法安装 Ollama，请检查应用文件和目录写入权限。', 'Could not install Ollama. Check the app files and folder permissions.'));
    } finally {
      if (stage) await fs.rm(stage, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
      active.delete(key);
    }
  }

  return { findRuntime, installRuntime };
}

module.exports = { RUNTIME_VERSION, RUNTIME_BYTES, createRuntime, ...createRuntime() };
