import type { QuestionField } from '../../shared/aiQuestions';
// legacy(内置)引擎的作业完成自动唤醒：jobWatcher 发现作业 DONE/EXIT 后调用
// maybeResumeLegacyAgent。与 dshJobResumer 平级：不走 dsh sidecar，直接向内置
// runAgent 投一条唤醒 prompt（模式抄 server.ts 的 resumeFinishedFormalWorkflowRun），
// 收集最终回答回写对话并通知 UI。全流程不 throw——任何一步失败仅 log 并 return
//（作业监控路径不能被打断）。

import type { SFTPWrapper } from 'ssh2';
import { runAgent as defaultRunAgent, type AgentCtx, type AgentCB } from './agentRunner';
import type { AIMessage, AIProfile } from './types';
import type { JobAgentBinding } from '../dsh/jobAgentBindings';
import type { JobSubmissionGuard } from './jobSubmissionGuard';
import { JobWakeQueue } from './jobWakeQueue';
import { AGENT_PLAN_CHECKPOINT, findLatestAgentPlanCheckpoint, serializeAgentPlanCheckpoint } from '../../shared/chatPlan';
import { formatUserQuestionMessage } from '../../shared/userQuestionMessage';
import { donauOutputTailCommand, lsfOutputTailCommand, slurmOutputTailCommand, type SchedulerType } from '../notifications/scheduler';

export interface LegacyResumeJobEvent {
  sessionId: string;
  jobId: string;
  status: string;
  excerpt?: string;
}

export interface LegacyResumeDeps {
  getBinding: (jobId: string, sshSessionId: string) => JobAgentBinding | undefined;
  markResumed: (jobId: string, sshSessionId: string) => void;
  /** 取集群执行通道与家目录；会话断开时返回 undefined，本轮唤醒跳过（不消耗 resumeCount）。 */
  getSession: (sshSessionId: string) => {
    home: string;
    exec: (cmd: string, timeout?: number) => Promise<string>;
    execDetailed?: (cmd: string, timeout?: number) => Promise<{ stdout: string; stderr: string; exitCode: number | null }>;
    getSftp?: () => SFTPWrapper;
    scheduler?: SchedulerType;
    moduleAvailable?: boolean;
    installers?: string[];
    jobConfig?: import('../../shared/clusterJobConfig').ClusterJobConfig;
  } | undefined;
  /** 服务端共享 AI 配置（加密存储）；无 apiKey 时跳过唤醒。 */
  loadProfile: () => AIProfile | undefined;
  skillsDir?: string;
  lsfSkillDir?: string;
  donauSkillDir?: string;
  userSkillsDir?: string;
  appendConversation?: (conversationId: string, messages: AIMessage[], sshSessionId?: string) => Promise<boolean>;
  loadConversation?: (conversationId: string, sshSessionId: string) => Promise<{ messages: AIMessage[]; summary?: string } | null>;
  emitToUi?: (sshSessionId: string, payload: unknown) => void;
  /** 实时汇报自动续跑状态（resuming / resumed / error），供 UI 监控条展示。 */
  onResumeStateChange?: (info: { sessionId: string; jobId: string; conversationId?: string; state: 'resuming' | 'resumed' | 'error'; detail?: string }) => void;
  notify?: (title: string, content: string) => Promise<void>;
  /** 唤醒轮里 Agent 新提交的作业：交给服务端 trackJobs + 续登绑定，保持监控闭环。 */
  onJobsSubmitted?: (binding: JobAgentBinding, jobIds: string[]) => void;
  /** 与前台 Agent、正式流程和 dsh 桥共享的持久提交幂等层。 */
  jobSubmissionGuard?: JobSubmissionGuard;
  /** 若该对话当前已有前台交互式 Agent 正在执行，后台自动续跑应主动避让，避免双 Agent 并发抢目录/计划。 */
  isConversationBusy?: (info: { conversationId?: string; conversationKey: string }) => boolean;
  /** 测试覆盖用；缺省走 agentRunner 的真实 runAgent */
  runAgent?: typeof defaultRunAgent;
}

const MAX_RESUME_PER_JOB = 3;
const RESUME_TIMEOUT_MS = 10 * 60_000;
const OUTPUT_EXCERPT_MAX = 3 * 1024;

// 同一对话的并发唤醒互斥（避免作业批量结束时重复投递 prompt）。
const wakeQueue = new JobWakeQueue();

interface ActiveResumeEntry {
  abort: AbortController;
  conversationId?: string;
  conversationKey: string;
  supersededByUser: boolean;
}

const activeResumes = new Set<ActiveResumeEntry>();

/**
 * 当用户在同一对话发起新的前台追问时，主动中止正在后台跑的 legacy 作业自动续跑，
 * 防止前后两个 Agent 并发操作同一集群目录和计划状态。
 */
export function cancelLegacyJobResumes(target: { conversationId?: string; conversationKey?: string }): number {
  let cancelled = 0;
  for (const entry of [...activeResumes]) {
    const matchId = Boolean(target.conversationId && entry.conversationId && entry.conversationId === target.conversationId);
    const matchKey = Boolean(target.conversationKey && entry.conversationKey === target.conversationKey);
    if (!matchId && !matchKey) continue;
    entry.supersededByUser = true;
    try { entry.abort.abort(); } catch { /* ignore */ }
    cancelled += 1;
  }
  return cancelled;
}

function buildWakeText(binding: JobAgentBinding, jobId: string, status: string, tail: string): string {
  const excerpt = tail.trim() ? tail.slice(0, OUTPUT_EXCERPT_MAX) : '';
  if (binding.locale === 'en-US') {
    return `The background watcher confirmed that job ${jobId} has finished. Final status: ${status}.`
      + (excerpt ? `\n\nOutput excerpt:\n${excerpt}` : '')
      + '\n\nPlease inspect the job logs and output files, verify the results and continue the next steps of the task; if all steps are complete, summarize the verified results with exact paths and metrics.'
      + '\n\nContinue the authorized task without routine requests to proceed. Pause for missing essential inputs, failed QC, required approval or an explicit user stop; never invent scientific parameters or bypass approval.';
  }
  return `后台监控确认作业 ${jobId} 已结束，终态：${status}。`
    + (excerpt ? `\n\n输出摘要：\n${excerpt}` : '')
    + '\n\n请检查作业日志与输出文件，核验结果并继续执行后续步骤；如果全部步骤已完成，请汇报带真实路径与指标的最终结论。'
    + '\n\n请连续完成已授权的后续步骤，不要每步询问是否继续。仅在缺少关键输入、QC 不合格、需要审批或用户明确停止时暂停；不得擅自猜测科学参数或绕过审批。';
}

function buildSysMessage(binding: JobAgentBinding, jobId: string, status: string): string {
  return binding.locale === 'en-US'
    ? `[System] Job ${jobId} finished (${status}); the conversation was resumed automatically.`
    : `【系统】作业 ${jobId} 已结束（${status}），已自动继续处理。`;
}

export async function maybeResumeLegacyAgent(evt: LegacyResumeJobEvent, deps: LegacyResumeDeps): Promise<void> {
  try {
    if (process.env.TRACE_JOB_RESUME === 'off') return;
    const binding = deps.getBinding(evt.jobId, evt.sessionId);
    // 只接管 legacy 绑定；dsh 绑定（engine 缺省）仍由 dshJobResumer 处理。
    if (!binding || binding.engine !== 'legacy') return;
    if (binding.resumeCount >= MAX_RESUME_PER_JOB) {
      console.warn('[legacy-resume] 作业 %s 已自动续跑 %d 次，达到上限，跳过', evt.jobId, binding.resumeCount);
      return;
    }
    const lockKey = `${evt.sessionId}:${binding.conversationKey}`;
    await wakeQueue.enqueue(lockKey, evt.jobId, () => runResume(evt, binding, deps));
  } catch (err) {
    console.error('[legacy-resume] 作业 %s 唤醒失败: %s', evt.jobId, err instanceof Error ? err.message : String(err));
  }
}

async function runResume(evt: LegacyResumeJobEvent, binding: JobAgentBinding, deps: LegacyResumeDeps): Promise<void> {
  if (deps.isConversationBusy?.({ conversationId: binding.conversationId, conversationKey: binding.conversationKey })) {
    console.log('[legacy-resume] 对话 %s 当前已有前台 Agent 运行中，跳过作业 %s 自动唤醒以避免并发冲突', binding.conversationId || binding.conversationKey, evt.jobId);
    return;
  }
  const session = deps.getSession(evt.sessionId);
  if (!session) {
    console.warn('[legacy-resume] 集群会话 %s 不在线，跳过作业 %s 唤醒', evt.sessionId, evt.jobId);
    return;
  }
  const profile = deps.loadProfile();
  if (!profile?.apiKey) {
    console.warn('[legacy-resume] 未找到可用 AI 配置，跳过作业 %s 唤醒', evt.jobId);
    deps.onResumeStateChange?.({
      sessionId: evt.sessionId,
      jobId: evt.jobId,
      conversationId: binding.conversationId,
      state: 'error',
      detail: '服务端未找到可用的 AI API Key，请先在 AI 设置中保存配置',
    });
    return;
  }

  deps.onResumeStateChange?.({
    sessionId: evt.sessionId,
    jobId: evt.jobId,
    conversationId: binding.conversationId,
    state: 'resuming',
  });

  const jobId = /^[A-Za-z0-9._-]+$/.test(evt.jobId) ? evt.jobId : '';
  // 按调度器类型抓取日志尾部摘要（优先复用 jobWatcher 已采集的 excerpt；LSF 保留 bpeek，Slurm/Donau 走对应命令）
  let tail = evt.excerpt?.trim() || '';
  if (!tail && jobId) {
    const sched = session.scheduler || 'lsf';
    const tailCmd = sched === 'slurm'
      ? slurmOutputTailCommand(jobId)
      : sched === 'donau'
        ? donauOutputTailCommand(jobId)
        : sched === 'lsf'
          ? `bpeek ${jobId} | tail -60`
          : '';
    if (tailCmd) {
      tail = await session.exec(tailCmd, 20_000).catch(() => '');
    }
  }

  const abort = new AbortController();
  const activeEntry: ActiveResumeEntry = {
    abort,
    conversationId: binding.conversationId,
    conversationKey: binding.conversationKey,
    supersededByUser: false,
  };
  activeResumes.add(activeEntry);
  const timer = setTimeout(() => abort.abort(), RESUME_TIMEOUT_MS);
  timer.unref?.();
  try {
    let finalText = '';
    let askQuestion = '';
    let askOptions: string[] = [];
    let askFields: QuestionField[] | undefined;
    let publicSummary = '';
    let runError = '';
    let latestPlan: unknown;
    const thoughtStepsMap = new Map<number, string>();
    let currentReasonStep = 0;
    let reasonBoundary = false;
    // 续跑轮新提交的作业 id,用于空文本时合成真实交代
    const submittedJobIds: string[] = [];
    const history = binding.conversationId && deps.loadConversation
      ? await deps.loadConversation(binding.conversationId, evt.sessionId).catch(() => null)
      : null;
    const run = deps.runAgent ?? defaultRunAgent;
    // 沿用原对话的确认策略（默认 dangerous）：无人值守下高危命令一律拒绝，同时绝不静默降级用户显式选择的更严格策略
    const effectiveResumeConfirmPolicy = binding.confirmationPolicy ?? 'dangerous';
    const ctx: AgentCtx = {
      sid: evt.sessionId,
      run: (_sid, command, timeout) => session.exec(command, timeout),
      runDetailed: session.execDetailed
        ? (_sid, command, timeout) => session.execDetailed!(command, timeout)
        : undefined,
      getSftp: session.getSftp,
      // 无人值守唤醒：需要用户确认的高危命令一律拒绝，保证后台收尾安全。
      confirmCommand: async () => false,
      profile,
      home: session.home,
      scheduler: session.scheduler,
      moduleAvailable: session.moduleAvailable,
      installers: session.installers,
      clusterJobConfig: session.jobConfig,
      workspace: binding.workspace,
      workspaces: binding.workspace ? [binding.workspace] : undefined,
      skillsDir: deps.skillsDir,
      lsfSkillDir: deps.lsfSkillDir,
      donauSkillDir: deps.donauSkillDir,
      userSkillsDir: deps.userSkillsDir,
      runtimeConfig: {
        planningPolicy: 'auto',
        confirmationPolicy: effectiveResumeConfirmPolicy,
        maxCommands: 40,
        maxSteps: 200,
      },
      onJobsSubmitted: jobIds => { submittedJobIds.push(...jobIds); deps.onJobsSubmitted?.(binding, jobIds); },
      jobSubmissionGuard: deps.jobSubmissionGuard,
      conversationId: binding.conversationId,
      conversationKey: binding.conversationKey,
      resumePlan: history ? findLatestAgentPlanCheckpoint(history.messages) : undefined,
      locale: binding.locale ?? 'zh-CN',
    };
    const callbacks: AgentCB = {
      onText: text => { publicSummary += text; },
      onReason: (text, step) => {
        if (!text) return;
        const targetStep = typeof step === 'number' && step > 0
          ? Math.floor(step)
          : (currentReasonStep === 0 || reasonBoundary ? currentReasonStep + 1 : currentReasonStep);
        currentReasonStep = targetStep;
        reasonBoundary = false;
        thoughtStepsMap.set(targetStep, (thoughtStepsMap.get(targetStep) || '') + text);
      },
      onToolCall: name => {
        reasonBoundary = true;
        console.log('[legacy-resume:%s] tool=%s', evt.jobId, name);
      },
      onToolResult: () => {},
      onStep: () => { reasonBoundary = true; },
      onAsk: (question, options, fields) => { askQuestion = question; askOptions = options || []; askFields = fields; },
      onPlan: plan => { latestPlan = plan; },
      onPlanUpdate: plan => { latestPlan = plan; },
      onDone: text => { finalText = text; },
      onErr: error => { runError = error; },
      sig: () => abort.signal,
    };
    // Restore the goal, accepted parameters and checkpoint, not just "a job finished".
    const context = (history?.messages || []).filter(m => !m.content.startsWith(AGENT_PLAN_CHECKPOINT)).slice(-24).map(m => ({
      ...m, content: m.content.length <= 8000 ? m.content : m.content.slice(0, 4000) + '\n[context excerpt]\n' + m.content.slice(-4000),
    }));
    await run(ctx, callbacks, [
      ...(history?.summary ? [{ role: 'system' as const, content: history.summary.slice(-8000) }] : []),
      ...context,
      { role: 'user', content: buildWakeText(binding, evt.jobId, evt.status, tail) },
    ]);

    if (activeEntry.supersededByUser) {
      console.log('[legacy-resume:%s] 用户已发起新追问，后台自动续跑已主动让出控制权', evt.jobId);
      deps.onResumeStateChange?.({
        sessionId: evt.sessionId,
        jobId: evt.jobId,
        conversationId: binding.conversationId,
        state: 'resumed',
        detail: '用户已介入接管对话，后台自动续跑已让出控制权',
      });
      return;
    }

    const zh = binding.locale !== 'en-US';
    let assistantText: string;
    if (runError) {
      assistantText = zh ? `(自动续跑失败：${runError})` : `(auto-resume failed: ${runError})`;
    } else if (finalText === '__ASK__') {
      assistantText = askQuestion
        ? formatUserQuestionMessage([publicSummary.trim(), askQuestion].filter(Boolean).join('\n\n'), askOptions, !zh, undefined, askFields)
        : '';
    } else {
      assistantText = finalText;
    }
    // 空文本时用真实状态合成交代,不再写无信息量的"(续跑未产生文本)":
    // 优先报告新提交的后续作业,其次计划进度,最后如实说明只是状态核对。
    if (!assistantText) {
      const parts: string[] = [zh
        ? `(作业 ${evt.jobId} 已结束，后台监控已自动续跑本轮。)`
        : `(Job ${evt.jobId} finished; the watcher auto-resumed this turn.)`];
      if (submittedJobIds.length > 0) {
        parts.push(zh
          ? `已验证上一步产出并提交后续作业 ${submittedJobIds.join(', ')}，后台监控会继续接管，作业结束后自动推进。`
          : `Verified the previous step's output and submitted follow-up job(s) ${submittedJobIds.join(', ')}; the watcher continues from here.`);
      } else {
        const steps = (latestPlan as { steps?: Array<{ status?: string }> } | undefined)?.steps;
        if (Array.isArray(steps) && steps.length > 0) {
          const done = steps.filter(s => s.status === 'done' || s.status === 'skipped').length;
          parts.push(zh
            ? `本轮完成状态核对，当前计划进度 ${done}/${steps.length}；无需你操作，下一个作业结束时会自动继续。`
            : `Checked state this turn; plan progress ${done}/${steps.length}. No action needed — the next job completion will continue automatically.`);
        } else {
          parts.push(zh
            ? '本轮完成了检查与状态核对，没有需要汇报的新内容；如长时间没有进展，发送"继续"即可手动推进。'
            : 'This turn only reconciled state with nothing new to report; send "continue" if it stalls.');
        }
      }
      assistantText = parts.join('');
    }
    const preview = assistantText.slice(0, 200);

    const thoughtSteps = [...thoughtStepsMap.entries()]
      .sort(([a], [b]) => a - b)
      .map(([step, content]) => ({ step, content: content.trim() }))
      .filter(item => item.content.length > 0);
    if (binding.conversationId && deps.appendConversation) {
      try {
        await deps.appendConversation(binding.conversationId, [
          { role: 'user', content: buildSysMessage(binding, evt.jobId, evt.status) },
          { role: 'assistant', content: assistantText, ...(thoughtSteps.length > 0 ? { thoughtSteps } : {}) } as AIMessage,
          ...(latestPlan ? [{ role: 'system' as const, content: serializeAgentPlanCheckpoint(latestPlan) }] : []),
        ], binding.sshSessionId);
      } catch (err) {
        console.warn('[legacy-resume] 会话回写失败: %s', err instanceof Error ? err.message : String(err));
      }
    }
    try {
      deps.emitToUi?.(evt.sessionId, {
        type: 'ai:resumed',
        conversationId: binding.conversationId,
        jobId: evt.jobId,
        preview,
      });
    } catch (err) {
      console.warn('[legacy-resume] UI 事件失败: %s', err instanceof Error ? err.message : String(err));
    }
    try {
      await deps.notify?.(
        zh ? '作业完成，AI 已继续处理' : 'Job finished, AI resumed',
        preview,
      );
    } catch (err) {
      console.warn('[legacy-resume] 通知失败: %s', err instanceof Error ? err.message : String(err));
    }
    deps.markResumed(evt.jobId, evt.sessionId);
    deps.onResumeStateChange?.({
      sessionId: evt.sessionId,
      jobId: evt.jobId,
      conversationId: binding.conversationId,
      state: runError ? 'error' : 'resumed',
      detail: runError || preview,
    });
  } finally {
    activeResumes.delete(activeEntry);
    clearTimeout(timer);
  }
}
