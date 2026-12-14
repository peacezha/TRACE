import {
  createDefaultClusterJobConfig,
  sanitizeClusterJobConfig,
  type ClusterJobConfig,
} from '../../shared/clusterJobConfig';
import { loginProfileId } from './loginProfiles';
import { isPublicWeb } from './publicWeb';

const LS_KEY = 'trace_lab_cluster_job_configs_v1';

export interface ClusterIdentity {
  host: string;
  port: string | number;
  username: string;
}

function readAllLocal(): Record<string, ClusterJobConfig> {
  if (isPublicWeb()) return {};
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, ClusterJobConfig> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      out[k] = sanitizeClusterJobConfig(v);
    }
    return out;
  } catch {
    return {};
  }
}

function writeAllLocal(map: Record<string, ClusterJobConfig>): void {
  if (isPublicWeb()) return;
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(map));
  } catch { /* localStorage unavailable */ }
}

export function getLocalClusterJobConfig(identity: ClusterIdentity): ClusterJobConfig | null {
  if (!identity.host.trim() || !identity.username.trim()) return null;
  const key = loginProfileId(identity.host, String(identity.port || '22'), identity.username);
  return readAllLocal()[key] ?? null;
}

export function saveLocalClusterJobConfig(identity: ClusterIdentity, config: ClusterJobConfig): void {
  if (!identity.host.trim() || !identity.username.trim()) return;
  const key = loginProfileId(identity.host, String(identity.port || '22'), identity.username);
  const all = readAllLocal();
  all[key] = { ...sanitizeClusterJobConfig(config), updatedAt: Date.now() };
  writeAllLocal(all);
}

export interface ClusterJobConfigApiResponse {
  ok: boolean;
  exists?: boolean;
  config: ClusterJobConfig;
  scheduler?: string;
  schedulerLabel?: string;
  host?: string;
  port?: number;
  username?: string;
  error?: string;
}

export async function fetchClusterJobConfigApi(options: {
  sessionId?: string | null;
  identity?: ClusterIdentity;
}): Promise<ClusterJobConfigApiResponse> {
  try {
    const params = new URLSearchParams();
    if (options.identity?.host.trim() && options.identity?.username.trim()) {
      params.set('host', options.identity.host.trim());
      params.set('port', String(options.identity.port || '22').trim());
      params.set('username', options.identity.username.trim());
    }
    const qs = params.toString();
    const url = qs ? `/api/cluster/job-config?${qs}` : '/api/cluster/job-config';
    const res = await fetch(url, {
      headers: {
        ...(options.sessionId ? { 'X-SSH-Session-Id': options.sessionId } : {}),
      },
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.success !== false,
      exists: Boolean(data?.exists),
      config: data?.config ? sanitizeClusterJobConfig(data.config) : createDefaultClusterJobConfig(),
      scheduler: data?.scheduler,
      schedulerLabel: data?.schedulerLabel,
      host: data?.host,
      port: data?.port,
      username: data?.username,
      error: data?.error,
    };
  } catch (err: any) {
    return {
      ok: false,
      config: createDefaultClusterJobConfig(),
      error: err?.message || '读取集群任务配置失败',
    };
  }
}

export async function saveClusterJobConfigApi(
  config: ClusterJobConfig,
  options: { sessionId?: string | null; identity?: ClusterIdentity } = {},
): Promise<ClusterJobConfigApiResponse> {
  try {
    const res = await fetch('/api/cluster/job-config', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...(options.sessionId ? { 'X-SSH-Session-Id': options.sessionId } : {}),
      },
      body: JSON.stringify({
        config: sanitizeClusterJobConfig(config),
        ...(options.identity ? {
          host: options.identity.host.trim(),
          port: Number(options.identity.port) || 22,
          username: options.identity.username.trim(),
        } : {}),
      }),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.success !== false,
      config: data?.config ? sanitizeClusterJobConfig(data.config) : sanitizeClusterJobConfig(config),
      scheduler: data?.scheduler,
      schedulerLabel: data?.schedulerLabel,
      error: data?.error,
    };
  } catch (err: any) {
    return {
      ok: false,
      config: sanitizeClusterJobConfig(config),
      error: err?.message || '保存集群任务配置失败',
    };
  }
}

export async function probeClusterJobConfigApi(
  sessionId?: string | null,
  redetectScheduler = false,
): Promise<ClusterJobConfigApiResponse> {
  try {
    const res = await fetch('/api/cluster/job-config/probe', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(sessionId ? { 'X-SSH-Session-Id': sessionId } : {}),
      },
      body: JSON.stringify({ redetectScheduler }),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.success !== false,
      config: data?.config ? sanitizeClusterJobConfig(data.config) : createDefaultClusterJobConfig(),
      scheduler: data?.scheduler,
      schedulerLabel: data?.schedulerLabel,
      error: data?.error,
    };
  } catch (err: any) {
    return {
      ok: false,
      config: createDefaultClusterJobConfig(),
      error: err?.message || '探测集群队列与环境失败',
    };
  }
}
