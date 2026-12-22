import crypto from 'node:crypto';
import fs from 'node:fs';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STEP_PLAN_MARKER } from '../../shared/aiProviderConfig';
import { encryptSecret } from '../secretBox';
import { readStepCredential, registerStepCredentialRoutes } from './stepCredential';

const TOKEN = 'fake-desktop-token';
const KEY = 'a3'.repeat(32);
const SECRET = 'fake-personal-step-credential';
let root: string;
let file: string;
vi.mock('../paths', () => ({ dataPath: (name: string) => path.join(root, name) }));

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-step-test-'));
  file = path.join(root, 'step-plan.enc');
  vi.stubEnv('TRACE_DESKTOP_TOKEN', TOKEN);
  vi.stubEnv('TRACE_ENCRYPTION_KEY', KEY);
  vi.stubEnv('TRACE_PUBLIC_WORKER', '');
  vi.stubEnv('TRACE_WEB_MODE', '');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith('trace-step-test-')) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Run the Express middleware and JSON parser in process without opening a port.
const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
registerStepCredentialRoutes(app);

function request(method: string, body?: unknown, options: {
  address?: string; headers?: Record<string, string>; raw?: string;
} = {}) {
  const req = new IncomingMessage(new Socket());
  Object.defineProperty(req.socket, 'remoteAddress', { value: options.address ?? '127.0.0.1' });
  req.method = method;
  req.url = '/api/desktop/step-plan';
  const raw = options.raw ?? JSON.stringify(body);
  req.headers = {
    'x-trace-desktop-token': TOKEN,
    'content-type': 'application/json',
    'content-length': String(raw ? Buffer.byteLength(raw) : 0),
    ...options.headers,
  };
  const res = new ServerResponse(req);
  return new Promise<{ status: number; body: unknown }>((resolve, reject) => {
    res.end = ((chunk: Buffer) => {
      try {
        expect(res.getHeader('Cache-Control')).toBe('no-store');
        expect(chunk.toString()).not.toContain(SECRET);
        resolve({ status: res.statusCode, body: JSON.parse(chunk.toString()) });
      } catch (error) { reject(error); }
      return res;
    }) as typeof res.end;
    app(req, res);
    if (raw) req.push(Buffer.from(raw));
    req.push(null);
  });
}

describe('desktop Step Plan credential', () => {
  it('does not reactivate a deleted shared Step selection when replacing a key', async () => {
    const shared = path.join(root, 'ai-profile.json');
    await request('PUT', { apiKey: SECRET });
    fs.writeFileSync(shared, JSON.stringify({ provider: 'step-plan', model: 'step-5' }));
    await request('DELETE');
    expect(fs.existsSync(shared)).toBe(false);
    fs.writeFileSync(shared, JSON.stringify({ provider: 'step-plan', model: 'step-3.7-flash' }));
    await request('PUT', { apiKey: SECRET });
    expect(fs.existsSync(shared)).toBe(false);
    const other = JSON.stringify({ provider: 'ollama', model: 'lfm3:1.7b' });
    fs.writeFileSync(shared, other);
    await request('DELETE');
    await request('PUT', { apiKey: SECRET });
    expect(fs.readFileSync(shared, 'utf8')).toBe(other);
  });

  it('returns only status, rotates ciphertext and deletes idempotently', async () => {
    const disabled = { status: 200, body: { configured: false } };
    const enabled = { status: 200, body: { configured: true } };
    expect(await request('GET')).toEqual(disabled);
    expect(await request('PUT', { apiKey: ' ' + SECRET + ' ' })).toEqual(enabled);
    expect(await request('GET', undefined, { address: '::1' })).toEqual(enabled);
    expect(readStepCredential()).toBe(SECRET);
    const record = fs.readFileSync(file, 'utf8');
    expect(record).not.toContain(SECRET);
    expect(fs.readdirSync(root)).toEqual(['step-plan.enc']);
    if (process.platform !== 'win32') expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(await request('PUT', { apiKey: SECRET })).toEqual(enabled);
    expect(fs.readFileSync(file, 'utf8')).not.toBe(record);
    expect(await request('PUT', { apiKey: SECRET + '-2' })).toEqual(enabled);
    expect(readStepCredential()).toBe(SECRET + '-2');
    expect(await request('DELETE')).toEqual(disabled);
    expect(await request('DELETE')).toEqual(disabled);
    expect(readStepCredential()).toBe('');
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it('isolates encryption from the profile master key and rejects tampered or plaintext records', async () => {
    await request('PUT', { apiKey: SECRET });
    const record = fs.readFileSync(file, 'utf8');
    const bytes = Buffer.from(record.split(':').at(-1)!, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(KEY, 'hex'), bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    decipher.update(bytes.subarray(28));
    expect(() => decipher.final()).toThrow();
    vi.stubEnv('TRACE_ENCRYPTION_KEY', '3f'.repeat(32));
    expect(readStepCredential()).toBe('');
    vi.stubEnv('TRACE_ENCRYPTION_KEY', KEY);
    expect(readStepCredential()).toBe(SECRET);
    bytes[28] ^= 1;
    for (const invalid of [SECRET, encryptSecret(SECRET), 'enc:step-plan:v1:' + bytes.toString('base64'), record + '!']) {
      fs.writeFileSync(file, invalid);
      expect(readStepCredential()).toBe('');
      expect((await request('GET')).body).toEqual({ configured: false });
    }
  });

  it('never replaces a saved key with a marker, ciphertext, invalid input or form data', async () => {
    await request('PUT', { apiKey: SECRET });
    const record = fs.readFileSync(file, 'utf8');
    for (const apiKey of [null, 42, {}, '', '  ', 'a\r\nb', 'x'.repeat(4097), STEP_PLAN_MARKER, encryptSecret(SECRET), record]) {
      expect((await request('PUT', { apiKey })).status).toBe(400);
    }
    expect((await request('PUT', undefined, { raw: '{"apiKey":' + SECRET + '}' })).status).toBe(400);
    expect((await request('PUT', undefined, {
      raw: 'apiKey=' + SECRET, headers: { 'content-type': 'application/x-www-form-urlencoded' },
    })).status).toBe(400);
    expect(fs.readFileSync(file, 'utf8')).toBe(record);
  });

  it('rejects missing or malformed encryption keys without writing any file', async () => {
    for (const key of [undefined, 'fa', 'z'.repeat(64)]) {
      vi.stubEnv('TRACE_ENCRYPTION_KEY', key);
      expect((await request('PUT', { apiKey: SECRET })).status).toBe(503);
      expect(readStepCredential()).toBe('');
      expect(fs.readdirSync(root)).toEqual([]);
    }
  });

  it('keeps the prior credential and removes temporary files on failed replacement', async () => {
    await request('PUT', { apiKey: SECRET });
    vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => { throw new Error(SECRET); });
    expect((await request('PUT', { apiKey: SECRET + '-2' })).status).toBe(500);
    expect(readStepCredential()).toBe(SECRET);
    expect(fs.readdirSync(root)).toEqual(['step-plan.enc']);
  });

  it('requires the desktop token on a loopback socket and rejects bridge and worker requests', async () => {
    await request('PUT', { apiKey: SECRET });
    for (const options of [
      { headers: { 'x-trace-desktop-token': '' } },
      { headers: { 'x-trace-desktop-token': 'wrong' } },
      { headers: { 'x-trace-bridge': 'bridge' } },
      { headers: { 'x-trace-worker': 'worker' } },
      { address: '192.0.2.50', headers: { 'x-forwarded-for': '127.0.0.1' } },
    ]) {
      for (const method of ['GET', 'PUT', 'DELETE']) {
        expect((await request(method, { apiKey: SECRET + '-2' }, options)).status).toBe(403);
      }
    }
    expect(readStepCredential()).toBe(SECRET);
  });

  it.each([['TRACE_PUBLIC_WORKER', '1'], ['TRACE_WEB_MODE', '1'], ['TRACE_DESKTOP_TOKEN', '']])(
    'disables reads and mutations outside desktop mode (%s)', async (name, value) => {
      await request('PUT', { apiKey: SECRET });
      vi.stubEnv(name, value);
      expect(readStepCredential()).toBe('');
      for (const method of ['GET', 'PUT', 'DELETE']) {
        expect((await request(method, { apiKey: SECRET + '-2' })).status).toBe(403);
      }
      expect(fs.existsSync(file)).toBe(true);
    });
});
