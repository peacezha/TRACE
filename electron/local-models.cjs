const http = require('node:http');
const os = require('node:os');
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

const { canonicalTag, requiresUpgrade } = require('./local-model-tags.mjs');
// The renderer cannot supply a download URL, size, or version requirement.
const DOWNLOADS = new Map(require('./local-model-catalog.json').map(item => [item.name, item]));
const direct = new http.Agent({ keepAlive: true, proxyEnv: {} });

function localName(name) {
  return typeof name === 'string' && name.length <= 200
    && /^(?:[\w][\w.-]*\/){0,2}[\w][\w.-]*(?::[\w][\w.-]*)?$/.test(name)
    && !/(?:^|[.:/_-])(?:cloud|remote)(?:[.:/_-]|$)/i.test(name);
}

function isRemote(info) {
  return Boolean(info?.remote_model || info?.remote_host || info?.details?.remote_model || info?.details?.remote_host);
}

function tagNames(item) {
  return new Set([canonicalTag(item?.name), canonicalTag(item?.model)].filter(Boolean));
}

function localModels(data) {
  if (!Array.isArray(data?.models)) throw new Error('Invalid Ollama model list');
  const counts = new Map();
  for (const item of data.models) {
    for (const tag of tagNames(item)) counts.set(tag, (counts.get(tag) || 0) + 1);
  }
  return data.models.flatMap(item => {
    const name = item?.name ?? item?.model;
    if (!localName(name) || counts.get(canonicalTag(name)) !== 1 ||
        (item.model && canonicalTag(item.model) !== canonicalTag(name)) || isRemote(item)
        || !Number.isSafeInteger(item.size) || item.size <= 0) return [];
    return [{ name, size: item.size }];
  });
}

// The native HTTP client has no redirects. A dedicated direct agent keeps local
// model metadata out of system proxies. Neither host nor path comes from IPC.
async function ollamaRequest(endpoint, { body, signal, onEvent, request = http.request } = {}) {
  const payload = body && JSON.stringify(body);
  const response = await new Promise((resolve, reject) => {
    const req = request({
      agent: direct, hostname: '127.0.0.1', port: 11434, path: '/api/' + endpoint,
      method: payload ? 'POST' : 'GET', signal,
      headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {},
    }, resolve);
    req.on('error', reject);
    req.setTimeout(endpoint === 'chat' ? 300000 : onEvent ? 180000 : 5000, () => req.destroy(new Error('Ollama timeout')));
    req.end(payload);
  });
  if (response.statusCode !== 200) {
    response.destroy();
    throw new Error('Ollama HTTP ' + response.statusCode);
  }
  response.setEncoding('utf8');
  let pending = '';
  for await (const chunk of response) {
    pending += chunk;
    if (onEvent) {
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) {
        if (line.length > 65536) throw new Error('Oversized Ollama event');
        if (line.trim()) onEvent(JSON.parse(line));
      }
    }
    if (pending.length > (onEvent ? 65536 : 4 * 1024 * 1024)) throw new Error('Oversized Ollama response');
  }
  if (!onEvent) return JSON.parse(pending);
  if (pending.trim()) onEvent(JSON.parse(pending));
}

// The model directory may not exist before the first pull. Probe its parent
// volume without creating a directory or touching existing model files.
async function diskSpace(dir) {
  if (!path.isAbsolute(dir) || dir.startsWith('\\\\')) return;
  for (;;) {
    try {
      const info = await fs.statfs(dir);
      return info.bavail * info.bsize;
    } catch (err) {
      if (err.code !== 'ENOENT' || path.dirname(dir) === dir) return;
      dir = path.dirname(dir);
    }
  }
}

async function findBinary() {
  if (process.platform !== 'win32') return;
  const dirs = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs'),
    process.env.ProgramFiles,
  ];
  for (const dir of dirs) {
    if (!dir || !/^[a-z]:\\/i.test(dir)) continue;
    const exe = path.join(dir, 'Ollama', 'ollama.exe');
    if (await fs.stat(exe).then(info => info.isFile(), () => false)) return exe;
  }
}

function launchServer(exe, modelsDir) {
  // Do not pass desktop tokens, API keys or proxy credentials to a child.
  const env = {};
  for (const key of ['SYSTEMROOT', 'WINDIR', 'PATH', 'TEMP', 'TMP', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA',
    'PROGRAMFILES', 'PROGRAMDATA', 'HOMEDRIVE', 'HOMEPATH', 'OLLAMA_MODELS', 'OLLAMA_CONTEXT_LENGTH']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  env.OLLAMA_HOST = '127.0.0.1:11434';
  env.OLLAMA_NO_CLOUD = '1';
  if (modelsDir) env.OLLAMA_MODELS = modelsDir;
  const child = spawn(exe, ['serve'], {
    cwd: path.dirname(exe), env, windowsHide: true, stdio: 'ignore', shell: false, detached: true,
  });
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(child); });
  });
}

function createLocalModels({
  shell, text = zh => zh, call = ollamaRequest, binary = findBinary, launch = launchServer,
  free = diskSpace, modelsDir = process.env.OLLAMA_MODELS?.trim() || path.join(os.homedir(), '.ollama', 'models'),
  managed,
}) {
  let active;
  let starting;
  let managedProcess;
  let choosing = false;
  let lastProbe;
  let nextProbe = 0;
  const offline = () => new Error(text('未能连接本机 Ollama，请检查服务是否已启动。', 'Could not reach Ollama on this computer. Start the service and retry.'));
  const busy = () => new Error(text('已有模型正在安装或启动。', 'Another model operation is in progress.'));

  async function discover() {
    const exe = await managed?.find();
    return exe ? { exe, portable: true } : { exe: await binary(), portable: false };
  }

  async function probe() {
    try {
      const { version } = await call('version', { signal: AbortSignal.timeout(2500) });
      if (typeof version !== 'string' || !/^\d+\.\d+\.\d+[\w.+-]{0,64}$/.test(version)) throw offline();
      const data = await call('tags', { signal: AbortSignal.timeout(4000) });
      const models = localModels(data);
      return { online: true, installed: true, version, models, managed: !!managedProcess,
        allNames: new Set(data.models.flatMap(item => [...tagNames(item)])) };
    } catch (error) {
      const { exe, portable } = await discover();
      return { online: false, installed: Boolean(exe), models: [], managed: portable || (!exe && !!managed),
        // Never download a new runtime over a service that already answers the port.
        occupied: error?.code !== 'ECONNREFUSED' && call === ollamaRequest };
    }
  }

  const storage = async service => service.managed ? await managed.directory() || modelsDir : modelsDir;

  async function status() {
    // The renderer polls progress. Coalesce requests and avoid rereading all
    // installed model manifests every second while the file is downloading.
    if (!lastProbe || Date.now() >= nextProbe) {
      nextProbe = Date.now() + (active ? 5000 : 750);
      lastProbe = probe().then(async service => {
        const dir = await storage(service);
        const { allNames, occupied, ...summary } = service;
        return {
          ...summary, memoryBytes: os.totalmem(), modelsDir: dir, freeBytes: await free(dir),
          autoInstall: Boolean(managed), runtimeBytes: managed?.bytes,
        };
      });
    }
    const service = await lastProbe;
    return { ...service, canChooseFolder: !!service.managed && !service.online && !starting && !active && !choosing,
      progress: active?.progress };
  }

  async function startService(task) {
    const service = await probe();
    if (service.online) return;
    if (service.occupied) throw new Error(text('本机 11434 端口未返回有效的 Ollama 服务，请检查端口或重启 Ollama。',
      'Port 11434 did not respond as Ollama. Check the port or restart Ollama.'));
    const signal = task?.controller.signal;
    signal?.throwIfAborted();
    let { exe, portable } = await discover();
    if (!exe && managed && task) {
      const [space, dir] = await Promise.all([free(managed.root), storage(service)]);
      if (space !== undefined && space < 4.3e9) {
        throw new Error(text('安装运行环境需要系统盘约 4.3 GB 可用空间。', 'Free about 4.3 GB on the system drive for Ollama.'));
      }
      // Do not fetch a multi-GB runtime if a brand new model clearly cannot fit.
      const drive = path.parse(dir).root.toLowerCase();
      const separate = drive !== path.parse(managed.root).root.toLowerCase();
      const available = separate ? await free(dir) : space;
      if (available !== undefined && available < DOWNLOADS.get(task.progress.model).bytes + (separate ? 0 : 2.5e9)) {
        throw new Error(text('可用空间不足，请更换模型目录或选择较小的模型。', 'Choose another model folder or a smaller model.'));
      }
      signal.throwIfAborted();
      exe = await managed.install(signal, progress => {
        task.progress = { ...progress, model: task.progress.model };
      });
      portable = true;
    }
    if (!exe) throw new Error(text('请先安装 Ollama，或从开始菜单启动它。', 'Install Ollama or start it from the Windows Start menu.'));
    signal?.throwIfAborted();
    if (task) task.progress = { model: task.progress.model, status: 'starting' };
    try {
      if (portable) {
        const dir = await storage({ managed: true });
        signal?.throwIfAborted();
        const child = await launch(exe, dir);
        managedProcess = child;
        child?.once('exit', () => {
          if (managedProcess === child) { managedProcess = undefined; lastProbe = undefined; }
        });
      } else await launch(exe);
    } catch { throw offline(); }
    for (let i = 0; i < 30; i++) {
      await delay(500, undefined, { signal });
      if ((await probe()).online) return;
    }
    throw offline();
  }

  function startOnce(task) {
    starting ??= startService(task).finally(() => { starting = undefined; lastProbe = undefined; });
    return starting;
  }

  async function check(model, signal = AbortSignal.timeout(12000)) {
    if (!localName(model)) throw new Error(text('请选择本机模型。', 'Select a local model.'));
    const models = localModels(await call('tags', { signal }).catch(() => { throw offline(); }));
    if (!models.some(entry => canonicalTag(entry.name) === canonicalTag(model))) {
      throw new Error(text('本机尚未安装此模型，请刷新列表。', 'This model is not installed locally. Refresh the list.'));
    }
    const info = await call('show', { body: { model }, signal }).catch(() => { throw offline(); });
    if (isRemote(info) || !Array.isArray(info?.capabilities) || !info.capabilities.includes('completion')) {
      throw new Error(text('无法确认此模型支持本地对话，请选择其他模型或更新 Ollama。', 'Could not verify local chat support. Select another model or update Ollama.'));
    }
    return { tools: info.capabilities.includes('tools') };
  }

  async function run(model, activate) {
    if (!DOWNLOADS.has(model) && !(activate && localName(model))) {
      throw new Error(text('请选择列表中的模型。', 'Select a model from the catalog.'));
    }
    if (active || choosing) throw busy();
    const controller = new AbortController();
    const { signal } = controller;
    const task = { controller, progress: { model, status: 'preparing' } };
    active = task;
    try {
      let service = await probe();
      if (!service.online && activate && DOWNLOADS.has(model)) {
        if (starting) await starting.catch(() => {});
        signal.throwIfAborted();
        await startOnce(task);
        service = await probe();
      }
      if (!service.online) throw offline();
      signal.throwIfAborted();
      const existing = service.models.some(item => canonicalTag(item.name) === canonicalTag(model));
      if (!activate || !existing) {
        if (!DOWNLOADS.has(model) || (!existing && service.allNames.has(canonicalTag(model)))) {
          throw new Error(text('请选择已安装的本地对话模型或预设模型。', 'Choose a local chat model or a preset.'));
        }
        const { minVersion } = DOWNLOADS.get(model);
        if (requiresUpgrade(service.version, minVersion)) {
          throw new Error(text(`此模型需要 Ollama ${minVersion} 或更高版本。请更新 Ollama 后重试。`,
            `This model needs Ollama ${minVersion} or later. Update Ollama and try again.`));
        }
        await download();
      }
      signal.throwIfAborted();
      task.progress = { model, status: 'checking model' };
      const capabilities = await check(model, AbortSignal.any([signal, AbortSignal.timeout(12000)]));
      signal.throwIfAborted();
      if (!activate) return;
      task.progress = { model, status: 'loading' };
      // Load an empty chat. No question, file or existing history is sent.
      const reply = await call('chat', { body: { model, stream: false, messages: [], keep_alive: '5m' },
        signal: AbortSignal.any([signal, AbortSignal.timeout(300000)]) }).catch(() => null);
      signal.throwIfAborted();
      if (reply?.done !== true || reply.error || isRemote(reply) || canonicalTag(reply.model) !== canonicalTag(model) ||
          (reply.done_reason && reply.done_reason !== 'load')) {
        throw new Error(text('模型已下载但未能加载，原配置已保留。请释放内存、更新 Ollama 或改用较小的模型。',
          'The model could not load. Your settings are unchanged. Free memory, update Ollama or try a smaller model.'));
      }
      return capabilities;
    } catch (error) {
      if (signal.aborted) throw new Error(text('已取消模型安装', 'Model installation cancelled'));
      throw error;
    } finally {
      active = undefined;
      lastProbe = undefined;
    }

    async function download() {
      task.progress = { model, status: 'pulling manifest' };
      let failure;
      try {
        await call('pull', { body: { model, stream: true }, signal, onEvent(event) {
          if (event?.error) {
            failure = /no space|disk full|磁盘空间/i.test(String(event.error))
              ? text('磁盘空间不足，请清理模型所在磁盘。', 'Not enough free space on the model drive.')
              : text('下载失败，请检查网络连接、磁盘空间和 Ollama 版本。', 'Download failed. Check the network, disk space and Ollama version.');
            throw new Error(failure);
          }
          if (typeof event?.status !== 'string' || !event.status) throw new Error('Invalid status');
          const progress = { model, status: event.status.slice(0, 100) };
          if (Number.isSafeInteger(event.total) && event.total > 0) {
            progress.total = event.total;
            progress.completed = Number.isSafeInteger(event.completed) ? Math.max(0, Math.min(event.completed, event.total)) : 0;
          }
          task.progress = progress;
        } });
        if (task.progress.status !== 'success') throw new Error('Incomplete transfer');
      } catch {
        throw new Error(failure || text('模型下载中断，请检查网络和 Ollama 服务后重试。', 'Download interrupted. Check your connection and Ollama, then retry.'));
      }
    }
  }

  const api = {
    status, install: model => run(model, true), pull: model => run(model, false), check: model => check(model),
    async chooseFolder() {
      if (!managed || active || starting || choosing) throw busy();
      choosing = true;
      try {
        const service = await probe();
        if (!service.managed || service.online) throw new Error(text('运行中的服务无法更换目录。', 'The current service owns its folder.'));
        await managed.select(await storage(service));
      } finally { choosing = false; lastProbe = undefined; }
    },
    openInstaller: () => shell.openExternal('https://ollama.com/download/windows'),
    async cancel() { active?.controller.abort(); },
    start: async () => { if (active || choosing) throw busy(); await startOnce(); },
  };
  // A lifecycle handle owned by Electron only, never exposed to the renderer.
  Object.defineProperty(api, 'dispose', { value: () => {
    active?.controller.abort();
    managedProcess?.kill();
  } });
  return api;
}

function registerLocalModels({ ipcMain, shell, port, getWindow, text, app, dialog }) {
  const managed = require('./managed-ollama.cjs').managedOllama({ userData: app?.getPath('userData'), dialog, getWindow, text });
  const models = createLocalModels({ shell, text, managed });
  app?.once('before-quit', () => models.dispose());
  for (const [name, method] of Object.entries(models)) {
    ipcMain.handle('trace:localModels:' + name, (event, model) => {
      const win = getWindow();
      const frame = event.senderFrame;
      if (!win || win.isDestroyed() || event.sender !== win.webContents || !frame
          || frame !== win.webContents.mainFrame || new URL(frame.url).origin !== 'http://127.0.0.1:' + port) {
        throw new Error('Unauthorized local model request');
      }
      return method(model);
    });
  }
}

module.exports = { createLocalModels, ollamaRequest, registerLocalModels };

