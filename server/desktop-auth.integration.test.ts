import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { io as connectSocket } from 'socket.io-client';

const TOKEN = 'desktop-auth-integration-token';
const appRoot = process.cwd();
let child: ChildProcess;
let exited: Promise<unknown>;
let dataRoot = '';
let base = '';
let log = '';
let bridgeToken = '';
const unboundSession = 'desktop-auth-test-no-session';

async function reservePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('No TCP port available')));
        return;
      }
      server.close(() => resolve(address.port));
    });
  });
}

beforeAll(async () => {
  dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'trace_lab-desktop-auth-'));
  base = `http://127.0.0.1:${await reservePort()}`;
  // Load tsx in the server process itself so teardown also closes the listener on Windows.
  child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: appRoot,
    env: {
      ...process.env,
      PORT: new URL(base).port,
      TRACE_APP_ROOT: appRoot,
      TRACE_STATIC_ROOT: appRoot,
      TRACE_LAB_DATA_ROOT: dataRoot,
      TRACE_DATA_ROOT: dataRoot,
      TRACE_DESKTOP_TOKEN: TOKEN,
      TRACE_ENCRYPTION_KEY: 'ab'.repeat(32),
      TRACE_EDITION: 'full',
      TRACE_PARENT_PID: '',
      TRACE_WEB_MODE: '',
      TRACE_PUBLIC_WORKER: '',
      TRACE_AI_ENGINE: 'legacy',
      QQ_BOT_APP_ID: '',
      QQ_BOT_APP_SECRET: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', chunk => { log += chunk; });
  child.stderr?.on('data', chunk => { log += chunk; });
  exited = new Promise(resolve => child.once('exit', resolve));

  const bridgeFile = path.join(dataRoot, 'dsh-bridge.json');
  for (let attempt = 0; attempt < 150; attempt += 1) {
    try {
      if (fs.existsSync(bridgeFile) && (await fetch(`${base}/healthz`)).ok) {
        const state = JSON.parse(fs.readFileSync(bridgeFile, 'utf8'));
        if (state.baseUrl === base && typeof state.token === 'string' && state.token && state.token !== TOKEN) {
          bridgeToken = state.token;
          return;
        }
      }
    } catch { /* Backend is still starting. */ }
    if (child.exitCode !== null) throw new Error(`Desktop backend exited: ${log.slice(-4000)}`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Desktop backend did not become ready: ${log.slice(-4000)}`);
}, 45_000);

afterAll(async () => {
  if (child && child.exitCode === null) {
    child.kill('SIGTERM');
    await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 5000))]);
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
      await exited;
    }
  }
  if (dataRoot && path.dirname(dataRoot) === os.tmpdir() && path.basename(dataRoot).startsWith('trace_lab-desktop-auth-')) {
    fs.rmSync(dataRoot, { recursive: true, force: true });
  }
}, 15_000);

function bridgeRequest(route: string, method = 'GET', body?: unknown) {
  return fetch(base + route, {
    method,
    headers: {
      'X-TRACE-Bridge': bridgeToken,
      'X-TRACE-Dsh-Session': unboundSession,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    redirect: 'error',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe.sequential('DSH access through the desktop HTTP guard', () => {
  it.each([
    ['/api/bridge/status', undefined],
    ['/api/bridge/exec', { command: 'pwd' }],
    ['/api/bridge/fs/list', { path: '.' }],
    ['/api/bridge/fs/read', { path: 'test.txt' }],
    ['/api/bridge/fs/write', { path: 'test.txt', content: 'test' }],
    ['/api/bridge/fs/push', { localPath: 'a.txt', remotePath: 'b.txt' }],
    ['/api/bridge/fs/pull', { localPath: 'a.txt', remotePath: 'b.txt' }],
  ] as const)('accepts the bridge credential but requires a bound SSH session at %s', async (route, body) => {
    const response = await bridgeRequest(route, body === undefined ? 'GET' : 'POST', body);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: 'dsh_session_not_bound' });
  });

  it('reaches Web API validation and preserves fail-closed interaction responses', async () => {
    const invalid = await bridgeRequest('/api/bridge/webapi', 'POST', {});
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ error: 'invalid_request' });
    const body = { sessionId: unboundSession, requestId: 'test' };
    const approval = await bridgeRequest('/api/bridge/interaction/approval', 'POST', body);
    expect(approval.status).toBe(200);
    expect(await approval.json()).toEqual({ outcome: 'unavailable' });
    const questions = await bridgeRequest('/api/bridge/interaction/questions', 'POST', body);
    expect(questions.status).toBe(409);
    expect(await questions.json()).toMatchObject({ error: 'no_answerer' });
  });

  it('requires the specific bridge credential even when desktop authentication succeeds', async () => {
    for (const headers of [
      {},
      { 'X-TRACE-Bridge': 'invalid-test-bridge' },
      { 'X-TRACE-Bridge': TOKEN },
      { 'X-TRACE-Desktop-Token': TOKEN },
    ] as Record<string, string>[]) {
      const response = await fetch(base + '/api/bridge/exec', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json', 'X-TRACE-Dsh-Session': unboundSession },
        body: JSON.stringify({ command: 'pwd' }),
      });
      expect(response.status).toBe(403);
    }
  });

  it('does not accept a browser Origin with bridge credentials', async () => {
    const headers = { Origin: base, 'X-TRACE-Bridge': bridgeToken };
    expect((await fetch(base + '/api/bridge/status', { headers })).status).toBe(403);
    expect((await fetch(base + '/api/workflows', { headers })).status).toBe(403);
  });

  it.each([
    ['/api/workflows', 'workflows'],
    ['/api/jobs/events', 'events'],
    ['/api/jobs/scheduler', 'scheduler'],
    ['/api/skills', 'skills'],
    ['/api/skills/search?q=plot', 'results'],
    ['/api/webapis', 'services'],
    ['/api/webapis/tools', 'tools'],
    ['/api/webapis/uniprot', 'endpoints'],
  ])('allows a bridge GET of %s without opening it to unauthenticated requests', async (route, field) => {
    expect((await fetch(base + route)).status).toBe(403);
    expect((await fetch(base + route, { headers: { 'X-TRACE-Bridge': 'wrong' } })).status).toBe(403);
    const response = await bridgeRequest(route);
    expect(response.status).toBe(200);
    expect(await response.json()).toHaveProperty(field);
  }, 15_000);

  it('reaches skill-content validation with a bridge credential', async () => {
    const route = '/api/skills/content';
    expect((await fetch(base + route)).status).toBe(403);
    expect((await bridgeRequest(route)).status).toBe(400);
    expect((await bridgeRequest(route + '?filename=desktop-auth-missing-fixture')).status).toBe(404);
  });

  it('only exposes notification status and channel to DSH', async () => {
    const route = '/api/notify/config';
    const settings = { enabled: false, channel: 'email' };
    const secrets = {
      sendKey: 'fixture-send-key', token: 'fixture-notify-token',
      webhook: 'https://example.invalid/fixture-hook', smtpPass: 'fixture-smtp-password',
      smtpHost: 'smtp.example.invalid', smtpUser: 'fixture-account', mailTo: 'test@example.invalid',
    };
    const saved = await fetch(base + route, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-TRACE-Desktop-Token': TOKEN },
      body: JSON.stringify({ ...settings, ...secrets }),
    });
    expect(saved.status).toBe(200);
    expect((await fetch(base + route)).status).toBe(403);
    const response = await bridgeRequest(route);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, config: settings });
    const desktop = await fetch(base + route, { headers: { 'X-TRACE-Desktop-Token': TOKEN } });
    expect(await desktop.json()).toMatchObject({
      success: true, config: {
        ...settings, smtpUser: secrets.smtpUser, mailTo: secrets.mailTo,
        sendKey: '******', token: '******', webhook: '******', smtpPass: '******',
      },
    });
  });

  it.each([
    ['GET', '/api/app-info'],
    ['GET', '/api/cluster/status'],
    ['GET', '/api/ai/active-runs'],
    ['GET', '/api/skills/content/raw'],
    ['GET', '/api/workflows/runs/log'],
    ['GET', '/api/workflows/learn-drafts'],
    ['GET', '/api/webapis/image-proxy'],
    ['GET', '/api/webapis/desktop-auth-unknown-service'],
    ['GET', '/api/webapis/uniprot/details'],
    ['GET', '/api/bridge/exec'],
    ['GET', '/api/bridge/unknown'],
    ['POST', '/api/bridge/status'],
    ['POST', '/api/bridge/fs/unknown'],
    ['POST', '/api/desktop/connect'],
    ['POST', '/api/skills'],
    ['POST', '/api/workflows'],
    ['POST', '/api/webapis/invoke'],
    ['PUT', '/api/jobs/scheduler'],
    ['PUT', '/api/notify/config'],
  ])('does not authorize %s %s with a valid bridge credential', async (method, route) => {
    const response = await bridgeRequest(route, method);
    expect(response.status).toBe(403);
  });
});

describe.sequential('desktop unified authentication over HTTP', () => {
  it('rejects JSON and form API requests without a token before route handling', async () => {
    const json = await fetch(`${base}/api/ai/stream`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    });
    expect(json.status).toBe(403);
    expect(await json.json()).toEqual({ error: 'Forbidden: invalid desktop token' });

    const form = await fetch(`${base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'host=localhost',
    });
    expect(form.status).toBe(403);
    expect((await fetch(`${base}/api/app-info`)).status).toBe(403);
    expect((await fetch(`${base}/api/app-info`, {
      headers: { 'X-TRACE-Desktop-Token': 'wrong-token' },
    })).status).toBe(403);
  });

  it('allows valid-token API requests while keeping health and static assets public', async () => {
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
    expect((await fetch(`${base}/`)).status).not.toBe(403);
    expect((await fetch(`${base}/api/app-info`, {
      headers: { 'X-TRACE-Desktop-Token': TOKEN },
    })).status).toBe(200);

    for (const [contentType, body] of [
      ['application/json', '{}'],
      ['application/x-www-form-urlencoded', ''],
    ]) {
      const response = await fetch(`${base}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': contentType, 'X-TRACE-Desktop-Token': TOKEN },
        body,
      });
      expect(response.status).toBe(400);
    }
  });

  it('rejects unauthenticated Socket.IO handshakes and accepts a valid token', async () => {
    await new Promise<void>((resolve, reject) => {
      const socket = connectSocket(base, {
        transports: ['websocket'], reconnection: false, timeout: 3000,
      });
      const timer = setTimeout(() => { socket.close(); reject(new Error('Missing-token handshake timed out')); }, 5000);
      socket.on('connect', () => {
        clearTimeout(timer); socket.close(); reject(new Error('Missing-token handshake was accepted'));
      });
      socket.on('connect_error', () => { clearTimeout(timer); socket.close(); resolve(); });
    });

    await new Promise<void>((resolve, reject) => {
      const socket = connectSocket(base, {
        transports: ['websocket'], reconnection: false, timeout: 3000,
        extraHeaders: { 'X-TRACE-Desktop-Token': TOKEN },
      });
      const timer = setTimeout(() => { socket.close(); reject(new Error('Valid-token handshake timed out')); }, 5000);
      socket.on('connect', () => { clearTimeout(timer); socket.close(); resolve(); });
      socket.on('connect_error', error => { clearTimeout(timer); socket.close(); reject(error); });
    });
  }, 15_000);
});
