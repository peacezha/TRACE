// node --import tsx scripts/smoke-dsh-bridge.mjs
// Real packaged SDK and plugin, local HTTP bridge, synthetic model and SSH.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { DshSdkClient } from '../server/dsh/dshSdkClient.ts';
import { ensurePluginLink, mergeCordisPatch } from '../server/dsh/dshSidecar.ts';
import { isLocalBridgeRequest } from '../server/dsh/bridgeAccess.ts';
import { registerBridgeRoutes } from '../server/dsh/bridgeRoutes.ts';
import { bindDshSession, getDshSessionBinding, unbindDshSession } from '../server/dsh/bridgeState.ts';

// Stringified for the SDK child only. All external fetches are mocked.
function offlineModel() {
  const localFetch = globalThis.fetch;
  let turn = 0;
  const tools = [
    ['run_command', { command: 'bjobs -w' }],
    ['hpclaw_api_get', { path: '/api/workflows' }],
    ['hpclaw_api_get', { path: '/api/jobs/events' }],
  ];
  globalThis.fetch = async (url, init) => {
    const target = new URL(url.url ?? url);
    if (target.origin === process.env.TEST_BRIDGE_ORIGIN) return localFetch(url, init);
    if (target.href !== 'https://api.deepseek.com/anthropic/v1/messages') return new Response('', { status: 404 });
    const step = ++turn;
    const [name, args] = tools[step - 1] || [];
    const payload = JSON.parse(init.body);
    const previous = ['jobs-fixture', 'workflows-fixture', 'events-fixture'][step - 2];
    const success = !previous || JSON.stringify(payload.messages).includes(previous);
    const events = [
      { type: 'message_start', message: { id: 'msg-' + step, role: 'assistant', type: 'message', content: [],
        usage: { input_tokens: 60, output_tokens: 0 } } },
      { type: 'content_block_start', index: 0, content_block: name && success ?
        { type: 'tool_use', name, id: 'tool-' + step, input: {} } : { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: name && success ?
        { type: 'input_json_delta', partial_json: JSON.stringify(args) } :
        { type: 'text_delta', text: success ? 'offline-bridge-ok' : 'tool-result-missing-' + step } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: name && success ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 10 } },
      { type: 'message_stop' },
    ];
    return new Response(events.map(item => 'event: ' + item.type + '\ndata: ' + JSON.stringify(item) + '\n\n').join(''), {
      headers: { 'content-type': 'text/event-stream' },
    });
  };
}

const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const resources = path.resolve('release-lab-' + version, 'win-unpacked/resources');
const vendor = path.join(resources, 'app.asar.unpacked/vendor');
const node = path.join(vendor, 'node-runtime/node.exe');
const bin = path.join(resources, 'trace-dsh/lib/bin.js');
const temp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'trace-bridge-check-'));
const home = path.join(temp, 'home'), cwd = path.join(temp, 'workspace');
const dshHome = path.join(home, '.dsh'), profile = path.join(dshHome, 'profiles/sdk');
const sessionId = 'trace_lab-regression-' + randomUUID();
const token = randomUUID();
const requests = [], commands = [], results = [];
const app = express();
app.use('/api', (req, res, next) => {
  assert.equal(req.get('X-TRACE-Desktop-Token'), undefined);
  if (!isLocalBridgeRequest(req, () => token)) return res.sendStatus(403);
  requests.push(req.baseUrl + req.path);
  next();
});
app.use(express.json());
app.get('/api/workflows', (_req, res) => res.json({ workflows: ['workflows-fixture'] }));
app.get('/api/jobs/events', (_req, res) => res.json({ events: ['events-fixture'] }));
registerBridgeRoutes(app, {
  getBridgeToken: () => token,
  getDshSessionBinding,
  getSession: id => id === 'ssh-fixture' ? {
    cluster: { state: 'connected', exec: async command => { commands.push(command); return 'jobs-fixture'; } },
  } : undefined,
});
const server = app.listen(0, '127.0.0.1');
let client, link;
try {
  await once(server, 'listening');
  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  const bridgeStateFile = path.join(temp, 'dsh-bridge.json');
  fs.writeFileSync(bridgeStateFile, JSON.stringify({ baseUrl, token }));
  fs.mkdirSync(cwd);
  fs.mkdirSync(profile, { recursive: true });
  // Copy to temp first so that the profile only links to an isolated fixture.
  const plugin = path.join(temp, 'dsh-plugin');
  fs.cpSync(path.join(vendor, 'dsh-plugin'), plugin, { recursive: true });
  const linked = ensurePluginLink(profile, plugin);
  assert(linked.ok, linked.error);
  link = path.join(profile, 'node_modules', linked.pluginName);
  mergeCordisPatch(path.join(profile, 'cordis.patch.yml'), {
    insert: [{ id: 'trace-tools', name: linked.pluginName, config: { bridgeStateFile, traceBaseUrl: baseUrl } }],
    override: [],
  });
  const stub = path.join(temp, 'model.cjs');
  fs.writeFileSync(stub, '(' + offlineModel.toString() + ')();');
  client = DshSdkClient.spawn({
    command: node, args: ['--require', stub, bin, '--profile', 'sdk'], shell: false, cwd,
    env: { USERPROFILE: home, HOME: home, DSH_HOME: dshHome, APPDATA: path.join(home, 'roam'),
      LOCALAPPDATA: path.join(home, 'local'), TEMP: temp, TMP: temp, PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec, OS: process.env.OS, CI: '1',
      DEEPSEEK_API_KEY: 'offline-only', DEEPSEEK_BASE_URL: 'https://api.deepseek.com/anthropic',
      TEST_BRIDGE_ORIGIN: baseUrl },
  });
  await client.initialize({ cwd, provider: 'deepseek-official', model: 'deepseek-flash' }, 20000);
  await client.setWorkingDirectory(sessionId, cwd);
  bindDshSession({ dshSessionId: sessionId, sshSessionId: 'ssh-fixture', workspaceRoot: cwd,
    conversationKey: 'isolated', confirmationPolicy: 'dangerous', readOnly: true });
  const ended = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('No final SDK event')), 18000);
    timer.unref();
    client.onSessionEvent(({ sessionId: id, event }) => {
      if (id !== sessionId) return;
      if (event.type === 'tool/result' || event.type === 'assistant/message') results.push(event.data.message);
      if (event.type === 'turn/end') { clearTimeout(timer); resolve(event.data.reason.kind); }
    });
  });
  await client.prompt({ sessionId, text: 'Check the simulated queue and local metadata once.' });
  assert.equal(await ended, 'completed');
  assert(requests.includes('/api/bridge/control/events'), 'DSH plugin must subscribe to /api/bridge/control/events for real session cancellation');
  assert.deepEqual(
    requests.filter(p => p !== '/api/bridge/control/events'),
    ['/api/bridge/exec', '/api/workflows', '/api/jobs/events'],
  );
  assert.deepEqual(commands, ['bjobs -w']);
  assert.match(JSON.stringify(results.at(-1)), /offline-bridge-ok/);
  console.log(JSON.stringify({ version, offline: true, requests, simulatedCommands: commands, toolResults: 'verified' }));
} finally {
  unbindDshSession(sessionId);
  if (client) {
    await client.shutdown(3000).catch(() => {});
    if (client.process.exitCode === null) client.process.kill();
  }
  server.closeAllConnections();
  server.close();
  if (link && fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(link);
  if (path.dirname(temp) === fs.realpathSync(os.tmpdir()) && path.basename(temp).startsWith('trace-bridge-check-')) {
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
  }
}
