// dsh 引擎编排：server.ts 的 /api/ai/stream agent 分支在 selectDshEngine 判为 dsh 时调用。
// 流程：ensureSidecar（失败 → 'fallback' 让调用方走 legacy）→ 会话映射冷恢复
// （session/resume；失败建新会话）→ working-directory 对齐 → session/prompt →
// session.event 订阅翻译 → 审批/反问经桥 HTTP 应答器挂起确认 → turn/end 收尾。
//
// 0.2.1-alpha.5 迁移要点：
// - 通信面是 stdio JSON-RPC（dshSdkClient），没有 mux/history/selectModel/cancel；
//   provider+model 在 sidecar initialize 时确定（改模型 = 重启 sidecar，由
//   dshSidecar 的 optionsFingerprint 处理）。
// - 审批（approval/request）与反问（user-questions/request）由插件内 HTTP 应答器
//   桥回本进程，这里经 registerDshInteractionHandler 认领本会话的交互。
// - 协议没有会话级取消：本地中止只做收尾，引擎侧回合跑到当前工具调用结束；
//   所有集群命令仍受桥策略闸门约束，不会失控。

import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import {
  bindDshSession,
  unbindDshSession,
  setDshSessionReadOnly,
  registerDshInteractionHandler,
  requestDshSessionCancel,
  type DshCancelCause,
  type DshConfirmationPolicy,
  type DshInteractionHandler,
} from './bridgeState';
import { isClarificationRequest, normalizeQuestionAnswer, clarificationInstruction } from '../../shared/questionIntent';
import { questionOptionDetails } from '../../shared/userQuestionMessage';
import { getQuestionLoopGuard } from '../ai/questionLoopGuard';
import { classifyCommandRisk } from '../ai/commandSafety';
import { acquireSidecarLease, ensureSidecar, getActiveSidecarLeaseCount, getSidecarClient, stopSidecar } from './dshSidecar';
import type { DshEncodedImageBlock, DshReasoningEffort, DshSdkClient } from './dshSdkClient';
import { createTranslateState, createTranslator } from './dshTranslate';
import { dshDeepSeekEnvironment, normalizeDeepSeekBaseUrl, redactDshSensitiveText } from './dshConfigSafety';
import { writeFileAtomic0600 } from './fileUtils';
import { addBindings, extractSubmittedJobIds, initJobAgentBindings, isSubmissionCommand } from './jobAgentBindings';
import type { ApprovalDecision } from '../ai/commandApprovals';

export interface DshAgentProfile {
  provider: string;
  model: string;
  apiKey?: string;
  baseUrl?: string;
}

export interface DshAgentOptions {
  send: (event: any) => void;
  requestAbort: AbortSignal;
  requestId: string;
  profile: DshAgentProfile;
  userText: string;
  summary?: string;
  recentMessages?: Array<{ role: string; content: string }>;
  locale: 'zh-CN' | 'en-US';
  /** 本次 agent 请求对应的集群 SSH 会话（桥路由靠它定位目标连接） */
  sshSessionId?: string;
  /** 集群连接标识（user@host:port），用于重连后自动恢复作业绑定 */
  connectionKey?: string;
  /** 当前本地 TRACE 服务地址（供 DSH 插件调用本地 /api/*） */
  traceBaseUrl?: string;
  /** 用户选择的本地工作区（dsh 会话 cwd；不同目录映射不同 dsh 会话） */
  workspace?: string;
  /** 当前激活的 TRACE 对话 id（作业唤醒时回写续跑内容用；可能未保存过） */
  conversationId?: string;
  /** TRACE 会话标识 → dsh sessionId 的持久化映射键 */
  conversationKey: string;
  /** 可选：从对话存档或任务快照中恢复的已知 DSH sessionId（切换对话或重连集群后优先复用）。 */
  dshSessionId?: string;
  /** 若上一轮由原生引擎等外部通道执行，即使复用了旧 DSH 会话也补灌近期上下文防止断层。 */
  forceHistoryReplay?: boolean;
  /** 可选注入的 TRACE 总调度路由卡（预匹配的正式流程、主技能与数据库/MCP 指引） */
  routingGuide?: string;
  /** 与内置 Agent 相同的命令/文件确认策略。 */
  confirmationPolicy?: DshConfirmationPolicy;
  /** 0.3.0-rc.1 推理深度档位（off / low / high / max）。 */
  reasoningEffort?: DshReasoningEffort;
  /** 0.3.0-rc.1 待办清单未更新自动提醒。 */
  todoReminder?: boolean;
  /** 0.3.0-rc.1 内联多模态图片块（直接交由 DSH 视觉适配器处理）。 */
  images?: DshEncodedImageBlock[];
  /** 0.3.0-rc.1 用户时区（UTC 或 IANA Area/Location，如 Asia/Shanghai）。 */
  timeZone?: string;
  dataRoot: string;
  pluginSourceDir: string;
  skillDirs: string[];
  /** Agent 拿到作业号后立即交给服务端 watcher，避免短作业漏检。 */
  onJobsSubmitted?: (jobIds: string[]) => void;
  /** 复用 server.ts 的挂起确认机制：给用户发 confirm、等待 /api/ai/confirm 裁决 */
  onConfirm: (meta: { rpcId: string; sessionId: string; approvalId: string; command: string; risk: string }) => Promise<boolean | ApprovalDecision>;
  /** 把 dsh ask_user_question 交给前端，在原 SSE 连接上等待用户回答。 */
  onQuestion: (meta: {
    rpcId: string;
    sessionId: string;
    questions: Array<{
      id: string;
      question: string;
      detail?: string;
      header?: string;
      options?: Array<{ label: string; description?: string }>;
      multiSelect?: boolean;
    }>;
  }) => Promise<{ answers: Array<{ id: string; selected: string[]; custom?: string; intent?: 'clarification' }> } | null>;
}

export type DshAgentOutcome = 'completed' | 'fallback';

/** 90 秒无事件触发一次活性探测，不把慢推理/长工具调用误判成失败。 */
const IDLE_TIMEOUT_MS = 90_000;

/** 插件审批 reason 的固定格式："HPClaw 命令确认\n风险级: <risk>\n命令: <cmd>"（旧版前缀 TRACE 也兼容）。 */
const CONFIRM_REASON_PATTERN = /^(?:TRACE|HPClaw) 命令确认\r?\n风险级\s*[:：]\s*(.+?)\r?\n命令\s*[:：]\s*([\s\S]*)$/;

function readSessionMap(file: string): Record<string, string> {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const out: Record<string, string> = {};
      for (const [key, value] of Object.entries(raw)) {
        if (typeof value === 'string') out[key] = value;
      }
      return out;
    }
  } catch { /* 文件不存在或损坏：按空映射处理 */ }
  return {};
}

function newSessionId(): string {
  return `trace_lab-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
}

/** 识别应直通 DSH 0.3.0 session/query 的原生斜杠指令（/compact、/goal、/plan 及中文别名）。 */
export function isDshNativeSlashCommand(text: string): boolean {
  const trimmed = text.trim();
  return /^\/(?:compact|goal|plan|计划|压缩|目标)(?:\s|$)/i.test(trimmed);
}

/**
 * 构建发往 DSH 的历史对话回放文本：
 * 先按角色过滤再截窗，避免 system 工具调用日志挤占 user/assistant 槽位导致历史上下文变空。
 */
export function buildDshPriorTurnsBlock(
  recentMessages: Array<{ role: string; content: string }> | undefined,
  zh: boolean,
  reason: 'fresh' | 'resync' = 'fresh',
): string {
  if (!Array.isArray(recentMessages) || recentMessages.length <= 1) return '';
  const historySlice = recentMessages.slice(0, -1);
  const dialogTurns = historySlice
    .filter(m => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-14);
  if (dialogTurns.length === 0) return '';

  // 从历史中抽取少量高价值执行线索（任务清单、目标、作业号、工具关键输出），避免完全丢失已执行状态。
  const traceHints = historySlice
    .filter(m => m.role === 'system' && typeof m.content === 'string' && m.content.trim())
    .filter(m => /(?:📋|🎯|Agent 计划|计划进度|Job <\d+>|Submitted batch job|\[AI 执行命令\]|\[🔧)/.test(m.content))
    .slice(-6)
    .map(m => m.content.trim().replace(/\s+/g, ' ').slice(0, 220));

  const maxTotalChars = 14_000;
  const formatted: string[] = [];
  let usedChars = 0;
  for (let idx = dialogTurns.length - 1; idx >= 0; idx--) {
    const m = dialogTurns[idx];
    const fromEnd = dialogTurns.length - 1 - idx;
    const perMsgLimit = fromEnd < 2 ? 2_400 : 1_000;
    const label = m.role === 'user' ? (zh ? '用户' : 'User') : 'Assistant';
    const body = m.content.trim().slice(0, perMsgLimit);
    const entry = `[${label}]\n${body}`;
    if (usedChars + entry.length > maxTotalChars && formatted.length >= 2) break;
    formatted.unshift(entry);
    usedChars += entry.length + 2;
  }
  const traceSection = traceHints.length > 0
    ? (zh
        ? `\n\n[近期执行与计划轨迹摘要]\n${traceHints.map(line => `- ${line}`).join('\n')}`
        : `\n\n[Recent execution & plan trace]\n${traceHints.map(line => `- ${line}`).join('\n')}`)
    : '';
  const header = reason === 'resync'
    ? (zh
        ? '\n\n以下是本对话近期补充的上下文记录（含其他引擎或已保存的历史轮次，请严格基于此无缝衔接）：\n'
        : '\n\nRecent conversation turns added since the last DSH turn (continue seamlessly from this context):\n')
    : (zh
        ? '\n\n以下是本对话之前的近期上下文（会话重建或切换后恢复，请务必延续此上下文，不要当成全新对话）：\n'
        : '\n\nRecent conversation context from earlier turns in this conversation (continue seamlessly; do not treat this as a brand-new conversation):\n');
  return `${header}${formatted.join('\n\n')}${traceSection}`;
}

function resolveMappedSessionId(
  sessionMap: Record<string, string>,
  opts: Pick<DshAgentOptions, 'dshSessionId' | 'conversationKey' | 'sshSessionId' | 'workspace'>,
): string | undefined {
  const explicit = typeof opts.dshSessionId === 'string' ? opts.dshSessionId.trim() : '';
  if (explicit) return explicit;

  const workspaceHash = opts.workspace
    ? createHash('sha1').update(opts.workspace).digest('hex').slice(0, 10)
    : '';
  const directCandidates = [
    opts.conversationKey,
    ...(workspaceHash ? [`${opts.conversationKey}@${workspaceHash}`] : []),
  ];
  const colonIdx = opts.conversationKey.lastIndexOf(':');
  const contextPart = colonIdx >= 0 ? opts.conversationKey.slice(colonIdx + 1) : '';
  if (contextPart && opts.sshSessionId) {
    directCandidates.push(`${opts.sshSessionId}:${contextPart}`);
    if (workspaceHash) directCandidates.push(`${opts.sshSessionId}:${contextPart}@${workspaceHash}`);
  }
  for (const key of directCandidates) {
    if (sessionMap[key]) return sessionMap[key];
  }

  // 兼容旧版按临时 sshSessionId 或 workspace 哈希写入的条目：
  // 仅当 contextPart 具备唯一上下文标识长度（>=16，如 UUID）时按后缀匹配。
  if (contextPart.length >= 16) {
    const suffixExact = `:${contextPart}`;
    const suffixHashed = `:${contextPart}@`;
    const entries = Object.entries(sessionMap);
    for (let i = entries.length - 1; i >= 0; i--) {
      const [key, value] = entries[i];
      if (key.endsWith(suffixExact) || key.includes(suffixHashed)) return value;
    }
  }
  return undefined;
}

/** 校验并回退为 IANA Area/Location 或 UTC 时区（避免向 DSH 0.3.0 传非法时区名报错）。 */
function resolveSafeTimeZone(requested?: string): string | undefined {
  const candidate = (requested || (() => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return ''; }
  })() || '').trim();
  if (!candidate) return undefined;
  if (candidate === 'UTC') return 'UTC';
  if (/^[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)+$/.test(candidate)) return candidate;
  return undefined;
}

/**
 * 冷恢复映射会话：session/resume 恢复持久化会话；已在本进程打开视为成功；
 * 不存在/不可读则返回 undefined 让调用方建新会话。
 */
async function resumeMappedSession(client: DshSdkClient, sessionId: string): Promise<boolean> {
  try {
    await client.resume(sessionId);
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/already (open|owned|opening)/i.test(message)) return true;
    console.warn('[dsh] 会话冷恢复失败（将新建会话）: %s', redactDshSensitiveText(message));
    return false;
  }
}

export async function runDshAgent(opts: DshAgentOptions): Promise<DshAgentOutcome> {
  const zh = opts.locale !== 'en-US';
  opts.send({
    type: 'status',
    phase: 'preparing',
    message: zh ? '正在启动 dsh 引擎…' : 'Starting the dsh engine…',
    requestId: opts.requestId,
  });

  // 无集群时交给原生引擎处理，不校验用不到的 DSH 接口。
  if (!opts.sshSessionId) {
    console.warn('[dsh] 无活动集群会话，回退 legacy 引擎');
    return 'fallback';
  }

  let extraEnv: Record<string, string> = {};
  if (opts.profile.provider === 'deepseek') {
    try {
      const endpoint = normalizeDeepSeekBaseUrl(opts.profile.baseUrl);
      const env = dshDeepSeekEnvironment(endpoint, opts.profile.apiKey);
      if (!env) throw new Error(zh
        ? '请在“配置 AI”中填写当前自定义网关的 API Key。'
        : 'Enter an API key for the current custom gateway in AI settings.');
      extraEnv = env;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      opts.send({ type: 'error', error: redactDshSensitiveText(message), requestId: opts.requestId });
      return 'completed';
    }
  }

  const sidecar = await ensureSidecar({
    pluginSourceDir: opts.pluginSourceDir,
    skillDirs: opts.skillDirs,
    extraEnv,
    provider: 'deepseek-official',
    model: opts.profile.model,
    traceBaseUrl: opts.traceBaseUrl,
    reasoningEffort: opts.reasoningEffort,
    todoReminder: opts.todoReminder,
  });
  if (!sidecar.ok) {
    // sidecar 不可用：不发 error 事件，由调用方无缝回退 legacy 引擎重跑本轮。
    console.warn('[dsh] sidecar 不可用，回退 legacy 引擎: %s', sidecar.reason || 'unknown');
    return 'fallback';
  }
  const client = getSidecarClient();
  if (!client) {
    console.warn('[dsh] sidecar 就绪但无 sdk 客户端，回退 legacy 引擎');
    return 'fallback';
  }

  const releaseLease = typeof acquireSidecarLease === 'function' ? acquireSidecarLease() : () => {};
  try {
    // TRACE 会话 → dsh sessionId 映射落盘（读-改-写），重启或切换对话/重连集群后冷恢复上下文。
    // 不再把 workspace 哈希拼入 mapKey，避免切换工作区目录把同一对话拆成全新空会话；
    // cwd 变更直接通过 setWorkingDirectory 原地对齐。若工作区目录已被删则回退 dataRoot。
    const sessionCwd = opts.workspace && fs.existsSync(opts.workspace) ? opts.workspace : opts.dataRoot;
    const mapKey = opts.conversationKey;
    const mapFile = path.join(opts.dataRoot, 'dsh-sessions.json');
    const sessionMap = readSessionMap(mapFile);
    const mappedSessionId = resolveMappedSessionId(sessionMap, opts);
    let sessionId = mappedSessionId;
    let isFreshSession = false;
    if (sessionId && !(await resumeMappedSession(client, sessionId))) sessionId = undefined;
    if (!sessionId) {
      sessionId = newSessionId();
      isFreshSession = true;
    }

    // 会话目录对齐到当前工作区（未知 sessionId 会被该调用创建；恢复的旧会话
    // 沿用存储目录时，这里把有效目录切回用户本轮选择的工作区）。
    // 若复用的旧会话 agent 已被外部销毁，自动降级新建会话恢复，避免第二次追问直接报错。
    try {
      await client.setWorkingDirectory(sessionId, sessionCwd);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!isFreshSession && /disposed|unknown SDK session|not found/i.test(msg)) {
        console.warn('[dsh] 复用会话 %s 不可用（%s），自动新建会话恢复', sessionId, redactDshSensitiveText(msg));
        sessionId = newSessionId();
        isFreshSession = true;
        await client.setWorkingDirectory(sessionId, sessionCwd);
      } else {
        throw err;
      }
    }

    if (sessionMap[mapKey] !== sessionId) {
      sessionMap[mapKey] = sessionId;
      try {
        writeFileAtomic0600(mapFile, JSON.stringify(sessionMap, null, 2));
      } catch (err) {
        console.warn('[dsh] 会话映射落盘失败: %s', err instanceof Error ? err.message : String(err));
      }
    }

    // 通知服务端与前端记住当前对话绑定的 dshSessionId，随对话持久化到集群/任务快照。
    opts.send({ type: 'dsh_session', sessionId, requestId: opts.requestId });

    const parentBinding = {
      dshSessionId: sessionId,
      sshSessionId: opts.sshSessionId,
      connectionKey: opts.connectionKey,
      workspaceRoot: sessionCwd,
      conversationKey: opts.conversationKey,
      confirmationPolicy: opts.confirmationPolicy || 'dangerous' as const,
      readOnly: isClarificationRequest(opts.userText),
      resume: { conversationId: opts.conversationId, locale: opts.locale,
        profile: { provider: opts.profile.provider, model: opts.profile.model, baseUrl: opts.profile.baseUrl } },
    };
    bindDshSession(parentBinding);

    const languageInstruction = zh
      ? '面向用户的内容使用中文。命令、路径、目录名、文件名、工具原始输出和科学标识符必须逐字原样引用，禁止翻译或改写。生物信息学固定术语、实验类型、软件名、参数名、文件格式和指标使用领域通行写法，不逐词硬译；ChIP-seq、ATAC-seq、DAP-seq、FRiP、SPOT、TSS enrichment、IDR、bigWig、deepTools 等原样保留，确需解释时首次写“规范中文解释（英文术语）”。'
      : 'Use English for all user-facing text. Keep commands, paths, directory names, filenames, raw tool output, scientific identifiers, assay names, software names, parameter flags, file formats, and established bioinformatics metrics unchanged — never translate or paraphrase them.';
    const planningInstruction = zh
      ? '任务规划规范：对于需要多步骤分析、生信流程、排障、脚本编写、科研绘图或多条命令协同的任务，必须先制定清晰的分步执行计划，并在执行前或首步探查后调用 todo_write 工具维护任务清单（当前步骤标为 in_progress，完成后立即改为 completed，方案变更时同步更新）；向用户输出时先用简明结构列出计划步骤与关键判断，再推进执行。仅纯单步简单问答可跳过清单。'
      : 'TASK PLANNING: For multi-step analysis, bioinformatics pipelines, troubleshooting, plotting, or multi-command work, formulate a clear step-by-step plan and call todo_write to maintain a live checklist (mark active step in_progress, update to completed upon finishing, revise when needed). Briefly state your plan and key rationale before executing. Skip todo_write only for trivial single-step lookups.';
    const displayInstruction = zh
      ? '在对话中展示图片或图表时，直接用标准 Markdown 图片语法写文件路径（![描述](路径)）：集群绝对路径、本地绝对路径（C:\\...）和工作区相对路径都会被客户端自动内联渲染；不要为此启动临时 HTTP 服务，也不要 base64 内联。表格用标准 Markdown 表格语法。'
      : 'To show images or charts in chat, write standard Markdown image syntax with plain file paths (![desc](path)): cluster absolute paths, local absolute paths (C:\\...) and workspace-relative paths are all rendered inline by the client. Never start a temporary HTTP server or inline base64 for this. Use standard Markdown tables for tabular data.';
    const autonomyInstruction = zh
      ? '目标和路径明确时直接使用工具完成安全操作并验证结果，不要只把命令发给用户自己执行；仅在缺少关键科学参数或遇到高风险操作确认时暂停。'
      : 'When the goal and paths are clear, use tools to complete safe operations and verify the result instead of handing commands back to the user; pause only for a missing scientific decision or a high-risk confirmation.';
    const evidenceInstruction = zh
      ? '汇报先给出明确状态：已完成并验收、已提交等待作业、执行失败、或结果尚未核验。提交回执不等于分析完成，连接超时不等于集群作业失败。每个 QC 数值必须来自本轮读取的具体文件与字段，注明 reads/片段及过滤前后口径；同一指标的正文、表格、可视化必须一致。不得把生成的报告卡片当作实测证据，不能核实的参数和结论明确标为待确认。恢复前先查作业状态与已有产物，不重复提交仍存活的作业。'
      : 'Lead with an explicit outcome: completed and validated, submitted and awaiting jobs, failed, or not yet verified. A submission receipt does not prove analysis completion; a connection timeout does not prove a cluster job failed. Cite the exact file and field for each QC value read in this turn, distinguishing reads from fragments and pre-filter from post-filter counts. Keep narrative, tables and visualizations consistent. Generated report cards are not measured evidence. Label unverified parameters and conclusions explicitly. Check existing jobs and outputs before recovery; never resubmit a live job.';
    const finalInstruction = zh
      ? '最后一条回复必须清晰给出结构化总结：任务规划/当前进度、已完成事项与实测证据、以及下一步安排或阻碍。不要把零散的内部自言自语当作最终答复。提交集群作业（bsub/sbatch/qsub/dsub）拿到 Job ID 后，只需核实一次提交状态便立即汇报作业号并结束本轮；TRACE 后台监控会自动跟进并在作业完成后唤醒你，严禁使用 sleep 循环或长命令阻塞等待作业结束。'
      : 'End with a clear structured summary: plan/progress status, completed work with verified evidence, and next steps or blockers. Do not output raw internal self-talk as the final reply. After submitting a scheduler job (bsub/sbatch/qsub/dsub), verify submission once, report the Job ID, and end the turn immediately — TRACE monitors jobs and auto-resumes on completion; never use sleep loops to poll running jobs.';
    const priorTurnsBlock = isFreshSession
      ? buildDshPriorTurnsBlock(opts.recentMessages, zh, 'fresh')
      : opts.forceHistoryReplay
        ? buildDshPriorTurnsBlock(opts.recentMessages, zh, 'resync')
        : '';
    const isNativeSlash = isDshNativeSlashCommand(opts.userText);
    const text = isNativeSlash
      ? opts.userText.trim()
      : isFreshSession
      ? (
        languageInstruction
        + '\n' + planningInstruction
        + '\n' + finalInstruction
        + '\nQUESTION POLICY: For one or more decisions needed from the user, call ask_user_question with all independent questions together in one request. Give each question a concise header and concrete options with short descriptions. Where there is a justified recommendation for a single-choice decision, put it first, mark its label as 推荐 (or Recommended in English), and explain why in its description. Reuse answers already given. Explain user follow-up questions before requesting a decision. Before asking, present a short public diagnosis with verified evidence, completed actions, remaining blocker and recommended next action, never private reasoning. Use concrete options naming the action and its effect, with a description of each option. Do not replace an explanation or repair plan with a question. Never repeat a question already answered unless a materially new input is missing. A request to explain is not authorization; approvals remain separate. After a valid answer, continue the existing safe task rather than asking the same permission again.'
        + (isClarificationRequest(opts.userText) ? '\n' + clarificationInstruction(opts.userText) : '')
        + `\n${zh ? '在流程质控步骤中，必须读取真实指标并按该流程已声明的标准记录 pass/warn/fail，命令执行成功不等于质控通过。fail 时明确提醒“质量不佳，不建议继续下游分析”，列出未达标指标、标准及来源，暂停自动推进，不提交下游作业；仅用户明确确认风险后才能继续，且保留失败记录。warn 只作警告，不误报失败。不得凭空归因为测序深度不足、擅自降低阈值或把失败改成通过。' : 'For workflow QC, read real metrics and record pass/warn/fail against the declared assay-specific criteria; command success is not QC pass. On failure, warn "QC failed: poor quality; downstream analysis is not recommended", cite the failed metrics, criteria and sources, and pause automatic progression without submitting downstream jobs. Continue only after explicit user acknowledgement, retaining the failed QC record. A warning alone is not a failure. Never invent a sequencing-depth explanation, lower scientific cutoffs without approval, or relabel failed QC as passed.'}`
        + `\n${displayInstruction}`
        + `\n${autonomyInstruction}`
        + `\n${evidenceInstruction}`
        + `\n${zh ? '定量指标必须注明来源、样本、处理阶段和 reads/fragments 单位；表格与正文数值冲突时先复核，不可直接判通过。BAM 完整且比对率高只证明比对阶段结果，不能代替文库复杂度、富集、对照适用性和重复一致性质控。未获得相应指标时不得宣称文库全部合格。样本名不能证明对照适用性；基因组版本和有效基因组大小要用核实过的参考证据，不能套用 hs 或未经验证的组装长度比例。SSUSP、137、Killed 本身不能确定为内存不足；先查 bjobs -l/-s、历史和错误日志，再按当前站点核实的资源政策处理；#BSUB -n 是处理器 slots，不是物理节点数。' : 'For every quantitative metric identify its source, sample, processing stage and reads/fragments unit. Reconcile conflicting table and narrative values before a QC conclusion. A valid BAM and high alignment rate do not establish overall library quality; separately evaluate assay-appropriate complexity, enrichment, control suitability and replicate reproducibility. Missing QC is not a pass. A sample name does not establish control suitability. Verify the genome build and effective genome size; do not use hs or an unverified fraction of assembly length. SSUSP, exit 137 or Killed alone does not establish out-of-memory: inspect scheduler reasons, history and stderr, then follow the verified site resource policy. #BSUB -n specifies processor slots, not physical node count.'}`
        + `\n${zh ? '审批结果必须精确区分用户主动拒绝、策略自动拦截、超时、取消和通道故障，禁止猜测用户犹豫或点了拒绝。只在收到执行结果并核验状态后说操作已完成。PEND 是待调度，USUSP/SSUSP/PSUSP 是挂起，不等于 RUN；挂起作业可能保留资源，以调度器实测为准。bjobs 中作业消失/not found 不证明 DONE，需 bhist/bacct 或其他终态证据及产物验收。取消待调度作业不会删除已有结果，也不证明某路线的结果全部放弃；说明实际影响和仍存在的产物。未提交执行的命令应称“已尝试请求执行，未执行”，不可称“已经执行”。' : 'Distinguish explicit user rejection, policy denial, expiry, cancellation and transport failure; never speculate about user hesitation. Claim an operation completed only after execution evidence and state verification. PEND is pending; USUSP/SSUSP/PSUSP are suspended, not RUN, and may retain allocations. A job disappearing from bjobs or returning not found does not prove DONE: inspect bhist/bacct or equivalent terminal evidence and validate outputs. Cancelling a pending job does not delete existing outputs or prove all results of a route are abandoned. A blocked command was requested, not executed.'}`
        + (opts.routingGuide ? `\n\n${opts.routingGuide}` : '')
        + (opts.summary ? `\n\n${zh ? '对话摘要：' : 'Conversation summary: '}${opts.summary}` : '')
        + priorTurnsBlock
        + `\n\n${opts.userText}`
      )
      : (
        // 复用已有 DSH 会话追问时，会话内已保留首轮完整规则与历史，不再每次重复塞入 3500+ 字策略墙。
        (zh
          ? '请继续在当前会话上下文中响应用户追问：若用户提出新的多步骤任务或修改方案，先用 todo_write 更新任务规划清单并简明列出计划步骤；用中文给出基于真实工具结果的清晰结论，保留路径/命令/科学标识符原样；展示图片使用标准 Markdown 语法（![描述](路径)）。若新提交了集群作业，核实一次状态后立即回报作业号并结束本轮，禁止使用 sleep 循环等待作业。'
          : 'Continue in the current session context: for new multi-step tasks or revised plans, update the checklist with todo_write and briefly state the plan; respond clearly in English grounded in real tool outputs, keep paths/commands/scientific identifiers verbatim, and render images with standard Markdown syntax (![desc](path)). If you submit a cluster job, verify once, report the Job ID, and end the turn immediately without sleep-polling.')
        + (isClarificationRequest(opts.userText) ? '\n' + clarificationInstruction(opts.userText) : '')
        + (opts.routingGuide ? `\n\n${opts.routingGuide}` : '')
        + priorTurnsBlock
        + `\n\n${opts.userText}`
      );
    return await runEventLoop(opts, client, sessionId, zh, text, isNativeSlash, parentBinding);
  } catch (err) {
    const message = redactDshSensitiveText(err instanceof Error ? err.message : String(err));
    console.error('[dsh] 运行失败: %s', message);
    opts.send({
      type: 'error',
      error: zh ? `dsh 引擎运行失败：${message}` : `dsh engine failed: ${message}`,
      requestId: opts.requestId,
    });
    return 'completed';
  } finally {
    releaseLease();
  }
}

function runEventLoop(
  opts: DshAgentOptions,
  client: DshSdkClient,
  sessionId: string,
  zh: boolean,
  promptText: string,
  isNativeSlash = false,
  parentBinding?: Parameters<typeof bindDshSession>[0],
): Promise<DshAgentOutcome> {
  return new Promise(resolve => {
    const state = createTranslateState(sessionId);
    let finished = false;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    let promptStarted = false;
    let expectingCommandCompletion = isNativeSlash && typeof client.query === 'function';
    let activeCommandId: string | undefined;
    let activeCommandFallbackText = '';
    let lastTool = '';
    let lastEventType = '';
    let explainOnly = isClarificationRequest(opts.userText);
    let blockedQuestions = 0;
    const submittedJobIds = new Set<string>();
    const childSessionCleanups = new Map<string, () => void>();
    const questionGuard = getQuestionLoopGuard(opts.dataRoot + ':' + opts.conversationKey);
    questionGuard.observeHistory(opts.recentMessages || []);
    if (!explainOnly) questionGuard.beginTurn(opts.userText);

    const sendError = (message: string): void => {
      opts.send({ type: 'error', error: message, outcome: 'unverified', lastTool,
        jobIds: [...submittedJobIds], requestId: opts.requestId });
    };

    const interactionHandler: DshInteractionHandler = {
      onApproval: async req => {
        if (idleTimer) clearTimeout(idleTimer);
        try {
          const reason = typeof req.reason === 'string' ? req.reason : '';
          const match = CONFIRM_REASON_PATTERN.exec(reason);
          const command = match ? match[2].trim() : (reason || (zh ? '(未提供)' : '(not provided)'));
          const risk = match ? match[1].trim() : 'unknown';
          let decision: ApprovalDecision = { approved: false, reason: 'unavailable' };
          try {
            const answer = await opts.onConfirm({
              rpcId: req.requestId, sessionId, approvalId: req.requestId, command, risk,
            });
            decision = typeof answer === 'boolean'
              ? { approved: answer, reason: answer ? 'allowed' : 'rejected' } : answer;
          } catch {
            decision = { approved: false, reason: 'unavailable' };
          }
          if (finished) return 'unavailable';
          if (decision.approved) return 'allowed-once';
          if (decision.reason === 'rejected') return 'rejected';
          // 非拒绝类失败（expired/cancelled/unavailable）：命令未执行且不是用户拒绝——
          // 如实告知并收尾本轮；引擎侧回合会带着 fail-closed 的工具结果自行结束。
          sendError(zh
            ? `命令尚未执行：确认${decision.reason === 'expired' ? '已超时' : decision.reason === 'cancelled' ? '已取消' : '通道不可用'}，不是用户拒绝。已暂停本轮 Agent；集群作业未被终止。`
            : `Command not executed: approval ${decision.reason}. This was not a user rejection. The Agent turn is paused; cluster jobs were not terminated.`);
          finish('completed');
          return 'unavailable';
        } finally {
          if (!finished) armIdleTimer();
        }
      },
      onQuestions: async req => {
        if (finished) return null;
        if (idleTimer) {
          clearTimeout(idleTimer);
          idleTimer = undefined;
        }
        try {
          const questions = Array.isArray(req.questions) ? req.questions : [];
          if (questions.length === 0) return { answers: [] };
          const forwarded: typeof questions = [];
          const corrections: Array<{ id: string; selected: string[]; custom: string }> = [];
          for (const question of questions) {
            const isPlanReview = question.intent?.kind === 'plan-review';
            // /plan exit_plan_mode 修订后再次请求确认时，附带方案摘要指纹避免被误判为重复反问。
            const guardKey = isPlanReview && question.detail
              ? `${String(question.question || '')}::${createHash('sha1').update(question.detail).digest('hex').slice(0, 8)}`
              : String(question.question || '');
            const decision = isPlanReview
              ? { allowed: true, feedback: '' }
              : questionGuard.decide(guardKey, question.options, explainOnly);
            if (decision.allowed) {
              forwarded.push({ ...question, options: questionOptionDetails(question.options) });
            } else {
              corrections.push({ id: String(question.id || ''), selected: [], custom: decision.feedback });
            }
          }
          if (corrections.length) blockedQuestions++;
          if (blockedQuestions >= 3) {
            // 旧实现在此 cancel 会话；sdk 协议无会话级取消——把纠偏答案送回，
            // 让模型带着"解释或继续"的反馈自行收尾，效果等价且不留隐形挂起。
            sendError(zh ? '已拦截重复反问，但引擎仍未解释或推进任务，本轮 Agent 已暂停；没有代你选择、批准或终止集群作业。'
              : 'Repeated questions were blocked, but the engine did not explain or advance the task. This Agent turn is paused; no choice or approval was invented and cluster jobs were not terminated.');
            finish('completed');
            return { answers: corrections };
          }
          if (corrections.length) opts.send({ type: 'status', phase: 'working', requestId: opts.requestId,
            message: zh ? '已拦截空泛或重复反问，要求 Agent 解释方案或使用已有回答继续。' : 'Blocked a vague or repeated question; the Agent must explain options or use the existing answer.' });
          const answer = forwarded.length ? await opts.onQuestion({ rpcId: req.requestId, sessionId, questions: forwarded }) : { answers: [] };
          if (finished) return null;
          if (!answer) {
            // 用户关闭提问卡片：本轮按取消收尾；工具侧由插件交还瀑布（NO_PROVIDER），
            // 模型得到"提问通道不可用"的工具结果后自然结束，不留挂起等待。
            opts.send({ type: 'done', content: '__CANCELLED__', requestId: opts.requestId });
            finish('completed');
            return null;
          }
          const responses = answer.answers.map(raw => {
            const normalized = normalizeQuestionAnswer(raw);
            const question = forwarded.find((q: any) => String(q.id) === String(raw.id));
            if (question && question.intent?.kind !== 'plan-review') questionGuard.answer(String(question.question || ''), normalized);
            if (normalized.intent === 'clarification') {
              explainOnly = true;
              setDshSessionReadOnly(sessionId, true);
              return { id: raw.id, selected: [], custom: clarificationInstruction(normalized.custom || 'Explain options first.') };
            }
            return { id: raw.id, selected: normalized.selected, ...(normalized.custom ? { custom: normalized.custom } : {}) };
          });
          return { answers: [...responses, ...corrections] };
        } finally {
          if (!finished) armIdleTimer();
        }
      },
    };
    const unregisterInteraction = registerDshInteractionHandler(sessionId, interactionHandler);

    const finish = (result: DshAgentOutcome): void => {
      if (finished) return;
      finished = true;
      if (idleTimer) clearTimeout(idleTimer);
      opts.requestAbort.removeEventListener('abort', onAbort);
      unregisterInteraction();
      for (const cleanup of childSessionCleanups.values()) cleanup();
      childSessionCleanups.clear();
      unsubscribeEvents();
      unsubscribeQueryCompleted();
      unsubscribeSubagentStarted();
      unsubscribeSubagentFinished();
      unsubscribeExit();
      resolve(result);
    };

    const translator = createTranslator({
      locale: opts.locale,
      onToolOutcome: ({ name, args, result, failed }) => {
        if (failed || /^\[error\]|^(?:run_command|cluster_fs) failed:/i.test(result)) return;
        let data: any;
        try { data = JSON.parse(result); } catch { /* Non-JSON native tools use their error flag. */ }
        if (data?.ok === false || data?.success === false || data?.error || (typeof data?.exitCode === 'number' && data.exitCode !== 0)) return;
        if ((name === 'get_workflow_run' || name === 'update_workflow_run') && data?.steps && questionGuard.observeRun(data)) blockedQuestions = 0;
        if ((name === 'run_command' && typeof (args as any)?.command === 'string' && classifyCommandRisk((args as any).command) !== 'read')
          || /^(?:write|edit|apply_patch)$/.test(name)
          || (name === 'cluster_fs' && /^(?:write|push)$/.test((args as any)?.action || ''))) { questionGuard.progress(); blockedQuestions = 0; }
      },
      send: (event: any) => {
        if (finished) return;
        if (!event || typeof event !== 'object') return;
        // 作业绑定：run_command 输出捕获 bsub 作业号 → 登记（jobWatcher 终态时
        // dshJobResumer 凭绑定把"作业完成"注入同一条 dsh 会话，闭合 Agent 外圈）。
        // v0.4.31：只有命令本身是提交命令（bsub/sbatch/qsub）才登记——cat 历史
        // submit 日志/bjobs 查询输出同样含 "Job <id> is submitted"，不能当新提交。
        if (event.type === 'tool_call') lastTool = String(event.name || 'tool');
        if (event.type === 'tool_result' && event.name === 'run_command' && sessionId) {
          try {
            const jobIds = isSubmissionCommand(String(event.command || ''))
              ? extractSubmittedJobIds(String(event.result ?? ''))
              : [];
            if (jobIds.length > 0) {
              for (const id of jobIds) submittedJobIds.add(id);
              initJobAgentBindings(opts.dataRoot);
              const added = addBindings(jobIds, {
                sshSessionId: opts.sshSessionId || '',
                connectionKey: opts.connectionKey,
                conversationKey: opts.conversationKey,
                dshSessionId: sessionId,
                engine: 'dsh',
                conversationId: opts.conversationId,
                workspace: opts.workspace,
                confirmationPolicy: opts.confirmationPolicy,
                // apiKey 不写入绑定文件（明文落盘风险）；唤醒时由 resumer 从服务端加密配置读取
                profile: {
                  provider: opts.profile.provider,
                  model: opts.profile.model,
                  baseUrl: opts.profile.baseUrl,
                },
                locale: opts.locale,
              });
              opts.onJobsSubmitted?.(jobIds);
              if (added > 0) console.log('[dsh] 作业绑定登记: %s → session %s', jobIds.join(','), sessionId);
            }
          } catch (err) {
            console.warn('[dsh] 作业绑定登记失败: %s', err instanceof Error ? err.message : String(err));
          }
        }
        if (event.type === 'done' || event.type === 'error') {
          // /goal、/plan 等原生指令可能触发多轮自动推进（中间有多个 turn/end）；交由 session.query.completed 收尾。
          if ((activeCommandId || expectingCommandCompletion) && event.type === 'done') {
            if (typeof event.content === 'string' && event.content.trim()) {
              activeCommandFallbackText = event.content;
            }
            return;
          }
          opts.send({ ...event, requestId: opts.requestId });
        } else {
          opts.send(event);
        }
        if (event.type === 'done' || event.type === 'error') finish('completed');
      },
    });

    const unsubscribeEvents = client.onSessionEvent(({ sessionId: target, event }) => {
      if (finished || target !== sessionId || !promptStarted) return;
      if (event && typeof event.type === 'string') lastEventType = event.type;
      armIdleTimer();
      translator.translateEvent(event, state);
    });

    const unsubscribeQueryCompleted = typeof client.onQueryCompleted === 'function'
      ? client.onQueryCompleted(note => {
          if (finished || !promptStarted || note.sessionId !== sessionId) return;
          if (activeCommandId && note.commandId && note.commandId !== activeCommandId) return;
          const baseText = (note.finalResponse || '').trim()
            || activeCommandFallbackText
            || state.lastAssistantText;
          const summaryNote = state.lastCompactionSummary && !baseText.includes(state.lastCompactionSummary)
            ? (zh
              ? `${baseText ? `${baseText}\n\n` : ''}**上下文压缩摘要：**\n${state.lastCompactionSummary}`
              : `${baseText ? `${baseText}\n\n` : ''}**Compaction summary:**\n${state.lastCompactionSummary}`)
            : baseText;
          const finalText = summaryNote;
          if (note.finishReason === 'error') {
            opts.send({
              type: 'error',
              error: finalText || (zh ? 'DSH 原生指令执行失败。' : 'DSH native command failed.'),
              requestId: opts.requestId,
            });
          } else {
            opts.send({
              type: 'done',
              content: finalText || (zh ? 'DSH 原生指令已执行完成。' : 'DSH native command completed.'),
              authoritative: true,
              requestId: opts.requestId,
            });
          }
          finish('completed');
        })
      : () => {};

    const unsubscribeSubagentStarted = typeof client.onSubagentStarted === 'function'
      ? client.onSubagentStarted(note => {
          if (finished || !promptStarted || note.parentSessionId !== sessionId) return;
          armIdleTimer();
          // 将子智能体会话绑定到父会话同一集群与交互通道，避免子智能体调用 run_command / cluster_fs 报 409。
          if (parentBinding && note.childSessionId) {
            try {
              bindDshSession({ ...parentBinding, dshSessionId: note.childSessionId });
              const unregChild = registerDshInteractionHandler(note.childSessionId, interactionHandler);
              childSessionCleanups.set(note.childSessionId, () => {
                unregChild();
                unbindDshSession(note.childSessionId);
              });
            } catch { /* ignore */ }
          }
          opts.send({
            type: 'dsh_subagent',
            status: 'started',
            childSessionId: note.childSessionId,
          });
          opts.send({
            type: 'status',
            phase: 'working',
            message: zh ? `DSH 已派发子智能体并行处理（${note.childSessionId.slice(-8)}）…` : `DSH spawned subagent (${note.childSessionId.slice(-8)})…`,
            requestId: opts.requestId,
          });
        })
      : () => {};

    const unsubscribeSubagentFinished = typeof client.onSubagentFinished === 'function'
      ? client.onSubagentFinished(note => {
          if (finished || !promptStarted || note.parentSessionId !== sessionId) return;
          armIdleTimer();
          const childCleanup = childSessionCleanups.get(note.childSessionId);
          if (childCleanup) {
            childCleanup();
            childSessionCleanups.delete(note.childSessionId);
          }
          const preview = Array.isArray(note.lastAssistantMessage)
            ? note.lastAssistantMessage
                .filter((b: any) => b?.type === 'text' && typeof b.text === 'string')
                .map((b: any) => b.text)
                .join('\n')
                .trim()
                .slice(0, 280)
            : '';
          opts.send({
            type: 'dsh_subagent',
            status: 'finished',
            outcome: note.status,
            stopReason: note.stopReason,
            provider: note.provider,
            childSessionId: note.childSessionId,
            ...(preview ? { preview } : {}),
          });
          opts.send({
            type: 'status',
            phase: 'working',
            message: zh
              ? `子智能体已完成（${note.status === 'ok' ? '成功' : note.stopReason || '异常'}），主智能体汇总中…`
              : `Subagent finished (${note.status}); main agent synthesizing…`,
            requestId: opts.requestId,
          });
        })
      : () => {};

    // 若 sidecar 在本轮执行中途意外退出，立即收尾并如实告知用户，避免死等 90s 空闲超时。
    const unsubscribeExit = typeof client.onExit === 'function'
      ? client.onExit((code, signal) => {
          if (finished || !promptStarted) return;
          console.error('[dsh] sidecar exited mid-turn request=%s session=%s code=%s signal=%s lastTool=%s lastEvent=%s',
            opts.requestId, sessionId, code ?? 'null', signal ?? 'none', lastTool || '-', lastEventType || '-');
          sendError(zh
            ? `DSH 引擎进程在本轮中途退出（code=${code ?? 'null'}）${lastTool ? `，最后工具：${lastTool}` : ''}。结果尚未核验，未自动重跑；已提交的集群作业可能仍在运行，请先核对作业和产物。`
            : `The DSH engine process exited mid-turn (code=${code ?? 'null'})${lastTool ? `; last tool: ${lastTool}` : ''}. Results are unverified; no automatic rerun was attempted. Submitted cluster jobs may still be running. Check jobs and outputs first.`);
          finish('completed');
        })
      : () => {};

    const armIdleTimer = (): void => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => void onIdle(), IDLE_TIMEOUT_MS);
      idleTimer.unref?.();
    };

    /**
     * 空闲探测：stdio 是有序可靠通道，事件不会"丢失"；90s 无事件只可能是
     * 长推理/长工具。用 session/wait 竞速区分仍在执行与会话异常消失。
     */
    const onIdle = async (): Promise<void> => {
      if (finished || !promptStarted) return;
      try {
        const probe = await client.probeSession(sessionId, 5_000);
        if (finished) return;
        if (probe === 'running') {
          opts.send({ type: 'status', phase: 'working', requestId: opts.requestId,
            message: zh ? `DSH 已确认仍在执行${lastTool ? `（${lastTool}）` : ''}，正在等待结果；未重复提交任务。`
              : `DSH confirms the task is still running${lastTool ? ` (${lastTool})` : ''}; awaiting results. No duplicate submission.` });
          console.info('[dsh] idle probe: running=true request=%s lastTool=%s', opts.requestId, lastTool);
          armIdleTimer();
          return;
        }
        if (probe === 'idle') {
          // idle 但没看到 turn/end：会话状态与事件流不一致，如实报未核验并记录完整诊断信息。
          console.warn('[dsh] idle without turn/end request=%s session=%s lastTool=%s lastEvent=%s hasText=%s alive=%s',
            opts.requestId, sessionId, lastTool || '-', lastEventType || '-', Boolean(state.lastAssistantText || state.accumulatedText), client.isAlive);
          sendError(zh ? 'DSH 会话已转入空闲，但未收到本轮的结束记录；结果尚未核验。请先检查作业状态和输出文件，勿直接重跑。'
            : 'The DSH session became idle, but no end-of-turn record arrived. Results are unverified. Check jobs and output files before rerunning.');
          finish('completed');
          return;
        }
        console.warn('[dsh] idle probe unknown session request=%s session=%s lastTool=%s lastEvent=%s alive=%s',
          opts.requestId, sessionId, lastTool || '-', lastEventType || '-', client.isAlive);
        sendError(zh ? 'DSH 会话不存在（sidecar 可能已重启）。结果尚未核验，未自动重跑；已提交的集群作业可能仍在运行，请先核对作业和产物。'
          : 'The DSH session is unknown (the sidecar may have restarted). Results are unverified; no automatic rerun was attempted. Submitted cluster jobs may still be running. Check jobs and outputs first.');
        finish('completed');
      } catch (err) {
        if (finished) return;
        sendError(zh ? `DSH 通信中断，状态查询未成功${lastTool ? `；最后工具：${lastTool}` : ''}。结果尚未核验，未自动重跑；已提交的集群作业可能仍在运行，请先核对作业和产物。`
          : `DSH communication was interrupted and a status check failed${lastTool ? `; last tool: ${lastTool}` : ''}. Results are unverified; no automatic rerun was attempted. Submitted cluster jobs may still be running. Check jobs and outputs first.`);
        finish('completed');
      }
    };

    const start = async (): Promise<void> => {
      if (finished) return;
      // 防重投：本会话已有任务在执行时，不把新指令排到旧 turn 后面。
      // 注意：dsh-agent-loop 先发 turn/end 再发 session.status=idle，紧跟的第二次追问可能撞上
      // 尚未刷新的 cached status='running'；因此只要缓存不是明确 idle，就通过 wait 竞速复核真实状态。
      const cachedStatus = client.sessionStatusOf(sessionId);
      let running = cachedStatus === 'running';
      if (cachedStatus !== 'idle' && client.isAlive) {
        try {
          running = await client.probeSession(sessionId, 2_000) === 'running';
        } catch {
          // probe 通道异常时保留缓存判断，后续 prompt 会如实报错
        }
      }
      if (finished) return;
      if (running) {
        opts.send({
          type: 'error',
          code: 'dsh_session_busy',
          dshSessionId: sessionId,
          error: zh
            ? '本对话的 DSH 任务仍在执行，本次指令未重复提交。请先查看现有任务状态，或点击「停止旧任务」后再发新指令。'
            : 'A DSH task in this conversation is still running. This instruction was not resubmitted. Check the existing task, or click "Stop old task" before sending a new instruction.',
          outcome: 'unverified',
          lastTool,
          jobIds: [...submittedJobIds],
          requestId: opts.requestId,
        });
        finish('completed');
        return;
      }
      promptStarted = true;
      const timeZone = resolveSafeTimeZone(opts.timeZone);
      const images = Array.isArray(opts.images) && opts.images.length > 0 ? opts.images : undefined;
      try {
        if (isNativeSlash && typeof client.query === 'function') {
          const queryRes = await client.query({ sessionId, text: promptText, images, timeZone });
          if (queryRes?.kind === 'command') {
            activeCommandId = queryRes.execution?.commandId || 'cmd';
            const cmdText = typeof queryRes.execution?.result?.text === 'string' ? queryRes.execution.result.text.trim() : '';
            if (cmdText) activeCommandFallbackText = cmdText;
            // /compact 等同步指令可能在我们收到响应前就已经触发过 session.query.completed；
            // 若此刻已结束直接返回，否则进入等待（/goal 会继续多轮执行直至 session.query.completed）。
            if (finished) return;
            opts.send({
              type: 'status',
              phase: 'working',
              message: zh ? 'DSH 原生指令已受理，正在处理…' : 'DSH native command accepted, working…',
              requestId: opts.requestId,
            });
            armIdleTimer();
            return;
          }
          // query 返回非 command（如降级为普通对话）：恢复正常 turn/end 收尾。
          expectingCommandCompletion = false;
        } else {
          await client.prompt({
            sessionId,
            text: promptText,
            ...(images ? { images } : {}),
            ...(timeZone ? { timeZone } : {}),
          });
        }
      } catch (err) {
        const detail = redactDshSensitiveText(err instanceof Error ? err.message : String(err));
        sendError(zh ? `DSH 请求应答通信失败：${detail}。本次请求是否已受理尚未核验，未自动重投；请先检查现有任务状态。` : `DSH prompt communication failed: ${detail}. Acceptance is unverified; no automatic retry was attempted. Check the existing task first.`);
        finish('completed');
        return;
      }
      if (finished) return;
      opts.send({
        type: 'status',
        phase: 'working',
        message: zh ? 'dsh 引擎已接管，正在执行…' : 'The dsh engine is working…',
        requestId: opts.requestId,
      });
      armIdleTimer();
    };

    const onAbort = (): void => {
      const reasonText = String((opts.requestAbort as AbortSignal & { reason?: unknown }).reason || '');
      const cause: DshCancelCause = /timeout/i.test(reasonText) ? 'timeout' : 'user';
      const delivered = requestDshSessionCancel(sessionId, cause);
      for (const childId of childSessionCleanups.keys()) {
        requestDshSessionCancel(childId, cause);
      }
      console.warn(
        '[dsh] 请求已中止（cause=%s）：已向 DSH 取消通道派发中止信号 session=%s delivered=%s',
        cause,
        sessionId,
        delivered,
      );
      finish('completed');
    };

    opts.requestAbort.addEventListener('abort', onAbort, { once: true });
    if (opts.requestAbort.aborted) {
      onAbort();
      return;
    }

    void start();
  });
}

export interface CancelDshSessionResult {
  cancelled: boolean;
  dshSessionId?: string;
  status: 'idle' | 'restarted' | 'cancelling';
  otherTurnsActive: boolean;
}

/**
 * 显式停止指定对话的 DSH 后台回合：
 * 1. 先经由 TRACE 控制流通知 DSH 插件调用 agent.cancel(...) 立即终止在途回合；
 * 2. 短暂轮询 probeSession 确认会话已转回 idle；
 * 3. 若仍卡在 running 且没有其他对话占用 sidecar（或用户显式 forceRestart），安全回收 DSH sidecar
 *    （不影响 SSH 连接，也不终止已提交的集群作业）。
 */
export async function cancelDshConversationSession(opts: {
  dataRoot: string;
  dshSessionId?: string;
  conversationKey?: string;
  sshSessionId?: string;
  workspace?: string;
  cause?: DshCancelCause;
  forceRestart?: boolean;
}): Promise<CancelDshSessionResult> {
  const mapFile = path.join(opts.dataRoot, 'dsh-sessions.json');
  const sessionMap = readSessionMap(mapFile);
  const targetSessionId = resolveMappedSessionId(sessionMap, {
    dshSessionId: opts.dshSessionId,
    conversationKey: opts.conversationKey || '',
    sshSessionId: opts.sshSessionId,
    workspace: opts.workspace,
  });

  if (targetSessionId) {
    requestDshSessionCancel(targetSessionId, opts.cause ?? 'user');
  }

  const client = getSidecarClient();
  if (!client || !client.isAlive) {
    return { cancelled: true, dshSessionId: targetSessionId, status: 'idle', otherTurnsActive: false };
  }

  if (targetSessionId) {
    // 最多等待 ~3.5s 观察 agent.cancel() 是否已经让会话回到 idle
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const probe = await client.probeSession(targetSessionId, 800);
        if (probe !== 'running') {
          return { cancelled: true, dshSessionId: targetSessionId, status: 'idle', otherTurnsActive: false };
        }
      } catch {
        return { cancelled: true, dshSessionId: targetSessionId, status: 'idle', otherTurnsActive: false };
      }
      if (attempt < 3) {
        await new Promise(resolve => setTimeout(resolve, 150));
      }
    }
  }

  const otherTurnsActive = (typeof getActiveSidecarLeaseCount === 'function' ? getActiveSidecarLeaseCount() : 0) > 0;
  if (!otherTurnsActive || opts.forceRestart === true) {
    if (typeof stopSidecar === 'function') {
      console.warn('[dsh] 会话 %s 取消后仍为 running，安全停止 DSH sidecar 以解除阻塞（不影响集群作业）', targetSessionId || '(unknown)');
      stopSidecar();
    }
    return { cancelled: true, dshSessionId: targetSessionId, status: 'restarted', otherTurnsActive };
  }

  return { cancelled: true, dshSessionId: targetSessionId, status: 'cancelling', otherTurnsActive: true };
}
