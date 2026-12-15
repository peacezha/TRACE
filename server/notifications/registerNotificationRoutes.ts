import type { Express, Response } from 'express';
import { resolveRequestSessionId } from '../cluster/sessionRequest';
import { saveSchedulerTag, schedulerTagKey } from '../cluster/schedulerProfile';
import { patchClusterJobConfig } from '../cluster/clusterJobConfigStore';
import type { ClusterJobConfig, ClusterSchedulerChoice } from '../../shared/clusterJobConfig';
import type { JobEntry } from '../ai/types';
import { loadJobEvents } from './jobWatcher';
import {
  loadSchedulerType, saveSchedulerType, jobsCommand, parseJobsOutput,
  PROCESSES_COMMAND, parseProcessesOutput, type SchedulerType,
} from './scheduler';
import { loadNotifyConfig, saveNotifyConfig, sendNotification, type NotifyConfig } from './notifyService';

interface NotifyRouteSession {
  cluster: {
    exec: (cmd: string, timeout?: number) => Promise<string>;
    /** 登录探测打标签的调度器；旧会话可能缺省 */
    scheduler?: SchedulerType;
    /** 按集群账号持久化的任务优化配置 */
    jobConfig?: ClusterJobConfig;
  };
  /** 会话账号信息,按会话切换调度器时用于持久化标签 */
  info?: { username: string; host: string; port?: number | string };
}

type ResolveSession = (sessionId: string | undefined) => NotifyRouteSession | undefined;

/** 聚合接口（/api/jobs/summary/all）需要的会话视图：由 server.ts 遍历 sessions Map 注入 */
export interface ListedClusterSession {
  sessionId: string;
  host: string;
  username: string;
  /** 连接状态（ConnectionState）；只采集 connected */
  state: string;
  cluster: NotifyRouteSession['cluster'];
}

export type ListClusterSessions = () => ListedClusterSession[];

/** 聚合接口的单集群条目：字段命名对齐 /api/jobs/summary 响应（jobs/scheduler/updatedAt） */
export interface ClusterJobsSummaryEntry {
  sessionId: string;
  host: string;
  username: string;
  /** 采集成功时为实际使用的调度器；失败时退回登录探测标签（可能为 null） */
  scheduler: SchedulerType | null;
  running: number;
  pending: number;
  jobs: JobEntry[];
  updatedAt: number;
  /** 单集群采集失败/超时时降级到条目级 error，不影响其他集群 */
  error?: string;
}

// 本地工作台哨兵不是 SSH 会话，聚合时跳过（与 sessionRequest 的哨兵表保持一致）
const LOCAL_WORKBENCH_SENTINELS = new Set(['local-workbench', 'local', 'none']);

// 聚合接口整体 15s 上限：各集群并发采集，单条 exec 自带 15s 超时，这里再兜一层
const ALL_SUMMARY_TIMEOUT_MS = 15_000;
// 作业摘要短 TTL + 单飞去重：避免侧边栏、顶部状态条与页面刷新同时向同一集群并发 exec 多次 bjobs/squeue
const JOBS_SUMMARY_CACHE_TTL_MS = 10_000;

interface JobsSummaryCacheEntry {
  expiresAt: number;
  value?: { scheduler: SchedulerType; jobs: JobEntry[] };
  inFlight?: Promise<{ scheduler: SchedulerType; jobs: JobEntry[] }>;
}

type CollectJobsSummaryFn = (
  cluster: NotifyRouteSession['cluster'],
  bypassCache?: boolean,
) => Promise<{ scheduler: SchedulerType; jobs: JobEntry[] }>;

/** 单会话作业采集：/api/jobs/summary 与 /api/jobs/summary/all 共用，
 *  会话登录探测打标签的调度器优先，旧会话回退全局配置。 */
async function collectJobsSummaryUncached(
  cluster: NotifyRouteSession['cluster'],
): Promise<{ scheduler: SchedulerType; jobs: JobEntry[] }> {
  const scheduler = cluster.scheduler ?? await loadSchedulerType();
  const jobsRaw = await cluster.exec(jobsCommand(scheduler), 15_000);
  return { scheduler, jobs: parseJobsOutput(scheduler, jobsRaw) };
}

function countByStatus(jobs: JobEntry[], status: JobEntry['status']): number {
  return jobs.filter(job => job.status === status).length;
}

async function collectClusterSummary(
  listed: ListedClusterSession,
  collectJobsSummary: CollectJobsSummaryFn,
): Promise<ClusterJobsSummaryEntry> {
  try {
    const { scheduler, jobs } = await collectJobsSummary(listed.cluster);
    return {
      sessionId: listed.sessionId,
      host: listed.host,
      username: listed.username,
      scheduler,
      running: countByStatus(jobs, 'RUN'),
      pending: countByStatus(jobs, 'PEND'),
      jobs,
      updatedAt: Date.now(),
    };
  } catch (err: any) {
    return {
      sessionId: listed.sessionId,
      host: listed.host,
      username: listed.username,
      scheduler: listed.cluster.scheduler ?? null,
      running: 0,
      pending: 0,
      jobs: [],
      updatedAt: Date.now(),
      error: err?.message || String(err),
    };
  }
}

/** 单集群采集加 15s 上限：超时降级为该条目 error，Promise.all 整体因此也在 15s 内返回 */
function collectClusterSummaryWithTimeout(
  listed: ListedClusterSession,
  collectJobsSummary: CollectJobsSummaryFn,
): Promise<ClusterJobsSummaryEntry> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<ClusterJobsSummaryEntry>(resolve => {
    timer = setTimeout(() => {
      resolve({
        sessionId: listed.sessionId,
        host: listed.host,
        username: listed.username,
        scheduler: listed.cluster.scheduler ?? null,
        running: 0,
        pending: 0,
        jobs: [],
        updatedAt: Date.now(),
        error: `查询超时（${ALL_SUMMARY_TIMEOUT_MS / 1000} 秒无响应）`,
      });
    }, ALL_SUMMARY_TIMEOUT_MS);
    timer.unref?.();
  });
  return Promise.race([collectClusterSummary(listed, collectJobsSummary), timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function sendError(res: Response, status: number, message: string): void {
  res.status(status).json({ success: false, error: message });
}

const CHANNELS = ['serverchan', 'pushplus', 'wecom', 'feishu', 'email'];

export interface MonitoredJobBindingView {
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

export interface JobBindingRouteDeps {
  listMonitoredJobs: (sessionId?: string) => MonitoredJobBindingView[];
  cancelBinding: (sessionId: string, jobId: string) => boolean;
  checkNow: (sessionId: string) => Promise<boolean>;
  resumeNow: (sessionId: string, jobId: string) => Promise<{ ok: boolean; message: string }>;
}

export function registerNotificationRoutes(
  app: Express,
  resolveSession: ResolveSession,
  listSessions?: ListClusterSessions,
  onSchedulerChange?: (sessionId: string, scheduler: SchedulerType) => void,
  bindingDeps?: JobBindingRouteDeps,
): void {
  const withSession = (req: any, res: Response): NotifyRouteSession | undefined => {
    const sessionId = resolveRequestSessionId({
      cookie: req.session?.sshSessionId,
      header: req.get('X-SSH-Session-Id'),
      auth: undefined,
    }, id => Boolean(resolveSession(id)));
    const session = sessionId ? resolveSession(sessionId) : undefined;
    if (!session) {
      sendError(res, 401, '需要活跃的 SSH 会话');
      return undefined;
    }
    return session;
  };

  const summaryCache = new WeakMap<NotifyRouteSession['cluster'], JobsSummaryCacheEntry>();
  const collectJobsSummary: CollectJobsSummaryFn = async (cluster, bypassCache = false) => {
    const now = Date.now();
    let entry = summaryCache.get(cluster);
    if (!bypassCache && entry?.value && entry.expiresAt > now) {
      return entry.value;
    }
    if (!bypassCache && entry?.inFlight) {
      return entry.inFlight;
    }
    const pending = collectJobsSummaryUncached(cluster)
      .then(value => {
        summaryCache.set(cluster, { expiresAt: Date.now() + JOBS_SUMMARY_CACHE_TTL_MS, value });
        return value;
      })
      .catch(err => {
        const current = summaryCache.get(cluster);
        if (current?.inFlight === pending) {
          if (current.value) summaryCache.set(cluster, { expiresAt: current.expiresAt, value: current.value });
          else summaryCache.delete(cluster);
        }
        throw err;
      });
    entry = { expiresAt: entry?.expiresAt ?? 0, value: entry?.value, inFlight: pending };
    summaryCache.set(cluster, entry);
    return pending;
  };

  // 对话工作台顶部的轻量状态条只需要调度器作业，不应每次轮询都额外执行 ps。
  app.get('/api/jobs/summary', async (req, res) => {
    const session = withSession(req, res);
    if (!session) return;
    try {
      const bypass = req.query.fresh === '1';
      const { scheduler, jobs } = await collectJobsSummary(session.cluster, bypass);
      res.json({
        success: true,
        jobs,
        scheduler,
        updatedAt: Date.now(),
      });
    } catch (err: any) {
      sendError(res, 500, err.message || String(err));
    }
  });

  // 全部已连接集群的作业概况（左侧边栏多集群状态行）：无需会话头，遍历注入的会话表；
  // 单集群失败/超时降级为该条目 error，本地工作台哨兵与未连接会话跳过。
  app.get('/api/jobs/summary/all', async (req, res) => {
    try {
      const bypass = req.query.fresh === '1';
      const listed = (listSessions?.() ?? []).filter(
        session => session.state === 'connected' && !LOCAL_WORKBENCH_SENTINELS.has(session.sessionId),
      );
      const clusters = await Promise.all(
        listed.map(item => collectClusterSummaryWithTimeout(item, (c) => collectJobsSummary(c, bypass))),
      );
      res.json({ success: true, clusters });
    } catch (err: any) {
      sendError(res, 500, err.message || String(err));
    }
  });

  // 当前作业列表 + 当前用户的 Linux 进程
  app.get('/api/jobs', async (req, res) => {
    const session = withSession(req, res);
    if (!session) return;
    try {
      // 会话登录时已探测打标签的调度器优先；旧会话回退全局配置
      const scheduler = session.cluster.scheduler ?? await loadSchedulerType();
      const [jobsRaw, psRaw] = await Promise.all([
        session.cluster.exec(jobsCommand(scheduler), 15_000),
        // ps 失败不阻塞作业列表
        session.cluster.exec(PROCESSES_COMMAND, 15_000).catch(() => ''),
      ]);
      res.json({
        success: true,
        jobs: parseJobsOutput(scheduler, jobsRaw),
        processes: parseProcessesOutput(psRaw),
        scheduler,
      });
    } catch (err: any) {
      sendError(res, 500, err.message || String(err));
    }
  });

  // 当前调度器：请求带会话时返回该会话登录探测的标签(多集群各自显示各自的),
  // 无会话/旧会话缺标签时回退全局配置。
  app.get('/api/jobs/scheduler', async (req, res) => {
    try {
      const session = resolveSession(resolveRequestSessionId({
        cookie: (req.session as any)?.sshSessionId,
        header: req.get('X-SSH-Session-Id'),
        auth: undefined,
      }, id => Boolean(resolveSession(id))) ?? undefined);
      res.json({ success: true, scheduler: session?.cluster.scheduler ?? await loadSchedulerType() });
    } catch (err: any) {
      sendError(res, 500, err.message || String(err));
    }
  });

  // 切换调度器：带会话时改该会话的标签(内存立即生效 + 按账号持久化),
  // 不再写全局值导致别的集群被连带切换;无会话时才写全局默认。
  app.put('/api/jobs/scheduler', async (req, res) => {
    try {
      const scheduler = req.body?.scheduler;
      if (!['lsf', 'slurm', 'pbs', 'donau', 'none'].includes(scheduler)) {
        sendError(res, 400, 'scheduler 必须是 lsf/slurm/pbs/donau/none 之一');
        return;
      }
      const sessionId = resolveRequestSessionId({
        cookie: (req.session as any)?.sshSessionId,
        header: req.get('X-SSH-Session-Id'),
        auth: undefined,
      }, id => Boolean(resolveSession(id)));
      const session = resolveSession(sessionId) ?? undefined;
      if (sessionId && session?.info) {
        // 先持久化再更新实时会话与后台监控；任何后续 GET、AI 提交和流程提交都读同一标签。
        const key = schedulerTagKey(session.info);
        await saveSchedulerTag(key, { kind: scheduler });
        session.cluster.scheduler = scheduler as SchedulerType;
        summaryCache.delete(session.cluster);
        try {
          session.cluster.jobConfig = await patchClusterJobConfig(key, {
            scheduler: scheduler as Exclude<ClusterSchedulerChoice, 'auto'>,
          });
        } catch { /* 任务配置同步失败不阻塞调度器切换 */ }
        onSchedulerChange?.(sessionId, scheduler as SchedulerType);
        res.json({ success: true, scheduler, scope: 'session' });
        return;
      }
      await saveSchedulerType(scheduler as SchedulerType);
      res.json({ success: true, scheduler, scope: 'global' });
    } catch (err: any) {
      sendError(res, 500, err.message || String(err));
    }
  });

  // 作业完成事件（最近 50 条）
  app.get('/api/jobs/events', async (_req, res) => {
    try {
      res.json({ success: true, events: await loadJobEvents() });
    } catch (err: any) {
      sendError(res, 500, err.message || String(err));
    }
  });

  // 通知配置（脱敏返回）
  app.get('/api/notify/config', async (req, res) => {
    try {
      const config = await loadNotifyConfig();
      if (req.get('X-TRACE-Bridge')) {
        res.json({ success: true, config: { enabled: config.enabled, channel: config.channel } });
        return;
      }
      res.json({
        success: true,
        config: {
          ...config,
          sendKey: config.sendKey ? '******' : '',
          token: config.token ? '******' : '',
          webhook: config.webhook ? '******' : '',
          smtpPass: config.smtpPass ? '******' : '',
        },
      });
    } catch (err: any) {
      sendError(res, 500, err.message || String(err));
    }
  });

  // 保存通知配置
  app.put('/api/notify/config', async (req, res) => {
    try {
      const body = req.body || {};
      const channel = CHANNELS.includes(body.channel) ? body.channel : 'serverchan';
      const current = await loadNotifyConfig();
      const next: NotifyConfig = {
        enabled: Boolean(body.enabled),
        channel,
        // '******' 表示未修改，保留原值；所有密钥均不在 API 中回传明文。
        sendKey: body.sendKey === '******' ? current.sendKey
          : body.sendKey !== undefined ? String(body.sendKey || '').trim() : current.sendKey,
        token: body.token === '******' ? current.token
          : body.token !== undefined ? String(body.token || '').trim() : current.token,
        webhook: body.webhook === '******' ? current.webhook
          : body.webhook !== undefined ? String(body.webhook || '').trim() : current.webhook,
        smtpHost: body.smtpHost !== undefined ? String(body.smtpHost || '').trim() : current.smtpHost,
        smtpPort: body.smtpPort !== undefined ? Number(body.smtpPort) || 465 : current.smtpPort,
        smtpUser: body.smtpUser !== undefined ? String(body.smtpUser || '').trim() : current.smtpUser,
        smtpPass: body.smtpPass === '******' ? current.smtpPass
          : body.smtpPass !== undefined ? String(body.smtpPass || '').trim()
          : current.smtpPass,
        mailTo: body.mailTo !== undefined ? String(body.mailTo || '').trim() : current.mailTo,
      };
      await saveNotifyConfig(next);
      res.json({ success: true });
    } catch (err: any) {
      sendError(res, 500, err.message || String(err));
    }
  });

  // 发送测试通知
  app.post('/api/notify/test', async (_req, res) => {
    try {
      const config = await loadNotifyConfig();
      const result = await sendNotification(
        config,
        '🔔 TRACE 通知测试',
        `这是一条来自 TRACE 的测试消息。\n如果你看到它，说明作业完成提醒已经可以正常工作。\n时间：${new Date().toLocaleString('zh-CN')}`,
      );
      if (result.ok) res.json({ success: true });
      else sendError(res, 400, result.error || '发送失败');
    } catch (err: any) {
      sendError(res, 500, err.message || String(err));
    }
  });

  // ── 作业自动监控与完成后自动续跑绑定接口 ────────────────────────────
  app.get('/api/jobs/bindings', (req, res) => {
    if (!bindingDeps) {
      res.json({ success: true, bindings: [] });
      return;
    }
    const all = req.query.all === '1' || req.query.all === 'true';
    const sessionId = all
      ? undefined
      : resolveRequestSessionId({
          cookie: (req.session as any)?.sshSessionId,
          header: req.get('X-SSH-Session-Id'),
          auth: undefined,
        }, id => Boolean(resolveSession(id)));
    res.json({
      success: true,
      bindings: bindingDeps.listMonitoredJobs(sessionId),
      updatedAt: Date.now(),
    });
  });

  app.delete('/api/jobs/bindings/:jobId', (req, res) => {
    if (!bindingDeps) { sendError(res, 404, '监控绑定服务未启用'); return; }
    const sessionId = resolveRequestSessionId({
      cookie: (req.session as any)?.sshSessionId,
      header: req.get('X-SSH-Session-Id'),
      auth: undefined,
    }, id => Boolean(resolveSession(id)));
    if (!sessionId) { sendError(res, 401, '需要活跃的 SSH 会话'); return; }
    const jobId = String(req.params.jobId || '').trim();
    if (!jobId) { sendError(res, 400, '缺少作业号'); return; }
    const removed = bindingDeps.cancelBinding(sessionId, jobId);
    res.json({ success: true, removed });
  });

  app.post('/api/jobs/check-now', async (req, res) => {
    if (!bindingDeps) { sendError(res, 404, '监控服务未启用'); return; }
    const sessionId = resolveRequestSessionId({
      cookie: (req.session as any)?.sshSessionId,
      header: req.get('X-SSH-Session-Id'),
      auth: undefined,
    }, id => Boolean(resolveSession(id)));
    if (!sessionId) { sendError(res, 401, '需要活跃的 SSH 会话'); return; }
    const checked = await bindingDeps.checkNow(sessionId);
    res.json({ success: true, checked });
  });

  app.post('/api/jobs/bindings/:jobId/resume', async (req, res) => {
    if (!bindingDeps) { sendError(res, 404, '自动续跑服务未启用'); return; }
    const sessionId = resolveRequestSessionId({
      cookie: (req.session as any)?.sshSessionId,
      header: req.get('X-SSH-Session-Id'),
      auth: undefined,
    }, id => Boolean(resolveSession(id)));
    if (!sessionId) { sendError(res, 401, '需要活跃的 SSH 会话'); return; }
    const jobId = String(req.params.jobId || '').trim();
    if (!jobId) { sendError(res, 400, '缺少作业号'); return; }
    const result = await bindingDeps.resumeNow(sessionId, jobId);
    if (result.ok) res.json({ success: true, message: result.message });
    else sendError(res, 400, result.message);
  });
}
