// node scripts/smoke-conversation-save.mjs [release-lab-X.Y.Z/win-unpacked/resources]
// Exercise the packaged backend in a disposable desktop profile, without SSH or an AI provider.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import * as asar from '@electron/asar';

const root = fileURLToPath(new URL('../', import.meta.url));
const current = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const resources = path.resolve(process.argv[2] || path.join(root, 'release-lab-' + current.version, 'win-unpacked/resources'));
const archive = path.join(resources, 'app.asar');
const node = path.join(resources, 'app.asar.unpacked/vendor/node-runtime/node.exe');
const pkg = JSON.parse(asar.extractFile(archive, 'package.json').toString());
assert.equal(pkg.name, 'trace-lab');
if (!process.argv[2]) assert.equal(pkg.version, current.version);
assert(fs.existsSync(node), 'Packaged Node runtime missing');

const sandbox = fs.realpathSync(os.tmpdir());
const temp = fs.mkdtempSync(path.join(sandbox, 'trace-conversation-smoke-'));
const runtime = path.join(temp, 'runtime');
const token = randomUUID();
let child, closed;
try {
  // Extract only the bundled service and its external dependencies, never a saved profile.
  for (const item of asar.listPackage(archive)) {
    const name = item.replaceAll('\\', '/').replace(/^\//, '');
    if (!/^(?:package\.json$|dist-electron\/server\.cjs$|node_modules\/(?:ssh2|asn1|safer-buffer|bcrypt-pbkdf|tweetnacl)\/)/.test(name)) continue;
    const entry = asar.statFile(archive, path.normalize(name));
    if (entry.files || entry.link) continue;
    const target = path.resolve(temp, name);
    assert(target.startsWith(temp + path.sep));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, asar.extractFile(archive, path.normalize(name)));
  }
  const probe = net.createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const base = 'http://127.0.0.1:' + port;
  child = spawn(node, [path.join(temp, 'dist-electron/server.cjs')], {
    cwd: temp, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      SystemRoot: process.env.SystemRoot, USERPROFILE: temp, HOME: temp, TEMP: temp, TMP: temp,
      APPDATA: path.join(temp, 'roaming'), LOCALAPPDATA: path.join(temp, 'local'),
      TRACE_APP_ROOT: temp, TRACE_STATIC_ROOT: temp, TRACE_LAB_DATA_ROOT: runtime, TRACE_DATA_ROOT: runtime,
      TRACE_HOST: '127.0.0.1', PORT: String(port), NODE_ENV: 'production',
      TRACE_DESKTOP_TOKEN: token, TRACE_PARENT_PID: String(process.pid),
    },
  });
  closed = once(child, 'close');
  let logs = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', bytes => { logs = (logs + bytes).slice(-4096); });
  // Wait for this child to bind its port before sending even a single request.
  for (let i = 0; i < 200 && child.exitCode === null && !logs.includes('Server listening on ' + base); i++) {
    await delay(100);
  }
  assert(child.exitCode === null && logs.includes('Server listening on ' + base), 'Isolated server failed to start: ' + logs);

  const local = 'local-workbench';
  const id = 'local-backup-' + randomUUID();
  const endpoint = '/api/conversations/' + id;
  async function request(url, { method = 'GET', scope = local, body, status = 200 } = {}) {
    const response = await fetch(base + url, {
      method, redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { 'X-TRACE-Desktop-Token': token, 'X-SSH-Session-Id': scope, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    assert.equal(response.status, status, method + ' ' + url + ' returned ' + response.status);
    const result = await response.json();
    assert.equal(result.success, status === 200);
    return result;
  }

  const messages = [{ role: 'user', content: '本地副本验证 ' + randomUUID() }];
  const snapshot = { title: 'Local backup smoke', messages, contextKey: id, scopeKey: local };
  const first = (await request(endpoint, { method: 'PUT', body: snapshot })).conversation;
  assert.equal(first.id, id);
  assert.deepEqual((await request(endpoint)).conversation.messages, messages);
  messages.push({ role: 'assistant', content: '第二条消息\n含换行和中文。' });
  // An unmerged save returns only metadata. Read the record back to verify
  // the persisted messages, then compare it with the on-disk copy below.
  const ack = await request(endpoint, { method: 'PUT', body: snapshot });
  assert.equal(ack.mergedFromServer, false);
  assert.equal(ack.conversation.id, id);
  assert(!('messages' in ack.conversation));
  const updated = (await request(endpoint)).conversation;
  assert.equal(updated.updatedAt, ack.conversation.updatedAt);
  assert.equal(updated.id, id);
  assert.equal(updated.createdAt, first.createdAt);
  assert.equal(updated.scopeKey, local);
  assert.equal(updated.contextKey, id);
  assert.deepEqual(updated.messages, messages);

  // Same ID on a disconnected target must not overwrite the existing local record.
  const offline = 'unbound-' + randomUUID();
  const rejected = { title: 'Must not persist', messages: [{ role: 'user', content: 'offline' }] };
  await request(endpoint, { method: 'PUT', scope: offline, body: rejected, status: 409 });
  await request('/api/conversations', { method: 'POST', scope: offline, body: rejected, status: 409 });
  assert.deepEqual((await request(endpoint)).conversation, updated);
  const list = (await request('/api/conversations?scope=' + local)).conversations;
  const copies = list.filter(item => item.id === id || item.title === snapshot.title);
  assert.equal(copies.length, 1);
  assert.equal(copies[0].id, id);
  assert.equal(copies[0].messageCount, messages.length);
  assert(!list.some(item => item.title === rejected.title));
  const directory = path.join(runtime, 'conversations');
  const stored = JSON.parse(fs.readFileSync(path.join(directory, id + '.json'), 'utf8'));
  assert.deepEqual(stored, updated);
  // A record accidentally saved with the cluster scope would be hidden by the local list filter.
  for (const name of fs.readdirSync(directory)) {
    if (!name.endsWith('.json') || name === 'index.json') continue;
    const record = JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'));
    assert.notEqual(record.scopeKey, offline);
    assert.notEqual(record.title, rejected.title);
  }
  console.log(JSON.stringify({ version: pkg.version, localBackup: 'created and updated', copies: copies.length, offlineSave: 409, preserved: true }));
} finally {
  if (child && child.exitCode === null) child.kill();
  if (closed) await closed;
  if (path.dirname(temp) === sandbox && path.basename(temp).startsWith('trace-conversation-smoke-')) {
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
  }
}
