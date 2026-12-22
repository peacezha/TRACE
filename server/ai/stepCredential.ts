import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ErrorRequestHandler, Express, Request } from 'express';
import { STEP_PLAN_MARKER } from '../../shared/aiProviderConfig';
import { dataPath } from '../paths';

const ENDPOINT = '/api/desktop/step-plan';
const PREFIX = 'enc:step-plan:v1:';
const IV_BYTES = 12;
const TAG_BYTES = 16;

function desktopToken(): string {
  if (process.env.TRACE_PUBLIC_WORKER === '1' || process.env.TRACE_WEB_MODE === '1') return '';
  return process.env.TRACE_DESKTOP_TOKEN || '';
}

function authorized(req: Request): boolean {
  const token = desktopToken();
  const address = req.socket.remoteAddress;
  return !!token && (address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1')
    && req.get('X-TRACE-Bridge') === undefined && req.get('X-TRACE-Worker') === undefined
    && req.get('X-TRACE-Desktop-Token') === token;
}

// Electron injects a random 32-byte master key. Never reuse the profile key
// directly or accept secretBox's legacy plaintext fallback for this file.
function vaultKey(): Buffer | undefined {
  const hex = process.env.TRACE_ENCRYPTION_KEY || '';
  if (!desktopToken() || !/^[a-f0-9]{64}$/i.test(hex)) return;
  return Buffer.from(crypto.hkdfSync('sha256', Buffer.from(hex, 'hex'), '', 'TRACE Lab Step Plan v1', 32));
}

function normalizeCredential(value: unknown): string {
  const key = typeof value === 'string' ? value.trim() : '';
  if (key === STEP_PLAN_MARKER || /^enc:/i.test(key) || !/^[\x21-\x7e]{1,4096}$/.test(key)) return '';
  return key;
}

/** For the server-side Step Plan adapter only. No plaintext migration or in-memory cache. */
export function readStepCredential(): string {
  try {
    const key = vaultKey();
    if (!key) return '';
    const record = fs.readFileSync(dataPath('step-plan.enc'), 'utf8');
    if (!record.startsWith(PREFIX)) return '';
    const encoded = record.slice(PREFIX.length);
    const bytes = Buffer.from(encoded, 'base64');
    if (bytes.length <= IV_BYTES + TAG_BYTES || bytes.toString('base64') !== encoded) return '';
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, bytes.subarray(0, IV_BYTES));
    decipher.setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    const plain = Buffer.concat([decipher.update(bytes.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
    return normalizeCredential(plain.toString('utf8'));
  } catch {
    return '';
  }
}

// A replacement key must not revive a previously deleted subscription
// selection for QQ or background jobs. Leave other providers untouched.
function forgetSharedStepSelection(): void {
  const file = dataPath('ai-profile.json');
  let profile;
  try {
    profile = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error: any) {
    if (error?.code === 'ENOENT' || error instanceof SyntaxError) return;
    throw error;
  }
  if (profile?.provider === 'step-plan') fs.rmSync(file, { force: true });
}

function saveCredential(apiKey: string, key: Buffer): void {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(apiKey, 'utf8'), cipher.final()]);
  const record = PREFIX + Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
  const file = dataPath('step-plan.enc');
  const temp = file + '.' + crypto.randomUUID() + '.tmp';
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  try {
    fs.writeFileSync(temp, record, { mode: 0o600, flag: 'wx', flush: true });
    fs.renameSync(temp, file);
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
}

export function registerStepCredentialRoutes(app: Express): void {
  // The global JSON parser runs first. Its errors may contain the offending input.
  const invalidBody: ErrorRequestHandler = (_error, _req, res, _next) => {
    res.set('Cache-Control', 'no-store').status(400).json({ error: '无效的 Step Plan 请求' });
  };
  app.use(ENDPOINT, invalidBody);
  app.route(ENDPOINT)
    .all((req, res, next) => {
      res.set('Cache-Control', 'no-store');
      if (!authorized(req)) {
        res.status(403).json({ error: '仅限本机桌面端使用' });
        return;
      }
      next();
    })
    .get((_req, res) => {
      res.json({ configured: !!readStepCredential() });
    })
    .put((req, res) => {
      const apiKey = req.is('application/json') && normalizeCredential(req.body?.apiKey);
      if (!apiKey) {
        res.status(400).json({ error: '请填写有效的 Step Plan API Key' });
        return;
      }
      try {
        const key = vaultKey();
        if (!key) {
          res.status(503).json({ error: '桌面加密密钥不可用' });
          return;
        }
        if (!readStepCredential()) forgetSharedStepSelection();
        saveCredential(apiKey, key);
        res.json({ configured: true });
      } catch {
        res.status(500).json({ error: '无法保存 Step Plan 凭据' });
      }
    })
    .delete((_req, res) => {
      try {
        fs.rmSync(dataPath('step-plan.enc'), { force: true });
        forgetSharedStepSelection();
        res.json({ configured: false });
      } catch {
        res.status(500).json({ error: '无法删除 Step Plan 凭据' });
      }
    });
}
