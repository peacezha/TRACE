// Run with Electron against the packaged renderer's companion files. No external
// requests, real Ollama installation, model weights or user profiles are used.
const { app } = require('electron');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { EventEmitter, once } = require('node:events');
const { Readable } = require('node:stream');
const http = require('node:http');
const assert = require('node:assert/strict');
const AdmZip = require('adm-zip');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-本地模型-'));
app.setPath('userData', scratch);
app.setPath('sessionData', scratch);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-background-networking');
const { version } = require('../package.json');
const resources = path.resolve(__dirname, '..', (process.argv.includes('--team') ? 'release-team-' : 'release-lab-') + version, 'win-unpacked', 'resources');
const electron = path.join(resources, 'app.asar', 'electron');

async function smoke() {
  await app.whenReady();
  const { createRuntime } = require(path.join(electron, 'ollama-runtime.cjs'));
  const { managedOllama } = require(path.join(electron, 'managed-ollama.cjs'));
  const { createLocalModels, ollamaRequest } = require(path.join(electron, 'local-models.cjs'));
  // Exercise the asar helper and the actual bundled interpreter together.
  const zip = new AdmZip();
  for (const name of ['ollama.exe', 'lib/ollama/ggml.dll', 'lib/ollama/llama-server.exe']) {
    zip.addFile(name, Buffer.from('test'));
  }
  const buffer = zip.toBuffer();
  const runtime = createRuntime({
    unpacked: 12, bytes: buffer.length, sha256: createHash('sha256').update(buffer).digest('hex'),
    python: path.join(resources, 'python-runtime', 'python.exe'),
    get(_url, _options, resolve) {
      const stream = Object.assign(Readable.from([buffer]), { statusCode: 200, headers: {} });
      queueMicrotask(() => resolve(stream));
      return new EventEmitter();
    },
  });
  const managed = managedOllama({ userData: scratch, runtime });
  const catalog = require(path.join(electron, 'local-model-catalog.json'));
  assert.deepEqual(catalog, require('../electron/local-model-catalog.json'));
  let model;
  const models = [];
  let loads = 0;
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null;
    switch (req.url) {
      case '/api/version': return res.end(JSON.stringify({ version: '0.40.22' }));
      case '/api/tags': return res.end(JSON.stringify({ models }));
      case '/api/pull':
        assert.deepEqual(body, { model, stream: true });
        models.push({ name: model, size: catalog.find(item => item.name === model).bytes });
        res.write('{"status":"pulling manifest"}\n');
        return res.end('{"status":"success"}\n');
      case '/api/show': return res.end(JSON.stringify({ capabilities: ['completion', 'tools'] }));
      case '/api/chat':
        assert.deepEqual(body, { model, messages: [], stream: false, keep_alive: '5m' });
        loads++;
        return res.end(JSON.stringify({ model, done: true, done_reason: 'load' }));
      default: throw Error('Unexpected endpoint');
    }
  });
  const dir = path.join(scratch, 'models');
  const service = createLocalModels({
    managed, binary: async () => undefined, modelsDir: dir,
    call: async (endpoint, options) => {
      if (!server.listening) throw Error('offline');
      return ollamaRequest(endpoint, { ...options, request: (opts, respond) =>
        http.request({ ...opts, port: server.address().port }, respond) });
    },
    launch: async (exe, folder) => {
      assert.equal(exe, await managed.find());
      assert.equal(fs.readFileSync(exe, 'utf8'), 'test');
      assert.equal(folder, dir);
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      return Object.assign(new EventEmitter(), { kill: () => server.close() });
    },
  });
  try {
    assert.equal((await service.status()).autoInstall, true);
    for (const entry of catalog) {
      model = entry.name;
      assert.deepEqual(await service.install(model), { tools: true });
      assert.deepEqual(await service.install(model), { tools: true });
    }
    assert.deepEqual(models.map(item => item.name), catalog.map(item => item.name));
    assert.equal(loads, 2 * catalog.length);
    console.log('Packaged ASAR, Python extraction, local HTTP, warm load and reuse passed for', catalog.length, 'presets.');
  } finally { service.dispose(); server.closeAllConnections(); }
}

smoke().then(() => app.exit(0), error => { console.error(error); app.exit(1); });
app.on('quit', () => fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 3 }));

