import { AGENT_PLAN_CHECKPOINT, findLatestAgentPlanCheckpoint, requestsLargeTask, upsertAgentPlanCheckpoint, serializeAgentPlanCheckpoint } from './shared/chatPlan';
import './server/legacyBrandEnvironment';
import express, { type Request, type Response } from 'express';
import session from 'express-session';
import { createServer } from 'node:http';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { assertSafeRemoteMutation } from './server/files/pathSafety';

import {
  ClusterSession,
  type ClusterCredentials,
  HostFingerprintRequiredError,
  HostFingerprintMismatchError,
} from './server/cluster/clusterSession';
import { resolveSocketSessionId } from './server/socketSession';
import { registerFileRoutes } from './server/files/registerFileRoutes';
import { registerLocalFileRoutes } from './server/files/registerLocalFileRoutes';
import { hasActiveTransfersForSession, registerTransferRoutes } from './server/transfers/registerTransferRoutes';
import { pickSessionToEvict } from './server/cluster/sessionEviction';
import {
  ClusterAutoReconnector,
  isOtpRequiredError,
  type ClusterStatusEvent,
} from './server/cluster/autoReconnect';
import { registerNotificationRoutes } from './server/notifications/registerNotificationRoutes';
import { jobWatcher } from './server/notifications/jobWatcher';
import { registerWorkflowRoutes } from './server/workflows/registerWorkflowRoutes';
import { enableRequestedCatalogueCleanup } from './server/workflows/workflowStore';
import { registerPreflightRoutes } from './server/workflows/registerPreflightRoutes';
import { registerWorkflowRunRoutes } from './server/workflows/registerWorkflowRunRoutes';
import { configureHttpServerForSse } from './server/httpServerConfig';
import { appPath, staticPath, dataPath, ensureDir, DATA_ROOT } from './server/paths';
import { formatLoginFailure } from './server/loginDiagnostics';
import { verifySSHCredentials } from './server/sshAuthenticator';
import { runAgent, type AgentCtx } from './server/ai/agentRunner';
import { CommandApprovals } from './server/ai/commandApprovals';
import { formatQuestionFields, formatUserQuestionMessage } from './shared/userQuestionMessage';
import { UserQuestions } from './server/ai/userQuestions';
import { PlanReviews, createPlanReviewId } from './server/ai/planReviews';
import { SteerQueue } from './server/ai/steerQueue';
import {
  resolveAccountScheduler,
  loadSchedulerTag,
  saveSchedulerTag,
  clearSchedulerTag,
  parseSchedulerProbe,
  SCHEDULER_PROBE_COMMAND,
  schedulerTagKey,
  SCHEDULER_LABELS,
  buildSchedulerPromptSection,
  type SchedulerKind,
} from './server/cluster/schedulerProfile';
import {
  loadClusterJobConfig,
  saveClusterJobConfig,
  patchClusterJobConfig,
  probeClusterCapabilities,
} from './server/cluster/clusterJobConfigStore';
import {
  createDefaultClusterJobConfig,
  type ClusterJobConfig,
} from './shared/clusterJobConfig';
import {
  abortActiveRun,
  clientTurnId,
  findRunByTurn,
  rememberEarlyStop,
  stoppedBeforeStart,
  findActiveRunByConversation,
  findLatestRunByConversation,
  finishActiveRun,
  getActiveRun,
  listActiveRunSummaries,
  markRunDetached,
  pushRunEvent,
  registerActiveRun,
} from './server/ai/activeRuns';
import { executeUntilStopped, openEventStream, replayTurn, turnCallbacks, turnInputHash } from './server/ai/turnExecution';
import { nextPlanHints, resolveTurnPlan } from './server/ai/agentPlanState';
import { restoreConversationWindow } from './server/ai/contextHelpers';
import { classifyWorkflowTurn } from './server/ai/workflowTurnIntent';
import {
  AGENT_ACTIVE_EXECUTION_LIMIT_MS,
  AGENT_WALL_SAFETY_LIMIT_MS,
  AgentTurnClock,
} from './shared/agentTurnClock';
import { createRequestWatchdog } from './server/ai/requestWatchdog';
import {
  buildSmartContext,
  profileFromBody,
  messagesFromBody,
} from './server/ai/contextBuilder';
import { createAiCompactionSummarizer } from './server/ai/compactionSummarizer';
import { registerGatewayRoutes } from './server/ai/gatewayRoutes';
import { saveServerAiProfile, loadServerAiProfile } from './server/ai/serverAiProfile';
import { registerStepCredentialRoutes } from './server/ai/stepCredential';
import {
  loadOrRefreshSkillIndex,
  searchSkillIndex,
  readSkillPage,
} from './server/ai/skillIndex';
import {
  clearClusterSkillsCache,
  getCachedClusterSkills,
  refreshClusterSkillsInBackground,
} from './server/ai/clusterSkills';
import { installSkillFromSource } from './server/ai/skillInstaller';
import { mergeConversationMemory, type ConversationWithMemory } from './server/ai/conversationMemory';
import { clusterContext } from './server/ai/clusterContext';
import { resolveAgentTarget, resolveRequestSessionId } from './server/cluster/sessionRequest';
import { annotateRuns, collectActiveJobIds, needsAutomaticOutputReview, needsSchedulerStateQuery, parseBjobsStates, reconcileRunsWithScheduler, seedPersistedTerminalStates } from './server/workflows/runAnnotate';
import { readWorkflowRun, reconcileWorkflowRunWithScheduler, updateWorkflowRun } from './server/workflows/workflowRunService';
import type { WorkflowRun } from './shared/workflowRun';
import { JobWakeQueue } from './server/ai/jobWakeQueue';
import { unresolvedQcFailures } from './shared/workflowQc';
import { importLegacyWorkflowRunIndex, readIndexedWorkflowRuns } from './server/workflows/workflowRunIndex';
import {
  addFormalWorkflowContinuations,
  handleFormalReconcileFailure,
  initFormalWorkflowContinuations,
  isFormalWorkflowReconcileDue,
  listPendingFormalWorkflowContinuations,
  markFormalWorkflowJobFinished,
  markFormalWorkflowResuming,
  markFormalWorkflowWaitingUser,
  removeFormalWorkflowContinuation,
  resetFormalWorkflowReconcileAttempts,
} from './server/workflows/formalWorkflowContinuations';
import {
  extractRunDirFromText,
  findLatestWorkflowExecutionContext,
  normalizeWorkflowExecutionContext,
  parseWorkflowExecutionContext,
} from './shared/workflowExecution';
import { ClusterConversationStore, ConversationStorageError } from './server/conversations/clusterConversations';
import { LocalConversationStore, filterConversationsByScope } from './server/conversations/localConversations';
import { mergeConversationMessagesForSave } from './server/conversations/conversationMerge';
import { registerClusterConversationRoutes } from './server/conversations/registerClusterConversationRoutes';
import { aggregateConversationLists, type AggregatedConversationSource } from './server/conversations/aggregateConversations';
import { ensureDemoConversationSeed } from './server/conversations/demoConversationSeed';
import type { AIMessage, AIProfile, SkillIndex, StructuredMemory } from './server/ai/types';
import { SftpFileService } from './server/files/sftpFileService';
import { QQBot, type QQBotConfig } from './server/bots/qqBot';
import { getTransferCredentials, setTransferCredentials, totpNow } from './server/transfers/transferCredentials';
import { decryptSecret, encryptSecret } from './server/secretBox';
import { TEAM_DEEPSEEK_MARKER } from './shared/aiProviderConfig';
import { selectAgentEngine } from './server/dsh/engineRouter';
import { cancelDshConversationSession, isDshNativeSlashCommand, runDshAgent } from './server/dsh/dshAgentRunner';
import { runLangGraphAgent } from './server/ai/langgraphRunner';
import { startKimiDeviceAuthorization, pollKimiToken, saveKimiOAuth, clearKimiOAuth, getValidKimiAccessToken } from './server/ai/kimiOAuth';
import { registerBridgeRoutes } from './server/dsh/bridgeRoutes';
import { isLocalBridgeRequest } from './server/dsh/bridgeAccess';
import { registerWebApiRoutes } from './server/webapis/registerWebApiRoutes';
import { registerMcpRoutes } from './server/mcp/registerMcpRoutes';
import { registerFigureStudioRoutes } from './server/figure-studio/registerFigureStudioRoutes';
import { registerSearchFigureRoute } from './server/figure-studio/searchFigure';
import {
  initBridgeState,
  getBridgeToken,
  getDshSessionBinding,
} from './server/dsh/bridgeState';
import { getSidecarRuntimeInfo, stopSidecar } from './server/dsh/dshSidecar';
import { normalizeWorkspace } from './server/dsh/workspace';
import { maybeResumeAgent } from './server/dsh/dshJobResumer';
import { addBindings, getBinding, initJobAgentBindings, listBindings, markResumed, rebindClusterJobs, removeBinding } from './server/dsh/jobAgentBindings';
import { cancelLegacyJobResumes, maybeResumeLegacyAgent } from './server/ai/legacyJobResumer';
import { registerLegacyJobBindings } from './server/ai/legacyJobBindings';
import { createJobEventHandler } from './server/notifications/jobEventHandler';
import { restoreJobAgentBindings } from './server/notifications/jobBindingRestore';
import { sendNotification, loadNotifyConfig } from './server/notifications/notifyService';
import { BoundedSessionStore } from './server/boundedSessionStore';
import { buildDshConversationKey, normalizeConversationContextKey } from './server/dsh/conversationScope';
import { isCompetitionRestrictedApiPath, normalizeTraceEdition } from './shared/edition';
import { buildReconnectCredentials } from './server/cluster/reconnectCredentials';
import { createWebAccess, readWebAccessConfig } from './server/webAccess';
import { JobSubmissionGuard } from './server/ai/jobSubmissionGuard';
import { PUBLIC_WORKER, workerAuthentication } from './server/publicWeb/policy';
import { ClusterWebState } from './server/publicWeb/clusterState';
import { installPublicFetch } from './server/publicWeb/egress';

// ── Environment & constants ─────────────────────────────────────────

const PORT = Number(process.env.PORT || 3017);
const NODE_ENV = process.env.NODE_ENV || 'development';
const DESKTOP_TOKEN = process.env.TRACE_DESKTOP_TOKEN;
const SESSION_SECRET = process.env.SESSION_SECRET || 'trace-dev-secret-change-in-production';
const webAccessConfig = readWebAccessConfig();
const APP_EDITION = normalizeTraceEdition(process.env.TRACE_EDITION);
const IS_COMPETITION_EDITION = APP_EDITION === 'competition';
const bridgeCredentials = !IS_COMPETITION_EDITION && !PUBLIC_WORKER ? getBridgeToken : undefined;
const webAccess = createWebAccess(webAccessConfig, bridgeCredentials);
const publicState = PUBLIC_WORKER ? new ClusterWebState(DATA_ROOT) : undefined;
if (PUBLIC_WORKER) installPublicFetch();

const USER_SKILLS_DIR = ensureDir(dataPath('skills'));
// 单例是刻意的：前台 Agent、正式流程续跑、legacy 续跑与 dsh 桥必须共享同一提交账本。
const jobSubmissionGuard = new JobSubmissionGuard(DATA_ROOT);
// asarUnpack 后，Electron 的 asar 补丁对 unpacked 条目的 readdirSync 会失效
//（本机实测：packed 的 lsf_skills 能扫、unpacked 的 skills 扫不出导致技能库空），
// 有 app.asar.unpacked 实路径时优先走实路径。
function preferUnpackedDir(p: string): string {
  const unpacked = p.replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`);
  if (unpacked !== p) {
    try {
      if (fs.existsSync(unpacked) && fs.statSync(unpacked).isDirectory()) return unpacked;
    } catch { /* ignore */ }
  }
  return p;
}
const APP_SKILLS_DIR = preferUnpackedDir(appPath('skills'));
const LSF_SKILLS_DIR = appPath('lsf_skills');
const DONAU_SKILLS_DIR = appPath('donau_skills');
const CONVERSATIONS_DIR = ensureDir(dataPath('conversations'));
const localConversationStore = new LocalConversationStore(CONVERSATIONS_DIR);

// ── Session management ──────────────────────────────────────────────

interface ActiveSession {
  id: string;
  cluster: ClusterSession;
  home: string;
  info: { host: string; port: number; username: string };
  /** 仅存于服务端内存，用于网络恢复后原 sessionId 重建 SSH。 */
  credentials: ClusterCredentials;
  /** 仅存于服务端内存的 TOTP 秘钥（不落盘），用于断线自动重连时生成全新动态验证码。 */
  totpSecret?: string;
  /** 上次认证消耗的 30 秒 TOTP 计数器，用于自动对齐下一时间窗口避免 PAM 防重放拒绝。 */
  lastUsedTotpCounter?: number;
  reconnectPromise?: Promise<void>;
  /** 终端 socket 连接，用于把 AI 执行的命令回显到用户终端 */
  socket?: Socket;
  /** SSH 重连成功后自动把已挂载终端绑定到新的 PTY 通道 */
  onReconnected?: () => void;
}

const sessions = new Map<string, ActiveSession>();

const pendingAiConfirmations = new CommandApprovals();
const pendingAiQuestions = new UserQuestions();
const pendingPlanReviews = new PlanReviews();
const steerQueue = new SteerQueue();
const formalWorkflowResumeLocks = new Set<string>();
const formalWorkflowWakeQueue = new JobWakeQueue();
/**
 * 正式流程续跑对账链路的 SSH 小 IO 超时。大 LSF 集群上登录节点繁忙时
 * cat/写 run.json 动辄超过默认 15s/20s，统一放宽到 90s；配套调度器查询
 * 用远端 `timeout 60` 自杀包装，本地放弃后远端进程也会退出。
 */
const FORMAL_RECONCILE_READ_TIMEOUT_MS = 90_000;
const FORMAL_RECONCILE_IO_TIMEOUTS = { readTimeoutMs: 90_000, writeTimeoutMs: 90_000 } as const;

function createSessionId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function getSession(sessionId: string | undefined): ActiveSession | undefined {
  if (!sessionId) return undefined;
  const s = sessions.get(sessionId);
  if (!s) return undefined;
  if (s.cluster.state !== 'connected') return undefined;
  return s;
}

function getKnownSession(sessionId: string | undefined): ActiveSession | undefined {
  return sessionId ? sessions.get(sessionId) : undefined;
}

function hasKnownSession(sessionId: string | undefined): boolean {
  return getKnownSession(sessionId) !== undefined;
}

function hasSession(sessionId: string | undefined): boolean {
  return getSession(sessionId) !== undefined;
}

function trackFormalWorkflowJobs(
  sessionId: string,
  workflowRun: { workflowId: string; runId: string; runDir: string; conversationId?: string; locale?: 'zh-CN' | 'en-US'; confirmationPolicy?: 'never' | 'dangerous' | 'state_changes' | 'every_command' } | undefined,
  jobIds: string[],
): void {
  jobWatcher.trackJobs(sessionId, jobIds);
  const session = getKnownSession(sessionId);
  if (!session || !workflowRun || jobIds.length === 0) return;
  addFormalWorkflowContinuations(jobIds, {
    workflowId: workflowRun.workflowId,
    runId: workflowRun.runId,
    runDir: workflowRun.runDir,
    sessionId,
    connection: session.info,
    conversationId: workflowRun.conversationId,
    locale: workflowRun.locale,
    confirmationPolicy: workflowRun.confirmationPolicy,
  });
}

/** 重启或重新登录后，用稳定的 host/user/port 找回尚未收尾的正式流程作业。 */
function restoreFormalWorkflowMonitoring(sessionId: string, session: ActiveSession): void {
  const pending = listPendingFormalWorkflowContinuations(session.info);
  if (pending.length === 0) return;
  jobWatcher.trackJobs(sessionId, pending.map(record => record.jobId));
  for (const record of pending) {
    if (record.terminalStatus) void reconcileFinishedWorkflowJob(sessionId, record.jobId, record.terminalStatus);
  }
  console.log('[workflow-continuation] restored %d jobs for %s', pending.length, session.info.username);
}

async function resumeFinishedFormalWorkflowRun(sessionId: string, run: any, jobId: string): Promise<boolean> {
  if (!run?.runDir || !needsAutomaticOutputReview(run) || formalWorkflowResumeLocks.has(run.runDir)) return false;
  const s = getSession(sessionId);
  if (!s) return false;
  const continuation = listPendingFormalWorkflowContinuations(s.info).find(record => record.runDir === run.runDir);
  if (continuation?.conversationId && findActiveRunByConversation(continuation.conversationId)) return false;
  if (unresolvedQcFailures(run).length) return false;
  const profile = loadServerAiProfile();
  if (!profile?.apiKey) {
    const paused = await updateWorkflowRun(s.cluster.exec.bind(s.cluster), s.home, run.runDir, {
      status: 'waiting_user',
      error: `作业 ${jobId} 已完成，但未找到可用 AI 配置，无法自动验收并继续。`,
    }, FORMAL_RECONCILE_IO_TIMEOUTS).catch(() => undefined);
    if (paused) emitWorkflowRunChanged(sessionId, paused);
    return true;
  }

  formalWorkflowResumeLocks.add(run.runDir);
  if (continuation) markFormalWorkflowResuming(continuation.id);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 10 * 60_000);
  timer.unref?.();
  try {
    const resumed = await updateWorkflowRun(s.cluster.exec.bind(s.cluster), s.home, run.runDir, {
      status: 'running',
      error: '',
    }, FORMAL_RECONCILE_IO_TIMEOUTS);
    emitWorkflowRunChanged(sessionId, resumed);
    if (unresolvedQcFailures(resumed).length) return true;
    let finalText = '';
    const statusWrites: Promise<unknown>[] = [];
    await runAgent({
      sid: sessionId,
      run: (_sid, command, timeout) => s.cluster.exec(command, timeout),
      runDetailed: (_sid, command, timeout) => s.cluster.execDetailed(command, timeout),
      getSftp: () => s.cluster.getSftp(),
      confirmCommand: async () => false,
      profile,
      home: s.home,
      scheduler: s.cluster.scheduler,
      moduleAvailable: s.cluster.moduleAvailable,
      installers: s.cluster.installers,
      clusterJobConfig: s.cluster.jobConfig,
      skillsDir: APP_SKILLS_DIR,
      lsfSkillDir: LSF_SKILLS_DIR,
      donauSkillDir: DONAU_SKILLS_DIR,
      userSkillsDir: USER_SKILLS_DIR,
      runtimeConfig: {
        planningPolicy: 'auto',
        confirmationPolicy: continuation?.confirmationPolicy || 'dangerous',
        pathPolicy: 'full_access',
        maxCommands: 40,
        maxSteps: 200,
      },
      workflowRun: {
        workflowId: resumed.workflowId,
        runId: resumed.runId,
        runDir: resumed.runDir,
        policy: 'isolated-run-v1',
      },
      onJobsSubmitted: jobIds => trackFormalWorkflowJobs(sessionId, {
        workflowId: resumed.workflowId,
        runId: resumed.runId,
        runDir: resumed.runDir,
        conversationId: continuation?.conversationId,
        locale: continuation?.locale,
        confirmationPolicy: continuation?.confirmationPolicy,
      }, jobIds),
      jobSubmissionGuard,
      conversationId: continuation?.conversationId,
      locale: continuation?.locale || 'zh-CN',
    }, {
      onText: () => {},
      onReason: () => {},
      onToolCall: (name) => console.log('[workflow-resume:%s] tool=%s', resumed.runId, name),
      onToolResult: () => {},
      onStep: () => {},
      onAsk: (question) => {
        statusWrites.push(updateWorkflowRun(s.cluster.exec.bind(s.cluster), s.home, resumed.runDir, {
          status: 'waiting_user',
          error: question,
        }, FORMAL_RECONCILE_IO_TIMEOUTS).then(next => emitWorkflowRunChanged(sessionId, next)).catch(() => {}));
      },
      onWorkflowRunChanged: next => emitWorkflowRunChanged(sessionId, next),
      onDone: text => { finalText = text; },
      onErr: error => {
        console.error('[workflow-resume:%s] error=%s', resumed.runId, error);
        statusWrites.push(updateWorkflowRun(s.cluster.exec.bind(s.cluster), s.home, resumed.runDir, {
          status: 'waiting_user',
          error: `自动续跑失败：${error}`,
        }, FORMAL_RECONCILE_IO_TIMEOUTS).then(next => emitWorkflowRunChanged(sessionId, next)).catch(() => {}));
      },
      sig: () => abort.signal,
    }, [{
      role: 'user',
      content: `后台监控确认作业 ${jobId} 已结束。请读取当前步骤的真实日志和预期输出，验证退出结果与 QC；证据充分后更新该步骤为 done 并继续后续步骤。若输出失败则标记 failed；若缺少决定性信息则 ask_user。`,
    }]);
    await Promise.all(statusWrites);
    if (continuation?.conversationId) {
      const latest = await readWorkflowRun(s.cluster.exec.bind(s.cluster), s.home, resumed.runDir, FORMAL_RECONCILE_READ_TIMEOUT_MS);
      const answer = finalText && !finalText.startsWith('__') ? finalText : (latest.error || `流程当前状态：${latest.status}，步骤 ${latest.currentStep}/${latest.totalSteps}。`);
      await appendJobResumeConversation(continuation.conversationId, [
        { role: 'system', content: `后台作业 ${jobId} 结束，已触发同一 RUN 的输出核验与续跑；实际状态见下方。` },
        { role: 'assistant', content: answer },
      ], sessionId);
      emitClusterEvent(sessionId, 'ai:resumed', { conversationId: continuation.conversationId, jobId, preview: answer.slice(0, 200) });
    }
    return true;
  } finally {
    clearTimeout(timer);
    formalWorkflowResumeLocks.delete(run.runDir);
  }
}

/** 作业监控器的后台完成事件同步到对应流程步骤；无需保持流程页面打开。 */
async function reconcileFinishedWorkflowJob(sessionId: string, jobId: string, status: 'DONE' | 'EXIT'): Promise<void> {
  const s = getSession(sessionId);
  if (!s) return;
  const continuationRecords = markFormalWorkflowJobFinished(s.info, jobId, status, sessionId);
  for (const record of continuationRecords) {
    await formalWorkflowWakeQueue.enqueue(`${record.connectionKey}:${record.runDir}`, jobId, async () => {
      // 重试期间给流程面板的瞬时提示用最近一次成功读到的 run（不写盘，
      // 避免覆盖 SCHEDULER_REVIEW_PENDING 等状态机约定字段）。
      let lastKnownRun: WorkflowRun | undefined;
      try {
        // Use the exact durable binding, not a truncated recent-run index.
        const run = await readWorkflowRun(s.cluster.exec.bind(s.cluster), s.home, record.runDir, FORMAL_RECONCILE_READ_TIMEOUT_MS);
        lastKnownRun = run;
        const ids = collectActiveJobIds([run]);
        // 先用可信的持久化终态（续跑记录 + run.jobStates 里的调度器终态）预填；
        // 全部到齐时跳过调度器补查——大集群上这次 bjobs/sacct 是主要超时来源。
        const states = seedPersistedTerminalStates(run, listPendingFormalWorkflowContinuations(s.info));
        if (ids.length && needsSchedulerStateQuery(run, states)) {
          const output = await s.cluster.exec(
            `if command -v bjobs >/dev/null 2>&1; then timeout 60 bjobs -a -noheader -o "jobid stat" ${ids.join(' ')} 2>/dev/null; ` +
            `elif command -v sacct >/dev/null 2>&1; then timeout 60 sacct -n -X -j ${ids.join(',')} --format=JobIDRaw,State 2>/dev/null; fi; true`, 90_000,
          ).catch(() => '');
          for (const [id, state] of parseBjobsStates(output)) states.set(id, state);
        }
        states.set(jobId, status);
        const after = await reconcileWorkflowRunWithScheduler(s.cluster.exec.bind(s.cluster), s.home, run.runDir, states, FORMAL_RECONCILE_IO_TIMEOUTS);
        lastKnownRun = after;
        resetFormalWorkflowReconcileAttempts(record.id);
        emitWorkflowRunChanged(sessionId, after);
        if (['done', 'failed', 'cancelled'].includes(after.status)) {
          removeFormalWorkflowContinuation(record.id);
          return;
        }
        // 暗死路修复：补查后仍有作业状态无法确认时，写一条可见提示，而不是静默返回。
        if (!after.error) {
          const unknownIds = collectActiveJobIds([after]).filter(id => (after.jobStates?.[id] || 'UNKNOWN') === 'UNKNOWN');
          if (unknownIds.length > 0) {
            const hinted = await updateWorkflowRun(s.cluster.exec.bind(s.cluster), s.home, run.runDir, {
              error: `等待调度器核实其余 ${unknownIds.length} 个作业（${unknownIds.slice(0, 5).join(', ')}${unknownIds.length > 5 ? '…' : ''}）的状态；核实后自动继续，无需操作。`,
            }, FORMAL_RECONCILE_IO_TIMEOUTS);
            lastKnownRun = hinted;
            emitWorkflowRunChanged(sessionId, hinted);
          }
        }
        if (!needsAutomaticOutputReview(after)) {
          if (['waiting_user', 'blocked_env'].includes(after.status)) markFormalWorkflowWaitingUser(record.id);
          return;
        }
        if (record.resumeCount >= 3) {
          const paused = await updateWorkflowRun(s.cluster.exec.bind(s.cluster), s.home, record.runDir, {
            status: 'waiting_user', error: '自动验收多次失败，已暂停。请检查具体日志与 AI 配置后从断点恢复；未重复提交作业。',
          }, FORMAL_RECONCILE_IO_TIMEOUTS);
          emitWorkflowRunChanged(sessionId, paused);
          markFormalWorkflowWaitingUser(record.id);
          return;
        }
        const started = await resumeFinishedFormalWorkflowRun(sessionId, after, jobId);
        if (!started) return; // Busy/offline: retain job_finished for the next recovery sweep.
        const latest = await readWorkflowRun(s.cluster.exec.bind(s.cluster), s.home, record.runDir, FORMAL_RECONCILE_READ_TIMEOUT_MS);
        if (['waiting_user', 'blocked_env'].includes(latest.status)) markFormalWorkflowWaitingUser(record.id);
        else removeFormalWorkflowContinuation(record.id);
      } catch (err) {
        // 对账失败：计数并退避重排；连续失败到上限后转 waiting_user 暂停并通知用户。
        console.warn('[workflow-continuation] reconciliation deferred: %s', err instanceof Error ? err.message : String(err));
        const failure = await handleFormalReconcileFailure(record, {
          pauseRun: async (runDir, error) => {
            const paused = await updateWorkflowRun(s.cluster.exec.bind(s.cluster), s.home, runDir, { status: 'waiting_user', error }, FORMAL_RECONCILE_IO_TIMEOUTS);
            emitWorkflowRunChanged(sessionId, paused);
          },
          notify: notifyJobResume,
        });
        if (failure.action === 'retry') {
          // Keep the durable event pending. A failed read is not a request for user input.
          markFormalWorkflowJobFinished(s.info, jobId, status, sessionId);
          if (lastKnownRun) {
            emitWorkflowRunChanged(sessionId, {
              ...lastKnownRun,
              error: `自动续跑因集群响应缓慢重试中（第 ${failure.attempts} 次）；集群恢复后会自动继续，无需操作。`,
            });
          }
        }
      }
    });
  }
}

// Recover a terminal event lost during a disconnect, index read failure or busy foreground turn.
// 失败的记录按 reconcileAttempts 退避（45s→2min→5min→15min），不再每 45s 无差别重放。
const formalContinuationTimer = setInterval(() => {
  for (const [sessionId, session] of sessions) {
    if (session.cluster.state !== 'connected') continue;
    for (const record of listPendingFormalWorkflowContinuations(session.info)) {
      if (record.state === 'job_finished' && record.terminalStatus && isFormalWorkflowReconcileDue(record)) {
        void reconcileFinishedWorkflowJob(sessionId, record.jobId, record.terminalStatus);
      }
    }
  }
}, 45_000);
formalContinuationTimer.unref?.();

/** dsh/legacy 唤醒与后台（detached）运行共用的对话回写：把续跑系统消息与 AI 回答追加到对话存档。
 *  对话按计算目标物理分存：带 sessionId 的集群对话写到该集群的远程库，否则写本地库。 */
const appendJobResumeConversation = async (
  conversationId: string,
  messages: Array<{ role: string; content: string; thoughtSteps?: Array<{ step: number; content: string }> }>,
  sessionId?: string,
  extra?: { dshSessionId?: string },
): Promise<boolean> => {
  try {
    let store: AnyConversationStore = localConversationStore;
    if (sessionId && sessionId !== 'local-workbench') {
      if (hasKnownSession(sessionId) && !hasSession(sessionId)) {
        await ensureSessionConnected(sessionId, 10_000).catch(() => undefined);
      }
      const s = getSession(sessionId);
      if (!s) return false;
      store = await ensureClusterArchives(s);
    }
    const record = await store.get(conversationId);
    if (!record) return false;
    for (const message of messages as AIMessage[]) {
      if (message.role === 'system' && message.content.startsWith(AGENT_PLAN_CHECKPOINT + ' ')) {
        const plan = findLatestAgentPlanCheckpoint([message]);
        if (plan) record.messages = upsertAgentPlanCheckpoint(record.messages as AIMessage[], plan);
      } else (record.messages as AIMessage[]).push(message);
    }
    if (extra?.dshSessionId) {
      (record as ConversationRecord).dshSessionId = extra.dshSessionId;
    }
    await store.save(enrichConversation(record as ConversationRecord));
    return true;
  } catch (err) {
    console.warn('[job-resume] appendConversation 失败: %s', err instanceof Error ? err.message : String(err));
    return false;
  }
};

async function readJobResumeConversation(conversationId: string, sessionId: string): Promise<{ messages: AIMessage[]; summary?: string } | null> {
  if (hasKnownSession(sessionId) && !hasSession(sessionId)) {
    await ensureSessionConnected(sessionId, 10_000).catch(() => undefined);
  }
  const s = getSession(sessionId);
  if (!s) return null;
  try {
    const store = await ensureClusterArchives(s);
    const record = await store.get(conversationId);
    return record ? { messages: record.messages as AIMessage[], summary: record.summary } : null;
  } catch (err) {
    console.warn('[job-resume] 读取对话存档失败（将无历史上下文继续）: %s', err instanceof Error ? err.message : String(err));
    return null;
  }
}

/** 实时作业续跑运行态（内存态，供监控条与作业面板展示"正在自动续跑 / 已完成 / 失败"） */
const liveJobResumeStates = new Map<string, { state: 'resuming' | 'resumed' | 'error'; detail?: string; updatedAt: number }>();

function listMonitoredJobs(filterSessionId?: string) {
  const out: Array<{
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
  }> = [];
  const seen = new Set<string>();

  for (const b of listBindings()) {
    if (filterSessionId && b.sshSessionId !== filterSessionId) continue;
    const sess = getKnownSession(b.sshSessionId);
    if (!sess) continue;
    const key = `${b.sshSessionId}:${b.jobId}`;
    const live = liveJobResumeStates.get(key);
    // 已完成续跑且超过 15 分钟的历史绑定不再占位监控列表
    if (b.resumeCount > 0 && (!live || (live.state === 'resumed' && Date.now() - live.updatedAt > 15 * 60_000))) {
      continue;
    }
    seen.add(key);
    out.push({
      jobId: b.jobId,
      sessionId: b.sshSessionId,
      host: sess.info.host,
      username: sess.info.username,
      conversationId: b.conversationId,
      conversationKey: b.conversationKey,
      engine: b.engine === 'dsh' ? 'dsh' : 'legacy',
      submittedAt: b.submittedAt,
      resumeCount: b.resumeCount,
      state: live?.state || (b.resumeCount > 0 ? 'resumed' : 'watching'),
      detail: live?.detail,
    });
  }

  for (const sess of sessions.values()) {
    if (filterSessionId && sess.id !== filterSessionId) continue;
    for (const wf of listPendingFormalWorkflowContinuations(sess.info)) {
      const key = `${sess.id}:${wf.jobId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        jobId: wf.jobId,
        sessionId: sess.id,
        host: sess.info.host,
        username: sess.info.username,
        conversationId: wf.conversationId,
        engine: 'workflow',
        submittedAt: wf.submittedAt,
        resumeCount: wf.resumeCount,
        workflowId: wf.workflowId,
        runId: wf.runId,
        runDir: wf.runDir,
        state: wf.state === 'resuming' ? 'resuming' : 'watching',
      });
    }
  }

  return out.sort((a, b) => b.submittedAt - a.submittedAt);
}

function emitJobBindingsUpdated(sessionId: string): void {
  emitClusterEvent(sessionId, 'job:bindings-updated', {
    bindings: listMonitoredJobs(sessionId),
    allBindings: listMonitoredJobs(),
  });
}

/** dsh/legacy 唤醒共用的外部通知（notify-config/飞书逻辑保持不变）。 */
const notifyJobResume = async (title: string, content: string): Promise<void> => {
  try {
    const cfg = await loadNotifyConfig();
    if (cfg?.enabled) await sendNotification(cfg, title, content);
  } catch (err) {
    console.warn('[job-resume] notify 失败: %s', err instanceof Error ? err.message : String(err));
  }
};

const runLegacyJobResume = (evt: { sessionId: string; jobId: string; status: string; excerpt?: string }) =>
  maybeResumeLegacyAgent(evt, {
    getBinding,
    markResumed,
    getSession: sid => {
      const s = getSession(sid);
      return s ? {
        home: s.home,
        exec: s.cluster.exec.bind(s.cluster),
        execDetailed: s.cluster.execDetailed.bind(s.cluster),
        getSftp: () => s.cluster.getSftp(),
        scheduler: s.cluster.scheduler,
        moduleAvailable: s.cluster.moduleAvailable,
        installers: s.cluster.installers,
        jobConfig: s.cluster.jobConfig,
      } : undefined;
    },
    loadProfile: loadServerAiProfile,
    skillsDir: APP_SKILLS_DIR,
    lsfSkillDir: LSF_SKILLS_DIR,
    donauSkillDir: DONAU_SKILLS_DIR,
    userSkillsDir: USER_SKILLS_DIR,
    appendConversation: appendJobResumeConversation,
    loadConversation: readJobResumeConversation,
    onResumeStateChange: ({ sessionId: sid, jobId, state, detail }) => {
      liveJobResumeStates.set(`${sid}:${jobId}`, { state, detail, updatedAt: Date.now() });
      emitJobBindingsUpdated(sid);
    },
    emitToUi: (sid, payload) => {
      emitClusterEvent(sid, 'ai:resumed', (payload && typeof payload === 'object' ? payload : { payload }) as Record<string, unknown>);
    },
    notify: notifyJobResume,
    onJobsSubmitted: (binding, jobIds) => {
      // 唤醒轮里新提交的作业：继续跟踪并续登到原对话，保持监控闭环。
      jobWatcher.trackJobs(binding.sshSessionId, jobIds);
      try {
        const sess = getKnownSession(binding.sshSessionId);
        const connKey = binding.connectionKey || (sess ? `${sess.info.username}@${sess.info.host}:${sess.info.port}` : undefined);
        registerLegacyJobBindings(binding.sshSessionId, jobIds, {
          connectionKey: connKey,
          conversationKey: binding.conversationKey,
          conversationId: binding.conversationId,
          workspace: binding.workspace,
          confirmationPolicy: binding.confirmationPolicy,
          profile: binding.profile,
          locale: binding.locale,
        });
        emitJobBindingsUpdated(binding.sshSessionId);
      } catch (err) {
        console.warn('[job-bind] legacy 续跑作业绑定登记失败: %s', err instanceof Error ? err.message : String(err));
      }
    },
    isConversationBusy: ({ conversationId, conversationKey }) => {
      const ctxPart = conversationKey.includes(':') ? conversationKey.slice(conversationKey.indexOf(':') + 1) : undefined;
      return Boolean(findActiveRunByConversation(conversationId, ctxPart));
    },
    jobSubmissionGuard,
  });

const runDshJobResume = (evt: { sessionId: string; jobId: string; status: string }) =>
  maybeResumeAgent(
    evt,
    {
      dataRoot: DATA_ROOT,
      pluginSourceDir: appPath('vendor', 'dsh-plugin'),
      skillDirs: [APP_SKILLS_DIR, USER_SKILLS_DIR, LSF_SKILLS_DIR, DONAU_SKILLS_DIR, path.join(APP_SKILLS_DIR, 'bio'), path.join(APP_SKILLS_DIR, 'hpc'), path.join(APP_SKILLS_DIR, 'scientific-agent-skills')],
      traceBaseUrl: `http://127.0.0.1:${PORT}`,
      getBinding,
      markResumed,
      exec: (sid, cmd, timeout) => {
        const s = getSession(sid);
        if (!s) return Promise.reject(new Error('no cluster session'));
        return s.cluster.exec(cmd, timeout);
      },
      appendConversation: appendJobResumeConversation,
      emitToUi: (sid, payload) => {
        liveJobResumeStates.set(`${sid}:${evt.jobId}`, { state: 'resumed', updatedAt: Date.now() });
        emitClusterEvent(sid, 'ai:resumed', (payload && typeof payload === 'object' ? payload : { payload }) as Record<string, unknown>);
        emitJobBindingsUpdated(sid);
      },
      notify: notifyJobResume,
      onJobsSubmitted: (binding, jobIds) => {
        addBindings(jobIds, binding);
        jobWatcher.trackJobs(binding.sshSessionId, jobIds);
        emitJobBindingsUpdated(binding.sshSessionId);
      },
    },
  );

jobWatcher.configure({
  emitEvent: createJobEventHandler({
    reconcileWorkflow: (sessionId, jobId, status) => {
      void reconcileFinishedWorkflowJob(sessionId, jobId, status);
    },
    // 同步推送到终端房间 + 全局应用事件房间，无需用户打开隐藏终端也能实时收到！
    emitToRoom: (sessionId, eventName, payload) => {
      emitClusterEvent(sessionId, eventName, (payload && typeof payload === 'object' ? payload : { payload }) as Record<string, unknown>);
    },
    // Agent 外圈闭合：若该作业登记过 dsh 绑定，向同一 dsh 会话注入续跑消息。
    resumeDshAgent: evt => {
      liveJobResumeStates.set(`${evt.sessionId}:${evt.jobId}`, { state: 'resuming', updatedAt: Date.now() });
      emitJobBindingsUpdated(evt.sessionId);
      void runDshJobResume(evt);
    },
    // legacy(内置)引擎绑定：不走 dsh，直接向内置 runAgent 投唤醒 prompt 续跑原对话。
    resumeLegacyAgent: evt => {
      void runLegacyJobResume(evt);
    },
  }),
  // 首轮基线例外：挂着未唤醒绑定的作业（重启恢复期间结束的）首轮即终态也要发事件。
  hasPendingBinding: (sessionId, jobId) => {
    const binding = getBinding(jobId, sessionId);
    const session = getKnownSession(sessionId);
    return Boolean(binding && binding.resumeCount === 0) || Boolean(session &&
      listPendingFormalWorkflowContinuations(session.info).some(record => record.jobId === jobId));
  },
});

interface CreateSessionSuccess {
  success: true;
  sessionId: string;
  home: string;
}

interface CreateSessionError {
  success: false;
  error: string;
  code?: string;
  fingerprint?: string;
  expected?: string;
  actual?: string;
}

async function createSession(
  credentials: ClusterCredentials,
  totpSecret?: string,
): Promise<CreateSessionSuccess | CreateSessionError> {
  const normalizedCredentials: ClusterCredentials = {
    ...credentials,
    host: credentials.host.trim(),
    username: credentials.username.trim(),
    verificationCode: credentials.verificationCode.trim(),
  };
  const cluster = new ClusterSession();

  try {
    await cluster.connect(normalizedCredentials, async (fingerprint) => {
      // Browser form path already provides expectedFingerprint; this callback
      // is only reached when expectedFingerprint is missing (first connect).
      // We reject here and let the caller surface the fingerprint requirement.
      return false;
    });
  } catch (err: any) {
    cluster.close();
    if (err instanceof HostFingerprintRequiredError) {
      return {
        success: false,
        error: '首次连接需要确认主机指纹',
        code: err.code,
        fingerprint: err.fingerprint,
      };
    }
    if (err instanceof HostFingerprintMismatchError) {
      return {
        success: false,
        error: '主机指纹与已信任的不符',
        code: err.code,
        expected: err.expected,
        actual: err.actual,
      };
    }
    return {
      success: false,
      error: formatLoginFailure({ output: err?.message || String(err) }),
    };
  }

  let home: string;
  try {
    home = await cluster.getHomeDirectory();
  } catch (error) {
    cluster.close();
    console.warn('[SSH] home lookup failed after authentication:', error instanceof Error ? error.message : 'unknown error');
    return { success: false, code: 'REMOTE_HOME_UNAVAILABLE', error:
      'SSH 认证已通过，但未能读取集群主目录。请稍后重试；如持续出现，请检查登录节点及主目录存储是否响应。' };
  }

  // 多集群标签页：会话共存，仅在上限时淘汰最旧的会话。
  // 有活跃/暂停传输的会话不淘汰（jobWatcher 也同步不停）：淘汰会连 SSH 一起杀掉
  // 几个小时的大文件传输。全部会话都有传输时暂时突破上限，也不杀传输。
  const MAX_CLUSTER_SESSIONS = 8;
  while (sessions.size >= MAX_CLUSTER_SESSIONS) {
    const evictId = pickSessionToEvict(sessions.keys(), hasActiveTransfersForSession);
    if (!evictId) break;
    autoReconnector.cancel(evictId);
    sessions.get(evictId)?.cluster.close();
    sessions.delete(evictId);
    jobWatcher.stop(evictId);
    workflowRunSnapshotCache.delete(evictId);
    clusterContext.clearCache(evictId);
    clearClusterSkillsCache(evictId);
  }

  const cleanTotpSecret = typeof totpSecret === 'string' ? totpSecret.trim() : '';
  if (cleanTotpSecret || normalizedCredentials.password) {
    setTransferCredentials(
      normalizedCredentials.host,
      normalizedCredentials.port,
      normalizedCredentials.username,
      normalizedCredentials.password,
      cleanTotpSecret,
    );
  }

  const sessionId = createSessionId();
  sessions.set(sessionId, {
    id: sessionId,
    cluster,
    home,
    info: {
      host: normalizedCredentials.host,
      port: normalizedCredentials.port,
      username: normalizedCredentials.username,
    },
    credentials: { ...normalizedCredentials, verificationCode: '' },
    ...(cleanTotpSecret ? { totpSecret: cleanTotpSecret } : {}),
    ...(normalizedCredentials.verificationCode ? { lastUsedTotpCounter: Math.floor(Date.now() / 1000 / 30) } : {}),
  });
  cluster.on('disconnected', (details?: { reason?: string }) => {
    const current = sessions.get(sessionId);
    if (current?.cluster === cluster) {
      const reason = details?.reason || 'unknown';
      console.error(
        '[SSH:%s] session disconnected host=%s user=%s reason=%s',
        sessionId,
        normalizedCredentials.host,
        normalizedCredentials.username,
        reason,
      );
      jobWatcher.stop(sessionId);
      workflowRunSnapshotCache.delete(sessionId);
      const disconnectMessage = reason === 'local-close'
        ? 'SSH 连接已关闭。'
        : 'SSH 主连接已断开，系统正在尝试自动恢复；也可点击手动重连。已提交的调度器作业不受影响。';
      io.to(workflowRunRoom(sessionId)).emit('ssh:disconnected', {
        sessionId,
        reason,
        error: disconnectMessage,
      });
      if (reason !== 'local-close') {
        autoReconnector.schedule(sessionId, reason, disconnectMessage);
      } else {
        autoReconnector.cancel(sessionId);
      }
    }
  });
  autoReconnector.markConnected(sessionId);

  return { success: true, sessionId, home };
}

// ── Express app ─────────────────────────────────────────────────────

const app = express();
// Only a minimal liveness probe is public; application APIs remain behind web authentication.
app.get('/healthz', (_req, res) => res.json({ status: 'ok' }));
const httpServer = createServer(app);
const io = new SocketIOServer(httpServer, {
  path: '/socket.io',
  cors: { origin: webAccessConfig.enabled ? webAccessConfig.origin || false : '*' },
  allowRequest: (req, callback) => callback(null,
    (!DESKTOP_TOKEN || req.headers['x-trace-desktop-token'] === DESKTOP_TOKEN)
      && (!webAccessConfig.enabled || webAccess.originAllowed(req.headers.origin))),
});

const WORKFLOW_RUN_UPDATED_EVENT = 'workflow:run-updated';
const APP_EVENTS_ROOM = 'app-events';
const workflowRunRoom = (sessionId: string) => `workflow-runs:${sessionId}`;
const workflowRunSnapshotCache = new Map<string, { expiresAt: number; runs: unknown[] }>();

/**
 * 统一事件广播：同时推送给该会话的终端房间（若已打开）与应用级常驻事件通道（APP_EVENTS_ROOM），
 * 确保用户在 TRACE Lab 聊天/作业界面（从未点开隐藏终端）也能实时收到作业完成、自动续跑与流程更新。
 */
function emitClusterEvent(sessionId: string, eventName: string, payload: Record<string, unknown>): void {
  const enriched = { ...payload, sessionId };
  io.to(workflowRunRoom(sessionId)).emit(eventName, enriched);
  io.to(APP_EVENTS_ROOM).emit(eventName, enriched);
}

function buildClusterStatusPayload(sessionId: string, active?: ActiveSession): ClusterStatusEvent | null {
  const session = active ?? getKnownSession(sessionId);
  if (!session) return null;
  const isConnected = session.cluster.state === 'connected';
  const meta = autoReconnector.getMeta(sessionId, isConnected);
  return {
    sessionId,
    host: session.info.host,
    port: session.info.port,
    username: session.info.username,
    home: session.home,
    ...meta,
    state: isConnected ? 'connected' : meta.state,
  };
}

function listAllClusterStatuses(): ClusterStatusEvent[] {
  const result: ClusterStatusEvent[] = [];
  for (const [id, active] of sessions) {
    const payload = buildClusterStatusPayload(id, active);
    if (payload) result.push(payload);
  }
  return result;
}

function resolveSessionTotpSecret(active: ActiveSession): string {
  if (active.totpSecret?.trim()) return active.totpSecret.trim();
  const inMemory = getTransferCredentials(active.info.host, active.info.port, active.info.username);
  return inMemory?.totpSecret?.trim() || '';
}

const autoReconnector = new ClusterAutoReconnector({
  canReconnect: (sessionId) => {
    const active = getKnownSession(sessionId);
    return Boolean(active && active.cluster.state !== 'connected');
  },
  hasSavedTotp: (sessionId) => {
    const active = getKnownSession(sessionId);
    return active ? Boolean(resolveSessionTotpSecret(active)) : false;
  },
  isLikelyOtpSession: (sessionId) => {
    const active = getKnownSession(sessionId);
    if (!active) return true;
    return Boolean(active.cluster.lastAuthPromptedOtp || active.cluster.everPromptedOtp);
  },
  getTotpCooldownMs: (sessionId) => {
    const active = getKnownSession(sessionId);
    if (!active || active.lastUsedTotpCounter === undefined) return 0;
    const nowSec = Math.floor(Date.now() / 1000);
    const currentCounter = Math.floor(nowSec / 30);
    if (currentCounter !== active.lastUsedTotpCounter) return 0;
    const remainSec = 30 - (nowSec % 30);
    return remainSec * 1000 + 1_500;
  },
  reconnect: async (sessionId) => {
    const active = getKnownSession(sessionId);
    if (!active) throw new Error('SSH session not found');
    await reconnectKnownSession(sessionId, active);
  },
  onStatusChange: (sessionId, meta) => {
    const active = getKnownSession(sessionId);
    if (!active) return;
    const payload: ClusterStatusEvent = {
      sessionId,
      host: active.info.host,
      port: active.info.port,
      username: active.info.username,
      home: active.home,
      ...meta,
      state: active.cluster.state === 'connected' ? 'connected' : meta.state,
    };
    io.emit('cluster:status', payload);
    if (payload.state === 'reconnecting') {
      io.to(workflowRunRoom(sessionId)).emit('ssh:reconnecting', payload);
    } else if (payload.state === 'connected') {
      io.to(workflowRunRoom(sessionId)).emit('ssh:reconnected', payload);
    } else {
      io.to(workflowRunRoom(sessionId)).emit('ssh:disconnected', payload);
    }
  },
});

/** 单个运行记录的增量事件；客户端无需为一个步骤变化重新扫描整个集群。 */
function emitWorkflowRunChanged(sessionId: string, run: unknown): void {
  workflowRunSnapshotCache.delete(sessionId);
  emitClusterEvent(sessionId, WORKFLOW_RUN_UPDATED_EVENT, { run });
}

const sessionMiddleware = session({
  secret: SESSION_SECRET,
  store: new BoundedSessionStore({
    maxSessions: 256,
    ttlMs: 7 * 24 * 60 * 60 * 1000,
  }),
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: webAccessConfig.enabled && process.env.TRACE_WEB_COOKIE_SECURE === '1',
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  },
});

if (webAccessConfig.enabled && process.env.TRACE_TRUST_PROXY === '1') app.set('trust proxy', 1);
if (PUBLIC_WORKER) app.set('trust proxy', 'loopback');
app.use(sessionMiddleware);
app.use(workerAuthentication);
// Desktop mode protects every application API; /healthz and static assets stay public.
app.use('/api', requireDesktopToken);
app.use(webAccess.middleware);
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true }));
// Private working files are just a cache. A successful mutation ACK requires a remote commit.
app.use((req, res, next) => {
  if (!publicState) return next();
  const json = res.json.bind(res);
  res.json = ((body: unknown) => {
    void publicState.flush().then(() => json(body), () => {
      if (!res.headersSent) res.status(503);
      json({ success: false, error: '集群持久保存失败，操作尚未确认；请检查连接或重新登录，未回退到服务器共享存储' });
    });
    return res;
  }) as typeof res.json;
  next();
});

// 竞赛版保留完整流程能力，仅移除 dsh。服务端同时拒绝 dsh 桥接
// API，避免旧页面缓存、插件或手工请求绕过产品边界。
app.use((req, res, next) => {
  if (IS_COMPETITION_EDITION && isCompetitionRestrictedApiPath(req.path)) {
    res.status(404).json({ error: '竞赛版不包含 DSH 桥接功能' });
    return;
  }
  next();
});

app.get('/api/app-info', (_req, res) => {
  res.json({
    edition: APP_EDITION,
    capabilities: {
      cluster: true,
      terminal: true,
      fileTransfer: true,
      filePreview: true,
      nativeAgent: true,
      workflowDevelopment: true,
      dsh: !IS_COMPETITION_EDITION && !PUBLIC_WORKER,
      localWorkspace: !PUBLIC_WORKER,
    },
  });
});

// Desktop-token guard for Electron-initiated endpoints.
function requireDesktopToken(req: Request, res: Response, next: () => void): void {
  if (!DESKTOP_TOKEN) {
    next();
    return;
  }
  const token = req.get('X-TRACE-Desktop-Token');
  if (token !== DESKTOP_TOKEN && !isLocalBridgeRequest(req, bridgeCredentials)) {
    res.status(403).json({ error: 'Forbidden: invalid desktop token' });
    return;
  }
  next();
}

// ── Login / logout ──────────────────────────────────────────────────

async function handleLogin(
  req: Request,
  res: Response,
  credentials: ClusterCredentials,
  incomingJobConfig?: unknown,
  totpSecret?: string,
): Promise<void> {
  const result = await createSession(credentials, totpSecret);
  if (result.success === false) {
    const status = result.code === 'HOST_FINGERPRINT_REQUIRED' ? 428
      : result.code === 'HOST_FINGERPRINT_MISMATCH' ? 409
      : result.code === 'REMOTE_HOME_UNAVAILABLE' ? 503 : 401;
    res.status(status).json(result);
    return;
  }

  (req.session as any).sshSessionId = result.sessionId;
  // 启动作业完成监控（轮询 bjobs/squeue，检测 DONE/EXIT 后触发通知）。
  // 此前这里从未接线，导致"测试通知能收到、真实作业完成不通知"。
  const s = getSession(result.sessionId);
  if (s) {
    const connKey = `${credentials.username}@${credentials.host}:${credentials.port}`;
    if (publicState) {
      try {
        await publicState.attach(new SftpFileService(s.cluster.getSftp(), s.home, s.cluster.exec.bind(s.cluster)), s.home, s.cluster.exec.bind(s.cluster));
      } catch {
        s.cluster.close(); sessions.delete(result.sessionId);
        res.status(503).json({ success: false, error: '集群用户目录无法读取或持久保存网页数据；请检查权限，未建立网页会话' });
        return;
      }
    }
    // 桌面端与本地网页端同样在每次登录/重连时按账号@主机重绑历史未完成的作业，
    // 避免重启应用或重新连接集群后，先前提交的作业绑定永久失联！
    rebindClusterJobs(result.sessionId, connKey);
    // 按集群账号加载/保存任务配置；登录时明确指定的调度器优先于自动探测，
    // 并在首次连接或缓存过期时自动探测该集群的真实队列/分区、账号与 CPU/GPU 画像。
    const accountKey = schedulerTagKey({ username: credentials.username, host: credentials.host, port: credentials.port });
    let jobConfig: ClusterJobConfig = createDefaultClusterJobConfig();
    try {
      if (incomingJobConfig && typeof incomingJobConfig === 'object') {
        jobConfig = await saveClusterJobConfig(accountKey, incomingJobConfig);
      } else {
        jobConfig = (await loadClusterJobConfig(accountKey)) ?? createDefaultClusterJobConfig();
      }
    } catch { /* 任务配置读取失败不阻塞登录 */ }

    try {
      if (jobConfig.scheduler && jobConfig.scheduler !== 'auto') {
        const explicitKind: SchedulerKind = jobConfig.scheduler;
        const cachedTag = await loadSchedulerTag(accountKey);
        let hasModule = cachedTag?.hasModule;
        let installers = cachedTag?.installers;
        if (hasModule === undefined) {
          try {
            const envProbe = parseSchedulerProbe(await s.cluster.exec(SCHEDULER_PROBE_COMMAND, 15_000));
            hasModule = envProbe.hasModule;
            installers = envProbe.installers;
          } catch { /* 探测环境失败不阻塞显式调度器生效 */ }
        }
        await saveSchedulerTag(accountKey, { kind: explicitKind, hasModule, installers });
        s.cluster.scheduler = explicitKind;
        s.cluster.moduleAvailable = hasModule;
        s.cluster.installers = installers;
      } else {
        const tag = await resolveAccountScheduler(
          { username: credentials.username, host: credentials.host, port: credentials.port },
          (cmd, timeout) => s.cluster.exec(cmd, timeout),
        );
        s.cluster.scheduler = tag.kind;
        s.cluster.moduleAvailable = tag.hasModule;
        s.cluster.installers = tag.installers;
      }
    } catch { /* 探测失败不阻塞登录 */ }

    try {
      const effectiveSched = s.cluster.scheduler;
      if (effectiveSched && effectiveSched !== 'unknown') {
        const stale = !jobConfig.probed
          || jobConfig.probed.scheduler !== effectiveSched
          || !jobConfig.probed.probedAt
          || (Date.now() - jobConfig.probed.probedAt > 6 * 3600_000);
        if (stale) {
          const probed = await probeClusterCapabilities(
            (cmd, timeout) => s.cluster.exec(cmd, timeout),
            effectiveSched,
            { hasModule: s.cluster.moduleAvailable, installers: s.cluster.installers },
          );
          jobConfig = await patchClusterJobConfig(accountKey, { probed });
        }
      }
      s.cluster.jobConfig = jobConfig;
    } catch {
      s.cluster.jobConfig = jobConfig;
    }
    restoreFormalWorkflowMonitoring(result.sessionId, s);
    restoreJobAgentBindings(result.sessionId);
    jobWatcher.start(result.sessionId, {
      cluster: { exec: s.cluster.exec.bind(s.cluster) },
      username: credentials.username,
      scheduler: s.cluster.scheduler,
    });
    emitJobBindingsUpdated(result.sessionId);
    refreshClusterSkillsInBackground(s.cluster.exec.bind(s.cluster), result.sessionId);
  }
  res.json({
    success: true,
    sessionId: result.sessionId,
    home: result.home,
    scheduler: s?.cluster.scheduler,
    schedulerLabel: s?.cluster.scheduler ? SCHEDULER_LABELS[s.cluster.scheduler] : undefined,
    jobConfig: s?.cluster.jobConfig,
  });
}

app.post('/api/login', async (req, res, next) => {
  const { host, port, username, password, verificationCode, expectedFingerprint, jobConfig, totpSecret } = req.body || {};
  if (!host || !port || !username || !password) {
    res.status(400).json({ success: false, error: '缺少登录信息' });
    return;
  }
  const cleanHost = String(host).trim();
  const cleanUser = String(username).trim();
  if (PUBLIC_WORKER && (cleanHost !== process.env.TRACE_PUBLIC_SSH_HOST || sessions.size > 0)) {
    res.status(403).json({ success: false, error: '该隔离服务只能连接分配的集群；新连接请从网页登录入口建立' });
    return;
  }
  await handleLogin(req, res, {
    host: cleanHost,
    port: Number(port),
    username: cleanUser,
    password: String(password),
    verificationCode: String(verificationCode || '').trim(),
    expectedFingerprint,
  }, jobConfig, typeof totpSecret === 'string' ? totpSecret : undefined).catch(next);
});

app.post('/api/desktop/connect', requireDesktopToken, async (req, res, next) => {
  const { host, port, username, password, verificationCode, expectedFingerprint, jobConfig, totpSecret } = req.body || {};
  if (!host || !port || !username || !password) {
    res.status(400).json({ success: false, error: '缺少连接信息' });
    return;
  }
  await handleLogin(req, res, {
    host: String(host).trim(),
    port: Number(port),
    username: String(username).trim(),
    password: String(password),
    verificationCode: String(verificationCode || '').trim(),
    expectedFingerprint,
  }, jobConfig, typeof totpSecret === 'string' ? totpSecret : undefined).catch(next);
});

/** 手动重探调度器：集群后装了调度系统时用。清标签 → 重新探测 → 同步监控会话与集群画像。 */
app.post('/api/cluster/scheduler/redetect', async (req, res) => {
  const sessionId = resolveRequestSessionId({
    cookie: (req.session as any)?.sshSessionId,
    header: req.get('X-SSH-Session-Id'),
    auth: undefined,
  }, hasSession);
  const s = sessionId ? getSession(sessionId) : undefined;
  if (!s) {
    res.status(401).json({ success: false, error: '需要活跃的集群会话' });
    return;
  }
  try {
    const key = schedulerTagKey({ username: s.info.username, host: s.info.host, port: s.info.port });
    await clearSchedulerTag(key);
    const tag = await resolveAccountScheduler(
      { username: s.info.username, host: s.info.host, port: s.info.port },
      (cmd, timeout) => s.cluster.exec(cmd, timeout),
    );
    s.cluster.scheduler = tag.kind;
    s.cluster.moduleAvailable = tag.hasModule;
    s.cluster.installers = tag.installers;
    jobWatcher.setScheduler(sessionId, tag.kind);
    const probed = await probeClusterCapabilities(
      (cmd, timeout) => s.cluster.exec(cmd, timeout),
      tag.kind,
      { hasModule: tag.hasModule, installers: tag.installers },
    );
    s.cluster.jobConfig = await patchClusterJobConfig(key, { scheduler: 'auto', probed });
    res.json({
      success: true,
      scheduler: tag.kind,
      schedulerLabel: SCHEDULER_LABELS[tag.kind],
      jobConfig: s.cluster.jobConfig,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || String(err) });
  }
});

/** 读取按集群账号持久化的任务优化配置：支持活跃会话直接读取，或登录前按 host/port/username 查询。 */
app.get('/api/cluster/job-config', async (req, res) => {
  try {
    const qHost = typeof req.query.host === 'string' ? req.query.host.trim() : '';
    const qUser = typeof req.query.username === 'string' ? req.query.username.trim() : '';
    const qPort = typeof req.query.port === 'string' && req.query.port.trim() ? Number(req.query.port.trim()) : 22;

    if (qHost && qUser) {
      if (PUBLIC_WORKER && qHost !== process.env.TRACE_PUBLIC_SSH_HOST) {
        res.status(403).json({ success: false, error: '当前环境禁止查询其他集群配置' });
        return;
      }
      const key = schedulerTagKey({ username: qUser, host: qHost, port: Number.isFinite(qPort) ? qPort : 22 });
      const saved = await loadClusterJobConfig(key);
      res.json({
        success: true,
        exists: Boolean(saved),
        config: saved ?? createDefaultClusterJobConfig(),
      });
      return;
    }

    const sessionId = resolveRequestSessionId({
      cookie: (req.session as any)?.sshSessionId,
      header: req.get('X-SSH-Session-Id'),
      auth: undefined,
    }, hasSession);
    const s = sessionId ? getSession(sessionId) : undefined;
    if (!s) {
      res.json({ success: true, exists: false, config: createDefaultClusterJobConfig() });
      return;
    }
    const key = schedulerTagKey({ username: s.info.username, host: s.info.host, port: s.info.port });
    const saved = s.cluster.jobConfig ?? (await loadClusterJobConfig(key));
    const config = saved ?? createDefaultClusterJobConfig();
    s.cluster.jobConfig = config;
    res.json({
      success: true,
      exists: Boolean(saved),
      config,
      scheduler: s.cluster.scheduler,
      schedulerLabel: s.cluster.scheduler ? SCHEDULER_LABELS[s.cluster.scheduler] : undefined,
      host: s.info.host,
      port: s.info.port,
      username: s.info.username,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || String(err) });
  }
});

/** 保存按集群账号持久化的任务优化配置，并实时同步到活跃会话与作业监控器。 */
app.put('/api/cluster/job-config', async (req, res) => {
  try {
    const body = req.body || {};
    const sessionId = resolveRequestSessionId({
      cookie: (req.session as any)?.sshSessionId,
      header: req.get('X-SSH-Session-Id'),
      auth: undefined,
    }, hasSession);
    const s = sessionId ? getSession(sessionId) : undefined;

    const host = typeof body.host === 'string' && body.host.trim() ? body.host.trim() : s?.info.host;
    const username = typeof body.username === 'string' && body.username.trim() ? body.username.trim() : s?.info.username;
    const port = body.port !== undefined && body.port !== '' ? Number(body.port) : (s?.info.port ?? 22);
    if (!host || !username) {
      res.status(400).json({ success: false, error: '缺少集群主机或用户名，且当前无活跃集群会话' });
      return;
    }
    if (PUBLIC_WORKER && host !== process.env.TRACE_PUBLIC_SSH_HOST) {
      res.status(403).json({ success: false, error: '当前环境禁止修改其他集群配置' });
      return;
    }

    const key = schedulerTagKey({ username, host, port: Number.isFinite(port) ? port : 22 });
    const saved = await saveClusterJobConfig(key, body.config ?? body);

    let effectiveScheduler = s?.cluster.scheduler;
    if (s && sessionId && schedulerTagKey({ username: s.info.username, host: s.info.host, port: s.info.port }) === key) {
      s.cluster.jobConfig = saved;
      if (saved.scheduler !== 'auto') {
        s.cluster.scheduler = saved.scheduler;
        effectiveScheduler = saved.scheduler;
        await saveSchedulerTag(key, {
          kind: saved.scheduler,
          hasModule: s.cluster.moduleAvailable,
          installers: s.cluster.installers,
        });
        jobWatcher.setScheduler(sessionId, saved.scheduler);
      } else if (!s.cluster.scheduler || s.cluster.scheduler === 'unknown') {
        try {
          const tag = await resolveAccountScheduler(
            { username: s.info.username, host: s.info.host, port: s.info.port },
            (cmd, timeout) => s.cluster.exec(cmd, timeout),
          );
          s.cluster.scheduler = tag.kind;
          s.cluster.moduleAvailable = tag.hasModule;
          s.cluster.installers = tag.installers;
          effectiveScheduler = tag.kind;
          jobWatcher.setScheduler(sessionId, tag.kind);
        } catch { /* ignore */ }
      }
    }

    res.json({
      success: true,
      config: saved,
      scheduler: effectiveScheduler,
      schedulerLabel: effectiveScheduler ? SCHEDULER_LABELS[effectiveScheduler] : undefined,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || String(err) });
  }
});

/** 实时探测当前连接集群的调度器、队列/分区、计费账号、CPU/GPU 与软件环境，写回集群画像。 */
app.post('/api/cluster/job-config/probe', async (req, res) => {
  const sessionId = resolveRequestSessionId({
    cookie: (req.session as any)?.sshSessionId,
    header: req.get('X-SSH-Session-Id'),
    auth: undefined,
  }, hasSession);
  const s = sessionId ? getSession(sessionId) : undefined;
  if (!s || !sessionId) {
    res.status(401).json({ success: false, error: '需要活跃的集群会话' });
    return;
  }
  try {
    const key = schedulerTagKey({ username: s.info.username, host: s.info.host, port: s.info.port });
    const current = s.cluster.jobConfig ?? (await loadClusterJobConfig(key)) ?? createDefaultClusterJobConfig();
    const forceRedetect = req.body?.redetectScheduler === true || current.scheduler === 'auto';

    let effectiveScheduler: SchedulerKind;
    let hasModule = s.cluster.moduleAvailable;
    let installers = s.cluster.installers;

    if (forceRedetect) {
      await clearSchedulerTag(key);
      const tag = await resolveAccountScheduler(
        { username: s.info.username, host: s.info.host, port: s.info.port },
        (cmd, timeout) => s.cluster.exec(cmd, timeout),
      );
      effectiveScheduler = tag.kind;
      hasModule = tag.hasModule;
      installers = tag.installers;
    } else {
      effectiveScheduler = current.scheduler as Exclude<ClusterJobConfig['scheduler'], 'auto'>;
      try {
        const envProbe = parseSchedulerProbe(await s.cluster.exec(SCHEDULER_PROBE_COMMAND, 15_000));
        hasModule = envProbe.hasModule;
        installers = envProbe.installers;
      } catch { /* 保留已有环境信息 */ }
      await saveSchedulerTag(key, { kind: effectiveScheduler, hasModule, installers });
    }

    s.cluster.scheduler = effectiveScheduler;
    s.cluster.moduleAvailable = hasModule;
    s.cluster.installers = installers;
    jobWatcher.setScheduler(sessionId, effectiveScheduler);

    const probed = await probeClusterCapabilities(
      (cmd, timeout) => s.cluster.exec(cmd, timeout),
      effectiveScheduler,
      { hasModule, installers },
    );
    const updated = await patchClusterJobConfig(key, {
      ...(req.body?.redetectScheduler === true ? { scheduler: 'auto' } : {}),
      probed,
    });
    s.cluster.jobConfig = updated;

    res.json({
      success: true,
      config: updated,
      scheduler: effectiveScheduler,
      schedulerLabel: SCHEDULER_LABELS[effectiveScheduler],
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || String(err) });
  }
});

/**
 * 重建已知但已断开的会话（SSH/SFTP/PTY 全套，保留原 sessionId）。
 * /api/reconnect 与传输引擎的静默保活共用同一实现；并发调用经
 * active.reconnectPromise 去重，同一时刻最多一次握手。
 */
async function reconnectKnownSession(
  sessionId: string,
  active: ActiveSession,
  options?: { verificationCode?: string },
): Promise<void> {
  const manualCode = options?.verificationCode?.trim() || '';
  // 若有后台自动重连正在进行而用户刚提交了新的手动动态验证码，先等旧握手结束再使用新验证码重连
  if (manualCode && active.reconnectPromise) {
    await active.reconnectPromise.catch(() => {});
    if (active.cluster.state === 'connected') return;
  }
  if (!active.reconnectPromise) {
    const reconnecting = (async () => {
      const inMemory = getTransferCredentials(active.info.host, active.info.port, active.info.username);
      const savedTotpSecret = resolveSessionTotpSecret(active);
      const mergedSecrets = {
        password: inMemory?.password || active.credentials.password,
        totpSecret: savedTotpSecret || undefined,
      };
      const baseCredentials = buildReconnectCredentials(active.credentials, mergedSecrets, totpNow);
      const credentials = manualCode
        ? { ...baseCredentials, verificationCode: manualCode }
        : baseCredentials;
      if (credentials.verificationCode) {
        active.lastUsedTotpCounter = Math.floor(Date.now() / 1000 / 30);
      }
      await active.cluster.connect(credentials, async () => false);
      active.credentials = { ...credentials, verificationCode: '' };
      try {
        active.home = await active.cluster.getHomeDirectory();
      } catch (error) {
        // 若主 SSH 已重新认证且此前已有可信 home，不因登录节点瞬时卡顿把刚恢复的连接按 local-close 误杀
        if (active.home && active.cluster.state === 'connected') {
          console.warn(
            '[SSH:%s] home lookup failed after reconnect, preserving cached home %s: %s',
            sessionId,
            active.home,
            error instanceof Error ? error.message : String(error),
          );
        } else {
          // 绝不能用默认 local-close，否则会触发 autoReconnector.cancel() 永久中止自动重连
          active.cluster.close('reconnect-home-unavailable');
          throw new Error('SSH 已重新认证，但无法读取集群主目录。' + (error instanceof Error ? error.message : ''));
        }
      }
      // 调度器标签与集群任务配置随会话恢复：命中磁盘缓存即可，不再发起 SSH 探测
      const reconnectKey = schedulerTagKey({
        username: active.info.username,
        host: active.info.host,
        port: active.info.port,
      });
      if (!active.cluster.scheduler) {
        try {
          const tag = await loadSchedulerTag(reconnectKey);
          if (tag) {
            active.cluster.scheduler = tag.kind;
            active.cluster.moduleAvailable = tag.hasModule;
            active.cluster.installers = tag.installers;
          }
        } catch { /* 无标签时后续流程按全局配置兜底 */ }
      }
      if (!active.cluster.jobConfig) {
        try {
          active.cluster.jobConfig = (await loadClusterJobConfig(reconnectKey)) ?? undefined;
        } catch { /* ignore */ }
      }
      restoreFormalWorkflowMonitoring(sessionId, active);
      restoreJobAgentBindings(sessionId);
      jobWatcher.start(sessionId, {
        cluster: { exec: active.cluster.exec.bind(active.cluster) },
        username: active.info.username,
        scheduler: active.cluster.scheduler,
      });
      refreshClusterSkillsInBackground(active.cluster.exec.bind(active.cluster), sessionId);
      autoReconnector.markConnected(sessionId);
      try {
        active.onReconnected?.();
      } catch { /* ignore terminal reattach error */ }
      console.log('[SSH:%s] session reconnected host=%s user=%s', sessionId, active.info.host, active.info.username);
    })();
    active.reconnectPromise = reconnecting;
    void reconnecting.finally(() => {
      if (active.reconnectPromise === reconnecting) active.reconnectPromise = undefined;
    }).catch(() => { /* 调用方（路由/保活钩子）拿原始失败 */ });
  }
  await active.reconnectPromise;
}

/**
 * 按需无感重连：当已知集群会话处于断开或重连中（且并非等待手动 OTP）时，
 * 复用/触发 reconnectKnownSession，并在超时上限内等待恢复，避免用户发对话/查文件/跑 DSH 时直接撞 401/409。
 */
async function ensureSessionConnected(
  sessionId: string | undefined,
  timeoutMs = 15_000,
): Promise<ActiveSession | undefined> {
  if (!sessionId) return undefined;
  const active = getKnownSession(sessionId);
  if (!active) return undefined;
  if (active.cluster.state === 'connected') return active;
  const meta = autoReconnector.getMeta(sessionId, false);
  if (meta.otpRequired) return undefined;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    autoReconnector.clearPendingTimer(sessionId);
    await Promise.race([
      reconnectKnownSession(sessionId, active),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('on-demand reconnect timed out')), timeoutMs);
        timer.unref?.();
      }),
    ]);
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const current = getKnownSession(sessionId);
    if (rawMsg !== 'on-demand reconnect timed out' && current && current.cluster.state !== 'connected') {
      const hasTotp = Boolean(resolveSessionTotpSecret(current));
      const likelyOtp = Boolean(current.cluster.lastAuthPromptedOtp || current.cluster.everPromptedOtp);
      if (isOtpRequiredError(rawMsg) && !hasTotp && (likelyOtp || /verification|otp|totp|2fa|验证码/i.test(rawMsg))) {
        autoReconnector.markFailed(sessionId, '该集群需要动态验证码（未保存 TOTP 秘钥），请输入最新验证码手动恢复连接', true);
      } else {
        autoReconnector.schedule(sessionId, 'on-demand-reconnect-failed', rawMsg);
      }
    }
  } finally {
    if (timer) clearTimeout(timer);
  }
  return getSession(sessionId);
}

/**
 * 传输引擎的会话保活钩子：会话在且 connected → true；已知但断开 → 静默重连，
 * 成功 true 失败 false；完全未知的会话（已淘汰/从未存在）→ false。
 */
async function ensureTransferSessionAlive(sessionId: string): Promise<boolean> {
  const active = getKnownSession(sessionId);
  if (!active) return false;
  if (active.cluster.state !== 'connected') {
    try {
      await reconnectKnownSession(sessionId, active);
    } catch {
      return false;
    }
  }
  return active.cluster.state === 'connected';
}

/** 查询所有已知集群会话的实时连接与自动重连状态。 */
app.get('/api/cluster/status', (_req, res) => {
  res.json({ success: true, sessions: listAllClusterStatuses() });
});

/** 前端检测到系统网络恢复（online）/ 窗口回焦 / Electron 休眠唤醒时，立刻对断线集群发起重连，并可选探活半开连接。 */
app.post('/api/cluster/reconnect-all', (req, res) => {
  const probeConnected = Boolean(req.body?.probeConnected);
  const triggered: string[] = [];
  const probed: string[] = [];
  for (const [id, active] of sessions) {
    if (active.cluster.state !== 'connected') {
      autoReconnector.triggerOnNetworkOnline(id);
      triggered.push(id);
    } else if (probeConnected) {
      probed.push(id);
      void active.cluster.probeAlive(6_000).catch(() => {});
    }
  }
  res.json({ success: true, triggered, probed, sessions: listAllClusterStatuses() });
});

/** 网络中断后保留原 sessionId，重建完整 SSH/SFTP/PTY，而不只是重建 Shell。 */
app.post('/api/reconnect', async (req, res) => {
  const sessionId = String(req.body?.sessionId || req.get('X-SSH-Session-Id') || '');
  const verificationCode = typeof req.body?.verificationCode === 'string'
    ? req.body.verificationCode.trim()
    : '';
  const active = getKnownSession(sessionId);
  if (!active) {
    res.status(404).json({ success: false, code: 'SESSION_EXPIRED', error: '连接信息已失效，请重新登录该集群' });
    return;
  }
  if (active.cluster.state === 'connected') {
    autoReconnector.markConnected(sessionId);
    res.json({ success: true, sessionId, home: active.home, state: 'connected' });
    return;
  }

  autoReconnector.markReconnecting(sessionId);
  try {
    await reconnectKnownSession(sessionId, active, verificationCode ? { verificationCode } : undefined);
    res.json({ success: true, sessionId, home: active.home, state: 'connected' });
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message : String(error);
    const hasTotp = Boolean(resolveSessionTotpSecret(active));
    const likelyOtp = Boolean(active.cluster.lastAuthPromptedOtp || active.cluster.everPromptedOtp);
    const otpRequired = isOtpRequiredError(rawMsg) && !hasTotp && (likelyOtp || /verification|otp|totp|2fa|验证码/i.test(rawMsg));
    const detail = formatLoginFailure({ output: rawMsg });
    const message = otpRequired
      ? `${detail}。该集群需要动态验证码，请输入最新验证码后重试`
      : `${detail}。如该集群要求动态验证码，请确认当前账号已保存对应的 TOTP 秘钥`;
    autoReconnector.markFailed(sessionId, message, otpRequired);
    res.status(401).json({
      success: false,
      code: otpRequired ? 'OTP_REQUIRED' : 'RECONNECT_FAILED',
      otpRequired,
      error: message,
    });
  }
});

app.post('/api/logout', (req, res) => {
  const targetId = typeof req.body?.sessionId === 'string' ? req.body.sessionId
    : req.get('X-SSH-Session-Id') || undefined;

  const closeOne = (id: string | undefined) => {
    if (!id) return;
    autoReconnector.cancel(id);
    jobWatcher.stop(id);
    workflowRunSnapshotCache.delete(id);
    clusterContext.clearCache(id);
    clearClusterSkillsCache(id);
    // 使用 getKnownSession 而非 getSession：已断开的会话也要彻底移除，避免僵尸会话残留并继续自动重连
    const s = getKnownSession(id);
    if (s) {
      s.onReconnected = undefined;
      s.cluster.close();
      sessions.delete(id);
    }
  };

  if (targetId) {
    // 关闭单个集群会话（多标签页下"关闭标签"）：其余会话保持连接
    closeOne(targetId);
    const sess = req.session as any;
    if (sess?.sshSessionId === targetId) {
      const remaining = [...sessions.keys()][0];
      if (remaining) sess.sshSessionId = remaining;
      else req.session?.destroy(() => {});
    }
    res.json({ success: true });
    return;
  }

  // 无指定会话：断开全部（旧行为）
  for (const id of [...sessions.keys()]) closeOne(id);
  req.session?.destroy(() => {});
  res.json({ success: true });
});

// ── Static SPA ──────────────────────────────────────────────────────

app.use(express.static(staticPath('dist')));

// ── Modular routes ──────────────────────────────────────────────────

const resolveRemoteFileSession = (sessionId: string | undefined) => {
  const s = getSession(sessionId);
  if (!s) return undefined;
  return {
    cluster: s.cluster,
    home: s.home,
    info: s.info,
  };
};

registerFileRoutes(app, resolveRemoteFileSession);
registerLocalFileRoutes(app);
registerTransferRoutes(app, io, resolveRemoteFileSession, ensureTransferSessionAlive);
registerNotificationRoutes(app, (sessionId) => {
  const s = getSession(sessionId);
  if (!s) return undefined;
  // 必须暴露实时会话对象：PUT 调度器要同时更新 AI/流程提交与后续 GET，
  // 不能修改每次请求新建的快照副本。
  return {
    cluster: s.cluster,
    info: { username: s.info.username, host: s.info.host, port: s.info.port },
  };
}, () => [...sessions.values()].map(s => ({
  // 聚合接口（/api/jobs/summary/all）遍历全部会话；connected 过滤在路由内完成
  sessionId: s.id,
  host: s.info.host,
  username: s.info.username,
  state: s.cluster.state,
  cluster: { exec: s.cluster.exec.bind(s.cluster), scheduler: s.cluster.scheduler },
})), (sessionId, scheduler) => jobWatcher.setScheduler(sessionId, scheduler), {
  listMonitoredJobs,
  cancelBinding: (sessionId, jobId) => {
    const removed = removeBinding(jobId, sessionId);
    liveJobResumeStates.delete(`${sessionId}:${jobId}`);
    if (removed) emitJobBindingsUpdated(sessionId);
    return removed;
  },
  checkNow: (sessionId) => jobWatcher.pollNow(sessionId),
  resumeNow: async (sessionId, jobId) => {
    const binding = getBinding(jobId, sessionId);
    if (!binding) {
      return { ok: false, message: `未找到作业 ${jobId} 的自动续跑绑定` };
    }
    if (binding.engine === 'dsh') {
      liveJobResumeStates.set(`${sessionId}:${jobId}`, { state: 'resuming', updatedAt: Date.now() });
      emitJobBindingsUpdated(sessionId);
      void runDshJobResume({ sessionId, jobId, status: 'DONE' });
    } else {
      void runLegacyJobResume({ sessionId, jobId, status: 'DONE' });
    }
    return { ok: true, message: `已触发作业 ${jobId} 的立即续跑` };
  },
});
{
  enableRequestedCatalogueCleanup();
  registerWorkflowRoutes(app);
  registerPreflightRoutes(app, (req) => {
    const sessionId = resolveRequestSessionId({
      cookie: (req.session as any)?.sshSessionId,
      header: req.get('X-SSH-Session-Id'),
      auth: undefined,
    }, hasSession);
    const s = sessionId ? getSession(sessionId) : undefined;
    if (!s) return undefined;
    let sftp: { fastPut: (localPath: string, remotePath: string, cb: (err?: Error) => void) => void } | undefined;
    try { sftp = s.cluster.getSftp(); } catch { /* SFTP 未就绪时部署接口单独报 503 */ }
    return { exec: s.cluster.exec.bind(s.cluster), home: s.home, sftp };
  });
  registerWorkflowRunRoutes(app, (req) => {
    const sessionId = resolveRequestSessionId({
      cookie: (req.session as any)?.sshSessionId,
      header: req.get('X-SSH-Session-Id'),
      auth: undefined,
    }, hasSession);
    const s = sessionId ? getSession(sessionId) : undefined;
    if (!s || !sessionId) return undefined;
    let sftp: { fastPut: (localPath: string, remotePath: string, cb: (err?: Error) => void) => void } | undefined;
    try { sftp = s.cluster.getSftp(); } catch { /* SFTP 未就绪时跳过资产自动部署 */ }
    return {
      sessionId,
      exec: s.cluster.exec.bind(s.cluster),
      home: s.home,
      sftp,
      scheduler: s.cluster.scheduler,
      clusterJobConfig: s.cluster.jobConfig,
    };
  }, emitWorkflowRunChanged);
}

// ── 公共生信数据资源（webapis）：目录 / 调用 / 健康检测，仅 loopback ──

registerWebApiRoutes(app);
registerSearchFigureRoute(app);
registerMcpRoutes(app);
registerFigureStudioRoutes(app, {
  resolveCluster: (req) => {
    const bodySessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : undefined;
    const querySessionId = typeof req.query?.sessionId === 'string' ? req.query.sessionId : undefined;
    // Plot requests always identify their target. A different tab's cookie
    // is never a substitute for a missing or disconnected selection.
    const target = resolveAgentTarget(req.get('X-SSH-Session-Id') || bodySessionId || querySessionId, undefined, hasSession);
    if (target.kind !== 'cluster') return null;
    const { sessionId } = target;
    const s = getSession(sessionId);
    if (!s || !sessionId || s.cluster.state !== 'connected') return null;
    return {
      sessionId,
      label: `${s.info.username}@${s.info.host}`,
      home: s.home,
      execDetailed: s.cluster.execDetailed.bind(s.cluster),
      getSftp: async () => s.cluster.getSftp(),
    };
  },
  getFallbackAiProfile: () => loadServerAiProfile() || null,
});

// ── dsh 引擎桥接路由（dsh 插件经此回调集群执行能力，token 守卫）─────────

if (bridgeCredentials) {
  registerBridgeRoutes(app, {
    getSession,
    ensureSession: (sid) => ensureSessionConnected(sid, 15_000),
    getDshSessionBinding,
    getBridgeToken,
    jobSubmissionGuard,
    onJobsSubmitted: (binding, jobIds) => {
      // Register continuation BEFORE watching: fast jobs can finish on the first poll.
      try {
        const sess = getKnownSession(binding.sshSessionId);
        const connKey = binding.connectionKey || (sess ? `${sess.info.username}@${sess.info.host}:${sess.info.port}` : undefined);
        if (binding.resume) addBindings(jobIds, { sshSessionId: binding.sshSessionId,
          connectionKey: connKey,
          dshSessionId: binding.dshSessionId, conversationKey: binding.conversationKey, engine: 'dsh',
          workspace: binding.workspaceRoot, confirmationPolicy: binding.confirmationPolicy,
          ...binding.resume });
      } finally {
        jobWatcher.trackJobs(binding.sshSessionId, jobIds);
        emitJobBindingsUpdated(binding.sshSessionId);
      }
    },
  });
}

// ── Skill routes ────────────────────────────────────────────────────

function loadSkillIndex() {
  return loadOrRefreshSkillIndex({
    skillsDir: APP_SKILLS_DIR,
    lsfSkillDir: LSF_SKILLS_DIR,
    donauSkillDir: DONAU_SKILLS_DIR,
    userSkillsDir: USER_SKILLS_DIR,
    indexPath: path.join(USER_SKILLS_DIR, '.skill-index.json'),
  });
}

/** 本地技能索引 + 已缓存的远程技能。普通页面请求绝不触发 SSH 文件扫描。 */
async function loadSkillIndexForRequest(req: Request) {
  const sessionId = resolveRequestSessionId({
    cookie: (req.session as any)?.sshSessionId,
    header: req.get('X-SSH-Session-Id'),
    auth: undefined,
  }, hasSession);
  const session = sessionId ? getSession(sessionId) : undefined;
  if (sessionId && session) refreshClusterSkillsInBackground(session.cluster.exec.bind(session.cluster), sessionId);
  const clusterSkills = sessionId ? getCachedClusterSkills(sessionId) : [];
  return loadOrRefreshSkillIndex({
    skillsDir: APP_SKILLS_DIR,
    lsfSkillDir: LSF_SKILLS_DIR,
    donauSkillDir: DONAU_SKILLS_DIR,
    userSkillsDir: USER_SKILLS_DIR,
    indexPath: path.join(USER_SKILLS_DIR, '.skill-index.json'),
    clusterSkills,
  });
}

app.get('/api/skills', async (req, res) => {
  try {
    const index = await loadSkillIndexForRequest(req);
    const skills = index.skills.map((s) => ({
      filename: s.filename,
      name: s.name,
      description: s.description,
      category: s.category,
      size: s.size,
      source: s.source,
    }));
    res.json({ success: true, skills });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || String(err) });
  }
});

// 列表不再一次传输约 40MB 技能正文；仅在用户展开某一项时按需读取。
app.get('/api/skills/content', (req, res) => {
  try {
    const filename = String(req.query.filename || '');
    if (!filename) {
      res.status(400).json({ success: false, error: '缺少技能名称' });
      return;
    }
    const sessionId = resolveRequestSessionId({
      cookie: (req.session as any)?.sshSessionId,
      header: req.get('X-SSH-Session-Id'),
      auth: undefined,
    }, hasSession);
    const clusterSkills = sessionId ? getCachedClusterSkills(sessionId) : [];
    const index = loadOrRefreshSkillIndex({
      skillsDir: APP_SKILLS_DIR,
      lsfSkillDir: LSF_SKILLS_DIR,
      donauSkillDir: DONAU_SKILLS_DIR,
      userSkillsDir: USER_SKILLS_DIR,
      indexPath: path.join(USER_SKILLS_DIR, '.skill-index.json'),
      clusterSkills,
    });
    const skill = index.skills.find(item => item.filename === filename && (!req.query.source || item.source === req.query.source));
    if (!skill) {
      res.status(404).json({ success: false, error: '技能不存在或远程技能缓存尚未就绪' });
      return;
    }
    if (req.query.offset !== undefined) {
      const offset = Number(req.query.offset);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > skill.content.length) {
        res.status(400).json({ success: false, error: '技能阅读位置超出范围' });
        return;
      }
      res.json({ success: true, ...readSkillPage(index, skill.source, skill.filename, offset) });
      return;
    }
    res.json({ success: true, source: skill.source, filename: skill.filename, content: skill.content });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || String(err) });
  }
});

app.post('/api/skills', async (req, res) => {
  try {
    const { filename, content } = req.body || {};
    if (typeof filename !== 'string' || typeof content !== 'string') {
      res.status(400).json({ success: false, error: '缺少 filename 或 content' });
      return;
    }
    await installSkillFromSource(
      { type: 'local', filename, content },
      { skillsDir: APP_SKILLS_DIR, lsfSkillDir: LSF_SKILLS_DIR, donauSkillDir: DONAU_SKILLS_DIR, userSkillsDir: USER_SKILLS_DIR },
    );
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || String(err) });
  }
});

app.get('/api/skills/search', async (req, res) => {
  try {
    const q = String(req.query.q || '');
    if (!q) {
      res.json({ success: true, results: [], skills: [] });
      return;
    }
    const index = await loadSkillIndexForRequest(req);
    const matches = searchSkillIndex(index, q, 8);
    const results = matches.map((m) => {
      const excerpt = (m.excerpt || m.content || '').slice(0, 1500);
      return `- **${m.name || m.filename}**: ${m.description || ''}\n  \`\`\`\n${excerpt}\n  \`\`\``;
    });
    const skills = matches.map(({ name, description, filename, source, category, size }) => ({ name, description, filename, source, category, size }));
    res.json({ success: true, results, skills });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || String(err) });
  }
});

// ── Conversation routes（按计算目标独立存档）──────────────
// 同一 SFTP 连接共用写队列和索引修复状态。重连后不再使用旧文件通道。
const conversationStores = new WeakMap<object, ClusterConversationStore>();
function clusterArchives(s: ActiveSession): ClusterConversationStore {
  const sftp = s.cluster.getSftp();
  let store = conversationStores.get(sftp);
  if (!store) {
    store = new ClusterConversationStore(new SftpFileService(sftp, s.home, s.cluster.exec.bind(s.cluster)), s.home);
    conversationStores.set(sftp, store);
  }
  return store;
}

/** 异步获取集群对话存储：若 SFTP 子系统尚未打开或中途断开，自动通过 ensureSftp() 重建。 */
async function ensureClusterArchives(s: ActiveSession): Promise<ClusterConversationStore> {
  const sftp = await s.cluster.ensureSftp();
  let store = conversationStores.get(sftp);
  if (!store) {
    store = new ClusterConversationStore(new SftpFileService(sftp, s.home, s.cluster.exec.bind(s.cluster)), s.home);
    conversationStores.set(sftp, store);
  }
  return store;
}

interface ConversationClusterBinding {
  profileId: string;
  host: string;
  port: number;
  username: string;
  label?: string;
}

function clusterBindingForSession(s: ActiveSession): ConversationClusterBinding {
  const host = String(s.info.host || '').trim();
  const port = Number(s.info.port) || 22;
  const username = String(s.info.username || '').trim();
  return {
    profileId: `${host.toLowerCase()}:${port}:${username}`,
    host,
    port,
    username,
    label: `${username}@${host}`,
  };
}

function normalizeClusterBinding(value: unknown): ConversationClusterBinding | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const host = typeof raw.host === 'string' ? raw.host.trim() : '';
  const username = typeof raw.username === 'string' ? raw.username.trim() : '';
  if (!host || !username) return undefined;
  const port = Number(raw.port) || 22;
  const profileId = typeof raw.profileId === 'string' && raw.profileId.trim()
    ? raw.profileId.trim()
    : `${host.toLowerCase()}:${port}:${username}`;
  const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : `${username}@${host}`;
  return { profileId, host, port, username, label };
}

function conversationSaveError(res: Response, error: unknown) {
  if (error instanceof ConversationStorageError) {
    const { reason, stage, message } = error;
    console.warn('[conversations] cluster save failed stage=%s reason=%s', stage, reason);
    res.status(reason === 'disconnected' ? 409 : reason === 'size' ? 413 : 500)
      .json({ success: false, error: message, stage, reason });
    return;
  }
  res.status(500).json({ success: false, error: error instanceof Error ? error.message : '对话保存失败' });
}

interface ConversationRecord {
  id: string;
  contextKey?: string;
  dshSessionId?: string;
  clusterBinding?: ConversationClusterBinding;
  /** 对话归属的计算目标：'local-workbench' 或集群 sessionId；旧记录缺省按本地处理。 */
  scopeKey?: string;
  title: string;
  messages: AIMessage[];
  summary?: string;
  memory?: string;
  skillHints?: string[];
  structuredMemory?: StructuredMemory;
  createdAt: number;
  updatedAt: number;
}

async function resolveClusterConversationTarget(req: Request): Promise<{ store: ClusterConversationStore; sessionId: string; session: ActiveSession } | undefined> {
  const headerOrCookie = resolveRequestSessionId({
    cookie: (req.session as any)?.sshSessionId,
    header: req.get('X-SSH-Session-Id'),
    auth: undefined,
  }, id => hasKnownSession(id));
  if (!headerOrCookie) return undefined;
  if (!hasSession(headerOrCookie)) {
    await ensureSessionConnected(headerOrCookie, 12_000).catch(() => undefined);
  }
  const s = getSession(headerOrCookie);
  if (!s) return undefined;
  try {
    const store = await ensureClusterArchives(s);
    return { store, sessionId: headerOrCookie, session: s };
  } catch (error) {
    if ((error as Error)?.message === 'SFTP is not ready') return undefined;
    console.warn('[conversations] ensureClusterArchives failed: %s', error instanceof Error ? error.message : String(error));
    return undefined;
  }
}

async function clusterConversationStoreFor(req: Request): Promise<ClusterConversationStore | undefined> {
  const target = await resolveClusterConversationTarget(req);
  return target?.store;
}

/** 对话读写的统一形状：本地库与集群远程库同构。 */
type AnyConversationStore = Pick<LocalConversationStore, 'list' | 'get' | 'save' | 'remove'>;

/** 对话归属的计算目标：优先取请求体/查询里的 scopeKey，其次 X-SSH-Session-Id 头。 */
function conversationScopeKey(req: Request): string {
  const raw = (req.body?.scopeKey ?? req.query.scope ?? req.headers['x-ssh-session-id'] ?? '') as string;
  const value = String(raw).trim();
  if (!value || value.length > 200 || /[\r\n\0]/.test(value)) return PUBLIC_WORKER
    ? String((req.session as any)?.sshSessionId || req.get('X-SSH-Session-Id') || '') : 'local-workbench';
  return value;
}

/**
 * 对话按计算目标物理分存：
 * - 本地工作台 → 本机数据目录（LocalConversationStore）；
 * - 集群目标且会话在线 → 写入该集群的 ~/trace_lab_conversations（ClusterConversationStore），
 *   跨设备登录同一集群也能看到同样的对话；
 * - 集群目标但会话不在线 → 自动尝试重连与重建 SFTP；仍不可用则返回 null。
 */
async function resolveConversationStoreForTarget(sessionId: string | undefined): Promise<{ store: AnyConversationStore; session?: ActiveSession } | null> {
  if (!sessionId || sessionId === 'local-workbench') {
    return PUBLIC_WORKER ? null : { store: localConversationStore };
  }
  if (hasKnownSession(sessionId) && !hasSession(sessionId)) {
    await ensureSessionConnected(sessionId, 12_000).catch(() => undefined);
  }
  const s = getSession(sessionId);
  if (!s) return null;
  try {
    const store = await ensureClusterArchives(s);
    return { store, session: s };
  } catch (error) {
    const msg = (error as Error)?.message || '';
    if (msg === 'SFTP is not ready' || /not connected|closed|sftp/i.test(msg)) return null;
    throw error;
  }
}

async function resolveConversationStoreFor(req: Request): Promise<{ store: AnyConversationStore; session?: ActiveSession; scope: string } | null> {
  const scope = conversationScopeKey(req);
  const resolved = await resolveConversationStoreForTarget(scope === 'local-workbench' ? undefined : scope);
  return resolved ? { ...resolved, scope } : null;
}

function enrichConversation(record: ConversationRecord): ConversationRecord {
  const enriched = mergeConversationMemory(record);
  return {
    ...record,
    summary: enriched.summary,
    memory: enriched.memory,
    skillHints: enriched.skillHints,
    structuredMemory: enriched.structuredMemory,
    updatedAt: Date.now(),
  };
}

/** 空的本地库首次连接旧集群时导入远程记录；不删除远程副本。 */
async function importClusterConversations(req: Request): Promise<void> {
  const clusterStore = await clusterConversationStoreFor(req);
  if (!clusterStore) return;
  for (const summary of await clusterStore.list()) {
    try {
      if (await localConversationStore.get(summary.id)) continue;
      const record = await clusterStore.get(summary.id);
      if (record) await localConversationStore.save(record);
    } catch { /* 单条旧记录导入失败不阻塞其他记录 */ }
  }
}

app.post('/api/conversations', async (req, res) => {
  const resolved = await resolveConversationStoreFor(req);
  if (!resolved) {
    res.status(409).json({ success: false, error: '目标集群当前未连接，对话无法写入；请重新连接后再试' });
    return;
  }
  try {
    const { title, messages, clusterInfo, contextKey, dshSessionId, clusterBinding } = req.body || {};
    const id = createSessionId();
    const effectiveBinding = resolved.session
      ? clusterBindingForSession(resolved.session)
      : normalizeClusterBinding(clusterBinding);
    const record = enrichConversation({
      id,
      contextKey: normalizeConversationContextKey(contextKey, `saved-${id}`),
      ...(typeof dshSessionId === 'string' && dshSessionId.trim() ? { dshSessionId: dshSessionId.trim() } : {}),
      ...(effectiveBinding ? { clusterBinding: effectiveBinding } : {}),
      scopeKey: resolved.scope,
      title: title || '新对话',
      messages: Array.isArray(messages) ? messages : [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    await resolved.store.save(record);
    res.json({ success: true, conversation: { ...record, summary: record.summary || '', clusterInfo } });
  } catch (err) {
    conversationSaveError(res, err);
  }
});

// 集群对话列表/导回：必须在 /api/conversations/:id 之前注册，
// 否则 GET /api/conversations/cluster 的 'cluster' 会被当成对话 id 匹配。
registerClusterConversationRoutes(app, {
  clusterConversationStoreFor,
  localStore: localConversationStore,
});

// 对话列表（摘要，不含消息体）——前端 ConversationList 依赖此路由；
// 缺失时会落到 SPA fallback 返回 index.html，导致前端 JSON 解析报错"加载失败"
// ?scope=<sessionId|local-workbench> 只读该计算目标的对话：
// 本地读本机库（旧记录无 scopeKey 归入本地工作台）；集群读该集群的远程库；
// 集群不在线时返回 connected:false + 空列表，不回退到本地（物理分离不混淆）
app.get('/api/conversations', async (req, res) => {
  const scope = typeof req.query.scope === 'string' ? req.query.scope : '';
  const resolved = await resolveConversationStoreFor(req);
  if (!resolved) {
    res.json({ success: true, connected: false, conversations: [] });
    return;
  }
  try {
    let conversations = await resolved.store.list();
    if (!PUBLIC_WORKER && conversations.length === 0 && (!scope || scope === 'local-workbench')) {
      // 仅本地工作台保留旧版本"首次连接旧集群导入远程记录"的迁移行为
      await importClusterConversations(req);
      conversations = await resolved.store.list();
    }
    if (!PUBLIC_WORKER && (scope === 'local-workbench' || !scope)) {
      conversations = filterConversationsByScope(conversations, 'local-workbench');
    }
    res.json({ success: true, conversations });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || String(err) });
  }
});

// 聚合对话列表(v0.5.2+):本地工作台 + 所有已连接集群,每条标注来源(用户曾反馈
// "按流程跑完,对话记录里看不到最新对话"——列表按活跃 tab 过滤,集群对话在别的
// 作用域里不可见)。单集群读取失败只跳过该集群,不影响整体。必须在 :id 之前注册。
app.get('/api/conversations/all', async (_req, res) => {
  try {
    const sources: AggregatedConversationSource[] = [];
    if (!PUBLIC_WORKER) {
      try {
        const localList = await localConversationStore.list();
        sources.push({ originSessionId: 'local-workbench', clusterLabel: '', origin: 'local', list: localList as never });
      } catch { /* 本地库读取失败不阻塞集群部分 */ }
    }
    const jobs: Promise<void>[] = [];
    for (const [sessionId, s] of sessions) {
      if (s.cluster.state !== 'connected') continue;
      jobs.push((async () => {
        let list: Awaited<ReturnType<ClusterConversationStore['list']>> | null = null;
        try {
          const store = await ensureClusterArchives(s);
          list = await Promise.race([
            store.list(),
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error('cluster conversation list timeout')), 20_000)),
          ]);
        } catch { /* 单集群失败降级跳过 */ }
        if (!list) return;
        sources.push({
          originSessionId: sessionId,
          clusterLabel: `${s.info.username}@${s.info.host}`,
          origin: 'cluster',
          list: list as never,
        });
      })());
    }
    await Promise.all(jobs);
    const out = aggregateConversationLists(sources);
    res.json({ success: true, conversations: out });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || String(err) });
  }
});

app.get('/api/conversations/:id', async (req, res) => {
  const resolved = await resolveConversationStoreFor(req);
  if (!resolved) {
    res.status(409).json({ success: false, error: '目标集群当前未连接，无法读取该对话' });
    return;
  }
  try {
    const record = await resolved.store.get(String(req.params.id));
    if (!record) {
      res.status(404).json({ success: false, error: '对话不存在' });
      return;
    }
    res.json({ success: true, conversation: record });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || String(err) });
  }
});

app.delete('/api/conversations/:id', async (req, res) => {
  const resolved = await resolveConversationStoreFor(req);
  if (!resolved) {
    res.status(409).json({ success: false, error: '目标集群当前未连接，无法删除该对话' });
    return;
  }
  try {
    await resolved.store.remove(String(req.params.id));
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || String(err) });
  }
});

app.put('/api/conversations/:id', async (req, res) => {
  const resolved = await resolveConversationStoreFor(req);
  if (!resolved) {
    res.status(409).json({ success: false, error: '目标集群当前未连接，无法保存该对话' });
    return;
  }
  try {
    const existing = await resolved.store.get(String(req.params.id)) as ConversationRecord | undefined;
    const { title, messages, contextKey, dshSessionId, clusterBinding, allowTruncate } = req.body || {};
    if (!existing && (!Array.isArray(messages) || messages.length === 0)) {
      res.status(404).json({ success: false, error: '对话不存在，恢复保存需要完整消息快照' });
      return;
    }
    const now = Date.now();
    // 防止前端陈旧自动保存覆盖服务端后台续跑/detached 刚回写的助手消息：
    // 若服务端已有更长的前缀一致消息链且客户端未显式请求截断，保留服务端最新消息链并回传给前端同步。
    const mergedResult = Array.isArray(messages)
      ? mergeConversationMessagesForSave(
          existing?.messages,
          messages,
          { allowTruncate: Boolean(allowTruncate) },
        )
      : { messages: existing?.messages || [], mergedFromServer: false };
    if (mergedResult.mergedFromServer) {
      console.log(
        '[conversations] preserved %d server-appended messages against stale PUT (%d -> %d) for id=%s',
        mergedResult.messages.length - (Array.isArray(messages) ? messages.length : 0),
        Array.isArray(messages) ? messages.length : 0,
        mergedResult.messages.length,
        String(req.params.id),
      );
    }
    const effectiveBinding = resolved.session
      ? clusterBindingForSession(resolved.session)
      : (normalizeClusterBinding(clusterBinding) || existing?.clusterBinding);
    const effectiveDshSessionId = (typeof dshSessionId === 'string' && dshSessionId.trim())
      ? dshSessionId.trim()
      : existing?.dshSessionId;
    // Auto-save is deliberately idempotent. A prior version could retain an
    // activeConversationId after the backing cluster file was moved, an index
    // was rebuilt, or the target reconnected; returning 404 then made every
    // subsequent save fail forever. Recreate the same safe id from the latest
    // in-memory snapshot instead of requiring manual conversation recovery.
    const record = enrichConversation({
      ...existing,
      id: String(req.params.id),
      contextKey: existing?.contextKey
        || normalizeConversationContextKey(contextKey, `saved-${req.params.id}`),
      ...(effectiveDshSessionId ? { dshSessionId: effectiveDshSessionId } : {}),
      ...(effectiveBinding ? { clusterBinding: effectiveBinding } : {}),
      // 旧记录没有 scopeKey：首次保存时按当前请求的计算目标补齐
      scopeKey: resolved.session ? resolved.scope : (existing?.scopeKey || resolved.scope),
      title: title || existing?.title || '新对话',
      messages: mergedResult.messages,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    });
    await resolved.store.save(record);
    // 未触发服务端合并时省略完整 messages 回传，避免每次自动保存把数 MB 消息快照经 HTTP 往返再反序列化一次。
    const { messages: _omittedMessages, ...recordSummary } = record;
    res.json({
      success: true,
      mergedFromServer: mergedResult.mergedFromServer,
      conversation: mergedResult.mergedFromServer
        ? { ...record, summary: record.summary || '' }
        : { ...recordSummary, summary: record.summary || '' },
    });
  } catch (err) {
    conversationSaveError(res, err);
  }
});

app.post('/api/conversations/:id/sync', async (req, res) => {
  const target = await resolveClusterConversationTarget(req);
  if (!target) {
    res.status(401).json({ success: false, error: '同步到集群需要活跃的 SSH 会话' });
    return;
  }
  try {
    const id = String(req.params.id);
    const body = req.body || {};
    const localRecord = await localConversationStore.get(id).catch(() => undefined) as ConversationRecord | undefined;
    const inlineMessages = Array.isArray(body.messages) ? body.messages as AIMessage[] : undefined;
    if (!localRecord && (!inlineMessages || inlineMessages.length === 0)) {
      res.status(404).json({ success: false, error: '对话不存在' });
      return;
    }
    const existingRemote = await target.store.get(id).catch(() => undefined) as ConversationRecord | undefined;
    const incomingMessages = inlineMessages && inlineMessages.length > 0
      ? inlineMessages
      : (localRecord?.messages || []);
    const merged = mergeConversationMessagesForSave(existingRemote?.messages, incomingMessages, { allowTruncate: false });
    const now = Date.now();
    const binding = clusterBindingForSession(target.session);
    const dshSessionId = (typeof body.dshSessionId === 'string' && body.dshSessionId.trim())
      ? body.dshSessionId.trim()
      : (localRecord?.dshSessionId || existingRemote?.dshSessionId);
    const record = enrichConversation({
      ...existingRemote,
      ...localRecord,
      id,
      contextKey: existingRemote?.contextKey
        || localRecord?.contextKey
        || normalizeConversationContextKey(body.contextKey, `saved-${id}`),
      ...(dshSessionId ? { dshSessionId } : {}),
      clusterBinding: binding,
      scopeKey: target.sessionId,
      title: (typeof body.title === 'string' && body.title.trim())
        ? body.title.trim()
        : (localRecord?.title || existingRemote?.title || '新对话'),
      messages: merged.messages,
      createdAt: existingRemote?.createdAt || localRecord?.createdAt || now,
      updatedAt: now,
    });
    await target.store.save(record);
    res.json({ success: true, mergedFromServer: merged.mergedFromServer, conversation: record });
  } catch (err) {
    conversationSaveError(res, err);
  }
});

// ── AI streaming ────────────────────────────────────────────────────

async function buildClusterSnapshot(sessionId: string, timeoutMs = 2_500) {
  const s = getSession(sessionId);
  if (!s) return undefined;
  try {
    const cmd = clusterContext.buildSnapshotCommand('standard', s.cluster.scheduler);
    const output = await s.cluster.exec(cmd, timeoutMs);
    const snapshot = clusterContext.parse(output, s.cluster.scheduler);
    clusterContext.setCache(sessionId, snapshot);
    return snapshot;
  } catch {
    return undefined;
  }
}

const clusterSnapshotRefreshes = new Map<string, Promise<void>>();

/**
 * AI 请求只读取已有快照；远程采集始终在后台、单会话去重且有 2.5s 硬预算。
 * 共享文件系统、quota 或调度器变慢时，不再阻塞 SSE 心跳和模型首包。
 */
function getClusterSnapshotForAi(sessionId: string) {
  const cached = clusterContext.getCached(sessionId) ?? undefined;
  if (!cached && !clusterSnapshotRefreshes.has(sessionId)) {
    const startedAt = Date.now();
    const pending = buildClusterSnapshot(sessionId)
      .then(snapshot => {
        console.log(
          '[AI context] background cluster snapshot %s in %dms',
          snapshot ? 'ready' : 'skipped',
          Date.now() - startedAt,
        );
      })
      .finally(() => clusterSnapshotRefreshes.delete(sessionId));
    clusterSnapshotRefreshes.set(sessionId, pending);
  }
  return cached;
}

registerStepCredentialRoutes(app);

// 前端保存 AI 设置时同步到服务端共享配置（QQ 机器人等复用）
app.post('/api/ai-profile', (req, res) => {
  try {
    if (!req.body?.initialize || !loadServerAiProfile()) {
      saveServerAiProfile(profileFromBody(req.body || {}));
    }
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || String(err) });
  }
});

app.get('/api/public/profile', (_req, res) => {
  if (!PUBLIC_WORKER) { res.sendStatus(404); return; }
  let preferences = {};
  try { preferences = JSON.parse(fs.readFileSync(dataPath('browser-preferences.json'), 'utf8')); } catch {}
  res.json({ profile: loadServerAiProfile() || null, preferences });
});

app.put('/api/public/preferences', (req, res) => {
  if (!PUBLIC_WORKER) { res.sendStatus(404); return; }
  const { key, value } = req.body || {};
  if (typeof key !== 'string' || !/^(?:trace(?:_lab)?_agent_settings|trace(?:_lab)?-confirm-mode|trace(?:_lab)?_cmd_history|trace(?:_lab)?_workflow_(?:run_config|habits)_v1:[\w.-]{1,180})$/.test(key)
    || typeof value !== 'string' || Buffer.byteLength(value) > 256 * 1024) {
    res.status(400).json({ error: '无效的网页偏好设置' }); return;
  }
  let preferences: Record<string, string> = {};
  try { preferences = JSON.parse(fs.readFileSync(dataPath('browser-preferences.json'), 'utf8')); } catch {}
  preferences[key] = value;
  fs.writeFileSync(dataPath('browser-preferences.json'), JSON.stringify(preferences), { mode: 0o600 });
  res.json({ success: true });
});

app.get('/api/public/session', (req, res) => {
  const s = PUBLIC_WORKER && getSession(req.get('X-SSH-Session-Id'));
  if (!s) { res.sendStatus(401); return; }
  res.json({ home: s.home });
});

app.post('/api/public/upload', async (req, res) => {
  if (!PUBLIC_WORKER) { res.sendStatus(404); return; }
  const s = getSession(req.get('X-SSH-Session-Id'));
  if (!s) { res.sendStatus(401); return; }
  let temporary: string | undefined;
  try {
    const destination = assertSafeRemoteMutation(String(req.query.path || ''), s.home);
    const sftp = s.cluster.getSftp();
    const service = new SftpFileService(sftp, s.home, s.cluster.exec.bind(s.cluster));
    const exists = await service.stat(destination).then(() => true, error => {
      if (error.code === 2 || error.code === 'ENOENT') return false; throw error;
    });
    if (exists && req.query.replace !== '1') { res.status(409).json({ error: '集群已存在该文件；需要明确确认替换' }); return; }
    temporary = `${destination}.trace-upload-${createSessionId()}`;
    await pipeline(req, sftp.createWriteStream(temporary, { flags: 'wx', mode: 0o600 }));
    const quote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;
    await s.cluster.exec(`mv ${req.query.replace === '1' ? '-f' : '-n'} -- ${quote(temporary)} ${quote(destination)}`, 15000);
    const remains = await service.stat(temporary).then(() => true, () => false);
    if (remains) throw new Error('上传期间目标文件被其他会话创建，未覆盖；请重新检查');
    temporary = undefined;
    res.json({ success: true, path: destination });
  } catch (error) {
    if (!res.destroyed) res.status(400).json({ success: false, error: error instanceof Error ? error.message : '上传失败' });
  } finally {
    if (temporary) await new SftpFileService(s.cluster.getSftp(), s.home, s.cluster.exec.bind(s.cluster)).remove(temporary, false).catch(() => {});
  }
});

// 非流式 AI 网关：一次性补全 / 终端命令自动补全 / 选中输出分析。
// 补全只读集群快照缓存（不远程采集），路径建议零延迟。
registerGatewayRoutes(app, {
  resolveSnapshot: (req) => {
    const sid = resolveRequestSessionId({
      cookie: (req.session as any)?.sshSessionId,
      header: req.get('X-SSH-Session-Id'),
      auth: undefined,
    }, hasSession);
    return sid ? clusterContext.getCached(sid) : null;
  },
});

// DSH 引擎版本、实时状态与 0.3.0 能力清单（供前端智能体引擎栏与配置抽屉展示）
app.get('/api/dsh/info', (_req, res) => {
  if (IS_COMPETITION_EDITION || PUBLIC_WORKER) {
    res.json({ available: false, version: null, status: 'disabled', features: [] });
    return;
  }
  const info = getSidecarRuntimeInfo();
  res.json({ available: info.version !== 'unknown', ...info });
});

app.post('/api/ai/stream', async (req, res) => {
  if (PUBLIC_WORKER && !getSession(req.get('X-SSH-Session-Id'))) {
    res.status(401).json({ error: '请先连接自己的集群，公共网页没有本地执行模式' });
    return;
  }
  const profile = profileFromBody(req.body);
  if (!profile.apiKey) {
    res.status(400).json({ error: 'Missing API Key' });
    return;
  }
  if (!Array.isArray(req.body?.messages) || !req.body.messages.every((message: AIMessage) =>
    message && typeof message.content === 'string' && ['system', 'user', 'assistant'].includes(message.role))
    || !req.body.messages.some((message: AIMessage) => message.role === 'user' && message.content.trim())) {
    res.status(400).json({ code: 'invalid_messages', error: '请提供有效的对话消息。' });
    return;
  }
  const requestLocale: 'zh-CN' | 'en-US' = req.body?.locale === 'en-US' ? 'en-US' : 'zh-CN';
  const requestedHeaderSid = req.get('X-SSH-Session-Id')?.trim();
  if (requestedHeaderSid && requestedHeaderSid !== 'local-workbench' && hasKnownSession(requestedHeaderSid) && !hasSession(requestedHeaderSid)) {
    await ensureSessionConnected(requestedHeaderSid, 15_000);
  }
  const target = resolveAgentTarget(req.get('X-SSH-Session-Id'), (req.session as any)?.sshSessionId, hasSession);
  if (target.kind === 'expired') {
    res.status(409).json({ code: 'cluster_session_expired', error: requestLocale === 'en-US'
      ? 'The selected cluster is offline. Reconnect to it before retrying.'
      : '所选集群连接已失效，请重新连接该集群后再试。' });
    return;
  }
  const sessionId = target.kind === 'cluster' ? target.sessionId : undefined;
  const turnId = clientTurnId(req.get('X-TRACE-Turn-Id'));
  const inputHash = turnId ? turnInputHash(req.body, sessionId) : undefined;
  if (turnId) {
    const previous = findRunByTurn(turnId);
    if (previous) {
      if (previous.inputHash !== inputHash) {
        res.status(409).json({ code: 'turn_conflict', error: '该请求标识已用于其他消息，请重新发送。' });
        return;
      }
      replayTurn(previous, res);
      return;
    }
    if (stoppedBeforeStart(turnId)) {
      const close = openEventStream(res);
      res.end('data: {"type":"done","content":"__CANCELLED__","authoritative":true}\n\n');
      close();
      return;
    }
  }
  const compactionSummarizer = createAiCompactionSummarizer(profile);
  const stopHeartbeat = openEventStream(res);
  // 快速模式已移除：旧客户端无论传什么 mode/isFastMode，统一按 agent 处理（不 400）。
  const mode = 'agent';
  const s = getSession(sessionId);
  if (s && sessionId) refreshClusterSkillsInBackground(s.cluster.exec.bind(s.cluster), sessionId);
  const aiRequestId = createSessionId();
  const aiStartedAt = Date.now();
  const requestAbort = new AbortController();
  let terminalEvent = 'none';
  // 登记在途运行：对话带 conversationId 或 conversationContextId 时，客户端切换对话/断连不再杀任务——
  // 服务端转入后台继续跑（detached），终态先回写对话存档再通知前端；
  // 仅完全无对话标识的匿名请求才在断连时中止。
  const runConversationId = typeof req.body?.conversationId === 'string' && req.body.conversationId ? req.body.conversationId : undefined;
  const runContextId = typeof req.body?.conversationContextId === 'string' && req.body.conversationContextId ? req.body.conversationContextId : undefined;
  const canDetachToBackground = Boolean(runConversationId || runContextId);
  const existingConversationRun = canDetachToBackground
    ? findActiveRunByConversation(runConversationId, runContextId)
    : undefined;
  if (existingConversationRun) {
    stopHeartbeat();
    res.write(`data: ${JSON.stringify({
      type: 'error',
      code: 'already_running',
      requestId: existingConversationRun.requestId,
      error: requestLocale === 'en-US' ? 'An agent is already running in this conversation. A duplicate executor was prevented; the existing task continues in the background.' : '这个对话已有 Agent 正在执行。已阻止第二个执行器启动；原任务仍在后台继续，请稍后查看实时进度。',
    })}\n\n`);
    res.end();
    return;
  }
  const activeRun = registerActiveRun({
    turnId, inputHash,
    requestId: aiRequestId,
    conversationId: runConversationId,
    conversationContextId: runContextId,
    sessionId: sessionId ?? undefined,
    abort: requestAbort,
  });
  // 若该对话正有后台作业自动续跑在执行，立即让出控制权，避免与用户新一轮追问并发冲突。
  const streamConnectionKey = s ? `${s.info.username}@${s.info.host}:${s.info.port}` : undefined;
  const streamConversationKey = buildDshConversationKey({
    sshSessionId: sessionId || undefined,
    connectionKey: streamConnectionKey,
    conversationContextId: req.body?.conversationContextId,
    conversationId: req.body?.conversationId,
    requestId: aiRequestId,
  });
  const cancelledResumes = cancelLegacyJobResumes({
    conversationId: runConversationId,
    conversationKey: streamConversationKey,
  });
  if (cancelledResumes > 0) {
    console.log('[AI:%s] yielded %d background legacy job resume(s) to foreground user turn', aiRequestId, cancelledResumes);
  }
  const onResponseClose = () => {
    if (terminalEvent === 'none' && canDetachToBackground) {
      markRunDetached(activeRun);
      console.warn('[AI:%s] client detached after %dms; run continues in background (conv=%s ctx=%s)', aiRequestId, Date.now() - aiStartedAt, runConversationId || '-', runContextId || '-');
      return;
    }
    if (!res.writableEnded) {
      console.warn('[AI:%s] client stream closed after %dms', aiRequestId, Date.now() - aiStartedAt);
    }
    requestAbort.abort();
  };
  res.once('close', onResponseClose);

  let deferredPublicDone: any;
  const turnClock = new AgentTurnClock();
  let requestWatchdog: ReturnType<typeof createRequestWatchdog> | undefined;
  let armRequestWatchdog = () => {};
  const deliver = (event: any) => {
    pushRunEvent(activeRun, event);
    if (!res.writableEnded && !res.destroyed) {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    }
  };
  const send = (event: any) => {
    if (terminalEvent !== 'none') return;
    if (requestAbort.signal.aborted && event.type !== 'steer_unconsumed' && event.type !== 'done') return;
    if (requestAbort.signal.aborted && event.type === 'done') event = { ...event, content: '__CANCELLED__' };
    if (event.type === 'done' || event.type === 'error' || event.type === 'workflow_run_missing') {
      drainSteers();
      terminalEvent = event.type;
      event = { ...event, requestId: aiRequestId };
    }
    turnClock.observe(event);
    armRequestWatchdog();
    if (PUBLIC_WORKER && event?.type === 'done') { deferredPublicDone = event; return; }
    deliver(event);
  };
  // 桌面/本地模式下同步当前有效 AI 配置到服务端加密存储，保证后台作业完成后自动续跑总有可用 API Key
  // Only explicit settings saves may select Step Plan for shared integrations.
  if (!PUBLIC_WORKER && profile.apiKey && profile.provider !== 'step-plan') {
    try {
      const existing = loadServerAiProfile();
      if (!existing?.apiKey || existing.provider !== profile.provider || existing.model !== profile.model
          || existing.apiKey !== profile.apiKey || existing.baseUrl !== profile.baseUrl) {
        saveServerAiProfile(profile);
      }
    } catch { /* ignore */ }
  }
  console.log(
    '[AI:%s] request start mode=%s provider=%s model=%s session=%s',
    aiRequestId,
    mode,
    profile.provider,
    profile.model,
    sessionId ? 'connected' : 'none',
  );
  send({ type: 'status', phase: 'preparing', message: requestLocale === 'en-US' ? 'Preparing the conversation, cluster context and relevant skills…' : '正在整理对话、集群环境和相关技能…', requestId: aiRequestId });

  // 防止模型供应商或工具等待永不收尾。看门狗必须独立关闭 SSE，
  // 不能把收尾寄托在供应商是否正确响应 AbortSignal。
  // 多步骤生信分析/绘图可能合法持续 >15 分钟，因此将有效执行上限放宽至 60 分钟
  // （总墙钟安全上限 120 分钟），避免活跃任务被误杀；超时后同步向 DSH 取消通道派发中止信号。
  const requestHardLimitMs = AGENT_ACTIVE_EXECUTION_LIMIT_MS;
  const maxRequestWallMs = AGENT_WALL_SAFETY_LIMIT_MS;
  const activeLimitMin = Math.round(requestHardLimitMs / 60_000);
  const wallLimitMin = Math.round(maxRequestWallMs / 60_000);
  const onRequestTimeout = () => {
    const diagnostics = turnClock.snapshot();
    const stages: Record<string, string> = { preparing: '准备上下文/引擎', requesting: '等待模型响应', waiting_tool: '等待工具返回', waiting_model: '等待模型接续', generating: '模型生成', waiting_user: '等待用户回答', waiting_approval: '等待用户审批', resuming: '恢复原任务', reconnecting: '恢复引擎连接' };
    const detail = requestLocale === 'en-US'
      ? `Stage: ${diagnostics.stage}; last tool: ${diagnostics.lastTool || 'none'}; stage duration: ${Math.round(diagnostics.stageMs / 1000)}s; no event for ${Math.round(diagnostics.lastEventAgeMs / 1000)}s.`
      : `最后阶段：${stages[diagnostics.stage] || diagnostics.stage}；最后工具：${diagnostics.lastTool || '无'}；该阶段持续 ${Math.round(diagnostics.stageMs / 1000)} 秒，最近 ${Math.round(diagnostics.lastEventAgeMs / 1000)} 秒无新事件。`;
    const hitWall = diagnostics.wallMs >= maxRequestWallMs;
    const limit = hitWall
      ? `${wallLimitMin}-minute total safety limit`
      : `${activeLimitMin}-minute active-execution limit (human waits excluded)`;
    console.error('[AI:%s] execution watchdog: %s', aiRequestId, JSON.stringify(diagnostics));
    send({
      type: 'error',
      error: requestLocale === 'en-US' ? `This Agent turn reached the ${limit} and is paused. ${detail} SSH stays connected; submitted jobs remain monitored. Outputs are unverified.`
        : `AI 本轮已达${hitWall ? `${wallLimitMin} 分钟总安全时限` : `${activeLimitMin} 分钟有效执行上限（不含等待回答/审批）`}，已暂停。${detail} 集群 SSH 未因此断开，已提交作业仍由后台监控；产物尚未核验。`,
      timeoutDiagnostics: diagnostics,
      requestId: aiRequestId,
    });
    requestAbort.abort('timeout');
  };
  requestWatchdog = createRequestWatchdog({ clock: turnClock, signal: requestAbort.signal,
    getTerminalEvent: () => terminalEvent, onTimeout: onRequestTimeout,
    activeLimitMs: requestHardLimitMs, wallLimitMs: maxRequestWallMs });
  armRequestWatchdog = requestWatchdog.arm;
  armRequestWatchdog();

  // 轮末未消费的插话：先从队列取出（done/error 前随 SSE 通知前端），
  // detached 运行时再由收尾块追加进对话存档，保证一条都不丢。
  let unconsumedSteers: string[] = [];
  const drainSteers = (): string[] => {
    const texts = steerQueue.drain(aiRequestId);
    if (!texts.length) return unconsumedSteers;
    unconsumedSteers = texts;
    send({ type: 'steer_unconsumed', texts, requestId: aiRequestId });
    return texts;
  };

  const callbacks = turnCallbacks(aiRequestId, requestAbort.signal, send, requestLocale);
  const requestConfirmationIds = new Set<string>();
  const requestPlanReviewIds = new Set<string>();
  const runTurn = async () => {
    const workspaces = [...new Set([
      ...(Array.isArray(req.body?.workspaces) ? req.body.workspaces : []),
      req.body?.workspace,
    ].map(normalizeWorkspace).filter((value): value is string => Boolean(value)))].slice(0, 20);
    const rawMessages: AIMessage[] = messagesFromBody(req.body);
    const languageInstruction: AIMessage = {
      role: 'system',
      content: requestLocale === 'en-US'
        ? 'Use English for all user-facing text. Keep commands, paths, filenames, raw tool output, and scientific identifiers unchanged.'
        : '面向用户的内容使用中文。命令、路径、目录名、文件名、工具原始输出和科学标识符必须逐字原样引用，禁止翻译或改写。',
    };
    const query = [...rawMessages].reverse().find((m) => m.role === 'user')?.content || '';
    // 0.2.9 的 dsh 映射按 SSH 会话复用，表面上“记得更多”，但会让不同
    // 对话串线。现在保持每个对话独立，同时从该对话的本地权威存档恢复
    // 长期记忆；旧记录没有 structuredMemory 时在读取时无损补齐。
    const requestedConversationId = typeof req.body?.conversationId === 'string'
      ? req.body.conversationId
      : undefined;
    let fullConversationMessages: AIMessage[] = rawMessages;
    let savedMessages: AIMessage[] = [];
    let persistedDshSessionId: string | undefined;
    let persistedRecord: ConversationRecord | null = null;
    if (requestedConversationId) {
      const resolvedStore = await resolveConversationStoreForTarget(sessionId).catch(() => null);
      let persisted = resolvedStore ? await resolvedStore.store.get(requestedConversationId).catch(() => null) : null;
      if (!persisted && sessionId && !PUBLIC_WORKER) {
        persisted = await localConversationStore.get(requestedConversationId).catch(() => null);
      }
      if (persisted) {
        persistedRecord = persisted as ConversationRecord;
        if (typeof persistedRecord.dshSessionId === 'string' && persistedRecord.dshSessionId.trim()) {
          persistedDshSessionId = persistedRecord.dshSessionId.trim();
        }
        savedMessages = messagesFromBody(persisted);
        fullConversationMessages = restoreConversationWindow(savedMessages, rawMessages);
      }
    }
    const persistedConversationMemory = mergeConversationMemory(
      persistedRecord
        ? ({ ...persistedRecord, messages: fullConversationMessages } as ConversationWithMemory)
        : ({ messages: rawMessages } as ConversationWithMemory),
    );
    requestAbort.signal.throwIfAborted();
    const effectiveConversationSummary = persistedConversationMemory.memory
      || (typeof req.body?.summary === 'string' ? req.body.summary : undefined);
    // 正式流程上下文有独立的结构化请求字段，不再依赖最近聊天窗口里是否还留着
    // 最初那条 marker。旧客户端仍可从消息 marker 向后兼容恢复。
    let workflowRunContext = normalizeWorkflowExecutionContext(req.body?.workflowRunContext)
      || findLatestWorkflowExecutionContext(rawMessages);
    // 用户直接把 RUN 目录路径贴进普通对话询问（无 marker、无绑定字段）时，从路径恢复绑定：
    // 读 run.json 拿 workflowId/runId，本轮按流程会话处理（只读问答或执行器），
    // 避免落入通用 Agent 的 set_plan 门槛、重复造计划、把旧提交回执当新作业。
    if (!workflowRunContext && s) {
      const pathHit = extractRunDirFromText(
        `${query}\n${rawMessages.slice(-3).map(m => m.content).join('\n')}`,
      );
      if (pathHit) {
        try {
          const raw = await s.cluster.exec(`cat '${pathHit.replace(/'/g, `'\\''`)}'/run.json`, 15_000);
          const parsed = JSON.parse(raw);
          if (parsed?.workflowId && parsed?.runId) {
            workflowRunContext = normalizeWorkflowExecutionContext({
              workflowId: String(parsed.workflowId),
              runId: String(parsed.runId),
              runDir: pathHit,
              policy: 'isolated-run-v1',
            });
            if (workflowRunContext) {
              console.log('[AI:%s] recovered workflow run binding from pasted path: %s', aiRequestId, pathHit);
            }
          }
        } catch { /* 读不到 run.json 就不绑定，走通用 Agent */ }
      }
    }
    let workflowStartIndex = -1;
    if (workflowRunContext) {
      for (let index = rawMessages.length - 1; index >= 0; index -= 1) {
        if (parseWorkflowExecutionContext(rawMessages[index].content)?.runDir === workflowRunContext.runDir) {
          workflowStartIndex = index;
          break;
        }
      }
    }
    // 若正式流程是在已有对话中发起（例如用户留空参数、希望 AI 结合上文上下文推断），
    // 保留发起点之前的最近 8 条消息，避免丢掉用户刚刚讨论过的数据路径和参数线索。
    const priorWorkflowMessages = workflowStartIndex > 0
      ? rawMessages.slice(Math.max(0, workflowStartIndex - 8), workflowStartIndex)
      : [];
    const contextMessages = workflowStartIndex >= 0
      ? [...priorWorkflowMessages, ...rawMessages.slice(workflowStartIndex).slice(-12)]
      : fullConversationMessages;
    console.log(
      '[AI:%s] input messages=%d chars=%d',
      aiRequestId,
      rawMessages.length,
      rawMessages.reduce((sum, item) => sum + item.content.length, 0),
    );

    // ── dsh 引擎分支 ────────────────────────────────────────────────
    // agent 模式且路由判定为 dsh 时，由 dsh sidecar 接管本轮对话；
    // 事件经翻译层发出与内置引擎完全相同的 SSE 形状，前端无感知。
    // 引擎不可用（dsh 未安装/启动失败）时返回 'fallback'，落回内置引擎。
    let handledByDsh = false;
    const previousAssistant = rawMessages.slice(0, -1).filter(m => m.role === 'assistant').at(-1);
    const answeringQuestion = /^(?:【需要你确认】|\[Decision needed\])/.test(previousAssistant?.content.trim() || '');
    const largeTask = requestsLargeTask(query) || (answeringQuestion && requestsLargeTask(rawMessages.filter(m => m.role === 'user').at(-2)?.content || ''));
    const rawResumePlan = workflowRunContext ? undefined : resolveTurnPlan(req.body?.resumePlan, savedMessages, query);
    // DSH 任务清单（source === 'dsh'）仅用于展示和进度存档，不触发强制切回原生引擎的审批劫持。
    const resumePlan = (rawResumePlan as { source?: string } | undefined)?.source === 'dsh' ? undefined : rawResumePlan;
    const activePlanHints = nextPlanHints(resumePlan);
    const requestedEngine = String(req.body?.agentConfig?.engine || 'auto');
    const usesTeamDeepSeek = profile.provider === 'deepseek' && profile.apiKey === TEAM_DEEPSEEK_MARKER;
    const requestDsh = requestedEngine === 'dsh' && !usesTeamDeepSeek;
    const isDshSlash = requestDsh && isDshNativeSlashCommand(query);
    const keepMultiStepOnDsh = requestDsh
      && !resumePlan
      && req.body?.agentConfig?.planReview !== 'always'
      && req.body?.agentConfig?.planningPolicy !== 'always';
    const route = selectAgentEngine({
      mode,
      requestedEngine,
      usesTeamDeepSeek,
      envEngine: process.env.TRACE_AI_ENGINE,
      nativeOnly: IS_COMPETITION_EDITION || PUBLIC_WORKER,
      connected: Boolean(s),
      hasWorkflowRunContext: Boolean(workflowRunContext),
      provider: profile.provider,
      needsStructuredPlan: (isDshSlash || keepMultiStepOnDsh) ? false : largeTask,
      resumePlan: isDshSlash ? undefined : resumePlan,
      planReview: isDshSlash ? 'auto' : req.body?.agentConfig?.planReview,
      planningPolicy: isDshSlash ? 'auto' : req.body?.agentConfig?.planningPolicy,
    });
    requestAbort.signal.throwIfAborted();
    activeRun.engine = route.engine;
    const sharedContext: Omit<AgentCtx, 'sid' | 'run'> = {
      profile,
      skillsDir: APP_SKILLS_DIR,
      lsfSkillDir: LSF_SKILLS_DIR,
      donauSkillDir: DONAU_SKILLS_DIR,
      userSkillsDir: USER_SKILLS_DIR,
      workspace: workspaces[0],
      workspaces,
      conversationId: runConversationId,
      conversationKey: streamConversationKey,
      runtimeConfig: req.body.agentConfig,
      resumePlan,
      largeTask,
      locale: requestLocale,
      steer: { take: () => steerQueue.take(aiRequestId) },
      confirmCommand: async (command, details) => {
        const id = `confirm-${createSessionId()}`;
        requestConfirmationIds.add(id);
        const decision = await pendingAiConfirmations.request({ id, command, risk: details?.risk,
          title: details?.title, send, signal: requestAbort.signal, requestId: aiRequestId });
        return decision.approved;
      },
      reviewPlan: plan => {
        const id = createPlanReviewId();
        requestPlanReviewIds.add(id);
        return pendingPlanReviews.request({
          id, goal: plan.goal, brief: plan.brief, createdAt: plan.createdAt,
          steps: plan.steps.map(({ title, verification }) => ({ title, verification })),
          send, signal: requestAbort.signal, requestId: aiRequestId,
        });
      },
    };
    if (route.engine === 'native') {
      let message = requestLocale === 'en-US' ? 'Connecting to TRACE Native Agent…' : '正在接入 TRACE 原生智能体…';
      if (usesTeamDeepSeek && requestedEngine === 'dsh') {
        message = requestLocale === 'en-US'
          ? 'DSH requires a personal DeepSeek API key. TRACE Native Agent is handling this request.'
          : '使用 DSH 需要配置个人 DeepSeek API Key。本轮已由 TRACE 原生智能体接管。';
      } else if (workflowRunContext) {
        message = requestLocale === 'en-US' ? 'Using TRACE Native Agent for the saved workflow…' : '结构化流程使用 TRACE 原生智能体…';
      } else if (requestedEngine === 'dsh' || requestedEngine === 'langgraph') {
        const name = requestedEngine === 'dsh' ? 'DSH' : 'LangGraph';
        if (route.reason === 'structured plan review') {
          message = requestLocale === 'en-US' ? 'TRACE Native Agent will handle plan review and recovery.' : '本轮由 TRACE 原生智能体处理计划审批和进度恢复。';
        } else {
          message = requestLocale === 'en-US'
            ? `${name} is unavailable for this target or provider. Using TRACE Native Agent.`
            : `当前执行环境或模型配置无法使用 ${name}，本轮使用 TRACE 原生智能体。`;
        }
      }
      send({ type: 'status', phase: 'preparing', message, requestId: aiRequestId });
    }
    if (route.engine === 'dsh' && s) {
      console.log('[AI:%s] engine=dsh reason=%s', aiRequestId, route.reason);
      send({ type: 'status', phase: 'preparing', message: requestLocale === 'en-US' ? 'Connecting to the DSH engine…' : '正在接入 dsh 引擎…', requestId: aiRequestId });
      const dshConfirmIds = new Set<string>();
      const dshQuestionIds = new Set<string>();
      const workspace = workspaces[0];
      try {
        let dshRoutingGuide = '';
        try {
          const { buildSkillAndDataRoutingBlock } = await import('./server/ai/skillRouter');
          const { loadWorkflows } = await import('./server/workflows/workflowStore');
          const { buildMcpPromptSummary } = await import('./server/mcp/mcpRegistry');
          const dshSkillIndex = loadOrRefreshSkillIndex({
            skillsDir: APP_SKILLS_DIR,
            lsfSkillDir: LSF_SKILLS_DIR,
                  donauSkillDir: DONAU_SKILLS_DIR,
            userSkillsDir: USER_SKILLS_DIR,
            indexPath: path.join(USER_SKILLS_DIR, '.skill-index.json'),
            clusterSkills: sessionId ? getCachedClusterSkills(sessionId) : undefined,
          });
          const dshWorkflows = await loadWorkflows().catch(() => []);
          const dshMcpSummary = (() => { try { return buildMcpPromptSummary(); } catch { return ''; } })();
          dshRoutingGuide = buildSkillAndDataRoutingBlock({
            query,
            skillIndex: dshSkillIndex,
            workflows: dshWorkflows,
            masterRouterSkill: dshSkillIndex.skills.find(item => item.filename === 'trace-master-router'),
            mcpSummary: dshMcpSummary,
            locale: requestLocale,
          });
        } catch { /* 路由卡构建失败不阻塞 dsh 主流程 */ }
        const dshSchedulerGuide = buildSchedulerPromptSection(s.cluster.scheduler, requestLocale, {
          hasModule: s.cluster.moduleAvailable,
          installers: s.cluster.installers,
          jobConfig: s.cluster.jobConfig,
        }).trim();
        const combinedDshGuide = [dshRoutingGuide, dshSchedulerGuide].filter(Boolean).join('\n\n');
        requestAbort.signal.throwIfAborted();
        const rawEffort = req.body?.agentConfig?.dshReasoningEffort;
        const dshReasoningEffort = (rawEffort === 'off' || rawEffort === 'low' || rawEffort === 'high' || rawEffort === 'max')
          ? rawEffort : undefined;
        const dshTodoReminder = req.body?.agentConfig?.dshTodoReminder !== false;
        const requestedDshSessionId = typeof req.body?.dshSessionId === 'string' && req.body.dshSessionId.trim()
          ? req.body.dshSessionId.trim()
          : persistedDshSessionId;
        // 若上一条系统记录来自原生引擎计划/步骤执行，说明期间发生过引擎切换，强制向 DSH 补灌近期上下文。
        const tailSystemMsgs = fullConversationMessages.slice(-8).filter(m => m.role === 'system');
        const hadInterveningNativeTurn = tailSystemMsgs.some(m => /^\[(?:Agent step|Agent 计划|计划进度)/.test(m.content));
        const allowedImageMimes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
        const rawDshImages = Array.isArray(req.body?.dshImages) ? req.body.dshImages.slice(0, 4) : [];
        const dshImages = rawDshImages
          .filter((img: any) =>
            img && img.type === 'image'
            && typeof img.data === 'string' && img.data.length > 0 && img.data.length <= 10 * 1024 * 1024
            && typeof img.mimeType === 'string' && allowedImageMimes.has(img.mimeType),
          )
          .map((img: any) => ({
            type: 'image' as const,
            data: img.data as string,
            mimeType: img.mimeType as 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif',
            ...(typeof img.name === 'string' && img.name.trim() ? { name: img.name.trim().slice(0, 120) } : {}),
          }));
        const clientTimeZone = typeof req.body?.timeZone === 'string' && req.body.timeZone.trim()
          ? req.body.timeZone.trim() : undefined;
        const outcome = await runDshAgent({
          send,
          requestAbort: requestAbort.signal,
          requestId: aiRequestId,
          profile: {
            provider: profile.provider,
            model: profile.model,
            apiKey: profile.apiKey,
            baseUrl: profile.baseUrl,
          },
          userText: query,
          routingGuide: combinedDshGuide || undefined,
          summary: effectiveConversationSummary,
          recentMessages: fullConversationMessages,
          locale: requestLocale,
          sshSessionId: sessionId ?? undefined,
          connectionKey: streamConnectionKey,
          traceBaseUrl: `http://127.0.0.1:${PORT}`,
          workspace,
          conversationId: typeof req.body?.conversationId === 'string' ? req.body.conversationId : undefined,
          dshSessionId: requestedDshSessionId,
          forceHistoryReplay: hadInterveningNativeTurn,
          // dsh persists its own history. Scope that mapping to one TRACE
          // conversation + stable cluster connectionKey instead of ephemeral SSH sessionId.
          conversationKey: streamConversationKey,
          confirmationPolicy: req.body?.agentConfig?.confirmationPolicy,
          reasoningEffort: dshReasoningEffort,
          todoReminder: dshTodoReminder,
          images: dshImages.length > 0 ? dshImages : undefined,
          timeZone: clientTimeZone,
          dataRoot: dataPath(''),
          pluginSourceDir: appPath('vendor', 'dsh-plugin'),
          skillDirs: [APP_SKILLS_DIR, USER_SKILLS_DIR, LSF_SKILLS_DIR, DONAU_SKILLS_DIR, path.join(APP_SKILLS_DIR, 'bio'), path.join(APP_SKILLS_DIR, 'hpc'), path.join(APP_SKILLS_DIR, 'scientific-agent-skills')],
          onJobsSubmitted: jobIds => {
            if (sessionId) {
              jobWatcher.trackJobs(sessionId, jobIds);
              emitJobBindingsUpdated(sessionId);
            }
          },
          onConfirm: ({ command, risk }) => {
            const id = `confirm-${createSessionId()}`;
            dshConfirmIds.add(id);
            return pendingAiConfirmations.request({ id, command, risk, send, requestId: aiRequestId,
              signal: requestAbort.signal, title: requestLocale === 'en-US' ? 'Agent requests permission to run a command' : 'Agent 请求执行命令' });
          },
          onQuestion: async ({ questions }) => {
            const id = `question-${createSessionId()}`;
            dshQuestionIds.add(id);
            const fields = questions.map((q, index) => ({
              id: String(index + 1), header: q.header, question: q.question, detail: q.detail,
              options: q.options || [], multiSelect: q.multiSelect === true,
            }));
            try {
              const answer = await pendingAiQuestions.request({
                id, signal: requestAbort.signal, send, requestId: aiRequestId,
                question: formatQuestionFields(fields), options: [], questions: fields,
              });
              if (!answer) return null;
              return { answers: fields.map((field, index) => {
                const choice = answer.answers?.find(item => item.id === field.id) ?? answer;
                return { id: questions[index].id, selected: choice.selected, custom: choice.custom, intent: choice.intent };
              }) };
            } finally {
              dshQuestionIds.delete(id);
            }
          },
        });
        handledByDsh = outcome === 'completed';
        if (!handledByDsh) {
          activeRun.engine = 'native';
          console.warn('[AI:%s] dsh engine unavailable, falling back to legacy', aiRequestId);
          send({ type: 'status', phase: 'preparing', message: requestLocale === 'en-US' ? 'DSH is unavailable; switching to the built-in engine…' : 'dsh 引擎不可用，已回退内置引擎…', requestId: aiRequestId });
        }
      } finally {
        for (const id of dshConfirmIds) {
          pendingAiConfirmations.cancel(id);
        }
        for (const id of dshQuestionIds) {
          pendingAiQuestions.cancel(id);
        }
      }
    }

    if (handledByDsh) return;
    requestAbort.signal.throwIfAborted();
    if (s) {
      // Agent mode uses tools via runAgent.
      // showInTerminal（前端"AI 控制"开关）：开启时把 AI 执行的命令及输出回显到集群终端
      const showInTerminal = !!req.body.showInTerminal;

      // Agent 主链路统一走智能上下文：集群快照、历史摘要、相关技能和 token 预算
      // 在这里一次构建，避免“模块存在但正式 Agent 没接线”。
      const contextStartedAt = Date.now();
      let agentSkillIndex: SkillIndex | undefined;
      if (!workflowRunContext) {
        try {
          // 关键路径只取缓存。正式流程直接读取当前步骤来源，不构建通用技能包。
          const clusterSkills = getCachedClusterSkills(sessionId!);
          agentSkillIndex = loadOrRefreshSkillIndex({
            skillsDir: APP_SKILLS_DIR,
            lsfSkillDir: LSF_SKILLS_DIR,
            donauSkillDir: DONAU_SKILLS_DIR,
            userSkillsDir: USER_SKILLS_DIR,
            indexPath: path.join(USER_SKILLS_DIR, '.skill-index.json'),
            clusterSkills,
          });
        } catch { /* 技能索引失败不阻塞主流程 */ }
      }

      // 正式流程已经绑定独立 RUN 与用户选择的输入；不再注入或刷新通用集群快照。
      const clusterSnapshot = workflowRunContext ? undefined : getClusterSnapshotForAi(sessionId!);
      // 成品流程本身已把参数、脚本和进度写进 RUN/run.json。
      // 但若启动消息里包含“留空待由 AI 结合上下文与历史记录推断确认”的参数列表，
      // 保留完整指令文本，避免被通用执行话术覆盖导致跳过确认。
      const hasDeferredParams = /尚未在表单中填写|结合上下文、历史记录|待用户指定路径/.test(query);
      const workflowTurnText = parseWorkflowExecutionContext(query)
        ? (hasDeferredParams
          ? query.slice(-2_500)
          : '开始或继续当前结构化流程；直接从 RUN/run.json 的当前未完成步骤执行。')
        : query.slice(-2_000);
      const workflowTurnMode = workflowRunContext
        ? classifyWorkflowTurn(workflowTurnText)
        : undefined;
      // 保留至多 12 条（含发起前上下文）并控制单条长度，既能读到上文路径线索又不撑爆上下文预算。
      const workflowConversationMessages = contextMessages
        .filter(message => message.role === 'user' || message.role === 'assistant')
        .slice(-12)
        .map(message => ({
          role: message.role as 'user' | 'assistant',
          content: message.content.length > 2_000 ? `${message.content.slice(0, 1_900)}\n...(已截断)` : message.content,
        }));
      const structuredMemoryFallback = persistedConversationMemory.structuredMemory
        ? [
            persistedConversationMemory.structuredMemory.task,
            ...persistedConversationMemory.structuredMemory.keyFacts.slice(0, 6).map(f => `[${f.category}] ${f.fact}`),
            ...persistedConversationMemory.structuredMemory.decisions.slice(0, 4).map(d => `${d.what}${d.why ? `（${d.why}）` : ''}`),
          ].filter(Boolean).join('\n')
        : '';
      const workflowPriorContextSummary = effectiveConversationSummary
        || structuredMemoryFallback
        || undefined;
      const agentMessages = workflowRunContext
        ? [
            languageInstruction,
            ...workflowConversationMessages,
            ...(
              workflowConversationMessages.at(-1)?.role === 'user'
              && workflowConversationMessages.at(-1)?.content === workflowTurnText
                ? []
                : [{ role: 'user' as const, content: workflowTurnText || '继续当前结构化流程。' }]
            ),
          ]
        : await buildSmartContext({
            messages: [languageInstruction, ...contextMessages],
            mode: 'agent',
            userQuery: query,
            clusterSnapshot,
            model: profile.model,
            locale: requestLocale,
            summary: effectiveConversationSummary,
            structuredMemory: persistedConversationMemory.structuredMemory,
            skillIndex: agentSkillIndex,
            activePlanHints,
            conversationId: requestedConversationId,
            compactSummarize: requestedConversationId ? compactionSummarizer : undefined,
            onCompacted: info => send({ type: 'compacted', count: info.count, summaryChars: info.summaryChars, requestId: aiRequestId }),
          });
      console.log(
        '[AI:%s] context ready messages=%d chars=%d context=%dms elapsed=%dms workflowScoped=%s cachedSkills=%d cachedSnapshot=%s',
        aiRequestId,
        agentMessages.length,
        agentMessages.reduce((sum, item) => sum + item.content.length, 0),
        Date.now() - contextStartedAt,
        Date.now() - aiStartedAt,
        workflowRunContext ? 'yes' : 'no',
        workflowRunContext ? 0 : getCachedClusterSkills(sessionId!).length,
        clusterSnapshot ? 'yes' : 'no',
      );
      send({
        type: 'status',
        phase: 'requesting',
        message: workflowRunContext
          ? workflowTurnMode === 'inspect'
            ? '已恢复流程状态，正在进行只读查询…'
            : '已恢复流程进度，正在执行当前步骤…'
          : `上下文已就绪，正在请求 ${profile.model}…`,
        requestId: aiRequestId,
      });

      // legacy 路径的作业绑定会话标识：与 dsh 路径同款（buildDshConversationKey），
      // 作业终态唤醒时凭它锁定原对话并回写续跑内容。
      const agentConversationId = runConversationId;
      const agentConversationKey = streamConversationKey;
      const rawConfirmationPolicy = req.body?.agentConfig?.confirmationPolicy;
      const agentConfirmationPolicy = rawConfirmationPolicy === 'never' || rawConfirmationPolicy === 'state_changes' || rawConfirmationPolicy === 'every_command'
        ? rawConfirmationPolicy
        : undefined;
      const ctx: AgentCtx = {
        ...sharedContext,
        sid: sessionId,
        run: async (_sid, cmd, timeout) => {
          requestAbort.signal.throwIfAborted();
          if (showInTerminal && s.socket) {
            s.socket.emit('data', `\r\n\x1b[36m[AI] $ ${cmd}\x1b[0m\r\n`);
          }
          const output = await s.cluster.exec(cmd, timeout || 30_000);
          if (showInTerminal && s.socket && output) {
            s.socket.emit('data', output.replace(/\n/g, '\r\n') + '\r\n');
          }
          return output;
        },
        runDetailed: async (_sid, cmd, timeout) => {
          requestAbort.signal.throwIfAborted();
          if (showInTerminal && s.socket) {
            s.socket.emit('data', `\r\n\x1b[36m[AI] $ ${cmd}\x1b[0m\r\n`);
          }
          const detailed = await s.cluster.execDetailed(cmd, timeout || 30_000);
          const combined = [detailed.stdout, detailed.stderr].filter(Boolean).join('\n');
          if (showInTerminal && s.socket && combined) {
            s.socket.emit('data', combined.replace(/\n/g, '\r\n') + '\r\n');
          }
          return detailed;
        },
        getSftp: () => {
          requestAbort.signal.throwIfAborted();
          return s.cluster.getSftp();
        },
        home: s.home,
        workflowRun: workflowRunContext,
        workflowPriorContextSummary,
        scheduler: s.cluster.scheduler,
        moduleAvailable: s.cluster.moduleAvailable,
        installers: s.cluster.installers,
        clusterJobConfig: s.cluster.jobConfig,
        workflowTurnMode,
        jobSubmissionGuard,
        onJobsSubmitted: jobIds => {
          trackFormalWorkflowJobs(
            sessionId,
            workflowRunContext ? {
              workflowId: workflowRunContext.workflowId,
              runId: workflowRunContext.runId,
              runDir: workflowRunContext.runDir,
              conversationId: agentConversationId,
              locale: requestLocale,
              confirmationPolicy: agentConfirmationPolicy,
            } : undefined,
            jobIds,
          );
          // legacy 引擎同样登记 job-agent 绑定（dsh 路径在 dshAgentRunner 内登记），
          // 作业终态后 maybeResumeLegacyAgent 凭绑定唤醒原对话。登记失败不打断主链路。
          // 正式流程作业不登记：它们已由 formalWorkflowContinuations + 流程状态机
          // 负责续跑（resumeFinishedFormalWorkflowRun），再绑对话会双唤醒。
          if (workflowRunContext) return;
          try {
            registerLegacyJobBindings(sessionId, jobIds, {
              connectionKey: `${s.info.username}@${s.info.host}:${s.info.port}`,
              conversationKey: agentConversationKey,
              conversationId: agentConversationId,
              workspace: workspaces[0],
              confirmationPolicy: agentConfirmationPolicy,
              profile: { provider: profile.provider, model: profile.model, baseUrl: profile.baseUrl },
              locale: requestLocale,
            });
            emitJobBindingsUpdated(sessionId);
          } catch (err) {
            console.warn('[job-bind] legacy 作业绑定登记失败: %s', err instanceof Error ? err.message : String(err));
          }
        },
        locale: requestLocale,
      };

      const useLangGraph = route.engine === 'langgraph';
      if (useLangGraph) {
        send({ type: 'status', phase: 'preparing', message: requestLocale === 'en-US' ? 'Connecting to the LangGraph engine…' : '正在接入 LangGraph 引擎…', requestId: aiRequestId });
      }
      requestAbort.signal.throwIfAborted();
      const agentRunnerFn = useLangGraph ? runLangGraphAgent : runAgent;
      await agentRunnerFn(ctx, {
        ...callbacks,
        onWorkflowRunChanged: (run) => emitWorkflowRunChanged(sessionId, run),
        onWorkflowRunMissing: (wf) => {
          console.warn('[AI:%s] workflow run missing on cluster, detach: %s', aiRequestId, wf.runDir);
          send({
            type: 'workflow_run_missing',
            workflowId: wf.workflowId,
            runId: wf.runId,
            runDir: wf.runDir,
            requestId: aiRequestId,
          });
        },
      }, agentMessages);
    } else {
      const smartMessages = await buildSmartContext({
        messages: [languageInstruction, ...fullConversationMessages],
        mode,
        userQuery: query,
        model: profile.model,
        locale: requestLocale,
        selectedOutput: req.body.selectedOutput,
        activePlanHints,
        summary: effectiveConversationSummary,
        structuredMemory: persistedConversationMemory.structuredMemory,
        conversationId: requestedConversationId,
        compactSummarize: requestedConversationId ? compactionSummarizer : undefined,
        onCompacted: info => send({ type: 'compacted', count: info.count, summaryChars: info.summaryChars, requestId: aiRequestId }),
      });
      send({ type: 'status', phase: 'requesting', message: `正在请求 ${profile.model}…`, requestId: aiRequestId });

      requestAbort.signal.throwIfAborted();
      await runAgent({
        ...sharedContext,
        sid: 'local-workspace',
        localOnly: true,
        run: async () => { throw new Error('当前为本地模式，集群命令不可用'); },
      }, callbacks, smartMessages);
    }
  };

  try {
    await executeUntilStopped(requestAbort.signal, runTurn);
    if (requestAbort.signal.aborted) callbacks.onDone('__CANCELLED__');
    else if (terminalEvent === 'none') callbacks.onErr(requestLocale === 'en-US'
      ? 'The agent closed without returning a result.' : '智能体未返回结束记录，请先核对任务进度。');
  } catch (err: any) {
    if (requestAbort.signal.aborted) callbacks.onDone('__CANCELLED__');
    else callbacks.onErr(err?.message || String(err));
  } finally {
    for (const id of requestConfirmationIds) pendingAiConfirmations.cancel(id);
    for (const id of requestPlanReviewIds) pendingPlanReviews.cancel(id);
    requestWatchdog?.stop();
    if (publicState) {
      try { await publicState.flush(); if (terminalEvent === 'done' && deferredPublicDone) deliver(deferredPublicDone); }
      catch { terminalEvent = 'error'; deliver({ type: 'error', error: '任务执行已结束，但集群设置/恢复信息保存失败；请检查集群连接，不能视为已完整保存', requestId: aiRequestId }); }
    }
    stopHeartbeat();
    res.off('close', onResponseClose);
    if (!res.writableEnded && !res.destroyed) res.end();
    // 后台（detached）运行的收尾：务必先落盘保存最终答复，再调用 finishActiveRun 关闭 attach 监听
    // 并广播 ai:resumed，避免切回该对话的前端在落盘完成前读到旧消息。
    const cancelled = activeRun.events.at(-1)?.content === '__CANCELLED__';
    const terminalKind = terminalEvent === 'done' ? 'done' as const : 'error' as const;
    let finalPersistedContent = cancelled ? '__CANCELLED__' : activeRun.text.trim();
    if (activeRun.detached && runConversationId) {
      const text = activeRun.text.trim();
      const failure = [...activeRun.events].reverse().find(event => event.type === 'error');
      const failureText = String(failure?.error || (requestLocale === 'en-US' ? 'The background task was interrupted. Check existing jobs and outputs before resuming.' : '后台任务中断，请先检查现有作业与产物后再恢复。'));
      const ask = activeRun.latestAsk;
      const question = ask && !ask.id && typeof ask.question === 'string' && ask.question.trim()
        ? formatUserQuestionMessage(ask.question, ask.options, requestLocale === 'en-US', ask.optionDetails)
        : '';
      const content = cancelled
        ? (requestLocale === 'en-US' ? 'This Agent turn was stopped.' : '已停止本轮智能体执行。')
        : terminalKind === 'done'
        ? ([text, question].filter(Boolean).join('\n\n')
          || (requestLocale === 'en-US' ? '(The background turn ended without text.)' : '(后台任务已结束，未产生文本)'))
        : `${text ? `${text}\n\n` : ''}${failureText}`;
      if (!cancelled) finalPersistedContent = content;
      const persistedThoughts = activeRun.thoughtSteps
        .map(item => ({ step: item.step, content: item.content.trim() }))
        .filter(item => item.content.length > 0);
      const persisted = await appendJobResumeConversation(runConversationId, [
        ...(activeRun.latestPlan ? [{ role: 'system', content: serializeAgentPlanCheckpoint(activeRun.latestPlan.plan) }] : []),
        ...unconsumedSteers.map(steerText => ({ role: 'user', content: steerText })),
        { role: 'assistant', content, ...(persistedThoughts.length > 0 ? { thoughtSteps: persistedThoughts } : {}) },
      ], activeRun.sessionId, { dshSessionId: activeRun.dshSessionId }).catch(err => {
        console.warn('[AI:%s] failed to persist detached run: %s', aiRequestId, err instanceof Error ? err.message : String(err));
      });
      finishActiveRun(activeRun, terminalKind, finalPersistedContent);
      const sid = activeRun.sessionId || 'local-workbench';
      if (persisted) emitClusterEvent(sid, 'ai:resumed', {
        type: 'ai:resumed',
        eventId: aiRequestId,
        conversationId: runConversationId,
        preview: content.slice(0, 200),
      });
    } else {
      finishActiveRun(activeRun, terminalKind, finalPersistedContent);
    }
    console.log(
      '[AI:%s] request finalized outcome=%s aborted=%s elapsed=%dms',
      aiRequestId,
      terminalEvent,
      requestAbort.signal.aborted,
      Date.now() - aiStartedAt,
    );
  }
});

// ─── 后台 AI 运行管理：查询 / 列表 / 续流 / 中止 ────────────────────────
// 切换对话/窗口后任务不停止：客户端断连只是 detached，可凭 conversationId 或 conversationContextId 找回。
app.get('/api/ai/active', (req, res) => {
  const conversationId = String(req.query.conversationId || '');
  const conversationContextId = String(req.query.conversationContextId || '');
  if (!conversationId && !conversationContextId) {
    res.status(400).json({ success: false, error: '缺少 conversationId 或 conversationContextId' });
    return;
  }
  const latest = findLatestRunByConversation(conversationId || undefined, conversationContextId || undefined);
  const running = Boolean(latest && !latest.terminal);
  const terminalThoughts = latest?.terminal && latest.thoughtSteps.length > 0
    ? latest.thoughtSteps.map(item => ({ step: item.step, content: item.content.trim() })).filter(item => item.content.length > 0)
    : undefined;
  res.json({
    success: true,
    running,
    requestId: running ? latest?.requestId : undefined,
    startedAt: latest?.startedAt,
    finishedAt: latest?.finishedAt,
    terminal: latest?.terminal ?? null,
    completedRecently: Boolean(latest && latest.terminal),
    terminalContent: latest?.terminal ? latest.terminalText : undefined,
    terminalThoughtSteps: terminalThoughts && terminalThoughts.length > 0 ? terminalThoughts : undefined,
    textPreview: (latest?.terminalText || latest?.text || '').slice(-200),
  });
});

app.get('/api/ai/active-runs', (_req, res) => {
  res.json({
    success: true,
    runs: listActiveRunSummaries(),
  });
});

app.post('/api/ai/abort', (req, res) => {
  const requestId = String(req.body?.requestId || '');
  const turnId = clientTurnId(req.body?.turnId);
  const run = requestId ? getActiveRun(requestId) : turnId ? findRunByTurn(turnId) : undefined;
  if (!requestId && turnId && !run) {
    rememberEarlyStop(turnId);
    res.json({ success: true });
    return;
  }
  if (!run || run.terminal || run.ending) {
    res.status(404).json({ success: false, error: '运行已结束或不存在' });
    return;
  }
  abortActiveRun(run);
  res.json({ success: true });
});

app.post('/api/ai/dsh/cancel', async (req, res) => {
  const requestedDshSessionId = typeof req.body?.dshSessionId === 'string' ? req.body.dshSessionId.trim() : '';
  const conversationId = typeof req.body?.conversationId === 'string' ? req.body.conversationId.trim() : '';
  const conversationContextId = typeof req.body?.conversationContextId === 'string' ? req.body.conversationContextId.trim() : '';
  const sshSessionId = resolveRequestSessionId({
    cookie: (req.session as any)?.sshSessionId,
    header: req.get('X-SSH-Session-Id') || (typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : undefined),
    auth: undefined,
  }, hasSession) || (typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '');
  const forceRestart = req.body?.forceRestart === true;

  // 若该对话在 TRACE 侧仍有在途运行，先优雅中止它以释放租约并同步发取消信号
  const existingRun = (conversationId || conversationContextId)
    ? findLatestRunByConversation(conversationId || undefined, conversationContextId || undefined)
    : undefined;
  if (existingRun && !existingRun.terminal && !existingRun.ending) {
    abortActiveRun(existingRun);
  }

  const targetSession = sshSessionId ? sessions.get(sshSessionId) : undefined;
  const connectionKey = targetSession
    ? `${targetSession.info.username}@${targetSession.info.host}:${targetSession.info.port}`
    : undefined;
  const conversationKey = (conversationId || conversationContextId)
    ? buildDshConversationKey({
        sshSessionId: sshSessionId || undefined,
        connectionKey,
        conversationContextId: conversationContextId || undefined,
        conversationId: conversationId || undefined,
        requestId: 'cancel',
      })
    : '';
  try {
    const result = await cancelDshConversationSession({
      dataRoot: dataPath(''),
      dshSessionId: requestedDshSessionId || existingRun?.dshSessionId || undefined,
      conversationKey: conversationKey || undefined,
      sshSessionId: sshSessionId || undefined,
      workspace: typeof req.body?.workspace === 'string' ? req.body.workspace : undefined,
      cause: 'user',
      forceRestart,
    });
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || '无法停止 DSH 旧任务' });
  }
});

// attach：重放脱连期间缓冲的事件，然后继续实时推送；终态后关闭
app.get('/api/ai/stream/attach', (req, res) => {
  const requestId = String(req.query.requestId || '');
  const run = requestId ? getActiveRun(requestId) : undefined;
  if (!run) {
    res.status(404).json({ success: false, error: '运行已结束或不存在' });
    return;
  }
  replayTurn(run, res);
});

// The desktop service owns one Kimi login. Return its status without exposing credentials.
let kimiOAuthFlow: { deviceCode: string; expiresAt: number; polling: boolean } | undefined;
let kimiOAuthGeneration = 0;

app.post('/api/ai/kimi-oauth/start', async (_req, res) => {
  const generation = ++kimiOAuthGeneration;
  kimiOAuthFlow = undefined;
  try {
    const auth = await startKimiDeviceAuthorization();
    if (generation !== kimiOAuthGeneration) {
      return res.status(409).json({ success: false, error: '授权已取消，请重新登录' });
    }
    kimiOAuthFlow = { deviceCode: auth.deviceCode, expiresAt: Date.now() + auth.expiresInSeconds * 1000, polling: false };
    res.json({ success: true, ...auth });
  } catch (err: any) {
    res.status(502).json({ success: false, error: err?.message || '无法发起 Kimi 登录' });
  }
});

app.get('/api/ai/kimi-oauth/status', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const deviceCode = String(req.query.deviceCode || '');
  if (!deviceCode) {
    return res.json({ success: true, status: await getValidKimiAccessToken() ? 'authorized' : 'signed_out' });
  }
  const flow = kimiOAuthFlow;
  if (!flow || flow.deviceCode !== deviceCode || flow.expiresAt <= Date.now()) {
    return res.status(404).json({ success: false, status: 'unknown_flow', error: '授权会话不存在或已过期，请重新登录' });
  }
  if (flow.polling) return res.json({ success: true, status: 'pending' });
  flow.polling = true;
  try {
    const result = await pollKimiToken(deviceCode);
    if (kimiOAuthFlow !== flow) return res.status(409).json({ status: 'error', error: '授权已取消，请重新登录' });
    if ('pending' in result) return res.json({ success: true, status: 'pending', retryAfterSeconds: result.retryAfterSeconds });
    await saveKimiOAuth(result);
    if (kimiOAuthFlow !== flow) return res.status(409).json({ status: 'error', error: '授权已取消，请重新登录' });
    kimiOAuthFlow = undefined;
    return res.json({ success: true, status: 'authorized' });
  } catch (err: any) {
    if (kimiOAuthFlow === flow) kimiOAuthFlow = undefined;
    return res.json({ success: false, status: 'error', error: err?.message || 'Kimi 授权失败' });
  } finally {
    flow.polling = false;
  }
});

app.post('/api/ai/kimi-oauth/logout', async (_req, res) => {
  kimiOAuthGeneration++;
  kimiOAuthFlow = undefined;
  try {
    await clearKimiOAuth();
    res.json({ success: true });
  } catch {
    res.status(500).json({ success: false, error: '无法清除本地 Kimi 登录，请重试' });
  }
});

app.post('/api/ai/confirm', (req, res) => {
  const id = String(req.body?.id || '');
  if (!id || typeof req.body?.approved !== 'boolean') {
    res.status(400).json({ success: false, error: 'invalid_confirmation_response' });
    return;
  }
  const receipt = pendingAiConfirmations.respond(id, req.body.approved);
  res.status(receipt.success ? 200 : 409).json({ ...receipt,
    ...(receipt.success ? {} : { error: 'confirmation_no_longer_pending' }) });
});

app.post('/api/ai/question', (req, res) => {
  const id = String(req.body?.id || '');
  if (!id || (req.body?.cancelled !== undefined && typeof req.body.cancelled !== 'boolean')) {
    res.status(400).json({ success: false, error: 'invalid_question_response' });
    return;
  }
  const receipt = pendingAiQuestions.respond(id, req.body?.answer, req.body?.cancelled === true);
  res.status(receipt.success ? 200 : receipt.error === 'invalid_question_answer' ? 400 : 409).json(receipt);
});

// 计划审批：批准按计划继续；edit 带用户改过的 steps 继续；cancel 取消本轮。
app.post('/api/ai/plan-review', (req, res) => {
  const id = String(req.body?.id || '');
  const action = req.body?.action;
  if (!id || (action !== 'approve' && action !== 'edit' && action !== 'cancel')) {
    res.status(400).json({ success: false, error: 'invalid_plan_review_response' });
    return;
  }
  const receipt = pendingPlanReviews.respond(id, { action, steps: req.body?.steps, brief: req.body?.brief });
  res.status(receipt.success ? 200 : (receipt.error === 'invalid_plan_review_steps' || receipt.error === 'invalid_plan_brief') ? 400 : 409).json(receipt);
});

// 中途插话：AI 运行中用户发来的新指令。挂起的反问优先把插话当回答消化；
// 否则按 requestId 排队，agentRunner 在下一个模型步开始前注入。
app.post('/api/ai/steer', (req, res) => {
  const requestId = String(req.body?.requestId || '');
  const text = String(req.body?.text || '').trim();
  if (text.length > 2000) {
    res.status(413).json({ success: false, error: '补充消息超过 2000 个字符，请分段发送。' });
    return;
  }
  if (!requestId || !text) {
    res.status(400).json({ success: false, error: 'invalid_steer_request' });
    return;
  }
  const run = getActiveRun(requestId);
  if (!run || run.terminal || run.ending || run.abort.signal.aborted) {
    res.status(404).json({ success: false, error: '运行已结束或不存在' });
    return;
  }
  const questionReceipt = pendingAiQuestions.respondForRequest(requestId, text);
  if (questionReceipt.success) {
    res.json({ success: true, delivered: 'question' });
    return;
  }
  // Reject steering cleanly when the active engine doesn't consume steerQueue (dsh/langgraph)
  // or when waiting on a plan review/confirmation modal, so the client can fall back instead of dropping text.
  const hasBlockingInteraction = [...run.pendingInteractions.values()].some(
    evt => evt.type === 'plan_review' || evt.type === 'confirm',
  );
  if (run.engine === 'dsh' || run.engine === 'langgraph' || hasBlockingInteraction) {
    res.status(409).json({ success: false, error: '当前阶段暂不支持中途插话' });
    return;
  }
  const position = steerQueue.enqueue(requestId, text);
  if (!position) {
    res.status(429).json({ success: false, error: '插话排队已满，请稍后再试' });
    return;
  }
  res.json({ success: true, delivered: 'queued', position });
});

// ── Remote file download (used by AI chat output file links) ─────────

app.get('/api/files/download', async (req, res) => {
  // 支持 ?sessionId=（<a download> 链接无法带请求头，用 query 指定集群）
  const sessionId = resolveRequestSessionId({
    cookie: (req.session as any)?.sshSessionId,
    header: req.get('X-SSH-Session-Id') || req.query.sessionId,
    auth: undefined,
  }, hasSession);
  const s = getSession(sessionId);
  if (!s) {
    res.status(401).json({ error: 'SSH session required' });
    return;
  }

  const remotePath = String(req.query.path || '');
  if (!remotePath) {
    res.status(400).json({ error: 'Missing path' });
    return;
  }

  try {
    const service = new SftpFileService(s.cluster.getSftp(), s.home, s.cluster.exec.bind(s.cluster));
    let entry;
    try {
      entry = await service.stat(remotePath);
    } catch (statErr: any) {
      // 明确区分"文件不存在/路径非法"与其它错误，方便前端诊断
      const msg = statErr?.message || String(statErr);
      if (/no such file|not exist|ENOENT/i.test(msg)) {
        res.status(404).json({ error: `文件不存在（可能仍在写入或路径已变化）：${remotePath}` });
      } else {
        res.status(400).json({ error: `路径无效：${msg}` });
      }
      return;
    }
    if (entry.kind === 'directory') {
      res.status(400).json({ error: 'Cannot download a directory' });
      return;
    }

    // basename 可能含非 Latin-1 字符（如中文文件名），HTTP 头需 RFC 5987 编码
    const baseName = path.basename(remotePath).replace(/"/g, '');
    const fallback = baseName.replace(/[^\x20-\x7e]/g, '_');
    const encoded = encodeURIComponent(baseName).replace(/'/g, '%27');
    res.setHeader('Content-Disposition', `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`);
    res.setHeader('Content-Type', 'application/octet-stream');

    const sftp = s.cluster.getSftp();
    const stream = sftp.createReadStream(remotePath);
    stream.on('error', (err) => {
      if (!res.headersSent) {
        res.status(500).json({ error: err.message });
      } else {
        res.end();
      }
    });
    stream.pipe(res);
  } catch (err: any) {
    res.status(500).json({ error: err.message || String(err) });
  }
});

// ── 流程运行监控：读取集群 ~/trace_runs 与 ~/trace_flows 下的 run.json ──────────────

app.get('/api/workflow-runs', async (req, res) => {
  const sessionId = resolveRequestSessionId({
    cookie: (req.session as any)?.sshSessionId,
    header: req.get('X-SSH-Session-Id'),
    auth: undefined,
  }, hasSession);
  const s = sessionId ? getSession(sessionId) : undefined;
  if (!s) {
    res.status(401).json({ success: false, error: '需要活跃的 SSH 会话' });
    return;
  }
  const cached = sessionId ? workflowRunSnapshotCache.get(sessionId) : undefined;
  if (cached && cached.expiresAt > Date.now()) {
    res.json({ success: true, runs: cached.runs });
    return;
  }
  try {
    // 正常刷新只读取 run-index.txt 列出的少量 run.json。历史目录发现只由
    // 用户明确点击“导入历史运行”触发，页面刷新不再使用任何目录 glob。
    const runs: any[] = await readIndexedWorkflowRuns(s.cluster.exec.bind(s.cluster), s.home, 20);
    // 主动核对所有活动流程的真实调度器状态，不再等到 AI 心跳超时后才检查。
    let reconciled = runs;
    const activeJobIds = collectActiveJobIds(runs);
    if (activeJobIds.length > 0) {
      try {
        const ids = activeJobIds.join(' ');
        const csv = activeJobIds.join(',');
        const schedulerRaw = await s.cluster.exec(
          `if command -v bjobs >/dev/null 2>&1; then ` +
          `bjobs -a -noheader -o "jobid stat" ${ids} 2>/dev/null; ` +
          `elif command -v squeue >/dev/null 2>&1; then ` +
          `squeue -h -j ${csv} -o "%i %T" 2>/dev/null; ` +
          `command -v sacct >/dev/null 2>&1 && sacct -n -X -j ${csv} --format=JobIDRaw,State 2>/dev/null; ` +
          `fi; true`,
          15_000,
        );
        reconciled = reconcileRunsWithScheduler(runs, parseBjobsStates(schedulerRaw));
        // 只在客观状态发生变化时回写，run.json 继续作为可移植的集群侧镜像。
        for (let i = 0; i < reconciled.length; i++) {
          const before = runs[i];
          const after = reconciled[i];
          const beforeSteps = (before.steps || []).map((step: any) => step.status).join(',');
          const afterSteps = (after.steps || []).map((step: any) => step.status).join(',');
          if (before.status !== after.status || beforeSteps !== afterSteps || JSON.stringify(before.jobStates) !== JSON.stringify(after.jobStates)) {
            const persisted = await reconcileWorkflowRunWithScheduler(s.cluster.exec.bind(s.cluster), s.home, after.runDir, parseBjobsStates(schedulerRaw));
            reconciled[i] = persisted;
            if (sessionId) emitWorkflowRunChanged(sessionId, persisted);
          }
        }
      } catch { /* 调度器核对失败不影响 run.json 基本展示 */ }
    }
    // 停顿判定：只有调度器也未证明任务仍活跃时才标记 stalled。
    let annotated = annotateRuns(reconciled);
    annotated.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const visibleRuns = annotated.slice(0, 20);
    if (sessionId) workflowRunSnapshotCache.set(sessionId, {
      expiresAt: Date.now() + 10_000,
      runs: visibleRuns,
    });
    res.json({ success: true, runs: visibleRuns });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || String(err) });
  }
});

app.post('/api/workflow-runs/import-history', async (req, res) => {
  const sessionId = resolveRequestSessionId({
    cookie: (req.session as any)?.sshSessionId,
    header: req.get('X-SSH-Session-Id'),
    auth: undefined,
  }, hasSession);
  const s = sessionId ? getSession(sessionId) : undefined;
  if (!s) {
    res.status(401).json({ success: false, error: '需要活跃的 SSH 会话' });
    return;
  }
  try {
    const count = await importLegacyWorkflowRunIndex(s.cluster.exec.bind(s.cluster), s.home);
    if (sessionId) workflowRunSnapshotCache.delete(sessionId);
    res.json({ success: true, count });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || String(err) });
  }
});

// 直连互传凭据同步（仅内存暂存）：前端登录成功后推送目标账号密码+TOTP 种子
app.post('/api/transfer-credentials', (req, res) => {
  try {
    const { host, port, username, password, totpSecret } = req.body || {};
    if (!host || !username) {
      res.status(400).json({ success: false, error: '缺少 host/username' });
      return;
    }
    setTransferCredentials(String(host), String(port || 22), String(username), String(password || ''), String(totpSecret || ''));
    // 同步刷新对应活跃会话内存中的 TOTP 秘钥，避免登录完成后再补传秘钥时自动重连感知不到
    const cleanHost = String(host).trim();
    const cleanPort = Number(String(port || 22).trim()) || 22;
    const cleanUser = String(username).trim();
    const cleanSecret = String(totpSecret || '').trim();
    if (cleanSecret) {
      for (const active of sessions.values()) {
        if (active.info.host === cleanHost && active.info.port === cleanPort && active.info.username === cleanUser) {
          active.totpSecret = cleanSecret;
        }
      }
    }
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || String(err) });
  }
});

app.get('/api/qqbot/config', (_req, res) => {
  const config = loadQQBotConfig();
  res.json({
    success: true,
    config: {
      appId: config.appId || '',
      appSecret: config.appSecret ? '******' : '',
      allowlist: config.allowlist || [],
    },
    running: qqBotInstance !== null,
  });
});

app.put('/api/qqbot/config', (req, res) => {
  try {
    const current = loadQQBotConfig();
    const body = req.body || {};
    const next: QQBotConfig = {
      appId: typeof body.appId === 'string' ? body.appId.trim() : (current.appId || ''),
      // '******' 或未传 = 保持原密钥；空串 = 清除
      appSecret: body.appSecret === '******' || body.appSecret === undefined
        ? (current.appSecret || '')
        : String(body.appSecret).trim(),
      allowlist: Array.isArray(body.allowlist)
        ? body.allowlist.map((s: unknown) => String(s).trim()).filter(Boolean)
        : (current.allowlist || []),
      ai: current.ai,
    };
    fs.mkdirSync(path.dirname(dataPath('qqbot.json')), { recursive: true });
    // appSecret / ai.apiKey 加密落盘；encryptSecret 对空值/已加密值原样返回
    fs.writeFileSync(dataPath('qqbot.json'), JSON.stringify({
      ...next,
      appSecret: next.appSecret ? encryptSecret(next.appSecret) : next.appSecret,
      ai: next.ai?.apiKey ? { ...next.ai, apiKey: encryptSecret(next.ai.apiKey) } : next.ai,
    }, null, 2));
    const running = launchQQBot(); // 保存后立即按新配置重启机器人
    res.json({ success: true, running });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || String(err) });
  }
});

// SPA fallback: serve index.html for unknown non-API routes.
app.get('*', (_req, res) => {
  res.sendFile(staticPath('dist/index.html'));
});

// ── Socket.IO terminal ──────────────────────────────────────────────

io.use((socket, next) => {
  sessionMiddleware(socket.request as any, {} as any, next as any);
});

io.use((socket, next) => {
  if (PUBLIC_WORKER && socket.handshake.headers['x-trace-worker'] !== process.env.TRACE_PUBLIC_WORKER_TOKEN) {
    return next(new Error('Forbidden'));
  }
  if (webAccessConfig.enabled && !webAccess.authorized(socket.request as any)) {
    return next(new Error('TRACE web authentication required'));
  }
  next();
});

io.on('connection', (socket) => {
  // 应用级全局事件通道：不绑定任何 PTY，专门用于实时推送文件传输进度与集群连接状态
  // （避免用户从未打开过隐藏的终端标签页时，FileTransferWorkspace 收不到任何 WebSocket 事件）。
  if ((socket.handshake.auth as any)?.mode === 'events') {
    socket.join(APP_EVENTS_ROOM);
    socket.emit('cluster:status-snapshot', { sessions: listAllClusterStatuses() });
    socket.emit('job:bindings-updated', { allBindings: listMonitoredJobs() });
    socket.on('cluster:status-request', () => {
      socket.emit('cluster:status-snapshot', { sessions: listAllClusterStatuses() });
      socket.emit('job:bindings-updated', { allBindings: listMonitoredJobs() });
    });
    return;
  }

  const sessionId = resolveSocketSessionId(
    (socket.request as any).session?.sshSessionId,
    socket.handshake.headers['x-ssh-session-id'],
    (socket.handshake.auth as any)?.sessionId,
    hasKnownSession,
  );
  const s = getKnownSession(sessionId);
  if (!s) {
    socket.disconnect();
    return;
  }

  if (s.cluster.state !== 'connected') {
    const status = buildClusterStatusPayload(s.id, s);
    socket.emit('ssh:disconnected', {
      sessionId: s.id,
      error: status?.error || 'SSH 主连接已断开。网络恢复后可点击重连。',
    });
  }

  // 记录终端 socket，AI agent 执行命令时可回显到该终端（showInTerminal）
  s.socket = socket;
  socket.join(workflowRunRoom(s.id));

  const { cluster } = s;

  const onData = (data: string | Buffer) => {
    socket.emit('data', typeof data === 'string' ? data : data.toString('utf8'));
  };
  let attachedShell: typeof cluster.shell = undefined;
  const detachShell = () => {
    attachedShell?.off('data', onData);
    attachedShell?.stderr?.off('data', onData);
    attachedShell = undefined;
  };
  const attachShell = () => {
    if (attachedShell === cluster.shell && attachedShell) return;
    detachShell();
    attachedShell = cluster.shell;
    attachedShell?.on('data', onData);
    attachedShell?.stderr?.on('data', onData);
  };
  const restoreShell = async () => {
    try {
      socket.emit('shell:restarting');
      await cluster.respawnShell();
      attachShell();
      socket.emit('shell:ready');
    } catch (err: any) {
      socket.emit('shell:respawn-error', err?.message || String(err));
    }
  };

  const onReconnected = () => {
    attachShell();
    if (cluster.shell) {
      socket.emit('shell:ready');
    } else if (cluster.state === 'connected') {
      void restoreShell();
    }
  };
  s.onReconnected = onReconnected;

  attachShell();
  if (cluster.shell) socket.emit('shell:ready');
  else if (cluster.state === 'connected') void restoreShell();

  cluster.onShellDead = (reason) => {
    detachShell();
    console.warn('[SSH:%s] shell channel ended (%s), rebuilding automatically', sessionId, reason || 'unknown');
    // SSH 主连接仍在时自动重建 PTY；用户无需再手动点“重连”。
    void restoreShell();
  };

  socket.on('shell:respawn', () => {
    void restoreShell();
  });

  socket.on('data', (data) => {
    try {
      cluster.write(data);
    } catch {
      socket.emit('shell:dead');
    }
  });

  socket.on('resize', (cols, rows) => {
    try {
      cluster.resize(Number(cols), Number(rows));
    } catch {
      // ignore
    }
  });

  socket.on('disconnect', () => {
    detachShell();
    if (s.socket === socket) {
      s.socket = undefined;
      cluster.onShellDead = undefined;
    }
    if (s.onReconnected === onReconnected) {
      s.onReconnected = undefined;
    }
  });
});

// ── Start server ────────────────────────────────────────────────────

configureHttpServerForSse(httpServer);

// ── QQ 机器人：配置读写 + 保存后热重启；密钥只在服务端保存，读取时脱敏 ──
let qqBotInstance: QQBot | null = null;

function loadQQBotConfig(): QQBotConfig {
  try {
    const parsed = JSON.parse(fs.readFileSync(dataPath('qqbot.json'), 'utf8'));
    // appSecret / ai.apiKey 落盘为密文（enc:v1: 前缀），历史明文原样透传
    if (parsed?.appSecret) parsed.appSecret = decryptSecret(parsed.appSecret);
    if (parsed?.ai?.apiKey) parsed.ai.apiKey = decryptSecret(parsed.ai.apiKey);
    return parsed;
  } catch {
    return { appId: '', appSecret: '', allowlist: [] };
  }
}

function launchQQBot(): boolean {
  const config = loadQQBotConfig();
  const appId = config?.appId || process.env.QQ_BOT_APP_ID || '';
  const appSecret = config?.appSecret || process.env.QQ_BOT_APP_SECRET || '';
  qqBotInstance?.stop();
  qqBotInstance = null;
  if (!appId || !appSecret) return false;
  qqBotInstance = new QQBot(
    { appId, appSecret, allowlist: config.allowlist, ai: config.ai },
    {
      getClusterSession: () => {
        const first = [...sessions.values()][0];
        return first
          ? { sid: first.id, home: first.home, exec: first.cluster.exec.bind(first.cluster) }
          : undefined;
      },
      getAiProfile: loadServerAiProfile,
      saveConversation: async (record) => {
        // QQ 对话存档到当前集群的 ~/trace_conversations（与应用对话记录同库）
        const first = [...sessions.values()][0];
        if (!first) throw new Error('当前没有已连接的集群');
        const store = await ensureClusterArchives(first);
        await store.save(enrichConversation(record as ConversationRecord));
      },
      skillsDir: APP_SKILLS_DIR,
      lsfSkillDir: LSF_SKILLS_DIR,
      donauSkillDir: DONAU_SKILLS_DIR,
      userSkillsDir: USER_SKILLS_DIR,
      trackJobs: (sid, jobIds) => jobWatcher.trackJobs(sid, jobIds),
      log: msg => console.log(msg),
    },
  );
  qqBotInstance.start().catch(err => console.error('[QQBot] 启动失败:', err?.message || err));
  return true;
}

// 防御 undici / ssh2 在远端异常关闭 TLS/HTTP/SSH 连接时抛出非致命异步错误，
// 避免单个外部生信 API 或集群断连拖垮整个本地桌面后端服务（导致所有保存永久 Failed to fetch）。
process.on('uncaughtException', err => {
  const stack = err?.stack || '';
  const msg = err?.message || '';
  const code = (err as NodeJS.ErrnoException)?.code || '';
  const isUndiciSocketFinishBug =
    code === 'ERR_ASSERTION'
    && (stack.includes('Parser.finish') || stack.includes('onHttpSocketEnd'));
  const isTransientSocketErr =
    (code === 'ECONNRESET' || code === 'EPIPE' || code === 'ETIMEDOUT')
    && (stack.includes('TLSSocket') || stack.includes('Socket'));
  const isTransientSsh2DisconnectErr =
    (stack.includes('ssh2') || (err as { level?: string })?.level === 'protocol')
    && /Connection lost before handshake|Not connected|ECONNRESET|EPIPE|ETIMEDOUT|socket hang up/i.test(msg);
  if (isUndiciSocketFinishBug || isTransientSocketErr || isTransientSsh2DisconnectErr) {
    console.warn(`[TRACE] Ignored non-fatal upstream socket/SSH error (${code || 'protocol'}): ${msg}`);
    return;
  }
  console.error('[TRACE] Fatal uncaughtException:', err);
  process.exit(1);
});

httpServer.listen(PORT, webAccessConfig.host, () => {
  console.log(`[TRACE] Server listening on http://${webAccessConfig.host}:${PORT}`);
  if (bridgeCredentials) initBridgeState(PORT);
  initJobAgentBindings(DATA_ROOT);
  initFormalWorkflowContinuations(DATA_ROOT);
  if (!PUBLIC_WORKER) {
    ensureDemoConversationSeed().catch(err => console.error('[DemoSeed] 写入示例对话失败:', err?.message || err));
    launchQQBot();
  } else {
    process.send?.({ type: 'public-worker-ready', port: (httpServer.address() as any).port });
  }
});

if (webAccessConfig.enabled || PUBLIC_WORKER) {
  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (publicState) await Promise.race([publicState.flush().catch(() => {}), new Promise(resolve => setTimeout(resolve, 2000))]);
    qqBotInstance?.stop();
    autoReconnector.stopAll();
    stopSidecar();
    for (const [sessionId, active] of sessions) {
      jobWatcher.stop(sessionId);
      active.cluster.close();
    }
    sessions.clear();
    io.close();
    httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

if (publicState) {
  const persistence = setInterval(() => void publicState.flush().catch(() => {}), 5000);
  persistence.unref();
}

// Electron 主进程崩溃时，后台不得成为长期占端口的孤儿进程。
// 这不会影响 `npm run dev`（开发模式没有 TRACE_PARENT_PID）。
const desktopParentPid = Number(process.env.TRACE_PARENT_PID || 0);
if (Number.isSafeInteger(desktopParentPid) && desktopParentPid > 0 && desktopParentPid !== process.pid) {
  let parentGone = false;
  const parentWatch = setInterval(() => {
    if (parentGone) return;
    try {
      process.kill(desktopParentPid, 0);
    } catch {
      parentGone = true;
      console.error('[TRACE] Electron parent pid=%d is gone; closing orphan backend.', desktopParentPid);
      qqBotInstance?.stop();
      stopSidecar();
      for (const [sessionId, session] of sessions) {
        jobWatcher.stop(sessionId);
        session.cluster.close();
      }
      sessions.clear();
      httpServer.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 3_000).unref();
    }
  }, 5_000);
  parentWatch.unref();
}
