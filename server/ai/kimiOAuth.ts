// Kimi 账号 OAuth 登录（RFC 8628 设备授权流）：用户无需手填 API key，
// 打开链接登录 Kimi 账号即可。凭据本地保存，临近过期自动刷新。
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { dataPath } from '../paths';
import { decryptSecret, encryptSecret } from '../secretBox';

// 与官方 @moonshot-ai/kimi-code CLI 一致（包内 KIMI_CODE_FLOW_CONFIG.clientId）
const CLIENT_ID = '17e5f671-d194-4dfb-9706-5516cb48c098';
const DEVICE_AUTH_URL = 'https://auth.kimi.com/api/oauth/device_authorization';
const TOKEN_URL = 'https://auth.kimi.com/api/oauth/token';

export interface KimiDeviceAuthorization {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  intervalSeconds: number;
  expiresInSeconds: number;
}

export interface KimiTokenStore {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
}

async function postJson(url: string, body: unknown): Promise<{ status: number; data: Record<string, unknown> }> {
  // Kimi OAuth 端点要求 form-encoded（官方 CLI 的 postForm 也是这个编码），
  // 用 JSON 提交会报 "client_id is required"（字段根本不会被解析）。
  const form = new URLSearchParams();
  for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
    form.set(key, String(value));
  }
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: form.toString(),
    signal: AbortSignal.timeout(20_000),
  });
  const data = await res.json().catch(() => ({})) as Record<string, unknown>;
  return { status: res.status, data };
}

export async function startKimiDeviceAuthorization(): Promise<KimiDeviceAuthorization> {
  const { status, data } = await postJson(DEVICE_AUTH_URL, { client_id: CLIENT_ID });
  if (status !== 200 && status !== 201) {
    throw new Error(`Kimi 设备授权失败（HTTP ${status}）`);
  }
  const deviceCode = String(data.device_code || data.deviceCode || '');
  const userCode = String(data.user_code || data.userCode || '');
  const verificationUri = String(data.verification_uri_complete || data.verification_uri || data.verificationUri || '');
  if (!deviceCode || !userCode || !verificationUri) {
    throw new Error(`Kimi 设备授权返回不完整`);
  }
  const verification = new URL(verificationUri);
  if (verification.protocol !== 'https:' || !/(^|\.)kimi\.com$/i.test(verification.hostname)) {
    throw new Error('Kimi 授权链接无效');
  }
  return {
    deviceCode,
    userCode,
    verificationUri,
    intervalSeconds: Math.max(1, Number(data.interval || 5)),
    expiresInSeconds: Number(data.expires_in || 600),
  };
}

function toStore(data: Record<string, unknown>): KimiTokenStore {
  return {
    accessToken: String(data.access_token || data.accessToken || ''),
    refreshToken: data.refresh_token || data.refreshToken ? String(data.refresh_token || data.refreshToken) : undefined,
    expiresAt: data.expires_in ? Date.now() + Number(data.expires_in) * 1000 : undefined,
  };
}

export async function pollKimiToken(deviceCode: string): Promise<{ pending: true; retryAfterSeconds?: number } | KimiTokenStore> {
  const { status, data } = await postJson(TOKEN_URL, {
    device_code: deviceCode,
    client_id: CLIENT_ID,
    // RFC 8628 设备授权流的必需参数（官方 CLI 同样携带）：
    // 缺了它端点报 "unsupported_grant_type"。
    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
  });
  if (status === 200 || status === 201) {
    const store = toStore(data);
    if (!store.accessToken) throw new Error(`Kimi 令牌返回不完整`);
    return store;
  }
  const errorText = String(data.error || data.error_description || '');
  if (/slow_down/i.test(errorText)) return { pending: true, retryAfterSeconds: 5 };
  if (/pending/i.test(errorText)) return { pending: true };
  if (/expired|denied|access_denied/i.test(errorText)) {
    throw new Error(`Kimi 授权被拒绝或已过期`);
  }
  throw new Error(`Kimi 令牌交换失败（HTTP ${status}）`);
}

async function refreshKimiToken(refreshToken: string): Promise<KimiTokenStore> {
  const { status, data } = await postJson(TOKEN_URL, {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: CLIENT_ID,
  });
  if (status !== 200 && status !== 201) {
    throw new Error(`Kimi 令牌刷新失败（HTTP ${status}）`);
  }
  return toStore(data);
}

function storeFile(): string {
  return dataPath('kimi-oauth.json');
}

export async function loadKimiOAuth(): Promise<KimiTokenStore | null> {
  try {
    const raw = JSON.parse(await fs.readFile(storeFile(), 'utf-8'));
    const accessToken = decryptSecret(raw?.accessToken);
    if (!accessToken) return null;
    return { accessToken, refreshToken: decryptSecret(raw.refreshToken) || undefined, expiresAt: raw.expiresAt };
  } catch {
    return null;
  }
}

// Serialize file changes so a delayed refresh cannot overwrite a login or logout.
let storeWrites: Promise<void> = Promise.resolve();
let generation = 0;
let refreshing: Promise<string | null> | undefined;

function queueStoreWrite(write: () => Promise<void>): Promise<void> {
  const operation = storeWrites.then(write);
  storeWrites = operation.catch(() => {});
  return operation;
}

async function writeKimiOAuth(store: KimiTokenStore): Promise<void> {
  const file = storeFile();
  const stored = {
    accessToken: encryptSecret(store.accessToken),
    refreshToken: store.refreshToken ? encryptSecret(store.refreshToken) : undefined,
    expiresAt: store.expiresAt,
  };
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  await fs.writeFile(tmp, JSON.stringify(stored), { encoding: 'utf-8', mode: 0o600 });
  await fs.rename(tmp, file);
}

export function saveKimiOAuth(store: KimiTokenStore): Promise<void> {
  generation++;
  refreshing = undefined;
  return queueStoreWrite(() => writeKimiOAuth(store));
}

export function clearKimiOAuth(): Promise<void> {
  generation++;
  refreshing = undefined;
  return queueStoreWrite(() => fs.rm(storeFile(), { force: true }));
}

export async function getValidKimiAccessToken(): Promise<string | null> {
  await storeWrites;
  const currentGeneration = generation;
  const saved = await loadKimiOAuth();
  if (!saved || currentGeneration !== generation) return null;
  if (!saved.expiresAt || saved.expiresAt > Date.now() + 60_000) return saved.accessToken;
  const refreshToken = saved.refreshToken;
  if (!refreshToken) return saved.expiresAt > Date.now() ? saved.accessToken : null;
  if (refreshing) return refreshing;
  const refresh = (async () => {
    try {
      const updated = await refreshKimiToken(refreshToken);
      if (!updated.accessToken || currentGeneration !== generation) return null;
      await queueStoreWrite(async () => {
        if (currentGeneration === generation) {
          await writeKimiOAuth({ ...updated, refreshToken: updated.refreshToken || refreshToken });
        }
      });
      return currentGeneration === generation ? updated.accessToken : null;
    } catch {
      return currentGeneration === generation && saved.expiresAt! > Date.now() ? saved.accessToken : null;
    }
  })();
  refreshing = refresh;
  try {
    return await refresh;
  } finally {
    if (refreshing === refresh) refreshing = undefined;
  }
}

export async function requireKimiAccessToken(): Promise<string> {
  const token = await getValidKimiAccessToken();
  if (!token) throw new Error('Kimi Code 登录已失效或尚未登录。请打开 AI 设置，重新登录 Kimi 账号。');
  return token;
}
