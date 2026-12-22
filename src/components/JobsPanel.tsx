import { useCallback, useEffect, useRef, useState } from 'react';
import {
  RefreshCw, Loader2, X, CheckCircle2, XCircle,
  ChevronDown, ChevronRight, Send, Settings, Radar, Play, Save, Sparkles,
} from 'lucide-react';
import { useWorkflowLocale } from '../i18n';
import {
  createDefaultClusterJobConfig,
  type ClusterJobConfig,
} from '../../shared/clusterJobConfig';
import {
  fetchClusterJobConfigApi,
  probeClusterJobConfigApi,
  saveClusterJobConfigApi,
  saveLocalClusterJobConfig,
} from '../services/clusterJobConfig';
import ClusterJobConfigEditor from './ClusterJobConfigEditor';

interface JobEntry {
  jobId: string;
  name: string;
  status: 'RUN' | 'PEND' | 'DONE' | 'EXIT' | 'UNKNOWN';
  queue: string;
}

interface JobEvent {
  jobId: string;
  name: string;
  status: 'DONE' | 'EXIT';
  queue: string;
  time: number;
  notified: boolean;
  notifyError?: string;
  /** 作业输出尾部摘要（服务端采集，可能缺失） */
  excerpt?: string;
}

interface ProcessEntry {
  pid: string;
  stat: string;
  etime: string;
  cpu: string;
  mem: string;
  command: string;
}

type SchedulerType = 'lsf' | 'slurm' | 'pbs' | 'donau' | 'none' | 'unknown';

const SCHEDULER_LABELS: Record<SchedulerType, string> = {
  lsf: 'LSF',
  slurm: 'Slurm',
  pbs: 'PBS',
  donau: 'Donau',
  none: '无调度器',
  unknown: '调度器未知',
};

/** 未识别或探测失败不得回退成 LSF；legacy 空值才保留旧默认。 */
function normalizeSchedulerType(value: unknown): SchedulerType {
  return value === 'slurm' || value === 'pbs' || value === 'donau' || value === 'none' || value === 'unknown' ? value : 'lsf';
}

interface NotifyConfig {
  enabled: boolean;
  channel: 'serverchan' | 'pushplus' | 'wecom' | 'feishu' | 'email';
  sendKey?: string;
  token?: string;
  webhook?: string;
  smtpHost?: string;
  smtpPort?: number;
  smtpUser?: string;
  smtpPass?: string;
  mailTo?: string;
}

interface JobsPanelProps {
  isOpen: boolean;
  onClose: () => void;
  /** 多集群标签页：作业查询路由到对应集群 */
  sessionId?: string | null;
  /** 嵌入 ClusterConsole 时外层已有“作业监控/终端”切换条，省略冗余关闭按钮 */
  embedded?: boolean;
}

const CHANNEL_LABELS: Record<string, string> = {
  serverchan: 'Server酱（微信推送）',
  pushplus: 'PushPlus（微信推送）',
  wecom: '企业微信群机器人',
  feishu: '飞书群机器人',
  email: '邮件（SMTP）',
};

async function api(path: string, options: RequestInit = {}, sessionId?: string | null) {
  const res = await fetch(path, {
    headers: {
      'Content-Type': 'application/json',
      ...(sessionId ? { 'X-SSH-Session-Id': sessionId } : {}),
    },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

/** 是否已有可用的通知渠道：总开关打开且当前所选渠道的必填项已填写 */
function notifyChannelReady(config: NotifyConfig): boolean {
  if (!config.enabled) return false;
  switch (config.channel) {
    case 'serverchan': return !!config.sendKey;
    case 'pushplus': return !!config.token;
    case 'wecom':
    case 'feishu': return !!config.webhook;
    case 'email': return !!(config.smtpHost && config.smtpUser && config.mailTo);
    default: return false;
  }
}

interface MonitoredBinding {
  jobId: string;
  sessionId: string;
  conversationId?: string;
  engine: 'legacy' | 'dsh' | 'workflow';
  submittedAt: number;
  resumeCount: number;
  state: 'watching' | 'resuming' | 'resumed' | 'error';
  detail?: string;
}

export default function JobsPanel({ isOpen, onClose, sessionId, embedded = false }: JobsPanelProps) {
  const [jobs, setJobs] = useState<JobEntry[]>([]);
  const [bindings, setBindings] = useState<MonitoredBinding[]>([]);
  const [processes, setProcesses] = useState<ProcessEntry[]>([]);
  const [scheduler, setScheduler] = useState<SchedulerType>('lsf');
  const [events, setEvents] = useState<JobEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [checkingNow, setCheckingNow] = useState(false);
  const [error, setError] = useState('');
  const [config, setConfig] = useState<NotifyConfig | null>(null);
  const [view, setView] = useState<'jobs' | 'processes' | 'events' | 'config' | 'settings'>('jobs');
  const [filter, setFilter] = useState('');
  const requestId = useRef(0);
  const editingConfig = useRef(false);
  const editingJobConfig = useRef(false);
  const [jobConfig, setJobConfig] = useState<ClusterJobConfig>(() => createDefaultClusterJobConfig());
  const [jobConfigIdentity, setJobConfigIdentity] = useState<{ host: string; port: number; username: string } | null>(null);
  const [savingJobConfig, setSavingJobConfig] = useState(false);
  const [probingJobConfig, setProbingJobConfig] = useState(false);
  const [jobConfigNotice, setJobConfigNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [notice, setNotice] = useState('');
  // 完成事件展开状态：key 为 jobId-time 序号组合，值是否展开输出摘要
  const [expandedEvents, setExpandedEvents] = useState<Record<string, boolean>>({});
  const schedulerChangeRef = useRef(0);

  const refresh = useCallback(async () => {
    const currentRequest = ++requestId.current;
    const schedulerChange = schedulerChangeRef.current;
    setLoading(true);
    setError('');
    try {
      const [jobsRes, eventsRes, configRes, schedulerRes, bindingsRes, jobCfgRes] = await Promise.all([
        api('/api/jobs', {}, sessionId),
        api('/api/jobs/events', {}, sessionId),
        api('/api/notify/config', {}, sessionId),
        api('/api/jobs/scheduler', {}, sessionId),
        api('/api/jobs/bindings', {}, sessionId).catch(() => ({ ok: false, status: 500, data: {} })),
        fetchClusterJobConfigApi({ sessionId }).catch(() => ({ ok: false, config: createDefaultClusterJobConfig() } as Awaited<ReturnType<typeof fetchClusterJobConfigApi>>)),
      ]);
      if (currentRequest !== requestId.current) return;
      if (bindingsRes.ok && Array.isArray(bindingsRes.data?.bindings)) {
        setBindings(bindingsRes.data.bindings);
      }
      if (jobsRes.ok) {
        setJobs(jobsRes.data.jobs || []);
        setProcesses(jobsRes.data.processes || []);
      } else setError(jobsRes.data?.error || '获取作业失败');
      if (eventsRes.ok) setEvents(eventsRes.data.events || []);
      if (configRes.ok) setConfig(previous => editingConfig.current ? previous : configRes.data.config);
      if (jobCfgRes.ok) {
        if (!editingJobConfig.current) setJobConfig(jobCfgRes.config);
        if (jobCfgRes.host && jobCfgRes.username) {
          setJobConfigIdentity({ host: jobCfgRes.host, port: jobCfgRes.port ?? 22, username: jobCfgRes.username });
        }
      }
      // 切换前已发出的慢刷新可能带着旧标签返回，不能覆盖用户刚保存的选择。
      if (schedulerRes.ok && schedulerChange === schedulerChangeRef.current) {
        setScheduler(normalizeSchedulerType(schedulerRes.data.scheduler));
      }
    } catch (e: any) {
      if (currentRequest === requestId.current) setError(e.message || '网络错误');
    } finally {
      if (currentRequest === requestId.current) setLoading(false);
    }
  }, [sessionId]);

  const handleSchedulerChange = async (next: SchedulerType) => {
    schedulerChangeRef.current += 1;
    setScheduler(next);
    if (next !== 'unknown') {
      setJobConfig(prev => ({ ...prev, scheduler: next }));
    }
    setError('');
    const { ok, data } = await api('/api/jobs/scheduler', {
      method: 'PUT',
      body: JSON.stringify({ scheduler: next }),
    }, sessionId);
    // 成功读取实时会话的新标签；失败则读回服务端原值并给出错误。
    void refresh();
    if (!ok) setError(data?.error || '调度器切换失败，请重试');
  };

  const handleSaveClusterJobConfig = async () => {
    setSavingJobConfig(true);
    setJobConfigNotice('');
    const res = await saveClusterJobConfigApi(jobConfig, { sessionId });
    setSavingJobConfig(false);
    if (res.ok) {
      editingJobConfig.current = false;
      setJobConfig(res.config);
      if (res.scheduler) {
        schedulerChangeRef.current += 1;
        setScheduler(normalizeSchedulerType(res.scheduler));
      }
      if (jobConfigIdentity) {
        saveLocalClusterJobConfig(jobConfigIdentity, res.config);
      }
      setJobConfigNotice('已保存并同步到 AI 引擎与正式流程');
      void refresh();
    } else {
      setJobConfigNotice(res.error || '保存失败');
    }
  };

  const handleProbeClusterCapabilities = async () => {
    setProbingJobConfig(true);
    setJobConfigNotice('');
    const res = await probeClusterJobConfigApi(sessionId, jobConfig.scheduler === 'auto');
    setProbingJobConfig(false);
    if (res.ok) {
      setJobConfig(prev => ({
        ...prev,
        probed: res.config.probed,
      }));
      if (res.scheduler) {
        schedulerChangeRef.current += 1;
        setScheduler(normalizeSchedulerType(res.scheduler));
      }
      if (jobConfigIdentity) {
        saveLocalClusterJobConfig(jobConfigIdentity, { ...jobConfig, probed: res.config.probed });
      }
      const qCount = res.config.probed?.queues?.length || 0;
      const aCount = res.config.probed?.accounts?.length || 0;
      setJobConfigNotice(
        qCount > 0 || aCount > 0
          ? `探测完成：发现 ${qCount} 个队列/分区${aCount > 0 ? `、${aCount} 个计费账号` : ''}，可点击快捷填入`
          : `探测完成（调度器：${res.schedulerLabel || res.scheduler || '未知'}）`,
      );
    } else {
      setJobConfigNotice(res.error || '探测失败，请确认集群连接正常');
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    // 切换集群标签页后，上一集群尚未完成的响应也不能覆盖当前选择。
    schedulerChangeRef.current += 1;
    void refresh();
    const timer = setInterval(() => void refresh(), 30_000);
    return () => { clearInterval(timer); requestId.current += 1; };
  }, [isOpen, refresh]);

  const handleSaveConfig = async () => {
    if (!config) return;
    setSaving(true);
    setNotice('');
    const { ok, data } = await api('/api/notify/config', {
      method: 'PUT',
      body: JSON.stringify(config),
    }, sessionId);
    setSaving(false);
    setNotice(ok ? '已保存' : (data?.error || '保存失败'));
  };

  const handleTest = async () => {
    setTesting(true);
    setNotice('');
    // 先保存再测试，保证测试用的是最新配置
    if (config) {
      await api('/api/notify/config', { method: 'PUT', body: JSON.stringify(config) }, sessionId);
    }
    const { ok, data } = await api('/api/notify/test', { method: 'POST' }, sessionId);
    setTesting(false);
    setNotice(ok ? '测试消息已发送，请查收' : (data?.error || '发送失败'));
  };

  const dateLocale = useWorkflowLocale();
  if (!isOpen) return null;
  const activeJobs = jobs.filter(job => job.status === 'RUN' || job.status === 'PEND');
  const term = filter.trim().toLowerCase();
  const matches = (...fields: string[]) => fields.some(field => String(field ?? '').toLowerCase().includes(term));
  const visibleJobs = activeJobs.filter(job => matches(job.jobId, job.name, job.queue));
  const visibleProcesses = processes.filter(process => matches(process.pid, process.command));
  const visibleEvents = events.filter(event => matches(event.jobId, event.name, event.queue));
  const sections: Array<{ id: 'jobs' | 'processes' | 'events' | 'config'; label: string; count: number | null }> = [
    { id: 'jobs', label: '当前作业', count: activeJobs.length },
    { id: 'processes', label: '我的进程', count: processes.length },
    { id: 'events', label: '完成记录', count: events.length },
    { id: 'config', label: '任务配置', count: null },
  ];
  const openView = (next: typeof view) => {
    editingConfig.current = false;
    editingJobConfig.current = false;
    setView(next);
    setFilter('');
  };
  const editConfig = (next: NotifyConfig) => {
    editingConfig.current = true;
    setConfig(next);
  };

  const field = (
    label: string,
    value: string,
    onChange: (v: string) => void,
    placeholder = '',
    type = 'text',
  ) => (
    <div>
      <label className="block text-[11px] text-scholar-400 mb-0.5">{label}</label>
      <input
        type={type}
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full bg-scholar-950 border border-scholar-600 rounded px-2 py-1.5 text-xs text-scholar-100 focus:outline-none focus:ring-2 focus:ring-accent/50"
      />
    </div>
  );

  return (
    <div className="jobs-monitor">
      <header className="jobs-heading">
        <h2>作业监控</h2>
        <div className="jobs-actions">
          <label className="jobs-scheduler"><span>调度器</span>
            <select aria-label="调度器" value={scheduler} onChange={e => void handleSchedulerChange(e.target.value as SchedulerType)}>
              {Object.entries(SCHEDULER_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <button type="button" aria-label="刷新作业监控" title="刷新" onClick={refresh}>
            {loading ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
          </button>
          <button type="button" aria-label="通知设置" title="通知设置" aria-pressed={view === 'settings'}
            onClick={() => openView(view === 'settings' ? 'jobs' : 'settings')}><Settings size={16} /></button>
          {!embedded && (
            <button type="button" onClick={onClose} aria-label="关闭作业监控" title="返回终端"><X size={16} /></button>
          )}
        </div>
      </header>
      <nav className="jobs-views" aria-label="监控类别">{sections.map(section =>
        <button type="button" key={section.id} aria-pressed={view === section.id} onClick={() => openView(section.id)}>
          {section.label}{section.count !== null && <span>{section.count}</span>}
        </button>)}</nav>
      {error && <p role="alert" className="mx-3 mt-2 text-xs text-[var(--color-danger)]">{error}</p>}
      {view !== 'settings' && view !== 'config' && <div className="jobs-filter">
        {view === 'jobs' && <span>{activeJobs.filter(j => j.status === 'RUN').length} 运行中 · {activeJobs.filter(j => j.status === 'PEND').length} 排队中</span>}
        <input type="search" aria-label="筛选监控列表" placeholder={view === 'processes' ? '搜索命令或 PID' : '搜索作业名、编号或队列'}
          value={filter} onChange={e => setFilter(e.target.value)} />
      </div>}
      <div className="jobs-list-area" key={view}>
        {view === 'config' && (
          <div className="p-4 max-w-2xl space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-scholar-700/70">
              <div>
                <h3 className="text-sm font-semibold text-scholar-100">当前集群任务优化配置</h3>
                <p className="text-[11px] text-scholar-400 mt-0.5">
                  {jobConfigIdentity
                    ? `${jobConfigIdentity.username}@${jobConfigIdentity.host}:${jobConfigIdentity.port} · 按集群独立保存，实时生效`
                    : '按当前集群独立保存，AI 提交作业与正式流程均默认遵循此配置'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={probingJobConfig || !sessionId}
                  onClick={() => void handleProbeClusterCapabilities()}
                  className="btn-ghost !text-xs !py-1.5 !px-2.5 border border-scholar-600 inline-flex items-center gap-1.5 disabled:opacity-50"
                  title="实时探测当前集群的可用队列/分区、账号与硬件能力"
                >
                  {probingJobConfig ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5 text-accent" />}
                  一键探测队列与环境
                </button>
                <button
                  type="button"
                  disabled={savingJobConfig}
                  onClick={() => void handleSaveClusterJobConfig()}
                  className="btn-primary !text-xs !py-1.5 !px-3 inline-flex items-center gap-1.5"
                >
                  {savingJobConfig ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  保存配置
                </button>
              </div>
            </div>
            {jobConfigNotice && (
              <p className="text-xs text-accent bg-accent/10 border border-accent/25 rounded px-2.5 py-1.5">
                {jobConfigNotice}
              </p>
            )}
            <ClusterJobConfigEditor
              value={jobConfig}
              effectiveScheduler={scheduler}
              onChange={next => {
                editingJobConfig.current = true;
                setJobConfigNotice('');
                setJobConfig(next);
              }}
            />
          </div>
        )}
        {view === 'settings' && !config && <p className="jobs-empty">{loading ? '正在读取通知设置…' : '无法读取通知设置，请刷新。'}</p>}
        {view === 'settings' && config && (
          <div className="jobs-settings">
            <h3>通知设置</h3>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={config.enabled} onChange={e => editConfig({ ...config, enabled: e.target.checked })} />
              {config.enabled ? '完成时提醒我' : '提醒已关闭'}
            </label>
            <div className="mt-3 space-y-2">
                <div>
                  <label className="block text-[11px] text-scholar-400 mb-0.5">通知渠道</label>
                  <select
                    value={config.channel}
                    onChange={e => editConfig({ ...config, channel: e.target.value as NotifyConfig['channel'] })}
                    className="w-full bg-scholar-950 border border-scholar-600 rounded px-2 py-1.5 text-xs text-scholar-100 focus:outline-none focus:ring-2 focus:ring-accent/50"
                  >
                    {Object.entries(CHANNEL_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                </div>

                {config.channel === 'serverchan' && field('SendKey（sct.ftqq.com 登录后获取）', config.sendKey || '', v => editConfig({ ...config, sendKey: v }), 'SCU 或 sctp 开头')}
                {config.channel === 'pushplus' && field('Token（pushplus.plus 获取）', config.token || '', v => editConfig({ ...config, token: v }))}
                {config.channel === 'wecom' && field('群机器人 Webhook 地址', config.webhook || '', v => editConfig({ ...config, webhook: v }), 'https://qyapi.weixin.qq.com/...')}
                {config.channel === 'feishu' && field('飞书机器人 Webhook 地址', config.webhook || '', v => editConfig({ ...config, webhook: v }), 'https://open.feishu.cn/open-apis/bot/v2/hook/...')}
                {config.channel === 'email' && (
                  <>
                    {field('SMTP 服务器', config.smtpHost || '', v => editConfig({ ...config, smtpHost: v }), 'smtp.qq.com')}
                    {field('端口', String(config.smtpPort ?? 465), v => editConfig({ ...config, smtpPort: Number(v) || 465 }), '465')}
                    {field('邮箱账号', config.smtpUser || '', v => editConfig({ ...config, smtpUser: v }), 'you@qq.com')}
                    {field('授权码（非登录密码）', config.smtpPass || '', v => editConfig({ ...config, smtpPass: v }), '', 'password')}
                    {field('收件人', config.mailTo || '', v => editConfig({ ...config, mailTo: v }), 'you@qq.com')}
                  </>
                )}

                <div className="flex gap-2 pt-1">
                  <button onClick={handleSaveConfig} disabled={saving} className="btn-primary flex-1 !text-xs">
                    {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null} 保存
                  </button>
                  <button onClick={handleTest} disabled={testing} className="btn-ghost flex-1 !text-xs border border-scholar-600">
                    {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3 h-3" />} 测试发送
                  </button>
                </div>
              </div>
            {notice && <p className="mt-2 text-xs text-accent">{notice}</p>}
          </div>
        )}

        {view === 'jobs' && (
          <div>
            {bindings.filter(b => b.state !== 'resumed').length > 0 && (
              <div className="mx-3 mt-2 mb-2 rounded-lg border border-accent/30 bg-accent/10 p-2.5 text-xs">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-accent">
                    <Radar size={14} /> {`自动续跑监控中（${bindings.filter(b => b.state !== 'resumed').length}）`}
                  </span>
                  <button
                    type="button"
                    disabled={checkingNow}
                    onClick={async () => {
                      setCheckingNow(true);
                      try {
                        await api('/api/jobs/check-now', { method: 'POST' }, sessionId);
                        await refresh();
                      } finally {
                        setCheckingNow(false);
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded border border-accent/35 px-2 py-0.5 text-[11px] text-accent hover:bg-accent/15 disabled:opacity-50"
                  >
                    {checkingNow ? <Loader2 size={11} className="animate-spin" /> : <Radar size={11} />}
                    立即检测完成
                  </button>
                </div>
                <div className="space-y-1">
                  {bindings.filter(b => b.state !== 'resumed').map(b => (
                    <div key={`${b.sessionId}:${b.jobId}`} className="flex flex-wrap items-center justify-between gap-2 rounded bg-scholar-950/60 px-2 py-1 text-[11px]">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-scholar-100">#{b.jobId}</span>
                        <span className="text-scholar-400">
                          {b.state === 'resuming'
                            ? '正在自动验收并续跑…'
                            : b.state === 'error'
                              ? `续跑异常：${b.detail || ''}`
                              : '完成后自动续跑原对话'}
                        </span>
                      </div>
                      {b.engine !== 'workflow' && b.state !== 'resuming' && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              await api(`/api/jobs/bindings/${encodeURIComponent(b.jobId)}/resume`, { method: 'POST' }, sessionId);
                              await refresh();
                            }}
                            className="inline-flex items-center gap-0.5 text-accent hover:underline"
                          >
                            <Play size={11} /> 立即续跑
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await api(`/api/jobs/bindings/${encodeURIComponent(b.jobId)}`, { method: 'DELETE' }, sessionId);
                              setBindings(prev => prev.filter(item => item.jobId !== b.jobId));
                            }}
                            className="text-scholar-400 hover:text-[var(--color-danger)]"
                          >
                            取消监控
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {visibleJobs.length ? <table className="jobs-table">
              <thead><tr><th>作业</th><th>状态</th><th>队列</th></tr></thead>
              <tbody>{visibleJobs.map(job => {
                const bound = bindings.find(b => b.jobId === job.jobId && b.state !== 'resumed');
                return (
                  <tr key={job.jobId}>
                    <td>
                      <strong data-user-content="true">{job.name || job.jobId}</strong>
                      <small>{job.jobId}{bound ? ' · 自动续跑监控中' : ''}</small>
                    </td>
                    <td><span className="job-state" data-status={job.status}>{job.status === 'RUN' ? '运行中' : '排队中'}</span></td>
                    <td data-user-content="true">{job.queue || '—'}</td>
                  </tr>
                );
              })}</tbody>
            </table> : <p className="jobs-empty">{loading ? '正在读取作业…' : error ? '作业数据暂不可用' : term ? '没有匹配的作业' : '没有在跑或排队的作业'}</p>}
          </div>
        )}
        {view === 'processes' && (
          visibleProcesses.length ? <table className="jobs-table">
            <thead><tr><th>进程 / PID</th><th>状态</th><th>用时</th><th>CPU / 内存</th></tr></thead>
            <tbody>{visibleProcesses.map(process => <tr key={process.pid}>
              <td><strong data-user-content="true">{process.command}</strong><small>{process.pid}</small></td>
              <td>{process.stat}</td><td>{process.etime}</td><td>{process.cpu}% / {process.mem}%</td>
            </tr>)}</tbody>
          </table> : <p className="jobs-empty">{loading ? '正在读取进程…' : error ? '进程数据暂不可用' : term ? '没有匹配的进程' : '没有正在运行的进程'}</p>
        )}
        {view === 'events' && <div className="p-3">
          {/* 未启用任何通知渠道时，提示可配置飞书/邮件推送（桌面 toast 不受此开关影响） */}
          {config && !notifyChannelReady(config) && (
            <div className="mb-2 flex items-center gap-2 rounded-lg border border-scholar-700 bg-scholar-800/40 px-2 py-1.5">
              <p className="flex-1 text-[10px] leading-4 text-scholar-400">可在通知设置里配置飞书/邮件推送作业完成消息</p>
              <button
                type="button"
                onClick={() => openView('settings')}
                className="shrink-0 text-[10px] text-accent hover:underline"
              >
                通知设置
              </button>
            </div>
          )}
          {visibleEvents.length === 0 ? (
            <p className="text-xs text-scholar-500 py-3 text-center">{loading ? '正在读取完成记录…' : term ? '没有匹配的完成记录' : '暂无完成的作业'}</p>
          ) : (
            <div className="space-y-1">
              {visibleEvents.map((e) => {
                const eventKey = `${e.jobId}-${e.time}`;
                const expanded = !!expandedEvents[eventKey];
                return (
                  <div key={eventKey} className="rounded-lg bg-scholar-800/60 text-xs">
                    <button
                      type="button"
                      onClick={() => setExpandedEvents(prev => ({ ...prev, [eventKey]: !prev[eventKey] }))}
                      aria-expanded={expanded}
                      className="flex w-full items-start gap-2 px-2 py-1.5 text-left"
                    >
                      {e.status === 'DONE' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-red-500 shrink-0 mt-0.5" />
                      )}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-scholar-100" data-user-content="true" title={e.name}>{e.name}</span>
                          <span className="text-scholar-500 shrink-0">{e.jobId}</span>
                        </div>
                        <div className="flex items-center gap-2 mt-0.5 text-[10px] text-scholar-500">
                          <span>{new Date(e.time).toLocaleString(dateLocale)}</span>
                          {e.notified && <span className="text-emerald-600">已提醒</span>}
                          {e.notifyError && <span className="text-red-500" title={e.notifyError}>提醒失败</span>}
                        </div>
                      </div>
                      {expanded
                        ? <ChevronDown className="w-3.5 h-3.5 shrink-0 mt-0.5 text-scholar-500" />
                        : <ChevronRight className="w-3.5 h-3.5 shrink-0 mt-0.5 text-scholar-500" />}
                    </button>
                    {expanded && (
                      e.excerpt ? (
                        <pre className="mx-2 mb-2 max-h-80 overflow-y-auto whitespace-pre-wrap break-all rounded bg-scholar-950/70 p-2 font-mono text-[11px] leading-4 text-scholar-300">{e.excerpt}</pre>
                      ) : (
                        <p className="mx-2 mb-2 rounded bg-scholar-950/40 px-2 py-1.5 text-[11px] text-scholar-500">无输出摘要</p>
                      )
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>}
      </div>
    </div>
  );
}
