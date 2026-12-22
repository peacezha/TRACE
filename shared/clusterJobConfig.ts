export type ClusterSchedulerChoice = 'auto' | 'lsf' | 'slurm' | 'pbs' | 'donau' | 'none';
export type ResolvedSchedulerKind = 'lsf' | 'slurm' | 'pbs' | 'donau' | 'none' | 'unknown';

export interface ClusterProbedCapabilities {
  scheduler?: ResolvedSchedulerKind;
  queues?: string[];
  accounts?: string[];
  cpuCount?: number;
  hasGpu?: boolean;
  hasModule?: boolean;
  installers?: string[];
  probedAt?: number;
}

export interface ClusterJobConfig {
  /** 调度器选择：'auto' 表示登录后自动探测；明确指定时优先生效 */
  scheduler: ClusterSchedulerChoice;
  /** 集群任务优化预设 ID */
  presetId?: string;
  /** 默认队列 / 分区（LSF -q / Slurm --partition / PBS -q / Donau -q） */
  queue?: string;
  /** 计费账号 / 项目组（Slurm --account / LSF -P / PBS -A / Donau -A） */
  account?: string;
  /** Slurm QOS（--qos） */
  qos?: string;
  /** 默认 CPU 核数 / 线程数 */
  cores?: number;
  /** 默认内存规格（如 32G / 64G / 16000M） */
  memory?: string;
  /** 默认作业运行限时（如 24:00:00 或 LSF 24:00） */
  walltime?: string;
  /** 加速卡资源（如 Slurm gpu:1 / Donau npu=1 或 gpu=1 / LSF num=1） */
  accelerator?: string;
  /** LSF 单节点约束 span[hosts=1]（多线程生信软件强烈建议开启） */
  singleHost?: boolean;
  /** Donau 多瑙队列 -aa 自动配对（避免指定 -q 后无法调度） */
  donauAutoAssign?: boolean;
  /** 作业运行前环境初始化命令（如 module load / source conda.sh / conda activate） */
  envInit?: string;
  /** 默认作业工作目录（选填） */
  workDir?: string;
  /** 自定义额外调度器指令（每行一条，如 #SBATCH --exclusive） */
  extraDirectives?: string;
  /** 集群自动探测到的真实队列/账号/硬件画像 */
  probed?: ClusterProbedCapabilities;
  updatedAt?: number;
}

export interface ClusterJobPreset {
  id: string;
  label: string;
  shortLabel: string;
  description: string;
  scheduler: ClusterSchedulerChoice;
  defaults: Partial<ClusterJobConfig>;
}

export const CLUSTER_JOB_PRESETS: ClusterJobPreset[] = [
  {
    id: 'auto',
    label: '智能自动适配（推荐）',
    shortLabel: '自动探测',
    description: '登录后自动探测调度器、真实队列/分区、模块系统与包管理器，按集群特性自动优化提交命令。',
    scheduler: 'auto',
    defaults: {
      scheduler: 'auto',
      presetId: 'auto',
      singleHost: true,
      donauAutoAssign: true,
    },
  },
  {
    id: 'lsf-bio',
    label: 'LSF 生信计算集群',
    shortLabel: 'LSF 集群',
    description: '适配高校/农科院常见 LSF 集群，默认开启 span[hosts=1] 单节点约束防止多线程跨节点卡顿。',
    scheduler: 'lsf',
    defaults: {
      scheduler: 'lsf',
      presetId: 'lsf-bio',
      cores: 8,
      memory: '32G',
      walltime: '24:00',
      singleHost: true,
    },
  },
  {
    id: 'slurm-cpu',
    label: 'Slurm 通用超算（CPU）',
    shortLabel: 'Slurm CPU',
    description: '适配标准 Slurm 分区/计费账号/QOS 体系，适合大规模组学比对与并行任务。',
    scheduler: 'slurm',
    defaults: {
      scheduler: 'slurm',
      presetId: 'slurm-cpu',
      cores: 16,
      memory: '64G',
      walltime: '24:00:00',
    },
  },
  {
    id: 'slurm-gpu',
    label: 'Slurm GPU / AI 集群',
    shortLabel: 'Slurm GPU',
    description: '适配 GPU 计算分区，预设 --gres=gpu:1 加速卡申请，适合蛋白结构预测与深度学习任务。',
    scheduler: 'slurm',
    defaults: {
      scheduler: 'slurm',
      presetId: 'slurm-gpu',
      cores: 8,
      memory: '64G',
      walltime: '24:00:00',
      accelerator: 'gpu:1',
    },
  },
  {
    id: 'donau-hpc',
    label: '多瑙 (Donau) 集群',
    shortLabel: 'Donau 多瑙',
    description: '适配华为多瑙调度器（dsub/djob），自动配对 -q 与 -aa 避免排队挂起，支持 cpu/npu/gpu 资源申请。',
    scheduler: 'donau',
    defaults: {
      scheduler: 'donau',
      presetId: 'donau-hpc',
      cores: 16,
      donauAutoAssign: true,
    },
  },
  {
    id: 'pbs-hpc',
    label: 'PBS / Torque 集群',
    shortLabel: 'PBS/Torque',
    description: '适配 PBS Pro / Torque 队列与 nodes:ppn 资源申请规范。',
    scheduler: 'pbs',
    defaults: {
      scheduler: 'pbs',
      presetId: 'pbs-hpc',
      cores: 8,
      memory: '32G',
      walltime: '24:00:00',
    },
  },
  {
    id: 'linux-direct',
    label: '单机 / GPU 服务器（无调度器）',
    shortLabel: '直连服务器',
    description: '未装作业调度系统的 Linux 计算服务器，采用 nohup 后台运行并按线程数限流避免占满整机。',
    scheduler: 'none',
    defaults: {
      scheduler: 'none',
      presetId: 'linux-direct',
      cores: 8,
    },
  },
];

export const SCHEDULER_CHOICE_LABELS: Record<ClusterSchedulerChoice, string> = {
  auto: '自动探测',
  lsf: 'LSF (bsub/bjobs)',
  slurm: 'Slurm (sbatch/squeue)',
  pbs: 'PBS / Torque (qsub/qstat)',
  donau: '多瑙 Donau (dsub/djob)',
  none: '无调度器 (nohup 后台)',
};

export function createDefaultClusterJobConfig(): ClusterJobConfig {
  return {
    scheduler: 'auto',
    presetId: 'auto',
    singleHost: true,
    donauAutoAssign: true,
  };
}

function cleanShortStr(v: unknown, max = 120): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.replace(/[\0\r\n]/g, ' ').trim().slice(0, max);
  return s || undefined;
}

function cleanMultiLineStr(v: unknown, max = 1200): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.replace(/\0/g, '').replace(/\r\n/g, '\n').trim().slice(0, max);
  return s || undefined;
}

export function sanitizeClusterJobConfig(raw: unknown): ClusterJobConfig {
  if (!raw || typeof raw !== 'object') return createDefaultClusterJobConfig();
  const r = raw as Record<string, unknown>;
  const rawSched = r.scheduler;
  const scheduler: ClusterSchedulerChoice =
    rawSched === 'lsf' || rawSched === 'slurm' || rawSched === 'pbs' || rawSched === 'donau' || rawSched === 'none' || rawSched === 'auto'
      ? rawSched
      : 'auto';

  const coresNum = Number(r.cores);
  const cores = Number.isInteger(coresNum) && coresNum >= 1 && coresNum <= 2048 ? coresNum : undefined;

  let probed: ClusterProbedCapabilities | undefined;
  if (r.probed && typeof r.probed === 'object') {
    const p = r.probed as Record<string, unknown>;
    const pSched = p.scheduler;
    probed = {
      scheduler:
        pSched === 'lsf' || pSched === 'slurm' || pSched === 'pbs' || pSched === 'donau' || pSched === 'none' || pSched === 'unknown'
          ? pSched
          : undefined,
      queues: Array.isArray(p.queues)
        ? [...new Set(p.queues.map(q => cleanShortStr(q, 64)).filter((q): q is string => Boolean(q)))].slice(0, 40)
        : undefined,
      accounts: Array.isArray(p.accounts)
        ? [...new Set(p.accounts.map(a => cleanShortStr(a, 64)).filter((a): a is string => Boolean(a)))].slice(0, 20)
        : undefined,
      cpuCount: Number.isInteger(Number(p.cpuCount)) && Number(p.cpuCount) > 0 ? Number(p.cpuCount) : undefined,
      hasGpu: typeof p.hasGpu === 'boolean' ? p.hasGpu : undefined,
      hasModule: typeof p.hasModule === 'boolean' ? p.hasModule : undefined,
      installers: Array.isArray(p.installers)
        ? [...new Set(p.installers.map(x => cleanShortStr(x, 32)).filter((x): x is string => Boolean(x)))].slice(0, 12)
        : undefined,
      probedAt: Number(p.probedAt) > 0 ? Number(p.probedAt) : undefined,
    };
  }

  return {
    scheduler,
    presetId: cleanShortStr(r.presetId, 48),
    queue: cleanShortStr(r.queue, 80),
    account: cleanShortStr(r.account, 80),
    qos: cleanShortStr(r.qos, 80),
    cores,
    memory: cleanShortStr(r.memory, 32),
    walltime: cleanShortStr(r.walltime, 32),
    accelerator: cleanShortStr(r.accelerator, 64),
    singleHost: typeof r.singleHost === 'boolean' ? r.singleHost : true,
    donauAutoAssign: typeof r.donauAutoAssign === 'boolean' ? r.donauAutoAssign : true,
    envInit: cleanMultiLineStr(r.envInit, 1200),
    workDir: cleanShortStr(r.workDir, 240),
    extraDirectives: cleanMultiLineStr(r.extraDirectives, 1200),
    probed,
    updatedAt: Number(r.updatedAt) > 0 ? Number(r.updatedAt) : undefined,
  };
}

/** 是否有任何用户自定义的非默认任务参数。 */
export function hasCustomClusterJobSettings(config?: ClusterJobConfig | null): boolean {
  if (!config) return false;
  return Boolean(
    (config.scheduler && config.scheduler !== 'auto') ||
    config.queue ||
    config.account ||
    config.qos ||
    config.cores ||
    config.memory ||
    config.walltime ||
    config.accelerator ||
    config.envInit ||
    config.workDir ||
    config.extraDirectives,
  );
}

/** 将内存字符串归一化为 MB 数值（用于 LSF rusage[mem=...]）。 */
export function parseMemoryToMb(mem?: string): number | null {
  if (!mem) return null;
  const m = mem.trim().match(/^(\d+(?:\.\d+)?)\s*([TGMK]?)B?$/i);
  if (!m) return null;
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) return null;
  const unit = (m[2] || 'M').toUpperCase();
  if (unit === 'T') return Math.round(val * 1024 * 1024);
  if (unit === 'G') return Math.round(val * 1024);
  if (unit === 'K') return Math.max(1, Math.round(val / 1024));
  return Math.round(val);
}

/** 根据集群配置和生效调度器生成标准作业脚本头（用于 UI 实时预览与流程脚本注入）。 */
export function buildClusterJobDirectives(
  config: ClusterJobConfig,
  effectiveScheduler: ResolvedSchedulerKind,
): string[] {
  const lines: string[] = [];
  if (effectiveScheduler === 'lsf') {
    if (config.queue) lines.push(`#BSUB -q ${config.queue}`);
    if (config.account) lines.push(`#BSUB -P ${config.account}`);
    if (config.cores) lines.push(`#BSUB -n ${config.cores}`);
    const rParts: string[] = [];
    if (config.singleHost !== false && (config.cores || 0) >= 1) rParts.push('span[hosts=1]');
    const memMb = parseMemoryToMb(config.memory);
    if (memMb) rParts.push(`rusage[mem=${memMb}]`);
    if (rParts.length > 0) lines.push(`#BSUB -R "${rParts.join(' ')}"`);
    if (config.walltime) {
      // LSF -W 接受 HH:MM
      const wt = config.walltime.replace(/^(\d+:\d+):\d+$/, '$1');
      lines.push(`#BSUB -W ${wt}`);
    }
    if (config.accelerator) lines.push(`#BSUB -gpu "${config.accelerator}"`);
  } else if (effectiveScheduler === 'slurm') {
    if (config.queue) lines.push(`#SBATCH --partition=${config.queue}`);
    if (config.account) lines.push(`#SBATCH --account=${config.account}`);
    if (config.qos) lines.push(`#SBATCH --qos=${config.qos}`);
    if (config.cores) lines.push(`#SBATCH --cpus-per-task=${config.cores}`);
    if (config.memory) lines.push(`#SBATCH --mem=${config.memory}`);
    if (config.walltime) lines.push(`#SBATCH --time=${config.walltime}`);
    if (config.accelerator) {
      const gres = config.accelerator.startsWith('--') ? config.accelerator : `--gres=${config.accelerator}`;
      lines.push(`#SBATCH ${gres}`);
    }
  } else if (effectiveScheduler === 'pbs') {
    if (config.queue) lines.push(`#PBS -q ${config.queue}`);
    if (config.account) lines.push(`#PBS -A ${config.account}`);
    const resParts: string[] = [];
    if (config.cores) resParts.push(`nodes=1:ppn=${config.cores}`);
    if (config.memory) resParts.push(`mem=${config.memory.toLowerCase()}`);
    if (config.walltime) resParts.push(`walltime=${config.walltime}`);
    if (resParts.length > 0) lines.push(`#PBS -l ${resParts.join(',')}`);
    if (config.accelerator) lines.push(`#PBS -l ${config.accelerator}`);
  } else if (effectiveScheduler === 'donau') {
    if (config.queue) {
      lines.push(`#DSUB -q ${config.queue}`);
      if (config.donauAutoAssign !== false) lines.push('#DSUB -aa');
    }
    if (config.account) lines.push(`#DSUB -A ${config.account}`);
    const resTokens: string[] = [];
    if (config.cores) resTokens.push(`cpu=${config.cores}`);
    if (config.memory) resTokens.push(`memory=${config.memory}`);
    if (config.accelerator) resTokens.push(config.accelerator);
    if (resTokens.length > 0) lines.push(`#DSUB -R '${resTokens.join(';')}'`);
  }

  if (config.extraDirectives && effectiveScheduler !== 'none' && effectiveScheduler !== 'unknown') {
    for (const rawLine of config.extraDirectives.split('\n')) {
      const line = rawLine.trim();
      if (line) lines.push(line);
    }
  }
  return lines;
}

export function renderClusterJobHeaderPreview(
  config: ClusterJobConfig,
  effectiveScheduler?: ResolvedSchedulerKind,
  locale: 'zh-CN' | 'en-US' = 'zh-CN',
): string {
  const english = locale === 'en-US';
  const sched: ResolvedSchedulerKind =
    config.scheduler !== 'auto'
      ? config.scheduler
      : (effectiveScheduler || config.probed?.scheduler || 'slurm');

  if (sched === 'none') {
    const out = ['#!/usr/bin/env bash'];
    if (config.cores) out.push(`export OMP_NUM_THREADS=${config.cores}  # ${english ? 'Default thread limit' : '默认并发线程'}`);
    if (config.workDir) out.push(`cd "${config.workDir}"`);
    if (config.envInit) out.push(config.envInit);
    out.push(english ? '# Run long jobs in the background: nohup bash job.sh > job.log 2>&1 &' : '# 长任务后台执行：nohup bash job.sh > job.log 2>&1 &');
    return out.join('\n');
  }

  const directives = buildClusterJobDirectives(config, sched);
  const out = ['#!/usr/bin/env bash'];
  if (directives.length > 0) {
    out.push(...directives);
  } else {
    out.push(english ? `# Submission options will be set automatically for ${sched.toUpperCase()}` : `# 将按 ${sched.toUpperCase()} 调度器自动适配提交参数`);
  }
  if (config.workDir) out.push(`cd "${config.workDir}"`);
  if (config.envInit) out.push('', config.envInit);
  return out.join('\n');
}

export function formatClusterJobConfigSummary(
  config?: ClusterJobConfig | null,
  effectiveScheduler?: ResolvedSchedulerKind,
  locale: 'zh-CN' | 'en-US' = 'zh-CN',
): string {
  const english = locale === 'en-US';
  const automatic = english ? 'Auto-detect' : '自动探测';
  if (!config) return automatic;
  const sched = config.scheduler !== 'auto'
    ? config.scheduler
    : (effectiveScheduler || config.probed?.scheduler || 'auto');
  const schedMap: Record<string, string> = {
    auto: automatic,
    lsf: 'LSF',
    slurm: 'Slurm',
    pbs: 'PBS',
    donau: english ? 'Donau' : '多瑙',
    none: english ? 'No scheduler' : '无调度器',
    unknown: automatic,
  };
  const parts: string[] = [schedMap[sched] || automatic];
  const queueLabel = sched === 'slurm' ? (english ? 'Partition' : '分区') : (english ? 'Queue' : '队列');
  if (config.queue) parts.push(`${queueLabel} ${config.queue}`);
  if (config.account) parts.push(`${english ? 'Account' : '账号'} ${config.account}`);
  if (config.cores) parts.push(english ? `${config.cores} ${config.cores === 1 ? 'core' : 'cores'}` : `${config.cores}核`);
  if (config.memory) parts.push(config.memory);
  if (config.accelerator) parts.push(config.accelerator);
  return parts.join(' · ');
}
