import { describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CLUSTER_JOB_PRESETS,
  buildClusterJobDirectives,
  formatClusterJobConfigSummary,
  parseMemoryToMb,
  renderClusterJobHeaderPreview,
  sanitizeClusterJobConfig,
  type ClusterJobConfig,
} from '../../shared/clusterJobConfig';
import { buildWorkflowStepScript, sanitizeRunConfig } from '../workflows/workflowRunService';
import type { Workflow } from '../workflows/workflowTypes';

const { state } = vi.hoisted(() => ({ state: { tmpRoot: '' } }));

vi.mock('../paths', () => ({
  appPath: (...segments: string[]) => path.join(process.cwd(), ...segments),
  dataPath: (...segments: string[]) => path.join(state.tmpRoot, ...segments),
}));

async function freshStore(): Promise<typeof import('./clusterJobConfigStore')> {
  state.tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'trace_lab-jobcfg-'));
  vi.resetModules();
  return import('./clusterJobConfigStore');
}

describe('shared/clusterJobConfig', () => {
  it('sanitizes fields, strips control characters and clamps invalid cores', () => {
    const clean = sanitizeClusterJobConfig({
      scheduler: 'slurm',
      queue: 'gpu\nrm -rf /',
      account: 'lab_bio',
      qos: 'high',
      cores: 99999,
      memory: '64G',
      walltime: '24:00:00',
      accelerator: 'gpu:a100:1',
      probed: {
        scheduler: 'slurm',
        queues: ['gpu', 'gpu', 'cpu'],
        accounts: ['lab_bio'],
        cpuCount: 64,
        hasGpu: true,
      },
    });
    expect(clean.scheduler).toBe('slurm');
    expect(clean.queue).toBe('gpu rm -rf /');
    expect(clean.cores).toBeUndefined();
    expect(clean.probed?.queues).toEqual(['gpu', 'cpu']);
    expect(clean.probed?.cpuCount).toBe(64);
    expect(clean.probed?.hasGpu).toBe(true);
  });

  it('parses memory units to MB accurately', () => {
    expect(parseMemoryToMb('32G')).toBe(32768);
    expect(parseMemoryToMb('16000M')).toBe(16000);
    expect(parseMemoryToMb('1T')).toBe(1048576);
    expect(parseMemoryToMb('invalid')).toBeNull();
  });

  it('builds tailored directives for LSF, Slurm, PBS, Donau and Direct Linux', () => {
    expect(buildClusterJobDirectives({
      scheduler: 'lsf',
      queue: 'normal',
      account: 'proj1',
      cores: 8,
      memory: '32G',
      walltime: '24:00:00',
      singleHost: true,
    }, 'lsf')).toEqual([
      '#BSUB -q normal',
      '#BSUB -P proj1',
      '#BSUB -n 8',
      '#BSUB -R "span[hosts=1] rusage[mem=32768]"',
      '#BSUB -W 24:00',
    ]);

    expect(buildClusterJobDirectives({
      scheduler: 'slurm',
      queue: 'gpu_v100',
      account: 'acct_a',
      qos: 'gpu_qos',
      cores: 16,
      memory: '64G',
      walltime: '12:00:00',
      accelerator: 'gpu:1',
      extraDirectives: '#SBATCH --exclusive',
    }, 'slurm')).toEqual([
      '#SBATCH --partition=gpu_v100',
      '#SBATCH --account=acct_a',
      '#SBATCH --qos=gpu_qos',
      '#SBATCH --cpus-per-task=16',
      '#SBATCH --mem=64G',
      '#SBATCH --time=12:00:00',
      '#SBATCH --gres=gpu:1',
      '#SBATCH --exclusive',
    ]);

    expect(buildClusterJobDirectives({
      scheduler: 'pbs',
      queue: 'batch',
      account: 'bio',
      cores: 8,
      memory: '32G',
      walltime: '24:00:00',
    }, 'pbs')).toEqual([
      '#PBS -q batch',
      '#PBS -A bio',
      '#PBS -l nodes=1:ppn=8,mem=32g,walltime=24:00:00',
    ]);

    expect(buildClusterJobDirectives({
      scheduler: 'donau',
      queue: 'arm',
      account: 'team1',
      cores: 16,
      accelerator: 'npu=1',
      donauAutoAssign: true,
    }, 'donau')).toEqual([
      '#DSUB -q arm',
      '#DSUB -aa',
      '#DSUB -A team1',
      "#DSUB -R 'cpu=16;npu=1'",
    ]);

    const directPreview = renderClusterJobHeaderPreview({
      scheduler: 'none',
      cores: 8,
      envInit: 'conda activate bio',
    }, 'none');
    expect(directPreview).toContain('OMP_NUM_THREADS=8');
    expect(directPreview).toContain('conda activate bio');
    expect(directPreview).toContain('nohup');
  });

  it('formats concise summary labels for UI badges', () => {
    expect(CLUSTER_JOB_PRESETS.length).toBeGreaterThanOrEqual(7);
    expect(formatClusterJobConfigSummary({
      scheduler: 'slurm',
      queue: 'gpu',
      cores: 8,
      memory: '64G',
      accelerator: 'gpu:1',
    })).toBe('Slurm · 分区 gpu · 8核 · 64G · gpu:1');
  });
});

describe('clusterJobConfigStore（按集群隔离持久化与队列探测）', () => {
  it('isolates saved configs per cluster account and preserves probed metadata on form save', async () => {
    const store = await freshStore();
    await store.saveClusterJobConfig('alice@slurm.edu:22', {
      scheduler: 'slurm',
      queue: 'gpu',
      account: 'lab_a',
      cores: 16,
    });
    await store.patchClusterJobConfig('alice@slurm.edu:22', {
      probed: { scheduler: 'slurm', queues: ['cpu', 'gpu'], accounts: ['lab_a'], cpuCount: 64, hasGpu: true },
    });
    await store.saveClusterJobConfig('alice@lsf.edu:22', {
      scheduler: 'lsf',
      queue: 'normal',
      cores: 8,
      singleHost: true,
    });

    // 表单重新保存未携带 probed 时，必须保留已探测的队列与账号画像
    const updated = await store.saveClusterJobConfig('alice@slurm.edu:22', {
      scheduler: 'slurm',
      queue: 'cpu',
      account: 'lab_a',
      cores: 32,
    });
    expect(updated.queue).toBe('cpu');
    expect(updated.cores).toBe(32);
    expect(updated.probed?.queues).toEqual(['cpu', 'gpu']);

    const other = await store.loadClusterJobConfig('alice@lsf.edu:22');
    expect(other?.scheduler).toBe('lsf');
    expect(other?.queue).toBe('normal');
  });

  it('parses probed queues, accounts, CPU count and GPU flag across schedulers', async () => {
    const store = await freshStore();
    const slurmProbed = store.parseCapabilitiesProbeOutput(
      'CPU:128\nGPU:YES\nQUEUE:compute*\nQUEUE:gpu_a100\nQUEUE:PARTITION\nACCT:lab_wheat\nACCT:lab_wheat\n',
      'slurm',
      { hasModule: true, installers: ['mamba'] },
    );
    expect(slurmProbed).toMatchObject({
      scheduler: 'slurm',
      cpuCount: 128,
      hasGpu: true,
      queues: ['compute', 'gpu_a100'],
      accounts: ['lab_wheat'],
      hasModule: true,
      installers: ['mamba'],
    });

    const fallback = await store.probeClusterCapabilities(
      async () => { throw new Error('ssh timeout'); },
      'lsf',
      { hasModule: false, installers: ['conda'] },
    );
    expect(fallback.scheduler).toBe('lsf');
    expect(fallback.hasModule).toBe(false);
    expect(fallback.installers).toEqual(['conda']);
  });
});

describe('schedulerProfile + workflowRunService 集成集群任务配置', () => {
  it('injects user job defaults, envInit and probed queues into AI system prompt', async () => {
    state.tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'trace_lab-prompt-'));
    vi.resetModules();
    const { buildSchedulerPromptSection } = await import('./schedulerProfile');

    const jobConfig: ClusterJobConfig = {
      scheduler: 'slurm',
      queue: 'bio_cpu',
      account: 'wheat_grp',
      qos: 'normal',
      cores: 16,
      memory: '64G',
      envInit: 'module load bwa samtools',
      probed: {
        scheduler: 'slurm',
        queues: ['bio_cpu', 'bio_gpu'],
        accounts: ['wheat_grp'],
        cpuCount: 96,
      },
    };

    const zh = buildSchedulerPromptSection('slurm', 'zh-CN', { hasModule: true, jobConfig });
    expect(zh).toContain('当前集群专属任务配置');
    expect(zh).toContain('#SBATCH --partition=bio_cpu');
    expect(zh).toContain('#SBATCH --account=wheat_grp');
    expect(zh).toContain('#SBATCH --qos=normal');
    expect(zh).toContain('module load bwa samtools');
    expect(zh).toContain('bio_cpu、bio_gpu');

    const en = buildSchedulerPromptSection('slurm', 'en-US', { hasModule: true, jobConfig });
    expect(en).toContain('CLUSTER JOB DEFAULTS');
    expect(en).toContain('PROBED CLUSTER PROFILE');
    expect(en).toContain('bio_cpu, bio_gpu');
  });

  it('merges missing cluster directives & envInit into formal workflow scripts without duplicating step flags', () => {
    const workflow: Workflow = {
      id: 'wf-test',
      name: 'RNA-seq Demo',
      description: 'demo',
      createdAt: 1,
      updatedAt: 1,
      steps: [
        {
          title: 'Align',
          command: [
            '#BSUB -J align',
            '#BSUB -n {{THREADS}}',
            '#BSUB -q {{QUEUE}}',
            'hisat2 -p {{THREADS}} -x ref -U reads.fq > out.sam',
          ].join('\n'),
        },
      ],
    };

    const clusterJobConfig: ClusterJobConfig = {
      scheduler: 'slurm',
      queue: 'bio_part',
      account: 'lab01',
      qos: 'high',
      cores: 12,
      memory: '48G',
      accelerator: 'gpu:1',
      envInit: 'source ~/miniconda3/etc/profile.d/conda.sh\nconda activate rnaseq',
      extraDirectives: '#SBATCH --exclusive',
    };

    const script = buildWorkflowStepScript(
      workflow,
      sanitizeRunConfig({}),
      1,
      '/home/u/trace_lab_flows/demo/03_workspace/runs/run-1',
      'slurm',
      clusterJobConfig,
    );

    expect(script).toContain('#SBATCH --partition=bio_part');
    expect(script).toContain('#SBATCH --ntasks=12');
    expect(script).toContain('#SBATCH --account=lab01');
    expect(script).toContain('#SBATCH --qos=high');
    expect(script).toContain('#SBATCH --mem=48G');
    expect(script).toContain('#SBATCH --gres=gpu:1');
    expect(script).toContain('#SBATCH --exclusive');
    // 已有 --ntasks=12，不应再重复插入 --cpus-per-task=12
    expect(script).not.toContain('--cpus-per-task=12');
    expect(script).toContain('conda activate rnaseq');
    expect(script).toContain('hisat2 -p 12');
  });
});
