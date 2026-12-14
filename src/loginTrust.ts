import type { ClusterJobConfig } from '../shared/clusterJobConfig';

export interface LoginCredentials {
  host: string;
  port: string;
  username: string;
  password: string;
  verificationCode: string;
  /** 可选 TOTP 秘钥（仅传入服务端内存用于断线自动重连生成新动态码，绝不落盘） */
  totpSecret?: string;
  expectedFingerprint?: string;
  /** 按集群账号记忆的任务优化配置（登录时同步并立即生效） */
  jobConfig?: ClusterJobConfig;
}

export interface LoginResponse {
  ok: boolean;
  data: {
    success?: boolean;
    sessionId?: string;
    home?: string;
    /** 登录探测到的调度器（lsf/slurm/pbs/none）与展示标签 */
    scheduler?: string;
    schedulerLabel?: string;
    /** 后端合并并探测后的集群任务配置与能力画像 */
    jobConfig?: ClusterJobConfig;
    code?: string;
    fingerprint?: string;
    error?: string;
  };
  trustedFingerprint?: string;
}

export async function requestClusterLogin(credentials: LoginCredentials): Promise<LoginResponse> {
  let response: Response;
  try {
    response = await fetch('/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(credentials),
    });
  } catch {
    throw new Error('无法联系 TRACE Lab 后台。桌面版请重新打开应用后再连接，网页版请检查服务是否在线。');
  }
  let data: LoginResponse['data'];
  try {
    data = await response.json();
    if (!data || typeof data.success !== 'boolean' || (data.success && !data.sessionId)) throw new Error();
  } catch {
    throw new Error(`TRACE Lab 后台返回了无法识别的登录响应（HTTP ${response.status}）。请检查后台服务状态。`);
  }
  return { ok: response.ok, data };
}

interface LoginTrustOptions {
  request: (credentials: LoginCredentials) => Promise<LoginResponse>;
  confirmFingerprint: (fingerprint: string) => boolean | Promise<boolean>;
}

const TRUSTED_FINGERPRINT_PREFIX = 'trace_lab_trusted_host_fingerprint:';

function fingerprintStorageKey(credentials: Pick<LoginCredentials, 'host' | 'port' | 'username'>): string {
  return TRUSTED_FINGERPRINT_PREFIX + [
    credentials.host.trim().toLowerCase(),
    credentials.port.trim(),
    credentials.username.trim(),
  ].map(encodeURIComponent).join('|');
}

export function getStoredFingerprint(credentials: Pick<LoginCredentials, 'host' | 'port' | 'username'>): string {
  try {
    return localStorage.getItem(fingerprintStorageKey(credentials)) || '';
  } catch {
    return '';
  }
}

export function storeTrustedFingerprint(
  credentials: Pick<LoginCredentials, 'host' | 'port' | 'username'>,
  fingerprint: string,
): void {
  try {
    const key = fingerprintStorageKey(credentials);
    const value = fingerprint.trim();
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // localStorage unavailable
  }
}

export async function loginWithFingerprintConfirmation(
  credentials: LoginCredentials,
  { request, confirmFingerprint }: LoginTrustOptions,
): Promise<LoginResponse> {
  const initialResponse = await request(credentials);
  const fingerprint = initialResponse.data.fingerprint;
  if (
    initialResponse.ok
    || initialResponse.data.code !== 'HOST_FINGERPRINT_REQUIRED'
    || typeof fingerprint !== 'string'
    || !fingerprint
  ) {
    return initialResponse;
  }

  if (!await confirmFingerprint(fingerprint)) return initialResponse;
  const trustedResponse = await request({ ...credentials, expectedFingerprint: fingerprint });
  if (trustedResponse.ok && trustedResponse.data.success) {
    return { ...trustedResponse, trustedFingerprint: fingerprint };
  }
  return trustedResponse;
}
