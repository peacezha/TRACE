// node --import tsx scripts/smoke-conversation-sftp.mjs
// Test the installed ssh2 library's real packet splitting and close behavior on loopback.
// All paths are keys of an in-memory map. No persistent credentials, shell or real filesystem.
import ssh2 from 'ssh2';
import { randomUUID, generateKeyPairSync } from 'node:crypto';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { SftpFileService } from '../server/files/sftpFileService.ts';
import { ClusterConversationStore } from '../server/conversations/clusterConversations.ts';

const { Client, Server, utils: { sftp: { OPEN_MODE: mode, STATUS_CODE: status } } } = ssh2;
const home = '/fixture', dir = home + '/trace_lab_conversations', file = dir + '/sample.json';
const archive = { id: 'sample', title: 'test', messages: [{ role: 'user', content: 'original' }], createdAt: 1, updatedAt: 2 };
const files = new Map([[file, Buffer.from(JSON.stringify(archive))], [dir + '/index.json', Buffer.from('[]')]]);
const handles = new Map();
let next = 0, failures = 0, writes = 0, failCount = 0;
const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' });
const password = randomUUID();
function setup(sftp) {
  const stat = (id, name) => {
    if (name === dir) return sftp.attrs(id, { mode: 0o40700, size: 0 });
    if (!files.has(name)) return sftp.status(id, status.NO_SUCH_FILE);
    sftp.attrs(id, { mode: 0o100600, size: files.get(name).length });
  };
  sftp.on('STAT', stat).on('LSTAT', stat);
  sftp.on('MKDIR', id => sftp.status(id, status.FAILURE));
  sftp.on('SETSTAT', id => sftp.status(id, status.OP_UNSUPPORTED));
  sftp.on('OPEN', (id, name, flags, attrs) => {
    if (flags & mode.WRITE) {
      assert.ok(flags & mode.EXCL);
      assert.equal(attrs.mode & 0o777, 0o600);
      assert.match(name, /\/\.trace-[\w-]+\.tmp$/);
      files.set(name, Buffer.alloc(0));
    }
    if (!files.has(name)) return sftp.status(id, status.NO_SUCH_FILE);
    const handle = Buffer.from(String(++next));
    handles.set(handle.toString(), name);
    sftp.handle(id, handle);
  });
  sftp.on('READ', (id, handle, offset, length) => {
    const bytes = files.get(handles.get(handle.toString()));
    if (offset >= bytes.length) return sftp.status(id, status.EOF);
    sftp.data(id, bytes.subarray(offset, offset + length));
  });
  sftp.on('WRITE', (id, handle, offset, data) => {
    writes++;
    if (failCount && offset > 0) {
      failures++;
      failCount--;
      return sftp.status(id, status.FAILURE, 'Failure');
    }
    const name = handles.get(handle.toString());
    assert.equal(offset, files.get(name).length);
    files.set(name, Buffer.concat([files.get(name), data]));
    sftp.status(id, status.OK);
  });
  sftp.on('CLOSE', (id, handle) => {
    handles.delete(handle.toString());
    sftp.status(id, status.OK);
  });
  sftp.on('REMOVE', (id, name) => {
    assert.match(name, /\.tmp$/);
    files.delete(name);
    sftp.status(id, status.OK);
  });
}
const server = new Server({ hostKeys: [key] }, conn => {
  conn.on('authentication', ctx => {
    if (ctx.method === 'password' && ctx.password === password) ctx.accept();
    else ctx.reject();
  });
  conn.on('ready', () => conn.on('session', accept => {
    accept().on('sftp', acceptSftp => setup(acceptSftp()));
  }));
});
const client = new Client();
const timer = setTimeout(() => { throw new Error('loopback SFTP smoke timeout'); }, 30000);
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  client.connect({ host: '127.0.0.1', port: server.address().port, username: 'fixture', password, readyTimeout: 5000 });
  await once(client, 'ready');
  const sftp = await new Promise((resolve, reject) => client.sftp((err, value) => err ? reject(err) : resolve(value)));
  // The test server offers vanilla SFTP v3. Model its rename fallback without executing commands.
  const publish = async cmd => {
    const match = /^mv -fT -- '([^']+)' '([^']+)'$/.exec(cmd);
    assert(match);
    const [, from, to] = match;
    assert(![...handles.values()].includes(from));
    assert([file, dir + '/index.json'].includes(to));
    files.set(to, files.get(from));
    files.delete(from);
    return '';
  };
  const store = new ClusterConversationStore(new SftpFileService(sftp, home, publish), home);
  assert.deepEqual(await store.get('sample'), archive);
  const updated = { ...archive, messages: [{ role: 'assistant', content: '中文对话-0123456789\n'.repeat(48000) }] };
  failCount = 2;
  await assert.rejects(store.save(updated), { reason: 'sftp', stage: 'write' });
  assert.equal(failures, 2);
  assert.equal(files.size, 2);
  assert.deepEqual(await store.get('sample'), archive);
  failCount = 1;
  await store.save(updated);
  assert.equal(failures, 3);
  assert.deepEqual(await store.get('sample'), updated);
  assert.equal((await store.list())[0].messageCount, 1);
  assert.equal(files.size, 2);
  console.log(JSON.stringify({ loopback: true, bytes: files.get(file).length, writes, failures,
    preservedOriginal: true, recovered: true, tempFiles: 0 }));
} finally {
  clearTimeout(timer);
  client.end();
  server.close();
}
