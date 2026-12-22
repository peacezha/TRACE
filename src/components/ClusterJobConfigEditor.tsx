import React, { useState } from 'react';
import { useWorkflowLocale } from '../i18n';
import { ChevronDown, ChevronRight, Code2, Cpu, Sparkles, RotateCcw } from 'lucide-react';
import {
  CLUSTER_JOB_PRESETS,
  SCHEDULER_CHOICE_LABELS,
  createDefaultClusterJobConfig,
  renderClusterJobHeaderPreview,
  type ClusterJobConfig,
  type ClusterJobPreset,
  type ClusterSchedulerChoice,
  type ResolvedSchedulerKind,
} from '../../shared/clusterJobConfig';

interface ClusterJobConfigEditorProps {
  value: ClusterJobConfig;
  onChange: (next: ClusterJobConfig) => void;
  /** 当前已连接会话探测到的实际调度器（当 value.scheduler === 'auto' 时用于动态适配界面字段） */
  effectiveScheduler?: ResolvedSchedulerKind;
  /** 登录弹窗里的紧凑布局模式 */
  compact?: boolean;
}

const SCHEDULER_CHOICES: ClusterSchedulerChoice[] = ['auto', 'lsf', 'slurm', 'pbs', 'donau', 'none'];

export default function ClusterJobConfigEditor({
  value,
  onChange,
  effectiveScheduler,
  compact = false,
}: ClusterJobConfigEditorProps) {
  const locale = useWorkflowLocale();
  const [showAdvanced, setShowAdvanced] = useState(
    Boolean(value.envInit || value.workDir || value.extraDirectives),
  );
  const [showPreview, setShowPreview] = useState(!compact);

  const activeSched: ClusterSchedulerChoice | ResolvedSchedulerKind =
    value.scheduler !== 'auto'
      ? value.scheduler
      : (effectiveScheduler && effectiveScheduler !== 'unknown'
          ? effectiveScheduler
          : (value.probed?.scheduler && value.probed.scheduler !== 'unknown'
              ? value.probed.scheduler
              : 'auto'));

  const isDirectHost = activeSched === 'none';
  const isSlurm = activeSched === 'slurm';
  const isLsf = activeSched === 'lsf';
  const isDonau = activeSched === 'donau';
  const isPbs = activeSched === 'pbs';

  const currentPreset = CLUSTER_JOB_PRESETS.find(p => p.id === value.presetId)
    || CLUSTER_JOB_PRESETS.find(p => p.scheduler === value.scheduler);

  const update = (patch: Partial<ClusterJobConfig>) => {
    onChange({ ...value, ...patch });
  };

  const applyPreset = (preset: ClusterJobPreset) => {
    const next: ClusterJobConfig = {
      ...value,
      scheduler: preset.scheduler,
      presetId: preset.id,
      cores: preset.defaults.cores,
      memory: preset.defaults.memory,
      walltime: preset.defaults.walltime,
      accelerator: preset.defaults.accelerator,
      singleHost: preset.defaults.singleHost ?? true,
      donauAutoAssign: preset.defaults.donauAutoAssign ?? true,
      qos: preset.scheduler === 'slurm' || preset.scheduler === 'auto' ? value.qos : undefined,
    };
    if (preset.scheduler === 'none') {
      next.queue = undefined;
      next.account = undefined;
      next.qos = undefined;
      next.memory = undefined;
      next.walltime = undefined;
      next.accelerator = undefined;
    }
    onChange(next);
  };

  const handleReset = () => {
    onChange({
      ...createDefaultClusterJobConfig(),
      probed: value.probed,
    });
  };

  const inputCls =
    'w-full bg-scholar-950 border border-scholar-600 rounded px-2.5 py-1.5 text-xs text-scholar-100 placeholder:text-scholar-500 focus:outline-none focus:ring-2 focus:ring-accent/50 focus:border-accent';
  const labelCls = 'block text-[11px] font-medium text-scholar-300 mb-1';

  const queueLabel = isSlurm
    ? '默认分区 (Partition)'
    : isLsf || isPbs || isDonau
      ? '默认队列 (Queue)'
      : '默认队列 / 分区';
  const queuePlaceholder = isSlurm
    ? '如 compute、cpu、gpu'
    : isLsf
      ? '如 normal、bio、fat'
      : isDonau
        ? '如 arm、x86、npu'
        : isPbs
          ? '如 batch、workq'
          : '留空则按集群探测结果自动选择';

  const accountLabel = isSlurm
    ? '计费账号 (--account)'
    : isLsf
      ? '项目组 (-P)'
      : '计费账号 (-A)';

  const accelPlaceholder = isSlurm
    ? '如 gpu:1 或 gpu:a100:1'
    : isDonau
      ? '如 npu=1 或 gpu=1'
      : isLsf
        ? '如 num=1:mode=exclusive_process'
        : isPbs
          ? '如 ngpus=1'
          : '如 gpu:1（无加速卡可留空）';

  const walltimePlaceholder = isLsf ? '如 24:00 (HH:MM)' : '如 24:00:00';

  const probed = value.probed;
  const previewText = renderClusterJobHeaderPreview(
    value,
    effectiveScheduler && effectiveScheduler !== 'unknown' ? effectiveScheduler : probed?.scheduler,
    locale,
  );

  return (
    <div className={compact ? 'space-y-3' : 'space-y-4'}>
      {/* 1. 一键集群类型预设 */}
      <div>
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <span className="text-[11px] font-medium text-scholar-300 flex items-center gap-1">
            <Sparkles className="w-3 h-3 text-accent" /> 集群场景优化预设
          </span>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1 text-[11px] text-scholar-400 hover:text-scholar-100 transition-colors"
            title="恢复为智能自动适配"
          >
            <RotateCcw className="w-3 h-3" /> 重置默认
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {CLUSTER_JOB_PRESETS.map(preset => {
            const active = value.presetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyPreset(preset)}
                className={`px-2 py-1 rounded text-[11px] border transition-colors ${
                  active
                    ? 'border-accent bg-accent/15 text-accent font-medium'
                    : 'border-scholar-700 bg-scholar-950/70 text-scholar-300 hover:border-scholar-500 hover:text-scholar-100'
                }`}
                title={preset.description}
              >
                {preset.shortLabel}
              </button>
            );
          })}
        </div>
        {currentPreset && (
          <p className="mt-1.5 text-[11px] leading-4 text-scholar-400">{currentPreset.description}</p>
        )}
      </div>

      {/* 2. 已探测集群真实能力与快捷选择队列/账号 */}
      {probed && (probed.queues?.length || probed.accounts?.length || probed.cpuCount || probed.hasGpu !== undefined) && (
        <div className="rounded-md border border-accent/25 bg-accent/5 p-2.5 space-y-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-scholar-300">
            <span className="inline-flex items-center gap-1 font-medium text-accent">
              <Cpu className="w-3.5 h-3.5" /> 集群实时探测画像
            </span>
            {probed.cpuCount ? <span>登录节点 {probed.cpuCount} 核</span> : null}
            {probed.hasGpu ? <span className="text-emerald-500">检测到 GPU/NPU</span> : null}
            {probed.hasModule !== undefined && (
              <span>{probed.hasModule ? '支持 module load' : '无 module（走直装）'}</span>
            )}
            {probed.installers?.length ? <span>包管理：{probed.installers.join('/')}</span> : null}
          </div>
          {probed.queues && probed.queues.length > 0 && !isDirectHost && (
            <div>
              <span className="block text-[10px] text-scholar-400 mb-1">
                {locale === 'en-US' ? (isSlurm ? 'Select an available partition:' : 'Select an available queue:') : `点击快速填入可用${isSlurm ? '分区' : '队列'}：`}
              </span>
              <div className="flex flex-wrap gap-1">
                {probed.queues.slice(0, 16).map(q => {
                  const selected = value.queue === q;
                  return (
                    <button
                      key={q} data-user-content="true"
                      type="button"
                      onClick={() => update({ queue: selected ? undefined : q })}
                      className={`px-1.5 py-0.5 rounded font-mono text-[10px] border transition-colors ${
                        selected
                          ? 'border-accent bg-accent text-[var(--lab-on-primary,#fff)]'
                          : 'border-scholar-700 bg-scholar-900 text-scholar-200 hover:border-accent/60'
                      }`}
                    >
                      {q}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {probed.accounts && probed.accounts.length > 0 && !isDirectHost && (
            <div>
              <span className="block text-[10px] text-scholar-400 mb-1">点击快速填入计费账号：</span>
              <div className="flex flex-wrap gap-1">
                {probed.accounts.slice(0, 10).map(acct => {
                  const selected = value.account === acct;
                  return (
                    <button
                      key={acct} data-user-content="true"
                      type="button"
                      onClick={() => update({ account: selected ? undefined : acct })}
                      className={`px-1.5 py-0.5 rounded font-mono text-[10px] border transition-colors ${
                        selected
                          ? 'border-accent bg-accent text-[var(--lab-on-primary,#fff)]'
                          : 'border-scholar-700 bg-scholar-900 text-scholar-200 hover:border-accent/60'
                      }`}
                    >
                      {acct}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. 调度器选择 */}
      <div>
        <label className={labelCls}>作业调度系统</label>
        <select
          aria-label="集群任务调度系统"
          value={value.scheduler}
          onChange={e => update({
            scheduler: e.target.value as ClusterSchedulerChoice,
            presetId: undefined,
          })}
          className={inputCls}
        >
          {SCHEDULER_CHOICES.map(choice => (
            <option key={choice} value={choice}>{SCHEDULER_CHOICE_LABELS[choice]}</option>
          ))}
        </select>
      </div>

      {/* 4. 按调度器自适应的核心任务参数 */}
      {isDirectHost ? (
        <div className="space-y-2">
          <div>
            <label className={labelCls}>默认并发线程数（OMP / 生信工具线程上限）</label>
            <input
              type="number"
              min={1}
              max={2048}
              value={value.cores ?? ''}
              onChange={e => update({ cores: e.target.value ? Number(e.target.value) : undefined })}
              placeholder="如 8"
              className={inputCls}
            />
          </div>
          <p className="text-[11px] text-scholar-400">
            无调度器服务器将使用 <code className="font-mono">nohup ... &amp;</code> 后台运行长任务，并按上述线程数约束并发。
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className={labelCls}>{queueLabel}</label>
              <input
                type="text"
                value={value.queue ?? ''}
                onChange={e => update({ queue: e.target.value || undefined })}
                placeholder={queuePlaceholder}
                className={inputCls}
                spellCheck={false}
              />
            </div>
            <div>
              <label className={labelCls}>{accountLabel}</label>
              <input
                type="text"
                value={value.account ?? ''}
                onChange={e => update({ account: e.target.value || undefined })}
                placeholder="选填，部分超算必填"
                className={inputCls}
                spellCheck={false}
              />
            </div>
          </div>

          <div className={`grid gap-2.5 ${isDonau ? 'grid-cols-2' : 'grid-cols-3'}`}>
            <div>
              <label className={labelCls}>默认核数</label>
              <input
                type="number"
                min={1}
                max={2048}
                value={value.cores ?? ''}
                onChange={e => update({ cores: e.target.value ? Number(e.target.value) : undefined })}
                placeholder="如 8 / 16"
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>默认内存</label>
              <input
                type="text"
                value={value.memory ?? ''}
                onChange={e => update({ memory: e.target.value || undefined })}
                placeholder="如 32G / 64G"
                className={inputCls}
                spellCheck={false}
              />
            </div>
            {!isDonau && (
              <div>
                <label className={labelCls}>默认限时</label>
                <input
                  type="text"
                  value={value.walltime ?? ''}
                  onChange={e => update({ walltime: e.target.value || undefined })}
                  placeholder={walltimePlaceholder}
                  className={inputCls}
                  spellCheck={false}
                />
              </div>
            )}
          </div>

          <div className={`grid gap-2.5 ${isSlurm || activeSched === 'auto' ? 'grid-cols-2' : 'grid-cols-1'}`}>
            {(isSlurm || activeSched === 'auto') && (
              <div>
                <label className={labelCls}>Slurm QOS (--qos)</label>
                <input
                  type="text"
                  value={value.qos ?? ''}
                  onChange={e => update({ qos: e.target.value || undefined })}
                  placeholder="选填，如 normal / high"
                  className={inputCls}
                  spellCheck={false}
                />
              </div>
            )}
            <div>
              <label className={labelCls}>加速卡资源 (GPU / NPU)</label>
              <input
                type="text"
                value={value.accelerator ?? ''}
                onChange={e => update({ accelerator: e.target.value || undefined })}
                placeholder={accelPlaceholder}
                className={inputCls}
                spellCheck={false}
              />
            </div>
          </div>

          {/* 调度器专属防踩坑优化开关 */}
          {isLsf && (
            <label className="flex items-center gap-2 text-xs text-scholar-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={value.singleHost !== false}
                onChange={e => update({ singleHost: e.target.checked })}
                className="w-3.5 h-3.5 rounded border-scholar-600 bg-scholar-950 accent-accent"
              />
              <span>单节点约束 <code className="font-mono text-[11px]">span[hosts=1]</code>（防多线程跨节点降速）</span>
            </label>
          )}
          {isDonau && (
            <label className="flex items-center gap-2 text-xs text-scholar-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={value.donauAutoAssign !== false}
                onChange={e => update({ donauAutoAssign: e.target.checked })}
                className="w-3.5 h-3.5 rounded border-scholar-600 bg-scholar-950 accent-accent"
              />
              <span>指定队列时自动附加 <code className="font-mono text-[11px]">-aa</code>（多瑙必需，防作业挂起）</span>
            </label>
          )}
        </div>
      )}

      {/* 5. 高级环境与额外指令（折叠） */}
      <div className="border-t border-scholar-700/70 pt-2">
        <button
          type="button"
          onClick={() => setShowAdvanced(prev => !prev)}
          className="flex items-center gap-1 text-[11px] font-medium text-scholar-300 hover:text-scholar-100 transition-colors"
        >
          {showAdvanced ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          <span>高级设置（环境初始化 / 工作目录 / 自定义指令）</span>
        </button>

        {showAdvanced && (
          <div className="mt-2.5 space-y-2.5">
            <div>
              <label className={labelCls}>作业环境初始化命令（每行一条，自动注入作业脚本开头）</label>
              <textarea
                rows={2}
                value={value.envInit ?? ''}
                onChange={e => update({ envInit: e.target.value || undefined })}
                placeholder={'如:\nmodule load bwa samtools\nsource ~/miniconda3/etc/profile.d/conda.sh && conda activate bio'}
                className={`${inputCls} font-mono text-[11px] leading-4 resize-y`}
                spellCheck={false}
              />
            </div>
            <div>
              <label className={labelCls}>默认项目工作目录（选填）</label>
              <input
                type="text"
                value={value.workDir ?? ''}
                onChange={e => update({ workDir: e.target.value || undefined })}
                placeholder="如 /scratch/username/workspace"
                className={`${inputCls} font-mono`}
                spellCheck={false}
              />
            </div>
            {!isDirectHost && (
              <div>
                <label className={labelCls}>额外自定义调度指令（每行一条）</label>
                <textarea
                  rows={2}
                  value={value.extraDirectives ?? ''}
                  onChange={e => update({ extraDirectives: e.target.value || undefined })}
                  placeholder={isSlurm ? '如 #SBATCH --exclusive' : isLsf ? '如 #BSUB -R "select[avx512]"' : '如 #PBS -V'}
                  className={`${inputCls} font-mono text-[11px] leading-4 resize-y`}
                  spellCheck={false}
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* 6. 实时作业脚本头预览 */}
      <div className="border-t border-scholar-700/70 pt-2">
        <button
          type="button"
          onClick={() => setShowPreview(prev => !prev)}
          className="flex items-center gap-1 text-[11px] font-medium text-scholar-300 hover:text-scholar-100 transition-colors"
        >
          <Code2 className="w-3.5 h-3.5 text-accent" />
          <span>{showPreview ? '收起作业脚本头预览' : '预览生成的作业脚本头'}</span>
        </button>
        {showPreview && (
          <pre className="mt-2 max-h-40 overflow-auto rounded bg-scholar-950 border border-scholar-700/80 p-2 font-mono text-[11px] leading-4 text-scholar-200 whitespace-pre-wrap break-all">
            {previewText}
          </pre>
        )}
      </div>
    </div>
  );
}
