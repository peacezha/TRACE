import { useWorkflowLocale } from '../i18n';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { Activity, ChevronRight, Loader2, Play, Radar, RefreshCw, Server, X } from 'lucide-react';

interface JobEntry {
  jobId: string;
  name: string;
  status: 'RUN' | 'PEND' | 'DONE' | 'EXIT' | 'UNKNOWN';
  queue?: string;
  runtime?: string;
}

export interface MonitoredJobBinding {
  jobId: string;
  sessionId: string;
  host?: string;
  username?: string;
  conversationId?: string;
  conversationKey?: string;
  engine: 'legacy' | 'dsh' | 'workflow';
  submittedAt: number;
  resumeCount: number;
  workflowId?: string;
  runId?: string;
  runDir?: string;
  state: 'watching' | 'resuming' | 'resumed' | 'error';
  detail?: string;
}

type SchedulerType = 'lsf' | 'slurm' | 'pbs' | 'donau' | 'none' | 'unknown';

interface ClusterJobStatusBarProps {
  sessionId?: string | null;
  targetLabel?: string;
  socket?: Socket | null;
  activeConversationId?: string | null;
  onOpenDetails: () => void;
  onOpenConversation?: (conversationId: string, sessionId?: string) => void;
  pollIntervalMs?: number;
}

const STATUS_STYLES: Record<JobEntry['status'], string> = {
  RUN: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-500',
  PEND: 'border-amber-500/25 bg-amber-500/10 text-amber-500',
  DONE: 'border-scholar-600 bg-scholar-800/70 text-scholar-300',
  EXIT: 'border-red-500/25 bg-red-500/10 text-red-500',
  UNKNOWN: 'border-scholar-600 bg-scholar-800/70 text-scholar-400',
};

const SCHEDULER_LABEL: Record<SchedulerType, string> = {
  lsf: 'LSF',
  slurm: 'Slurm',
  pbs: 'PBS',
  donau: 'Donau',
  none: '后台进程',
  unknown: '调度器未知',
};

function normalizeJobs(value: unknown): JobEntry[] {
  if (!Array.isArray(value)) return [];
  const validStatuses = new Set<JobEntry['status']>(['RUN', 'PEND', 'DONE', 'EXIT', 'UNKNOWN']);
  return value.flatMap(item => {
    if (!item || typeof item !== 'object') return [];
    const raw = item as Partial<JobEntry>;
    const jobId = String(raw.jobId || '').trim();
    if (!jobId) return [];
    const status = validStatuses.has(raw.status as JobEntry['status'])
      ? raw.status as JobEntry['status']
      : 'UNKNOWN';
    return [{
      jobId,
      name: String(raw.name || `Job ${jobId}`),
      status,
      queue: raw.queue ? String(raw.queue) : undefined,
      runtime: raw.runtime ? String(raw.runtime) : undefined,
    }];
  });
}

function normalizeBindings(value: unknown): MonitoredJobBinding[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is MonitoredJobBinding => Boolean(item && typeof item === 'object' && typeof (item as any).jobId === 'string'));
}

/** 主对话顶部的实时集群作业与自动续跑监控条（支持 TRACE Lab 全工作台模式）。 */
export default function ClusterJobStatusBar({
  sessionId,
  targetLabel,
  socket,
  activeConversationId,
  onOpenDetails,
  onOpenConversation,
  pollIntervalMs = 30_000,
}: ClusterJobStatusBarProps) {
  const english = useWorkflowLocale() === 'en-US';
  const [jobs, setJobs] = useState<JobEntry[]>([]);
  const [bindings, setBindings] = useState<MonitoredJobBinding[]>([]);
  const [scheduler, setScheduler] = useState<SchedulerType>('lsf');
  const [loading, setLoading] = useState(false);
  const [checkingNow, setCheckingNow] = useState(false);
  const [actionBusyJobId, setActionBusyJobId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    if (!sessionId) return;
    setLoading(true);
    setError('');
    try {
      const [summaryRes, bindingsRes] = await Promise.all([
        fetch('/api/jobs/summary', { headers: { 'X-SSH-Session-Id': sessionId } }),
        fetch('/api/jobs/bindings', { headers: { 'X-SSH-Session-Id': sessionId } }).catch(() => null),
      ]);
      const body = await summaryRes.json().catch(() => ({}));
      if (!summaryRes.ok) throw new Error(body?.error || '获取集群任务失败');
      setJobs(normalizeJobs(body?.jobs));
      setScheduler(['slurm', 'pbs', 'donau', 'none', 'unknown'].includes(body?.scheduler) ? body.scheduler : 'lsf');
      if (bindingsRes && bindingsRes.ok) {
        const bBody = await bindingsRes.json().catch(() => ({}));
        setBindings(normalizeBindings(bBody?.bindings));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    if (!sessionId) {
      setJobs([]);
      setBindings([]);
      setError('');
      setLoading(false);
      return;
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), pollIntervalMs);
    return () => window.clearInterval(timer);
  }, [pollIntervalMs, refresh, sessionId]);

  // 实时监听作业绑定、作业完成与自动续跑事件，毫秒级刷新监控条
  useEffect(() => {
    if (!socket || !sessionId) return;
    const onBindingsUpdated = (payload: { sessionId?: string; bindings?: MonitoredJobBinding[]; allBindings?: MonitoredJobBinding[] }) => {
      if (payload?.sessionId === sessionId && Array.isArray(payload.bindings)) {
        setBindings(normalizeBindings(payload.bindings));
      } else if (Array.isArray(payload?.allBindings)) {
        setBindings(normalizeBindings(payload.allBindings).filter(b => b.sessionId === sessionId));
      }
    };
    const onJobOrResume = (payload: { sessionId?: string }) => {
      if (!payload?.sessionId || payload.sessionId === sessionId) {
        void refresh();
      }
    };
    socket.on('job:bindings-updated', onBindingsUpdated);
    socket.on('job:finished', onJobOrResume);
    socket.on('ai:resumed', onJobOrResume);
    return () => {
      socket.off('job:bindings-updated', onBindingsUpdated);
      socket.off('job:finished', onJobOrResume);
      socket.off('ai:resumed', onJobOrResume);
    };
  }, [socket, sessionId, refresh]);

  const handleCheckNow = async () => {
    if (!sessionId || checkingNow) return;
    setCheckingNow(true);
    try {
      await fetch('/api/jobs/check-now', {
        method: 'POST',
        headers: { 'X-SSH-Session-Id': sessionId },
      });
      await refresh();
    } finally {
      setCheckingNow(false);
    }
  };

  const handleResumeNow = async (jobId: string) => {
    if (!sessionId) return;
    setActionBusyJobId(jobId);
    try {
      await fetch(`/api/jobs/bindings/${encodeURIComponent(jobId)}/resume`, {
        method: 'POST',
        headers: { 'X-SSH-Session-Id': sessionId },
      });
      await refresh();
    } finally {
      setActionBusyJobId(null);
    }
  };

  const handleCancelBinding = async (jobId: string) => {
    if (!sessionId) return;
    setActionBusyJobId(jobId);
    try {
      await fetch(`/api/jobs/bindings/${encodeURIComponent(jobId)}`, {
        method: 'DELETE',
        headers: { 'X-SSH-Session-Id': sessionId },
      });
      setBindings(prev => prev.filter(b => b.jobId !== jobId));
    } finally {
      setActionBusyJobId(null);
    }
  };

  const activeJobs = useMemo(
    () => jobs.filter(job => job.status === 'RUN' || job.status === 'PEND'),
    [jobs],
  );
  const running = activeJobs.filter(job => job.status === 'RUN').length;
  const pending = activeJobs.filter(job => job.status === 'PEND').length;

  const activeBindings = useMemo(
    () => bindings.filter(b => b.state === 'watching' || b.state === 'resuming' || b.state === 'error'),
    [bindings],
  );
  const boundJobIdSet = useMemo(() => new Set(activeBindings.map(b => b.jobId)), [activeBindings]);

  if (!sessionId) {
    return (
      <div data-cluster-job-status className="flex min-h-10 shrink-0 items-center gap-3 border-b border-scholar-700 bg-scholar-950/35 px-4 py-1.5">
        <span className="flex items-center gap-2 text-xs font-medium text-scholar-300">
          <Server className="h-3.5 w-3.5 text-scholar-500" /> 集群任务
        </span>
        <span className="text-[11px] text-scholar-500">未连接计算资源</span>
        <button type="button" onClick={onOpenDetails} className="ml-auto flex items-center gap-1 text-[11px] text-accent hover:underline">
          配置计算资源 <ChevronRight className="h-3 w-3" />
        </button>
      </div>
    );
  }

  return (
    <div data-cluster-job-status className="flex flex-col border-b border-scholar-700 bg-scholar-950/40">
      <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-2 px-4 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <Activity className="h-3.5 w-3.5 shrink-0 text-accent" />
          <span className="shrink-0 text-xs font-medium text-scholar-200">集群监控</span>
          <span className="max-w-44 truncate text-[10px] text-scholar-400" title={targetLabel}>
            {targetLabel || '当前集群'} · {SCHEDULER_LABEL[scheduler]}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5" aria-label={`运行 ${running}，排队 ${pending}`}>
          <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-500">{english ? 'Running' : '运行'} {running}</span>
          <span className="rounded-full border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-500">排队 {pending}</span>
          {activeBindings.length > 0 && (
            <span
              data-testid="auto-continue-monitor-badge"
              className="inline-flex items-center gap-1 rounded-full border border-accent/35 bg-accent/12 px-2 py-0.5 text-[10px] font-medium text-accent"
              title="作业结束后将自动验证输出并续跑原对话"
            >
              <Radar className="h-3 w-3" />
              自动续跑监控 {activeBindings.length}
            </span>
          )}
        </div>

        <div className="hidden min-w-0 flex-1 items-center gap-1.5 lg:flex">
          {error ? (
            <span className="truncate text-[10px] text-red-500" title={error}>刷新失败：{error}</span>
          ) : activeJobs.length === 0 && activeBindings.length === 0 ? (
            <span className="text-[10px] text-scholar-500">当前没有运行或排队任务</span>
          ) : (
            activeJobs.slice(0, 3).map(job => (
              <span
                key={`${job.jobId}-${job.status}`}
                className={`flex min-w-0 max-w-48 items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] ${STATUS_STYLES[job.status]}`}
                title={`${job.name} · ${job.jobId}${job.queue ? ` · ${job.queue}` : ''}${boundJobIdSet.has(job.jobId) ? (english ? ' · Resume automatically when finished' : ' · 完成后自动续跑') : ''}`}
              >
                <span className="font-medium">{job.status}</span>
                <span data-user-content="true" className="truncate text-scholar-300">{job.name}</span>
                <span className="text-scholar-500">#{job.jobId}</span>
                {boundJobIdSet.has(job.jobId) && <Radar className="h-2.5 w-2.5 shrink-0 text-accent" />}
              </span>
            ))
          )}
          {activeJobs.length > 3 && <span className="shrink-0 text-[10px] text-scholar-500">+{activeJobs.length - 3}</span>}
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1">
          {activeBindings.length > 0 && (
            <button
              type="button"
              onClick={() => void handleCheckNow()}
              disabled={checkingNow}
              className="inline-flex items-center gap-1 rounded-md border border-accent/30 bg-accent/10 px-2 py-0.5 text-[10px] font-medium text-accent hover:bg-accent/20 disabled:opacity-50"
              title="立即触发一次后台作业完成检测"
            >
              {checkingNow ? <Loader2 className="h-3 w-3 animate-spin" /> : <Radar className="h-3 w-3" />}
              立即检测
            </button>
          )}
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={loading}
            className="btn-icon !h-7 !w-7"
            aria-label="刷新集群任务"
            title="刷新集群任务"
          >
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          </button>
          <button type="button" onClick={onOpenDetails} className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-accent hover:bg-scholar-800/70">
            详情 <ChevronRight className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* 活跃的自动续跑监控条：展示每个已绑定的作业、是否正在续跑，以及手动续跑/取消监控操作 */}
      {activeBindings.length > 0 && (
        <div
          data-testid="auto-continue-bindings-strip"
          className="flex flex-wrap items-center gap-1.5 border-t border-scholar-800/80 bg-scholar-900/45 px-4 py-1.5 text-[11px]"
        >
          {activeBindings.slice(0, 4).map(binding => {
            const isCurrentConv = Boolean(activeConversationId && binding.conversationId === activeConversationId);
            const busy = actionBusyJobId === binding.jobId;
            return (
              <div
                key={`${binding.sessionId}:${binding.jobId}`}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 ${
                  binding.state === 'resuming'
                    ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-300'
                    : binding.state === 'error'
                      ? 'border-red-500/40 bg-red-500/10 text-[var(--color-danger)]'
                      : 'border-accent/30 bg-accent/10 text-scholar-200'
                }`}
              >
                {binding.state === 'resuming' ? (
                  <Loader2 className="h-3 w-3 animate-spin text-emerald-400" />
                ) : (
                  <Radar className="h-3 w-3 text-accent" />
                )}
                <span className="font-mono text-[10px] font-semibold">#{binding.jobId}</span>
                <span className="text-[10px]">
                  {binding.state === 'resuming'
                    ? '正在自动续跑…'
                    : binding.state === 'error'
                      ? `续跑异常：${(binding.detail || '').slice(0, 40)}`
                      : isCurrentConv
                        ? '本对话 · 完成后自动续跑'
                        : '监控中 · 完成后自动续跑'}
                </span>
                {binding.conversationId && !isCurrentConv && onOpenConversation && (
                  <button
                    type="button"
                    onClick={() => onOpenConversation(binding.conversationId!, binding.sessionId)}
                    className="text-[10px] text-accent hover:underline"
                  >
                    定位对话
                  </button>
                )}
                {binding.engine !== 'workflow' && binding.state !== 'resuming' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleResumeNow(binding.jobId)}
                    className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[10px] text-accent hover:bg-accent/15 disabled:opacity-50"
                    title="若作业已结束，手动立即触发 AI 验收并继续后续步骤"
                  >
                    <Play className="h-2.5 w-2.5" /> 立即续跑
                  </button>
                )}
                {binding.engine !== 'workflow' && binding.state !== 'resuming' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleCancelBinding(binding.jobId)}
                    className="rounded p-0.5 text-scholar-400 hover:bg-scholar-800 hover:text-scholar-100 disabled:opacity-50"
                    aria-label={`取消监控作业 ${binding.jobId}`}
                    title="取消该作业的自动续跑监控"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}
          {activeBindings.length > 4 && (
            <span className="text-[10px] text-scholar-400">+{activeBindings.length - 4} 个监控作业</span>
          )}
        </div>
      )}
    </div>
  );
}
