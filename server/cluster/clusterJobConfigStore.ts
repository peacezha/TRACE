import { promises as fs } from 'node:fs';
import path from 'node:path';
import { dataPath } from '../paths';
import {
  createDefaultClusterJobConfig,
  sanitizeClusterJobConfig,
  type ClusterJobConfig,
  type ClusterProbedCapabilities,
  type ResolvedSchedulerKind,
} from '../../shared/clusterJobConfig';

const CONFIGS_PATH = () => dataPath('cluster-job-configs.json');

type ExecFn = (command: string, timeoutMs?: number) => Promise<string>;

async function readAllConfigs(): Promise<Record<string, ClusterJobConfig>> {
  try {
    const raw = await fs.readFile(CONFIGS_PATH(), 'utf-8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, ClusterJobConfig> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof k === 'string' && k.trim()) {
        out[k] = sanitizeClusterJobConfig(v);
      }
    }
    return out;
  } catch {
    return {};
  }
}

async function writeAllConfigs(all: Record<string, ClusterJobConfig>): Promise<void> {
  const file = CONFIGS_PATH();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  await fs.writeFile(tmp, JSON.stringify(all, null, 2), 'utf-8');
  await fs.rename(tmp, file);
}

/** 读取指定集群账号（schedulerTagKey）的任务配置；不存在返回 null。 */
export async function loadClusterJobConfig(key: string): Promise<ClusterJobConfig | null> {
  const all = await readAllConfigs();
  return all[key] ?? null;
}

/** 列出所有已保存的集群任务配置。 */
export async function listClusterJobConfigs(): Promise<Record<string, ClusterJobConfig>> {
  return readAllConfigs();
}

/**
 * 完整保存指定集群账号的任务配置。
 * 若 incoming 未携带 probed 字段，会自动保留原有已探测到的集群画像（避免表单保存冲掉探测结果）。
 */
export async function saveClusterJobConfig(
  key: string,
  incoming: unknown,
): Promise<ClusterJobConfig> {
  const all = await readAllConfigs();
  const existing = all[key];
  const sanitized = sanitizeClusterJobConfig(incoming);
  const next: ClusterJobConfig = {
    ...sanitized,
    probed: sanitized.probed ?? existing?.probed,
    updatedAt: Date.now(),
  };
  all[key] = next;
  await writeAllConfigs(all);
  return next;
}

/** 局部更新指定集群账号的任务配置（例如仅更新 scheduler 或 probed 画像）。 */
export async function patchClusterJobConfig(
  key: string,
  patch: Partial<ClusterJobConfig>,
): Promise<ClusterJobConfig> {
  const all = await readAllConfigs();
  const base = all[key] ?? createDefaultClusterJobConfig();
  const merged = sanitizeClusterJobConfig({
    ...base,
    ...patch,
    probed: patch.probed !== undefined ? patch.probed : base.probed,
  });
  merged.updatedAt = Date.now();
  all[key] = merged;
  await writeAllConfigs(all);
  return merged;
}

/** 删除指定集群账号的任务配置。 */
export async function deleteClusterJobConfig(key: string): Promise<void> {
  const all = await readAllConfigs();
  if (!(key in all)) return;
  delete all[key];
  await writeAllConfigs(all);
}

/** 生成按调度器定制的轻量集群资源/队列探测命令（一次 SSH 调用，≤12s）。 */
export function buildCapabilitiesProbeCommand(scheduler: ResolvedSchedulerKind): string {
  const parts: string[] = [
    'C=$(nproc 2>/dev/null || getconf _NPROCESSORS_ONLN 2>/dev/null || echo ""); [ -n "$C" ] && echo "CPU:$C"',
    'if command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi -L >/dev/null 2>&1; then echo "GPU:YES"; elif command -v npu-smi >/dev/null 2>&1 && npu-smi info -l >/dev/null 2>&1; then echo "GPU:YES"; else echo "GPU:NO"; fi',
  ];

  if (scheduler === 'lsf') {
    parts.push(
      `bqueues 2>/dev/null | awk 'NR>1 && $1!="" && $1!="QUEUE_NAME" && $1 !~ /^-/ {print "QUEUE:"$1}' | head -n 40`,
    );
  } else if (scheduler === 'slurm') {
    parts.push(
      `sinfo -h -o "%P" 2>/dev/null | tr -d '*' | awk 'NF>0 {print $1}' | sort -u | head -n 40 | sed 's/^/QUEUE:/'`,
      `sacctmgr -n -P show assoc user="$(whoami)" format=account 2>/dev/null | awk -F'|' 'NF>0 && $1!="" {print $1}' | sort -u | head -n 20 | sed 's/^/ACCT:/'`,
    );
  } else if (scheduler === 'pbs') {
    parts.push(
      `qstat -q 2>/dev/null | awk 'NR>5 && $1!="" && $1 !~ /^(-|server:|Queue|Total)/ {print "QUEUE:"$1}' | head -n 40`,
    );
  } else if (scheduler === 'donau') {
    parts.push(
      'if ! command -v dqueue >/dev/null 2>&1; then for f in /etc/profile.d/donau.sh /etc/profile.d/Donau.sh /etc/profile.d/*donau*.sh; do [ -r "$f" ] && . "$f" >/dev/null 2>&1 || true; done; fi',
      'if ! command -v dqueue >/dev/null 2>&1 && type module >/dev/null 2>&1; then module load donau >/dev/null 2>&1 || true; fi',
      `dqueue 2>/dev/null | awk 'NR>1 && $1!="" && $1 !~ /^(-|QUEUE|NAME|Queue|Name|Total)/ {print "QUEUE:"$1}' | head -n 40`,
    );
  }

  parts.push('true');
  return parts.join('; ');
}

const SKIP_QUEUE_TOKENS = new Set([
  'queue', 'queue_name', 'partition', 'name', 'total', 'server:', '---', '----', '-----',
]);

function isValidToken(value: string): boolean {
  if (!value || value.length > 64) return false;
  if (!/^[A-Za-z0-9._:@/-]+$/.test(value)) return false;
  if (/^-+$/.test(value)) return false;
  if (SKIP_QUEUE_TOKENS.has(value.toLowerCase())) return false;
  return true;
}

/** 解析 buildCapabilitiesProbeCommand 输出为结构化集群能力画像。 */
export function parseCapabilitiesProbeOutput(
  raw: string,
  scheduler: ResolvedSchedulerKind,
  env?: { hasModule?: boolean; installers?: string[] },
): ClusterProbedCapabilities {
  const queues: string[] = [];
  const accounts: string[] = [];
  let cpuCount: number | undefined;
  let hasGpu: boolean | undefined;

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('CPU:')) {
      const n = Number(trimmed.slice(4).trim());
      if (Number.isInteger(n) && n > 0 && n <= 8192) cpuCount = n;
    } else if (trimmed.startsWith('GPU:')) {
      const flag = trimmed.slice(4).trim().toUpperCase();
      if (flag === 'YES') hasGpu = true;
      else if (flag === 'NO') hasGpu = false;
    } else if (trimmed.startsWith('QUEUE:')) {
      const q = trimmed.slice(6).trim().replace(/\*+$/, '');
      if (isValidToken(q) && !queues.includes(q)) queues.push(q);
    } else if (trimmed.startsWith('ACCT:')) {
      const a = trimmed.slice(5).trim();
      if (isValidToken(a) && !accounts.includes(a)) accounts.push(a);
    }
  }

  return {
    scheduler,
    ...(queues.length > 0 ? { queues: queues.slice(0, 40) } : {}),
    ...(accounts.length > 0 ? { accounts: accounts.slice(0, 20) } : {}),
    ...(cpuCount ? { cpuCount } : {}),
    ...(hasGpu !== undefined ? { hasGpu } : {}),
    ...(env?.hasModule !== undefined ? { hasModule: env.hasModule } : {}),
    ...(env?.installers && env.installers.length > 0 ? { installers: [...env.installers] } : {}),
    probedAt: Date.now(),
  };
}

/**
 * 探测远端集群的真实可用队列/分区、计费账号、CPU 核数与 GPU/NPU 存在性。
 * 失败时绝不抛出异常，返回基础画像保证登录流程丝滑不阻塞。
 */
export async function probeClusterCapabilities(
  exec: ExecFn,
  scheduler: ResolvedSchedulerKind,
  env?: { hasModule?: boolean; installers?: string[] },
): Promise<ClusterProbedCapabilities> {
  try {
    const raw = await exec(buildCapabilitiesProbeCommand(scheduler), 12_000);
    return parseCapabilitiesProbeOutput(raw, scheduler, env);
  } catch {
    return {
      scheduler,
      ...(env?.hasModule !== undefined ? { hasModule: env.hasModule } : {}),
      ...(env?.installers && env.installers.length > 0 ? { installers: [...env.installers] } : {}),
      probedAt: Date.now(),
    };
  }
}
