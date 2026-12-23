import PlanDocumentCard from './PlanDocumentCard';
import LocalModelsPanel from './LocalModelsPanel';
import { installAndUseLocalModel, localModelInstall } from '../services/localModelInstall';
import StepPlanSettings, { type StepPlanControl } from './StepPlanSettings';
import { PLAN_DOCUMENT_PREFIX, readPlanDocument } from '../../shared/chatPlan';
import React, { useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo } from 'react';
import { isPublicWeb, readPublicPreference, savePublicPreference } from '../services/publicWeb';
import {
  Bot, Settings, Send, Brain, Loader2, ChevronDown, ChevronRight, Save, Check, FolderOpen, Folder, FolderTree,
  AlertCircle, Wifi, WifiOff, RefreshCw, Search, BookOpen, Library, FileText, X, MessageSquarePlus,
  Cpu, GitBranch, Paperclip, ShieldCheck, ArrowDown, ArrowUpRight, FlaskConical, Copy, Square
} from 'lucide-react';
import { v4 as uuidv4 } from 'uuid';
import WorkflowPanel from './WorkflowPanel';
import FlowRunnerDrawer from './FlowRunnerDrawer';
import WorkflowConfigCard from './WorkflowConfigCard';
import WorkflowRunCard from './WorkflowRunCard';
import ExecutionTrace, { type ExecutionTraceItem } from './ExecutionTrace';
import DetectedFilesStrip from './DetectedFilesStrip';
import WebEmbedList from './WebEmbedList';
import { matchWorkflows as matchWorkflowsApi } from '../features/workflows/api';
import type { Workflow } from '@/shared/workflow';
import type { FileEntry, PickPathKind } from '@/shared/fileTransfer';
import { RichContentMessage, extractDshUiSpecs, DshUiSpecCard } from './rich-content';
import { isWindowsAbsolutePath } from './rich-content/ContentFetcher';
import MarkdownMessage, { type ChatFileLinkRequest } from './MarkdownMessage';
import FilePreview from '../features/file-transfer/FilePreview';
import { searchRemote, statRemote } from '../features/file-transfer/api';
import {
  cleanExtractedPath,
  extractWorkingDirectoryInfo,
  parentDirOf,
  resolveLocalPathCandidates,
  resolveRemotePathCandidates,
} from '../lab/workingDirectory';
import { toDisplayError } from '../utils/displayError';
import type { WebPanelRequest } from './WebPanelDrawer';
import { motion, AnimatePresence } from 'motion/react';
import { Socket } from 'socket.io-client';
import { useObservationLogger } from '../hooks/useObservationLogger';
import {
  PROVIDER_LABELS, PROVIDER_MODELS, type AIProfile, type AIProvider, defaultAIProfile, hasTeamDeepSeek,
  isAIProfileConfigured, loadAIProfile, normalizeAIProfile, personalProfileFor, removeStepPlanProfile, saveAIProfile,
} from '../services/aiProfile';
import { PROVIDER_BASE_URLS, STEP_PLAN_MARKER, TEAM_DEEPSEEK_MARKER } from '../../shared/aiProviderConfig';
import { shouldSubmitOnKey } from '../services/chatInputKeys';
import {
  buildOutgoingMessages,
  findLatestAgentPlanCheckpoint,
  isAgentDoneCancelled,
  isCurrentAiRun,
  latestUserMessage,
  prepareMessagesForAiTransport,
  resolveAgentDoneText,
  shouldDisableChatInput,
  shouldRenderSystemMessage,
  upsertAgentPlanCheckpoint,
} from '../services/chatFlow';
import {
  findLatestWorkflowExecutionContext,
  formatWorkflowConfigureDirective,
  formatWorkflowRunDetached,
  parseWorkflowConfigureDirective,
  parseWorkflowExecutionContext,
  stripWorkflowConfigureDirectives,
  stripWorkflowExecutionMarkers,
  stripWorkflowRunDetachedMarkers,
  workflowRunIdentity,
} from '@/shared/workflowExecution';
import { hasFormalWorkflowRunInMessages } from '../features/workflows/runConversation';
import { closeSseReader, InterruptedAgentStream, readAgentEvents } from '../services/sseReaderLifecycle';
import { createStreamTurnBuffer, type ThoughtStep } from '../services/streamThoughtBuffer';
import { prepareAiRequestBody } from '../services/aiRequestBody';
import { useCommandApprovals } from '../services/useCommandApprovals';
import { useUserQuestions } from '../services/useUserQuestions';
import { formatUserQuestionMessage } from '@/shared/userQuestionMessage';
import { usePlanReviews } from '../services/usePlanReviews';
import QuestionForm from './QuestionForm';
import AIQuestionDialog from './AIQuestionDialog';
import PlanReviewCard from './PlanReviewCard';
import AgentPlanPanel from './AgentPlanPanel';
import {
  appendAttachmentRefs,
  baseName,
  joinLocalPath,
  readInlineImageAttachment,
  CLUSTER_ATTACHMENT_DIR,
  type ChatAttachment,
  type InlineImageAttachment,
} from '../services/chatAttachments';
import { enqueueTransfer, mkdirRemote } from '../features/file-transfer/api';
import { resolveTransferProfileId } from '../features/file-transfer/sessionIdentity';
import { makeTemporaryTransferName } from '@/shared/fileTransfer';
import {
  loadAgentSettings,
  saveAgentSettings,
  type AgentEnginePreference,
  type AgentConfirmationPolicy,
  type AgentPathPolicy,
  type AgentPlanningPolicy,
  type AgentPlanReviewPolicy,
  type AgentAnswerPolish,
  type DshReasoningEffort,
} from '../services/agentSettings';
import {
  loadAgentWorkspaces,
  saveAgentWorkspaces,
  clearAgentWorkspace,
  needsAgentWorkspaceHint,
} from '../services/agentWorkspace';

import { NCPGR_SYSTEM_PROMPT_CN } from '@/shared/ncpgrRules';
import { LanguageToggle, useI18n } from '../i18n';
import { reportBasePaths } from '@/shared/reportPaths';
import {
  MAX_AGENT_COMMANDS,
  MAX_AGENT_STEPS,
  MIN_AGENT_COMMANDS,
  MIN_AGENT_STEPS,
} from '@/shared/agentLimits';
import { IS_COMPETITION_EDITION } from '../edition';

//  Types 
interface Message {
  resourceSessionId?: string;
  role: 'system' | 'user' | 'assistant';
  content: string;
  thoughtSteps?: { step: number; content: string }[];
}

interface Skill {
  filename: string;
  content?: string;
  size?: number;
  isSystem?: boolean;
  name?: string;
  description?: string;
  category?: string;
  source?: string;
}

interface AIChatProps {
  isOpen: boolean;
  executeCommand: (cmd: string, waitAndCapture?: boolean) => Promise<string>;
  socket: Socket | null;
  /** 当前标签页的集群会话 ID：AI 请求通过 X-SSH-Session-Id 路由到对应集群 */
  sessionId?: string | null;
  onSkillsChange: () => void;
  messages: Message[];
  onMessagesChange: (msgs: Message[]) => void;
  onNewChat?: () => void;
  onForkFromMessage?: (index: number) => void;
  triggerAI?: { tabId: string; contextId?: string; count: number }; // external trigger: increments → auto-respond to last user msg (agent mode)
  activeConversationId?: string | null; // changes → detach view only; server run continues in background
  /** Stable per-conversation key; unlike sessionId it changes for every new chat. */
  conversationContextId?: string;
  /** Persisted DSH SDK session ID for seamless context resume across conversation switches/reconnects. */
  dshSessionId?: string;
  /** Notify parent when DSH establishes or rotates its session ID so it persists on task/conversation. */
  onDshSessionIdChange?: (sessionId: string) => void;
  /** Notify parent right after an AI turn settles so auto-save isn't missed by background-run race. */
  onTurnCompleted?: () => void;
  loadingConversationId?: string | null; // non-null while a conversation is being loaded
  onSaveToCluster?: () => void | Promise<void>;
  aiClusterControl?: boolean;
  /** 当前会话的历史摘要（来自会话存储），随请求注入供模型参考 */
  conversationSummary?: string;
  /** 打开集群文件树/传输工作区选择集群文件或目录（流程参数选路径、ask_user 选路径），取消时 resolve null */
  onPickRemoteFolder?: (kind?: PickPathKind) => Promise<string | null>;
  /** 直接在文件传输工作区定位到指定集群目录。 */
  onOpenRemoteFolder?: (path: string, sessionId?: string | null) => void;
  /** Codex 风格主工作区布局：对话居中，流程入口由左侧导航承载。 */
  workspaceLayout?: boolean;
  workspaceActionsRef?: React.Ref<{ openSettings: () => void; useSkill: (reference: string) => void }>;
  /** 当前后台计算目标，仅用于工作台标题栏展示。 */
  workspaceTargetLabel?: string;
  workspaceTargetConnected?: boolean;
  onOpenComputeBackend?: () => void;
  /** 主对话标题栏下方的集群任务概览。由 App 提供，避免 AIChat 承担作业领域状态。 */
  jobStatusBar?: React.ReactNode;
  /** 打开右侧网页栏：http(s) 链接或集群远程 HTML（report.html 等） */
  onOpenWebPanel?: (request: WebPanelRequest) => void;
  /** 启动流程运行：交给 App 开该次运行专属的对话执行（避免串对话）；缺省时回退为当前对话内执行 */
  onStartWorkflowRun?: (message: string, options?: { carryPriorSummary?: boolean }) => void;
  /** 提交前确保对话已入存档并返回 id：后台运行（detached）要凭 conversationId 回写结果 */
  onEnsureConversation?: (messages: Message[]) => Promise<string | null>;
  /** 通知外层工作台刷新后台运行态列表（用于侧栏实时运行徽章与跨对话后台完成同步） */
  onRunActivity?: () => void;
  /** 实时通知外层该对话实例是否正处于运行中（用于任务保活池与侧栏即时“进行中”状态同步） */
  onRunningChange?: (running: boolean) => void;
}

//  Provider defaults 
function ResponseActions({ content, onFork, busy }: { content: string; onFork: () => void; busy: boolean }) {
  const [copyStatus, setCopyStatus] = useState('');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopyStatus('已复制');
    } catch {
      setCopyStatus('复制失败，请手动选择文本复制');
    }
  };
  return <div className="lab-response-actions">
    {content && <button type="button" onClick={() => void copy()}><Copy size={13} />复制回复</button>}
    <button type="button" disabled={busy} onClick={onFork} title={busy ? '回复结束后可派生任务' : undefined}>
      <GitBranch size={13} />从此处新建任务
    </button>
    <span role="status">{copyStatus}</span>
  </div>;
}

const PROVIDERS: Record<string, string[]> = {
  ...PROVIDER_MODELS,
  'team-deepseek': PROVIDER_MODELS.deepseek,
  kimi: PROVIDER_MODELS.moonshot,
};

type ProviderChoice = AIProvider | 'team-deepseek';

function providerChoice(profile: AIProfile): ProviderChoice {
  return profile.apiKey === TEAM_DEEPSEEK_MARKER && isAIProfileConfigured(profile) ? 'team-deepseek' : profile.provider;
}

function editableKey(profile: AIProfile): string {
  return profile.apiKey === TEAM_DEEPSEEK_MARKER ? '' : profile.apiKey;
}

//  Text similarity for dedup detection 
function textSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  const wordsA = new Set(a.slice(0, 500).split(/\s+/));
  const wordsB = new Set(b.slice(0, 500).split(/\s+/));
  if (wordsA.size === 0 || wordsB.size === 0) return 0;
  let intersection = 0;
  for (const w of wordsA) { if (wordsB.has(w)) intersection++; }
  return intersection / Math.max(wordsA.size, wordsB.size);
}

//  Extract file paths for result detection 
export function extractOutputFiles(text: string): string[] {
  const patterns = [
    /(?<![\w./~:\\-])(?:\/[\w.-]+)+\.(?:png|jpg|jpeg|gif|svg|bmp|webp|csv|tsv|pdf|html)\b/gi,
    /(?<![\w./:\\-])~(?:\/[\w.-]+)+\.(?:png|jpg|jpeg|gif|svg|bmp|webp|csv|tsv|pdf|html)\b/gi,
  ];
  const paths = new Set<string>();
  for (const p of patterns) {
    const matches = text.match(p) || [];
    matches.forEach(m => paths.add(m));
  }
  return Array.from(paths);
}

export type ConversationTimelineItem =
  | { type: 'message'; message: Message; absoluteIndex: number }
  | { type: 'execution'; items: ExecutionTraceItem[]; key: string };

function isExecutionTraceMessage(message: Message): boolean {
  if (message.role !== 'system') return false;
  return /^\[(?:AI 执行命令|命令输出|命令执行结果|命令输出已隐藏|Agent step|Agent 计划|计划进度|🔧|📄|📋|🎯|🤖|⚙️|技能搜索|搜索技能|技能结果|工具|监控作业|已保存技能|AI command|Command output|Tool call|Tool result)/.test(message.content.trim());
}

export function buildConversationTimeline(messages: Message[], absoluteStart: number): ConversationTimelineItem[] {
  const timeline: ConversationTimelineItem[] = [];
  let executionItems: ExecutionTraceItem[] = [];
  // 同一轮（两条用户消息之间）的执行内容合并为一张"执行过程"大卡，
  // 插到该轮首个执行项的位置，保持"解说→过程→结果"的阅读顺序
  let insertAt = -1;
  const flushExecution = () => {
    if (executionItems.length === 0) return;
    timeline.splice(insertAt < 0 ? timeline.length : insertAt, 0, {
      type: 'execution',
      key: `execution-${executionItems[0].absoluteIndex}`,
      items: executionItems,
    });
    executionItems = [];
    insertAt = -1;
  };
  messages.forEach((message, relativeIndex) => {
    const absoluteIndex = absoluteStart + relativeIndex;
    if (isExecutionTraceMessage(message)) {
      if (executionItems.length === 0) insertAt = timeline.length;
      executionItems.push({ message, absoluteIndex });
      return;
    }
    if (message.role === 'user') flushExecution();
    timeline.push({ type: 'message', message, absoluteIndex });
  });
  flushExecution();
  return timeline;
}

function buildFollowUpSuggestions(content: string, isEnglish: boolean, contextText = ''): string[] {
  const text = content.toLowerCase();
  const context = `${contextText}\n${text}`.toLowerCase();

  // AI 答复本身是半成品（很短、或明显是「我先…/接下来…」的开头句）时，唯一有意义的
  // 下一步是让它把话说完；此时给固定套话就是用户抱怨的「建议不按上下文」。
  const trimmed = content.trim();
  if (trimmed.length < 60 || /(?:我先|让我先|我接下来|接下来|准备|正在|先读取|先查看|先检查)[^。！？]*[。！]?$/.test(trimmed)) {
    return isEnglish ? ['Continue', 'Give me the conclusion directly'] : ['继续说下去', '直接给出结论'];
  }

  // 上下文感知：根据流程/对话当前状态给方向，而不是固定三条
  if (/blocked_env|环境缺失|环境未就绪|缺少环境/.test(context)) {
    return isEnglish
      ? ['Deploy the missing environment first', 'Show the missing items', 'Continue the workflow after deploy']
      : ['一键部署缺失环境', '查看缺失清单', '环境装好后继续流程'];
  }
  if (/死循环|没有新进展|安全上限|已明确暂停|waiting_user|等待用户/.test(context)) {
    return isEnglish
      ? ['Continue the workflow from this step', 'Show the current step details', 'Try a different approach for this step']
      : ['继续执行流程', '查看当前步骤详情', '换个思路处理当前步骤'];
  }
  if (/waiting_jobs|已提交.*作业|job .* submitted|作业完成后/.test(context)) {
    return isEnglish
      ? ['Check the job status', 'Continue when the job finishes']
      : ['查看作业真实状态', '作业完成后继续流程'];
  }
  if (/失败|错误|异常|error|failed|exception|exit/.test(text)) {
    return isEnglish
      ? ['Recommended: diagnose the root cause', 'Show a safe fix', 'Resume the workflow after fixing']
      : ['推荐：定位失败根因', '给出安全修复方案', '修复后继续流程'];
  }
  if (/完成|成功|已生成|done|completed|success/.test(text)) {
    return isEnglish
      ? ['Recommended: verify the result', 'Show the key output files', 'Turn this into a reusable workflow']
      : ['推荐：验证结果是否完整', '查看关键输出文件', '整理成可复用流程'];
  }
  if (/确认|选择|是否|which|choose|confirm/.test(text)) {
    return isEnglish
      ? ['Recommended: continue with your recommendation', 'Compare the options first', 'Let me add more details']
      : ['推荐：按你的建议继续', '先比较各选项差异', '我再补充一些信息'];
  }
  if (/流程|workflow/.test(context) && /running|运行中|执行中/.test(context)) {
    return isEnglish
      ? ['Continue the workflow', 'Show current progress']
      : ['继续执行流程', '查看当前进度'];
  }
  // 没有可识别的上下文时不显示建议，而不是给三条固定套话（用户实测反馈：
  // 固定建议不贴上下文，点了反而误导）。
  return [];
}

//  Message Bubble 
// React.memo：流式期间每个 token 都触发 AIChat 整体重渲染；消息列表不可变追加、msg 引用稳定，
// memo 后历史气泡跳过渲染体内的 thought 正则、extractOutputFiles 与逐行 split 等重计算
const MessageBubble = React.memo(function MessageBubble({ msg, index, sessionId: currentSessionId, workspace, workflowRunDir, remoteBasePaths, onOpenWebPanel, onOpenFileLink, expandDetails = false }: { msg: Message; index: number; sessionId?: string | null; workspace?: string; workflowRunDir?: string | null; remoteBasePaths?: string[]; onOpenWebPanel?: (request: WebPanelRequest) => void; onOpenFileLink?: (request: ChatFileLinkRequest, extraBases?: string[]) => void; expandDetails?: boolean }) {
  const sessionId = msg.resourceSessionId || currentSessionId;
  const { isEnglish, t } = useI18n();
  const [thoughtExpanded, setThoughtExpanded] = useState(false);
  const handleBubbleFileLink = useCallback(
    (request: ChatFileLinkRequest) => onOpenFileLink?.(request, remoteBasePaths),
    [onOpenFileLink, remoteBasePaths],
  );
  useEffect(() => setThoughtExpanded(expandDetails), [expandDetails]);

  // Parse thought steps
  const thoughtRegex = /<thought>([\s\S]*?)<\/thought>/g;
  const thoughts: string[] = [];
  let match;
  while ((match = thoughtRegex.exec(msg.content)) !== null) {
    thoughts.push(match[1].trim());
  }
  for (const step of msg.thoughtSteps || []) {
    if (step.content.trim() && !thoughts.includes(step.content.trim())) thoughts.push(step.content.trim());
  }
  const cleanContent = msg.content.replace(/<thought>[\s\S]*?<\/thought>/g, '').trim();
  const outputFiles = extractOutputFiles(msg.content);
  // validate_dsh_ui 的 UI spec JSON：从正文剥离改渲染为卡片（仅 assistant 答复），
  // 剥离后的文本也喂给路径卡片，避免 spec 内嵌路径被重复渲染
  const dshUi = msg.role === 'assistant' ? extractDshUiSpecs(cleanContent) : { specs: [] as const, strippedText: cleanContent };
  const markdownContent = dshUi.strippedText.trim();
  const isRemoteSession = !!sessionId && sessionId !== 'local-workbench';

  if (msg.role === 'system') {
    // Filter noisy system messages
    // 流程解绑标记（[TRACE_WORKFLOW_RUN_DETACHED]…）是协议行，不展示原始文本
    const text = stripWorkflowRunDetachedMarkers(msg.content || '');
    if (!text || !shouldRenderSystemMessage(text)) {
      return null; // Don't render noisy progress messages
    }
    if (/^\[❌ Error\]/.test(text.trim())) {
      const error = text.replace(/^\[❌ Error\]\s*/, '');
      return (
        <div role="alert" data-user-content="true" className="mx-1 mb-3 max-w-[95%] rounded-lg border border-red-500/30 bg-red-500/5 px-3 py-2 text-sm leading-6 text-red-400 whitespace-pre-wrap break-words">
          {isEnglish ? t(error) : error}
        </div>
      );
    }
    return (
      <div className="flex items-start mb-1.5">
        <div data-user-content="true" className="text-scholar-400 text-xs px-2 py-0.5 max-w-[95%]">
          {isEnglish && /^(?:⚠️ |\[Agent 已停止\])/.test(text) ? t(text) : text}
          {/* system 通知里的图片路径同样内联出图（其余类型保持路径 + 下载） */}
          <DetectedFilesStrip files={outputFiles} role="system" sessionId={sessionId} workspace={workspace} />
        </div>
      </div>
    );
  }

  return (
    <div className={`flex flex-col mb-3 ${msg.role === 'user' ? 'items-end' : 'items-start'}`}>
      <div data-message-bubble={msg.role} className={`p-2.5 rounded-lg max-w-[95%] ${
        msg.role === 'user'
          ? 'bg-accent/10 text-scholar-100 border border-accent/20'
          : 'bg-scholar-800 text-scholar-100 border border-scholar-700/60'
      }`}>
        {/* Thought chain visualization */}
        {thoughts.length > 0 && (
          <div className="mb-2.5 rounded-lg border border-scholar-700/70 bg-scholar-950/35 px-2.5 py-2">
            <button
              type="button"
              onClick={() => setThoughtExpanded(!thoughtExpanded)}
              className="flex w-full items-center gap-1.5 text-left text-[11px] text-scholar-300 hover:text-scholar-100"
            >
              {thoughtExpanded ? <ChevronDown className="w-3.5 h-3.5 shrink-0 text-accent" /> : <ChevronRight className="w-3.5 h-3.5 shrink-0 text-scholar-400" />}
              <Brain className="w-3.5 h-3.5 shrink-0 text-accent/80" />
              <span className="font-medium">{isEnglish ? 'Reasoning details' : '思考过程'}</span>
              <span className="text-scholar-400">{isEnglish ? `· ${thoughts.length} ${thoughts.length === 1 ? 'step' : 'steps'}` : `· 共 ${thoughts.length} 步`}</span>
            </button>
            <AnimatePresence>
              {thoughtExpanded && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  className="overflow-hidden"
                >
                  <div className="mt-2 max-h-72 overflow-y-auto space-y-2 pr-1">
                    {thoughts.map((t, i) => (
                      <div key={i} className="bg-scholar-900/65 border border-scholar-700/60 rounded-md p-2 text-[11px] leading-relaxed text-scholar-300">
                        <div className="text-[10px] text-accent/85 mb-1 font-medium">
                          {isEnglish ? `Step ${i + 1}` : `第 ${i + 1} 步`}
                        </div>
                        <div data-user-content="true" className="whitespace-pre-wrap break-words">{t}</div>
                      </div>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        {/* Clean content */}
        {markdownContent && <div data-user-content="true"><MarkdownMessage content={markdownContent} onOpenWebPanel={onOpenWebPanel} onOpenFileLink={onOpenFileLink ? handleBubbleFileLink : undefined} sessionId={sessionId} workspace={workspace} /></div>}

        {/* validate_dsh_ui 的 UI spec 卡片 */}
        {dshUi.specs.length > 0 && (
          <div data-user-content="true">
            {dshUi.specs.map((spec, i) => (
              <DshUiSpecCard key={i} spec={spec} sessionId={isRemoteSession ? sessionId : undefined} local={!isRemoteSession} workspace={workspace} />
            ))}
          </div>
        )}

            {/* RichContent cards: auto-detect and display file outputs */}
            {msg.role === 'assistant' && (
              <div data-user-content="true">
                <RichContentMessage className="mt-2" sessionId={sessionId} workspace={workspace} pathBase={workflowRunDir} remoteBasePaths={remoteBasePaths} onOpenWebPanel={onOpenWebPanel}>
                  {dshUi.strippedText}
                </RichContentMessage>
              </div>
            )}

            {/* 网页内嵌预览：答复中的 http(s) 链接出可折叠预览卡（默认收起，不自动加载外网） */}
            {msg.role === 'assistant' && (
              <WebEmbedList text={dshUi.strippedText} onOpenWebPanel={onOpenWebPanel} />
            )}

        {/* Detected files：图片路径内联出图，其余路径支持软件内预览 + 下载 */}
        <DetectedFilesStrip files={outputFiles} role={msg.role} sessionId={sessionId} workspace={workspace} onOpenFileLink={onOpenFileLink ? handleBubbleFileLink : undefined} />
      </div>
    </div>
  );
});

type KimiLoginState =
  | { status: 'starting' | 'authorized' }
  | { status: 'pending'; userCode: string; verificationUri: string }
  | { status: 'error'; error: string };

//  AI 配置表单字段（设置面板与首次配置共用，消除重复）
function AIProfileFields({
  datalistId, aiProvider, aiApiKey, aiModel, aiBaseUrl,
  onProviderChange, onApiKeyChange, onModelChange, onBaseUrlChange,
  kimiOAuth, onStartKimiOAuth, onLogoutKimiOAuth,
  apiKeyRequired = false, desktopPanel, disabled,
}: {
  desktopPanel?: React.ReactNode;
  disabled?: boolean;
  datalistId: string;
  aiProvider: ProviderChoice;
  aiApiKey: string;
  aiModel: string;
  aiBaseUrl: string;
  onProviderChange: (p: ProviderChoice) => void;
  onApiKeyChange: (v: string) => void;
  onModelChange: (v: string) => void;
  onBaseUrlChange: (v: string) => void;
  kimiOAuth?: KimiLoginState | null;
  onStartKimiOAuth?: () => void;
  onLogoutKimiOAuth?: () => void;
  apiKeyRequired?: boolean;
}) {
  const { isEnglish } = useI18n();
  const fieldClass = "w-full bg-scholar-950 border border-scholar-600 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent/50 focus:border-accent";
  return (
    <>
      <div>
        <label htmlFor={datalistId + '-provider'} className="block text-xs text-scholar-300 mb-1">AI 服务商</label>
        <select
          id={datalistId + '-provider'}
          disabled={disabled}
          value={aiProvider}
          onChange={e => onProviderChange(e.target.value as ProviderChoice)}
          className={fieldClass}
        >
          {hasTeamDeepSeek() ? <>
            <option value="team-deepseek">{isEnglish ? 'DeepSeek · Team default' : 'DeepSeek · 团队默认'}</option>
            <option value="deepseek">{isEnglish ? 'DeepSeek · Personal API key' : 'DeepSeek · 个人 API Key'}</option>
          </> : <option value="deepseek">DeepSeek</option>}
          {!!window.traceDesktop && !isPublicWeb() && !IS_COMPETITION_EDITION && <>
            <option value="step-plan">{PROVIDER_LABELS['step-plan']}</option>
            {window.traceDesktop.localModels && <option value="ollama">{PROVIDER_LABELS.ollama}</option>}
          </>}
          <option value="openai">ChatGPT (OpenAI)</option>
          <option value="gemini">Gemini (Google)</option>
          <option value="grok">Grok (xAI)</option>
          <option value="moonshot">{PROVIDER_LABELS.moonshot}</option>
          {!isPublicWeb() && <option value="kimi-oauth">{PROVIDER_LABELS['kimi-oauth']}</option>}
          <option value="custom-openai">Custom OpenAI-compatible</option>
        </select>
      </div>
      {aiProvider === 'team-deepseek' ? (
        <div className="space-y-3" data-i18n-skip="true">
          <p className="text-xs leading-relaxed text-scholar-300">
            {isEnglish
              ? 'No API key is needed. Requests use the team account at DeepSeek’s official endpoint. Choose Personal API key to use your own account or endpoint.'
              : '团队默认使用 DeepSeek 官方接口，无需填写 API Key。如需使用自己的账号或自定义地址，请选择“DeepSeek · 个人 API Key”。'}
          </p>
          <div>
            <label htmlFor={datalistId + '-model'} className="block text-xs text-scholar-300 mb-1">{isEnglish ? 'Model' : '模型'}</label>
            <select id={datalistId + '-model'} disabled={disabled} className={fieldClass}
              value={aiModel} onChange={e => onModelChange(e.target.value)}>
              {PROVIDER_MODELS.deepseek.map(model => <option key={model} value={model}>{model}</option>)}
            </select>
          </div>
        </div>
      ) : aiProvider === 'step-plan' || aiProvider === 'ollama' ? desktopPanel : <>
      {aiProvider === 'kimi-oauth' ? (
        <div className="rounded-lg border border-accent/25 bg-accent/5 p-3 space-y-2">
          {kimiOAuth?.status === 'authorized' ? (
            <>
              <p className="text-xs text-scholar-200">已登录 Kimi 账号（OAuth 凭据由服务端保存并自动刷新）</p>
              <button type="button" onClick={onLogoutKimiOAuth} className="px-3 py-1.5 text-xs bg-scholar-900 text-scholar-200 border border-scholar-600 rounded-lg hover:bg-scholar-800">退出 Kimi 账号</button>
            </>
          ) : (
            <>
              <button type="button" onClick={onStartKimiOAuth}
                disabled={kimiOAuth?.status === 'starting' || kimiOAuth?.status === 'pending'} className="px-3 py-1.5 text-xs bg-accent/15 text-accent border border-accent/30 rounded-lg hover:bg-accent/25 font-medium">
                {kimiOAuth?.status === 'starting' ? '正在获取授权链接…' : '登录 Kimi 账号（浏览器授权）'}
              </button>
              <p className="text-[10px] text-scholar-500">无需手填 API key：点击后打开浏览器登录 Kimi 账号并输入授权码。</p>
            </>
          )}
          {kimiOAuth?.status === 'pending' && (
            <div className="text-xs text-scholar-200 space-y-1">
              <p>请在浏览器中打开授权链接，输入授权码：</p>
              <p className="font-mono text-lg text-accent select-all">{kimiOAuth.userCode}</p>
              <a href={kimiOAuth.verificationUri} target="_blank" rel="noreferrer" className="text-accent underline">打开 Kimi 授权页</a>
              <p className="text-[10px] text-scholar-500">授权完成后这里会自动登录…</p>
            </div>
          )}
          {kimiOAuth?.status === 'error' && <p className="text-xs text-red-400">{kimiOAuth.error || '授权失败，请重试'}</p>}
        </div>
      ) : (
      <div>
        <label htmlFor={datalistId + '-key'} className="block text-xs text-scholar-300 mb-1">API Key</label>
        <input
          id={datalistId + '-key'} type="password" autoComplete="off" required={apiKeyRequired} value={aiApiKey}
          onChange={e => onApiKeyChange(e.target.value.trim() === TEAM_DEEPSEEK_MARKER ? '' : e.target.value)}
          className={fieldClass}
        />
      </div>
      )}
      <div>
        <label htmlFor={datalistId + '-model'} className="block text-xs text-scholar-300 mb-1">模型</label>
        <input
          id={datalistId + '-model'}
          list={datalistId}
          value={aiModel}
          onChange={e => onModelChange(e.target.value)}
          className={fieldClass}
        />
        <datalist id={datalistId}>
          {(PROVIDERS[aiProvider] || []).map(m => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </div>
      {aiProvider !== 'gemini' && aiProvider !== 'kimi-oauth' && (
        <div>
          <label htmlFor={datalistId + '-url'} className="block text-xs text-scholar-300 mb-1">
            {aiProvider !== 'custom-openai' ? 'API 地址（选填）' : 'API 地址'}
          </label>
          <input
            id={datalistId + '-url'}
            value={aiBaseUrl}
            onChange={e => onBaseUrlChange(e.target.value)}
            placeholder={PROVIDER_BASE_URLS[aiProvider] || 'https://api.example.com/v1'}
            className={fieldClass}
          />
        </div>
      )}
      </>}
    </>
  );
}

function AgentSettingsFields({
  engine,
  onEngineChange,
  planningPolicy,
  confirmationPolicy,
  pathPolicy,
  maxCommands,
  maxSteps,
  planReview,
  answerPolish,
  dshReasoningEffort,
  dshTodoReminder,
  dshVersion,
  onPlanningPolicyChange,
  onConfirmationPolicyChange,
  onPathPolicyChange,
  onMaxCommandsChange,
  onMaxStepsChange,
  onPlanReviewChange,
  onAnswerPolishChange,
  onDshReasoningEffortChange,
  onDshTodoReminderChange,
}: {
  engine: AgentEnginePreference;
  onEngineChange: (value: AgentEnginePreference) => void;
  planningPolicy: AgentPlanningPolicy;
  confirmationPolicy: AgentConfirmationPolicy;
  pathPolicy: AgentPathPolicy;
  maxCommands: number;
  maxSteps: number;
  planReview: AgentPlanReviewPolicy;
  answerPolish: AgentAnswerPolish;
  dshReasoningEffort: DshReasoningEffort;
  dshTodoReminder: boolean;
  dshVersion?: string | null;
  onPlanningPolicyChange: (value: AgentPlanningPolicy) => void;
  onConfirmationPolicyChange: (value: AgentConfirmationPolicy) => void;
  onPathPolicyChange: (value: AgentPathPolicy) => void;
  onMaxCommandsChange: (value: number) => void;
  onMaxStepsChange: (value: number) => void;
  onPlanReviewChange: (value: AgentPlanReviewPolicy) => void;
  onAnswerPolishChange: (value: AgentAnswerPolish) => void;
  onDshReasoningEffortChange: (value: DshReasoningEffort) => void;
  onDshTodoReminderChange: (value: boolean) => void;
}) {
  const { t } = useI18n();
  const fieldClass = 'w-full bg-scholar-950 border border-scholar-600 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent/50 focus:border-accent';
  return (
    <div className="space-y-3 border-t border-scholar-700 pt-3">
      <div className="text-xs font-medium text-scholar-200">Agent 执行策略</div>
      <div>
        <label className="block text-xs text-scholar-300 mb-1">智能体引擎</label>
        {IS_COMPETITION_EDITION || isPublicWeb() ? (
          <div className={`${fieldClass} text-scholar-300`}>{isPublicWeb() ? '原生智能体（集群执行）' : '原生智能体（竞赛版固定）'}</div>
        ) : (
          <select value={engine} onChange={e => onEngineChange(e.target.value as AgentEnginePreference)} className={fieldClass}>
            <option value="auto">智能选择（推荐）</option>
            <option value="native">TRACE 原生智能体</option>
            <option value="dsh">DSH 智能体</option>
            <option value="langgraph">LangGraph 智能体（规划执行）</option>
          </select>
        )}
        <p className="mt-1 text-[10px] text-scholar-500">
          {isPublicWeb() ? '网页端只在当前用户连接的集群上执行命令，不提供部署服务器本地工具。' : IS_COMPETITION_EDITION
            ? '竞赛版仅移除 DSH，固定使用 TRACE 原生智能体；流程功能完整保留。'
            : '智能选择默认使用 TRACE 原生智能体（全模型/本地+集群通用）；DSH 需 DeepSeek + 已连接集群；LangGraph 需已连接集群（支持 OpenAI 兼容模型）。正式流程自动使用原生引擎以保留断点与作业监控。'}
        </p>
      </div>
      {!IS_COMPETITION_EDITION && !isPublicWeb() && engine === 'dsh' && (
        <div className="rounded-lg border border-accent/25 bg-accent/5 p-3 space-y-2.5" data-testid="dsh-030-settings">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-scholar-100">DSH 引擎专属选项</span>
            {dshVersion && (
              <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-medium text-accent">
                DSH v{dshVersion}
              </span>
            )}
          </div>
          <p className="text-[10px] text-scholar-400 leading-4">
            已集成 DeepSeek Harness 0.3.0 能力：原生 /compact 上下文压缩、/goal 多轮目标自主推进、图片附件直传视觉分析、/office（Word/PPT/Excel/PDF）文档工具、apply_patch 精准改稿与子智能体并行。
          </p>
          <div>
            <label className="block text-xs text-scholar-300 mb-1">推理深度（Reasoning Effort）</label>
            <select
              value={dshReasoningEffort}
              onChange={e => onDshReasoningEffortChange(e.target.value as DshReasoningEffort)}
              className={fieldClass}
            >
              <option value="high">高（推荐，平衡深度与速度）</option>
              <option value="max">极致（复杂科研排错与推理）</option>
              <option value="low">低（轻量查询更快响应）</option>
              <option value="off">关闭深度思考</option>
            </select>
          </div>
          <label className="flex items-start gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={dshTodoReminder}
              onChange={e => onDshTodoReminderChange(e.target.checked)}
              className="mt-0.5 rounded border-scholar-600 accent-accent"
            />
            <span className="text-xs text-scholar-300 leading-4">
              开启待办清单进度提醒（DSH 0.3.0）
              <span className="block text-[10px] text-scholar-500">任务清单仍有未完成项且多步未更新时，自动提醒智能体核对并同步进度。</span>
            </span>
          </label>
        </div>
      )}
      <div>
        <label className="block text-xs text-scholar-300 mb-1">规划方式</label>
        <select value={planningPolicy} onChange={e => onPlanningPolicyChange(e.target.value as AgentPlanningPolicy)} className={fieldClass}>
          <option value="auto">智能判断（推荐）</option>
          <option value="always">所有任务先规划</option>
        </select>
      </div>
      <div>
        <label className="block text-xs text-scholar-300 mb-1">计划审批</label>
        <select value={planReview} onChange={e => onPlanReviewChange(e.target.value as AgentPlanReviewPolicy)} className={fieldClass}>
          <option value="auto">较大或含写操作的计划（推荐）</option>
          <option value="always">所有计划都先审批</option>
        </select>
        <p className="mt-1 text-[10px] text-scholar-500">Agent 制定的执行计划先给你过目：可原样批准、修改步骤后批准或取消；批准后才动手。仅普通对话生效，正式流程按其自身步骤执行。</p>
      </div>
      <div>
        <label className="block text-xs text-scholar-300 mb-1">回答汇总排版</label>
        <select value={answerPolish} onChange={e => onAnswerPolishChange(e.target.value as AgentAnswerPolish)} className={fieldClass}>
          <option value="auto">自动汇总排版（推荐）</option>
          <option value="off">原文直出</option>
        </select>
        <p className="mt-1 text-[10px] text-scholar-500">长回答或带明显自言自语痕迹时，先过一层汇总改写再展示（结论先行、去独白，真实数据一字不改）；失败时自动回退原文。</p>
      </div>
      <details className="group">
        <summary className="cursor-pointer select-none text-xs text-scholar-400 hover:text-scholar-200 list-none">高级设置（路径权限、命令确认与执行额度，默认折叠）</summary>
        <div className="mt-3 space-y-3">
      <div>
        <label className="block text-xs text-scholar-300 mb-1">路径权限</label>
        <select value={pathPolicy} onChange={e => onPathPolicyChange(e.target.value as AgentPathPolicy)} className={fieldClass}>
          <option value="full_access">全部路径 / 多路径（高风险）</option>
          <option value="scoped">仅流程与明确指定路径（推荐）</option>
        </select>
        <p className="mt-1 text-[10px] text-scholar-500">全部路径模式允许 AI 在同一任务中切换、复制和处理 SSH 账号可访问的多个目录。</p>
      </div>
      <div>
        <label className="block text-xs text-scholar-300 mb-1">执行前确认</label>
        <select value={confirmationPolicy} onChange={e => onConfirmationPolicyChange(e.target.value as AgentConfirmationPolicy)} className={fieldClass}>
          <option value="dangerous">仅高风险操作（推荐）</option>
          <option value="never">自动执行（终止作业仍需确认）</option>
          <option value="state_changes">写入、联网、提交作业都确认</option>
          <option value="every_command">每条命令都确认</option>
        </select>
      </div>
      <div>
        <label className="block text-xs text-scholar-300 mb-1">{t(`单次最多命令数（${MIN_AGENT_COMMANDS}–${MAX_AGENT_COMMANDS}）`)}</label>
        <input type="number" min={MIN_AGENT_COMMANDS} max={MAX_AGENT_COMMANDS} value={maxCommands} onChange={e => onMaxCommandsChange(Number(e.target.value))} className={fieldClass} />
      </div>
      <div>
        <label className="block text-xs text-scholar-300 mb-1">{t(`单次最多 Agent 步骤（${MIN_AGENT_STEPS}–${MAX_AGENT_STEPS}）`)}</label>
        <input type="number" min={MIN_AGENT_STEPS} max={MAX_AGENT_STEPS} value={maxSteps} onChange={e => onMaxStepsChange(Number(e.target.value))} className={fieldClass} />
        <p className="mt-1 text-[10px] text-scholar-500">达到上限时会暂停当前任务，不会删除对话；已保存流程会自动使用 200 步执行档，通常可一轮跑完整个流程。</p>
      </div>
        </div>
      </details>
    </div>
  );
}

// 
// AIChat Component
// 
export default function AIChat({ isOpen, executeCommand, socket, sessionId, onSkillsChange, messages, onMessagesChange, onNewChat, onForkFromMessage, triggerAI, activeConversationId, conversationContextId, dshSessionId, onDshSessionIdChange, onTurnCompleted, loadingConversationId, onSaveToCluster, aiClusterControl, conversationSummary, onPickRemoteFolder, onOpenRemoteFolder, workspaceLayout = false, workspaceActionsRef, workspaceTargetLabel, workspaceTargetConnected = false, onOpenComputeBackend, jobStatusBar, onOpenWebPanel, onStartWorkflowRun, onEnsureConversation, onRunActivity, onRunningChange }: AIChatProps) {
  const { locale, isEnglish, t } = useI18n();
  // AI Config
  // 惰性初始化：localStorage 同步读取 + JSON.parse 仅在挂载时执行一次；
  // 此前每次渲染（含流式每个 token）都重复解析，且 isOpen=false 提前返回在 hooks 之后，所有标签页实例都承担这份开销
  const [initialProfile] = useState(() => loadAIProfile(sessionId));
  const [aiProvider, setAiProvider] = useState(() => providerChoice(initialProfile));
  const [aiApiKey, setAiApiKey] = useState(() => editableKey(initialProfile));
  const [aiModel, setAiModel] = useState(initialProfile.model);
  const [aiBaseUrl, setAiBaseUrl] = useState(initialProfile.baseUrl || '');
  const [savedAiProfile, setSavedAiProfile] = useState(initialProfile);
  const modelInstall = React.useSyncExternalStore(localModelInstall.subscribe, localModelInstall.get);
  const providerDrafts = useRef(new Map<ProviderChoice, { model: string; apiKey: string; baseUrl: string }>());
  const [aiSettingsError, setAiSettingsError] = useState('');
  const [savingAiSettings, setSavingAiSettings] = useState(false);
  const stepPlanRef = useRef<StepPlanControl>(null);
  const resetProfileFields = useCallback((profile: AIProfile) => {
    if (hasTeamDeepSeek()) providerDrafts.current.clear();
    setAiProvider(providerChoice(profile));
    setAiModel(profile.model);
    setAiApiKey(editableKey(profile));
    setAiBaseUrl(profile.baseUrl || '');
  }, []);
  const changeAiProvider = (provider: ProviderChoice) => {
    providerDrafts.current.set(aiProvider, { model: aiModel, apiKey: aiApiKey, baseUrl: aiBaseUrl });
    const draft = providerDrafts.current.get(provider) ?? (provider === 'team-deepseek' ? undefined : personalProfileFor(provider));
    setAiProvider(provider);
    setAiModel(draft?.model ?? (PROVIDERS[provider][0] || ''));
    setAiApiKey(draft?.apiKey ?? '');
    setAiBaseUrl(draft?.baseUrl ?? '');
    setAiSettingsError('');
  };
  const [initialAgentSettings] = useState(() => loadAgentSettings());
  const [kimiOAuth, setKimiOAuth] = useState<KimiLoginState | null>(null);
  const kimiRequest = useRef<AbortController | null>(null);
  const kimiTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const beginKimiRequest = useCallback(() => {
    kimiRequest.current?.abort();
    clearTimeout(kimiTimer.current);
    const request = new AbortController();
    kimiRequest.current = request;
    return request.signal;
  }, []);
  useEffect(() => {
    if (aiProvider !== 'kimi-oauth' || isPublicWeb()) return;
    const signal = beginKimiRequest();
    setKimiOAuth(null);
    void fetch('/api/ai/kimi-oauth/status', { signal }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '无法读取 Kimi 登录状态');
      if (!signal.aborted && data.status === 'authorized') setKimiOAuth({ status: 'authorized' });
    }).catch(() => {
      if (!signal.aborted) setKimiOAuth({ status: 'error', error: '无法读取 Kimi 登录状态，请重试登录。' });
    });
    return () => {
      kimiRequest.current?.abort();
      clearTimeout(kimiTimer.current);
    };
  }, [aiProvider, beginKimiRequest]);

  const startKimiOAuth = useCallback(async () => {
    const signal = beginKimiRequest();
    setKimiOAuth({ status: 'starting' });
    try {
      const response = await fetch('/api/ai/kimi-oauth/start', { method: 'POST', signal });
      const auth = await response.json();
      if (signal.aborted) return;
      if (!response.ok || !auth.success) throw new Error(auth.error || '发起登录失败');
      setKimiOAuth({ status: 'pending', userCode: auth.userCode, verificationUri: auth.verificationUri });
      window.open(auth.verificationUri, '_blank');
      let interval = Math.max(1, Number(auth.intervalSeconds) || 5);
      const expiresAt = Date.now() + (Number(auth.expiresInSeconds) || 600) * 1000;
      const poll = async () => {
        if (signal.aborted) return;
        if (Date.now() >= expiresAt) {
          setKimiOAuth({ status: 'error', error: '授权已过期，请重新发起登录。' });
          return;
        }
        try {
          const response = await fetch('/api/ai/kimi-oauth/status?deviceCode=' + encodeURIComponent(auth.deviceCode), { signal });
          const data = await response.json();
          if (signal.aborted) return;
          if (data.status === 'authorized') {
            setKimiOAuth({ status: 'authorized' });
            return;
          }
          if (!response.ok || data.status !== 'pending') {
            setKimiOAuth({ status: 'error', error: data.error || '授权失败，请重新登录。' });
            return;
          }
          if (data.retryAfterSeconds) interval += Number(data.retryAfterSeconds);
        } catch {
          if (signal.aborted) return;
        }
        kimiTimer.current = setTimeout(poll, interval * 1000);
      };
      kimiTimer.current = setTimeout(poll, interval * 1000);
    } catch (err) {
      if (!signal.aborted) setKimiOAuth({ status: 'error', error: err instanceof Error ? err.message : '发起登录失败' });
    }
  }, [beginKimiRequest]);

  const logoutKimiOAuth = useCallback(async () => {
    const signal = beginKimiRequest();
    try {
      const response = await fetch('/api/ai/kimi-oauth/logout', { method: 'POST', signal });
      if (!response.ok) throw new Error('退出失败');
      if (!signal.aborted) setKimiOAuth(null);
    } catch {
      if (!signal.aborted) setKimiOAuth({ status: 'error', error: '无法退出 Kimi 账号，请重试。' });
    }
  }, [beginKimiRequest]);
  const [agentEngine, setAgentEngine] = useState<AgentEnginePreference>(
    IS_COMPETITION_EDITION || isPublicWeb() ? 'native' : initialAgentSettings.engine,
  );
  const [agentPlanningPolicy, setAgentPlanningPolicy] = useState<AgentPlanningPolicy>(initialAgentSettings.planningPolicy);
  const [agentConfirmationPolicy, setAgentConfirmationPolicy] = useState<AgentConfirmationPolicy>(initialAgentSettings.confirmationPolicy);
  const [agentPathPolicy, setAgentPathPolicy] = useState<AgentPathPolicy>(initialAgentSettings.pathPolicy);
  const [agentMaxCommands, setAgentMaxCommands] = useState(initialAgentSettings.maxCommands);
  const [agentMaxSteps, setAgentMaxSteps] = useState(initialAgentSettings.maxSteps);
  const [agentPlanReview, setAgentPlanReview] = useState<AgentPlanReviewPolicy>(initialAgentSettings.planReview);
  const [agentAnswerPolish, setAgentAnswerPolish] = useState<AgentAnswerPolish>(initialAgentSettings.answerPolish);
  const [dshReasoningEffort, setDshReasoningEffort] = useState<DshReasoningEffort>(initialAgentSettings.dshReasoningEffort);
  const [dshTodoReminder, setDshTodoReminder] = useState<boolean>(initialAgentSettings.dshTodoReminder);
  const [dshRuntimeVersion, setDshRuntimeVersion] = useState<string | null>(null);
  const [isAiSetup, setIsAiSetup] = useState(isAIProfileConfigured(initialProfile));
  const [showSettings, setShowSettings] = useState(false);

  useEffect(() => {
    if (IS_COMPETITION_EDITION || isPublicWeb()) return;
    let cancelled = false;
    fetch('/api/dsh/info')
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (!cancelled && data?.available && typeof data.version === 'string') {
          setDshRuntimeVersion(data.version);
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const syncAgentSettingsFromStore = useCallback((settings = loadAgentSettings()) => {
    setAgentEngine(IS_COMPETITION_EDITION || isPublicWeb() ? 'native' : settings.engine);
    setAgentPlanningPolicy(settings.planningPolicy);
    setAgentConfirmationPolicy(settings.confirmationPolicy);
    setAgentPathPolicy(settings.pathPolicy);
    setAgentMaxCommands(settings.maxCommands);
    setAgentMaxSteps(settings.maxSteps);
    setAgentPlanReview(settings.planReview);
    setAgentAnswerPolish(settings.answerPolish);
    setDshReasoningEffort(settings.dshReasoningEffort);
    setDshTodoReminder(settings.dshTodoReminder);
  }, []);

  const handleQuickEngineChange = useCallback((nextEngine: AgentEnginePreference) => {
    const safeEngine: AgentEnginePreference = IS_COMPETITION_EDITION || isPublicWeb() ? 'native' : nextEngine;
    const savedSettings = saveAgentSettings({
      ...loadAgentSettings(),
      engine: safeEngine,
    });
    setAgentEngine(savedSettings.engine);
  }, []);

  const handleQuickDshEffortChange = useCallback((nextEffort: DshReasoningEffort) => {
    const savedSettings = saveAgentSettings({
      ...loadAgentSettings(),
      dshReasoningEffort: nextEffort,
    });
    setDshReasoningEffort(savedSettings.dshReasoningEffort);
  }, []);

  const closeSettingsDrawer = useCallback(() => {
    resetProfileFields(loadAIProfile(sessionId));
    syncAgentSettingsFromStore();
    setAiSettingsError('');
    setShowSettings(false);
  }, [sessionId, resetProfileFields, syncAgentSettingsFromStore]);

  useEffect(() => {
    const onSettingsChange = (event: Event) => {
      const detail = (event as CustomEvent<ReturnType<typeof loadAgentSettings>>).detail;
      syncAgentSettingsFromStore(detail || loadAgentSettings());
    };
    const onProfileChange = () => {
      const p = loadAIProfile(sessionId);
      setSavedAiProfile(p);
      setIsAiSetup(isAIProfileConfigured(p));
      const activated = aiProvider === 'ollama' && p.provider === 'ollama' && localModelInstall.get()?.phase === 'installing';
      if (!showSettings || activated) {
        resetProfileFields(p);
        if (activated) {
          setShowSettings(false);
          setAiSettingsError('');
        }
      }
    };
    window.addEventListener('trace_lab-agent-settings-change', onSettingsChange);
    window.addEventListener('trace_lab-ai-profile-change', onProfileChange);
    return () => {
      window.removeEventListener('trace_lab-agent-settings-change', onSettingsChange);
      window.removeEventListener('trace_lab-ai-profile-change', onProfileChange);
    };
  }, [sessionId, showSettings, resetProfileFields, syncAgentSettingsFromStore, aiProvider]);

  const [inputValue, setInputValue] = useState('');

  // Ref to track latest messages for use in async closures
  const messagesRef = useRef(messages);
  messagesRef.current = messages; // Immediate sync (not useEffect - too slow for rapid updates)

  const addMessage = useCallback((msg: Message) => {
    messagesRef.current = [...messagesRef.current, msg];
    onMessagesChange(messagesRef.current);
  }, [onMessagesChange]);

  const addMessages = useCallback((msgs: Message[]) => {
    messagesRef.current = [...messagesRef.current, ...msgs];
    onMessagesChange(messagesRef.current);
  }, [onMessagesChange]);
  const [isAiLoading, setIsAiLoading] = useState(false);
  const onRunningChangeRef = useRef(onRunningChange);
  onRunningChangeRef.current = onRunningChange;
  useEffect(() => {
    onRunningChangeRef.current?.(isAiLoading);
  }, [isAiLoading]);
  useEffect(() => () => {
    onRunningChangeRef.current?.(false);
  }, []);
  const [errorMessage, setErrorMessage] = useState('');
  // Agent 本地工作区：dsh 引擎本地工具的落点目录（随 agent 请求体发给服务端）
  const [agentWorkspaces, setAgentWorkspaces] = useState<string[]>(() => loadAgentWorkspaces());
  const agentWorkspace = agentWorkspaces[0] || '';
  const [workspaceError, setWorkspaceError] = useState('');

  const handlePickAgentWorkspace = useCallback(async () => {
    const desktop = window.traceDesktop;
    if (!desktop?.dialog || !desktop.localFiles) return;
    try {
      const picked = await desktop.dialog.pickDirectory();
      if (!picked) return; // 用户取消
      const stat = await desktop.localFiles.stat(picked);
      if (stat.kind !== 'directory') throw new Error('not a directory');
      setWorkspaceError('');
      setAgentWorkspaces(saveAgentWorkspaces([...agentWorkspaces, picked]));
    } catch {
      setWorkspaceError(t('所选路径不是有效文件夹'));
    }
  }, [agentWorkspaces, t]);

  const handleClearAgentWorkspace = useCallback(() => {
    clearAgentWorkspace();
    setAgentWorkspaces([]);
    setWorkspaceError('');
  }, []);

  const handleRemoveAgentWorkspace = useCallback((workspace: string) => {
    const next = agentWorkspaces.filter(item => item !== workspace);
    if (next.length > 0) setAgentWorkspaces(saveAgentWorkspaces(next));
    else {
      clearAgentWorkspace();
      setAgentWorkspaces([]);
    }
  }, [agentWorkspaces]);

  // 纯 Web 开发环境没有桌面目录选择器，也无法校验路径，blur 时原样保存
  const handleWorkspaceInputBlur = useCallback((value: string) => {
    const trimmed = value.trim();
    if (trimmed) {
      const added = trimmed.split(/[;\n]+/).map(item => item.trim()).filter(Boolean);
      setAgentWorkspaces(saveAgentWorkspaces([...agentWorkspaces, ...added]));
    } else {
      setAgentWorkspaces(agentWorkspaces);
    }
    setWorkspaceError('');
  }, [agentWorkspaces]);

  //  对话附件：仅保存路径引用，发送时把路径追加进消息文本 
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [attachmentError, setAttachmentError] = useState('');
  const [attachmentBusy, setAttachmentBusy] = useState(false);
  const isClusterChat = !!sessionId && sessionId !== 'local-workbench';

  const handleAttachClick = useCallback(() => {
    setAttachmentError('');
    if (isPublicWeb() && isClusterChat) { attachmentInputRef.current?.click(); return; }
    if (!window.traceDesktop?.getPathForFile || !window.traceDesktop.localFiles) {
      setAttachmentError(t('附件功能需要桌面端支持，浏览器模式无法获取文件路径'));
      return;
    }
    if (!isClusterChat && !agentWorkspace.trim()) {
      setAttachmentError(t('请先选择工作文件夹，再添加附件'));
      return;
    }
    attachmentInputRef.current?.click();
  }, [t, isClusterChat, agentWorkspace]);

  const handleAttachmentFiles = useCallback(async (files: FileList | null) => {
    const desktop = window.traceDesktop;
    if (!files || files.length === 0 || (!isPublicWeb() && (!desktop?.getPathForFile || !desktop.localFiles))) return;
    setAttachmentBusy(true);
    setAttachmentError('');
    try {
      for (const file of Array.from(files)) {
        if (isPublicWeb() && sessionId) {
          const state = await fetch('/api/public/session', { headers: { 'X-SSH-Session-Id': sessionId } }).then(response => response.json());
          const home = state.home;
          if (!home?.startsWith('/')) throw new Error('无法确定当前集群的用户目录');
          const directory = `${home.replace(/\/$/, '')}/${CLUSTER_ATTACHMENT_DIR}`;
          const directoryExists = await fetch(`/api/remote/stat?path=${encodeURIComponent(directory)}`, { headers: { 'X-SSH-Session-Id': sessionId } });
          if (!directoryExists.ok) await mkdirRemote(sessionId, directory);
          const remotePath = `${directory}/${uuidv4()}-${file.name}`;
          const response = await fetch(`/api/public/upload?path=${encodeURIComponent(remotePath)}`, {
            method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-SSH-Session-Id': sessionId }, body: file,
          });
          const result = await response.json();
          if (!response.ok || !result.success) throw new Error(result.error || '附件上传失败');
          setAttachments(previous => [...previous, { id: uuidv4(), name: file.name, refPath: remotePath }]);
          continue;
        }
        const localPath = desktop.getPathForFile(file);
        if (!localPath) throw new Error('empty file path');
        const name = file.name || baseName(localPath) || 'attachment';
        const inlineImage = await readInlineImageAttachment(file);
        if (isClusterChat && sessionId) {
          // 集群模式：固定上传到 ~/trace_lab_uploads/（SFTP 相对路径即家目录），走传输队列可见进度
          try { await mkdirRemote(sessionId, CLUSTER_ATTACHMENT_DIR); } catch { /* 已存在则忽略 */ }
          const remotePath = `${CLUSTER_ATTACHMENT_DIR}/${name}`;
          await enqueueTransfer(sessionId, {
            profileId: resolveTransferProfileId({ sessionId }),
            sessionId,
            direction: 'upload' as const,
            localPath,
            remotePath,
            temporaryPath: makeTemporaryTransferName(remotePath, uuidv4(), 'remote'),
            totalBytes: file.size,
            transferredBytes: 0,
            conflictPolicy: 'overwrite' as const,
            verificationMode: 'size' as const,
            retryCount: 0,
          });
          setAttachments(prev => [...prev, { id: uuidv4(), name, refPath: `~/${remotePath}`, ...(inlineImage ? { inlineImage } : {}) }]);
        } else {
          // 本地模式：复制进工作区 attachments/ 子目录（copy 内部重名自动加序号，不覆盖）
          const workspace = agentWorkspace.trim();
          const attachDir = joinLocalPath(workspace, 'attachments');
          await desktop.localFiles.mkdir(attachDir);
          const copied = await desktop.localFiles.copy([localPath], attachDir);
          const destName = baseName(copied.paths[0] || '') || name;
          setAttachments(prev => [...prev, { id: uuidv4(), name: destName, refPath: `attachments/${destName}`, ...(inlineImage ? { inlineImage } : {}) }]);
        }
      }
    } catch (error: any) {
      setAttachmentError(`${t('附件添加失败')}${isEnglish ? ': ' : '：'}${t(error?.message || String(error))}`);
    } finally {
      setAttachmentBusy(false);
    }
  }, [t, isEnglish, isClusterChat, sessionId, agentWorkspace]);

  const removeAttachment = useCallback((id: string) => {
    setAttachments(prev => prev.filter(item => item.id !== id));
  }, []);
  const { log } = useObservationLogger();
  // 把本地 AI 配置同步到服务端共享（QQ 机器人等服务端功能直接复用同一份配置）
  const pushAiProfileToServer = useCallback(async (profile: AIProfile, initialize = false) => {
    const response = await fetch('/api/ai-profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(isPublicWeb() && sessionId ? { 'X-SSH-Session-Id': sessionId } : {}) },
      body: JSON.stringify({ profile, initialize }),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || '无法保存 AI 设置，请重试。');
    }
  }, [sessionId]);

  const persistAiProfile = useCallback(async () => {
    setAiSettingsError('');
    const team = aiProvider === 'team-deepseek';
    const managed = team || aiProvider === 'step-plan' || aiProvider === 'ollama';
    if (team && (!hasTeamDeepSeek() || aiBaseUrl.trim() || !PROVIDER_MODELS.deepseek.includes(aiModel))) {
      setAiSettingsError(isEnglish ? 'Select an available team DeepSeek model.' : '请选择可用的团队 DeepSeek 模型。');
      return;
    }
    if (managed && (!window.traceDesktop || isPublicWeb() || IS_COMPETITION_EDITION)) {
      setAiSettingsError('请在 TRACE 桌面端配置此服务。');
      return;
    }
    if (aiProvider === 'kimi-oauth' && (kimiOAuth?.status === 'starting' || kimiOAuth?.status === 'pending')) {
      setAiSettingsError('正在等待 Kimi 账号授权完成，请先在浏览器中完成登录后再保存。');
      return;
    }
    if (!managed && aiProvider !== 'kimi-oauth' && !aiApiKey.trim()) {
      setAiSettingsError('请填写当前服务商的 API Key。');
      return;
    }
    if (aiProvider === 'custom-openai' && !aiModel.trim()) {
      setAiSettingsError('请填写兼容接口所使用的模型名称。');
      return;
    }
    const usesBaseUrl = !managed && aiProvider !== 'gemini' && aiProvider !== 'kimi-oauth';
    if (usesBaseUrl && (aiBaseUrl.trim() || aiProvider === 'custom-openai')) {
      try {
        const url = new URL(aiBaseUrl.trim());
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
          throw new Error('invalid');
        }
      } catch {
        setAiSettingsError('请输入有效的 HTTP 或 HTTPS API 地址，例如 https://api.example.com/v1。');
        return;
      }
    }

    setSavingAiSettings(true);
    let saved: AIProfile;
    try {
      const profile = team ? defaultAIProfile(aiModel) : normalizeAIProfile({
        provider: aiProvider, model: aiModel,
        apiKey: aiProvider === 'step-plan' ? STEP_PLAN_MARKER : aiApiKey, baseUrl: aiBaseUrl,
      });
      if (aiProvider === 'step-plan') {
        if (!stepPlanRef.current || !profile.model) throw new Error('请选择 Step Plan 模型。');
        await stepPlanRef.current.save();
      }
      if (aiProvider === 'ollama') {
        if (!profile.model || !window.traceDesktop?.localModels) throw new Error('请先在本地模型面板安装并选择模型。');
        await window.traceDesktop.localModels.check(profile.model);
      }
      await pushAiProfileToServer(profile);
      saved = saveAIProfile(profile, sessionId);
    } catch (error) {
      setAiSettingsError(error instanceof Error ? error.message : '无法保存 AI 设置，请重试。');
      return;
    } finally {
      setSavingAiSettings(false);
    }
    setSavedAiProfile(saved);
    resetProfileFields(saved);
    setIsAiSetup(true);
    const agentSettings = saveAgentSettings({
      engine: IS_COMPETITION_EDITION || isPublicWeb() ? 'native' : agentEngine,
      planningPolicy: agentPlanningPolicy,
      confirmationPolicy: agentConfirmationPolicy,
      pathPolicy: agentPathPolicy,
      maxCommands: agentMaxCommands,
      maxSteps: agentMaxSteps,
      planReview: agentPlanReview,
      answerPolish: agentAnswerPolish,
      dshReasoningEffort,
      dshTodoReminder,
    });
    syncAgentSettingsFromStore(agentSettings);
    setShowSettings(false);
  }, [aiProvider, aiModel, aiApiKey, aiBaseUrl, kimiOAuth?.status, agentEngine, agentPlanningPolicy, agentConfirmationPolicy, agentPathPolicy, agentMaxCommands, agentMaxSteps, agentPlanReview, agentAnswerPolish, dshReasoningEffort, dshTodoReminder, pushAiProfileToServer, sessionId, resetProfileFields, syncAgentSettingsFromStore, isEnglish]);

  // 启动时同步一次已有配置，保证服务端（QQ 机器人）开箱即用
  useEffect(() => {
    const p = loadAIProfile(sessionId);
    if (isAIProfileConfigured(p) && !isPublicWeb()) {
      void pushAiProfileToServer(p, true).catch(() => {});
    }
  }, [pushAiProfileToServer, sessionId]);

  // Streaming state
  const [streamingReasoning, setStreamingReasoning] = useState('');
  const [streamingThoughtSteps, setStreamingThoughtSteps] = useState<ThoughtStep[]>([]);
  const [streamingReasoningOpen, setStreamingReasoningOpen] = useState<boolean | null>(null);
  const streamingReasoningBoxRef = useRef<HTMLDivElement>(null);
  const [streamingContent, setStreamingContent] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [aiStatus, setAiStatus] = useState('AI 正在准备…');

  useEffect(() => {
    const el = streamingReasoningBoxRef.current;
    if (el && streamingThoughtSteps.length > 0) {
      el.scrollTop = el.scrollHeight;
    }
  }, [streamingThoughtSteps]);
  const abortRef = useRef<AbortController | null>(null);
  const agentReaderRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const aiRunIdRef = useRef(0);
  const aiRunningRef = useRef(false); // ref guard — avoids stale isAiLoading races
  const aiRequestIdRef = useRef(''); // 服务端在 SSE 事件里下发的 requestId，用于后台运行管理
  const turnIdRef = useRef(''); // Used before the first SSE event and reused by retries.
  const [reconnectRequestId, setReconnectRequestId] = useState('');
  const [busyDshSessionId, setBusyDshSessionId] = useState('');
  const [busyDshNeedsForceRestart, setBusyDshNeedsForceRestart] = useState(false);
  const [isStoppingOldDsh, setIsStoppingOldDsh] = useState(false);
  const sendingSteerRef = useRef<number | null>(null);
  const lastUserTextRef = useRef(''); // 最近一次提交的用户输入，断流重试用
  const agentPlanRef = useRef<any>(null); // ask_user/断线后的跨轮结构化计划
  // 任务清单面板用的 React 状态镜像（ref 变更不触发渲染，面板需要随计划事件刷新）
  const [agentPlan, setAgentPlan] = useState<any>(null);
  const agentPlanConversationRef = useRef<string | null | undefined>(activeConversationId);
  const persistAgentPlan = useCallback((plan: any | null) => {
    agentPlanRef.current = plan || null;
    setAgentPlan(plan || null);
    messagesRef.current = upsertAgentPlanCheckpoint(messagesRef.current, plan || null) as Message[];
    onMessagesChange(messagesRef.current);
  }, [onMessagesChange]);
  // 中途插话提示：发送后置上，steer_applied / 轮末 / 停止时更新或清除
  const [steerNotice, setSteerNotice] = useState('');
  const lastTriggerRef = useRef({
    agent: triggerAI && sessionId && triggerAI.tabId === sessionId ? triggerAI.count : 0,
  });

  // Skills
  const [skills, setSkills] = useState<Skill[]>([]);
  const [activeTab, setActiveTab] = useState<'chat' | 'skills' | 'workflows'>('chat');
  // 流程可视化运行面板当前打开的流程
  const [runnerWorkflow, setRunnerWorkflow] = useState<Workflow | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  // 聊天输入关键词匹配到的流程
  const [wfMatches, setWfMatches] = useState<(Workflow & { score: number })[]>([]);

  //  Command Confirmation Gates 
  type ConfirmMode = 'ask' | 'trust_all';
  // 信任状态跨轮次、跨重启保留：用户点一次"信任全部"后不再逐条弹确认，
  // 直到在输入区上方主动取消（此前每轮开头强制重置为 ask，信任等于无效）。
  const CONFIRM_MODE_KEY = 'trace_lab-confirm-mode';
  const [confirmMode, setConfirmMode] = useState<ConfirmMode>(() => {
    try { return (isPublicWeb() ? readPublicPreference(CONFIRM_MODE_KEY) : localStorage.getItem(CONFIRM_MODE_KEY)) === 'trust_all' ? 'trust_all' : 'ask'; }
    catch { return 'ask'; }
  });
  // SSE 事件循环读 ref 而不是 state：React 闭包在流式循环运行期间不会更新，
  // 点"信任全部"必须当轮立即生效（旧实现读 state 快照，信任从来不生效）。
  const confirmModeRef = useRef<ConfirmMode>(confirmMode);
  const applyConfirmMode = useCallback((mode: ConfirmMode) => {
    confirmModeRef.current = mode;
    setConfirmMode(mode);
    try { if (isPublicWeb()) savePublicPreference(CONFIRM_MODE_KEY, mode); else localStorage.setItem(CONFIRM_MODE_KEY, mode); } catch { /* 隐私模式下忽略 */ }
  }, []);
  const [currentCwd, setCurrentCwd] = useState<string>('');
  const commandApprovals = useCommandApprovals({ english: isEnglish,
    trusted: () => confirmModeRef.current === 'trust_all', onTrust: () => applyConfirmMode('trust_all') });
  const pendingCommand = commandApprovals.pending?.command;
  const currentPwdRef = useRef<string>('');
  const pendingCommandDirWarning = pendingCommand ? checkDirBoundary(pendingCommand) : false;
  const userQuestions = useUserQuestions({ english: isEnglish,
    onAnswered: text => addMessage({ role: 'user', content: text }),
    onLegacyAnswer: async text => { await submitToAI(text, { appendUserMessage: true }); } });
  const pendingAsk = userQuestions.pending;
  const [deferredQuestionKey, setDeferredQuestionKey] = useState('');
  const planReviews = usePlanReviews({ english: isEnglish });
  const pendingPlanReview = planReviews.pending;

  function checkDirBoundary(cmd: string): boolean {
    // Check if command accesses paths outside common safe locations
    const paths = cmd.match(/[\s'"](\/(?!tmp|share|dev|proc|sys)[\w.-]+(?:\/[\w.-]*)*)/g) || [];
    const pwd = currentPwdRef.current;
    if (!pwd) return false;
    for (const p of paths) {
      const clean = p.trim().replace(/^['"]|['"]$/g, '');
      if (clean.startsWith(pwd)) continue;
      if (clean.startsWith('/tmp') || clean.startsWith('/share') || clean.startsWith('/dev')) continue;
      return true;
    }
    return false;
  }

  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const messagesContentRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const readingPositionRef = useRef(0);
  const [atBottom, setAtBottom] = useState(true);
  const scrollConversation = conversationContextId ?? activeConversationId;

  const scrollRafRef = useRef<number | null>(null);
  const scrollToBottomNow = useCallback(() => {
    const pane = messagesContainerRef.current;
    if (pane?.clientHeight && stickToBottomRef.current) pane.scrollTop = pane.scrollHeight;
  }, []);
  const scrollToBottom = useCallback(() => {
    if (!stickToBottomRef.current) return;
    if (typeof requestAnimationFrame !== 'function') {
      scrollToBottomNow();
      return;
    }
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      scrollToBottomNow();
    });
  }, [scrollToBottomNow]);
  useEffect(() => () => {
    if (scrollRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = null;
    }
  }, []);
  const handleMessagesScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const pane = event.currentTarget;
    if (!pane.clientHeight) return;
    const bottom = pane.scrollHeight - pane.scrollTop - pane.clientHeight <= 24;
    readingPositionRef.current = pane.scrollTop;
    stickToBottomRef.current = bottom;
    setAtBottom(bottom);
  };
  const jumpToBottom = () => {
    stickToBottomRef.current = true;
    scrollToBottomNow();
    setAtBottom(true);
  };

  useLayoutEffect(() => {
    stickToBottomRef.current = true;
    readingPositionRef.current = 0;
    setAtBottom(true);
  }, [scrollConversation]);

  // The browser anchors visible history while the user reads. Observe size changes only to keep following the latest reply.
  useLayoutEffect(() => {
    const pane = messagesContainerRef.current;
    const content = messagesContentRef.current;
    if (!pane || !content) return;
    if (!stickToBottomRef.current) pane.scrollTop = readingPositionRef.current;
    scrollToBottom();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(scrollToBottom);
    observer.observe(pane);
    observer.observe(content);
    return () => observer.disconnect();
  }, [activeTab, isAiSetup, isOpen, scrollConversation, scrollToBottom]);

  useLayoutEffect(scrollToBottomNow, [messages, loadingConversationId, scrollToBottomNow]);
  useEffect(scrollToBottom, [streamingContent, streamingThoughtSteps, isStreaming, scrollToBottom]);

  const clearTurnPreview = () => {
    setIsAiLoading(false);
    setIsStreaming(false);
    setStreamingContent('');
    setStreamingReasoning('');
    setStreamingThoughtSteps([]);
    setStreamingReasoningOpen(null);
  };

  // Only a real conversation switch clears interactions. Adding the question to
  // messages must NOT immediately erase the answer controls (v0.4.47 regression).
  useEffect(() => {
    const previous = agentPlanConversationRef.current;
    // 新对话首次保存会从 null 获得 id，此时保留正在运行的计划；真正切换会话时清理。
    if (previous != null && previous !== activeConversationId) {
      // Detach the old view, not the cluster job or server-side Agent run.
      aiRunIdRef.current++;
      aiRunningRef.current = false;
      aiRequestIdRef.current = '';
      turnIdRef.current = '';
      lastUserTextRef.current = '';
      setErrorMessage('');
      setReconnectRequestId('');
      setBusyDshSessionId('');
      setBusyDshNeedsForceRestart(false);
      const oldReader = agentReaderRef.current;
      agentReaderRef.current = null;
      if (oldReader) void closeSseReader(oldReader, 'stale-run');
      clearTurnPreview();
      agentPlanRef.current = null;
      setAgentPlan(null);
      commandApprovals.clear();
      userQuestions.clear();
      planReviews.clear();
      setSteerNotice('');
      setDeferredQuestionKey('');
    }
    agentPlanConversationRef.current = activeConversationId;
  }, [activeConversationId]);

  useEffect(() => {
    const savedPlan = findLatestAgentPlanCheckpoint(messages);
    if (savedPlan) { agentPlanRef.current = savedPlan; setAgentPlan(savedPlan); }
    else if (!aiRunningRef.current) { agentPlanRef.current = null; setAgentPlan(null); }
  }, [messages]);

  // 组件卸载（切换对话/计算目标/视图触发重挂载）时只安静断开连接：
  // 服务端会把带 conversationId 的运行转为后台 detached 继续执行，
  // 终态自动回写对话存档；回到该对话时由 attach 机制接续显示。
  useEffect(() => {
    return () => {
      aiRunIdRef.current++;
      aiRunningRef.current = false;
      if (agentReaderRef.current) {
        void closeSseReader(agentReaderRef.current, 'stale-run');
        agentReaderRef.current = null;
      }
    };
  }, []);

  // Manual save-to-cluster button handler
  const handleSaveToClusterClick = async () => {
    if (!onSaveToCluster) return;
    setSaveState('saving');
    try {
      await onSaveToCluster();
      setSaveState('saved');
      setTimeout(() => setSaveState('idle'), 2500);
    } catch {
      setSaveState('error');
      setTimeout(() => setSaveState('idle'), 3000);
    }
  };

  // Load skills
  const loadSkills = useCallback(async () => {
    try {
      const res = await fetch('/api/skills', {
        headers: sessionId ? { 'X-SSH-Session-Id': sessionId } : {},
      });
      const data = await res.json();
      if (data.success) setSkills(data.skills);
    } catch (e) { console.error(e); }
  }, [sessionId]);

  useEffect(() => { loadSkills(); }, [loadSkills]);
  useEffect(() => { onSkillsChange(); }, [skills, onSkillsChange]);

  const handleSaveSkill = async (filename: string, content: string) => {
    try {
      const res = await fetch('/api/skills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename, content }),
      });
      const data = await res.json();
      if (data.success) {
        setSkills(prev => {
          const filtered = prev.filter(s => s.filename !== filename);
          return [...filtered, { filename, content }];
        });
        return true;
      }
      return false;
    } catch { return false; }
  };

  const openAgentRequest = async (
    requestMessages: Message[],
    workflowRunContext: ReturnType<typeof findLatestWorkflowExecutionContext>,
    turnId: string,
    signal: AbortSignal,
    dshImages?: InlineImageAttachment[],
  ) => {
    const profile = loadAIProfile(sessionId);
    const ensuredConversationId = activeConversationId
      || (onEnsureConversation ? await onEnsureConversation(requestMessages).catch(() => null) : null)
      || undefined;
    // 正式流程上下文单独传输，长流程仍可读取 RUN/run.json 续跑。
    // Compress only large multi-turn conversations; small JSON bodies are
    // safer uncompressed through Apache/Baota reverse proxies.
    const persistedAgentSettings = loadAgentSettings();
    const clientTimeZone = (() => {
      try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; }
    })();
    const reqPayload = {
      profile,
      messages: prepareMessagesForAiTransport(requestMessages).map(m => ({ role: m.role, content: m.content })),
      mode: 'agent' as const,
      showInTerminal: !!aiClusterControl,
      summary: conversationSummary || undefined,
      agentConfig: {
        engine: IS_COMPETITION_EDITION || isPublicWeb() ? 'native' : persistedAgentSettings.engine,
        planningPolicy: persistedAgentSettings.planningPolicy,
        confirmationPolicy: persistedAgentSettings.confirmationPolicy,
        pathPolicy: persistedAgentSettings.pathPolicy,
        maxCommands: persistedAgentSettings.maxCommands,
        maxSteps: persistedAgentSettings.maxSteps,
        planReview: persistedAgentSettings.planReview,
        answerPolish: persistedAgentSettings.answerPolish,
        dshReasoningEffort: persistedAgentSettings.dshReasoningEffort,
        dshTodoReminder: persistedAgentSettings.dshTodoReminder,
      },
      ...(Array.isArray(dshImages) && dshImages.length > 0 ? { dshImages } : {}),
      ...(clientTimeZone ? { timeZone: clientTimeZone } : {}),
      resumePlan: agentPlanRef.current && agentPlanRef.current.source !== 'dsh' ? agentPlanRef.current : undefined,
      workflowRunContext: workflowRunContext || undefined,
      locale,
      workspace: agentWorkspace || undefined,
      workspaces: agentWorkspaces.length > 0 ? agentWorkspaces : undefined,
      conversationId: ensuredConversationId,
      conversationContextId: conversationContextId || undefined,
      ...(dshSessionId ? { dshSessionId } : {}),
    };
    const { body: reqBody, headers } = await prepareAiRequestBody(reqPayload);
    // 多集群标签页：显式指定本会话，避免被 cookie 里的其他会话劫持
    const reqHeaders = {
      ...headers,
      ...(sessionId ? { 'X-SSH-Session-Id': sessionId } : {}),
      'X-TRACE-Turn-Id': turnId,
    };

    // Retryable fetch — handles transient ECONNRESET due to TCP race conditions
    // between the browser's connection pool and the server's socket lifecycle.
    let response: Response | undefined;
    let lastFetchErr: any;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      try {
        response = await fetch('/api/ai/stream', {
          method: 'POST',
          headers: reqHeaders,
          body: reqBody,
          signal,
        });
        break; // success
      } catch (err: any) {
        lastFetchErr = err;
        // Only retry on network errors (TypeError), not on AbortError or HTTP errors
        if (attempt < 2 && err.name === 'TypeError' && !signal.aborted) {
          console.log('[AI] Fetch attempt %d failed with %s, retrying…', attempt + 1, err.message || err.name);
          await new Promise(r => setTimeout(r, (attempt + 1) * 400));
          continue;
        }
        throw err;
      }
    }
    if (!response) throw lastFetchErr;

    if (!response.ok) {
      let errMsg = `HTTP ${response.status}`;
      try { const err = await response.json(); errMsg = err.error || errMsg; } catch {}
      throw new Error(errMsg);
    }

    return response;
  };

  // A replayed completion can precede the background archive write. Never replace
  // a live answer with an older snapshot or a different turn's conversation.
  const syncAttachedResult = async (conversationId: string, runId: number, finalText: string) => {
    for (const waitMs of [200, 600, 1200]) {
      await new Promise(resolve => setTimeout(resolve, waitMs));
      if (!isCurrentAiRun(aiRunIdRef.current, runId)) return;
      try {
        const res = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}`, {
          credentials: 'include',
          headers: sessionId ? { 'X-SSH-Session-Id': sessionId } : {},
        });
        const data = await res.json();
        if (!isCurrentAiRun(aiRunIdRef.current, runId)) return;
        if (data?.success && Array.isArray(data.conversation?.messages)) {
          const loaded: Message[] = data.conversation.messages.filter(
            (m: any) => m && ['system', 'user', 'assistant'].includes(m.role) && typeof m.content === 'string',
          );
          if (loaded.at(-1)?.role === 'assistant' && loaded.at(-1)?.content === finalText) {
            if (loaded.length > messagesRef.current.length) onMessagesChange(loaded);
            return;
          }
        }
      } catch { /* The SSE result is already visible. */ }
    }
  };

  const consumeAgentStream = async (
    response: Response, runId: number, userText: string, replaying: boolean,
    workflowRunContext: ReturnType<typeof findLatestWorkflowExecutionContext>,
  ) => {
    const isCurrent = () => isCurrentAiRun(aiRunIdRef.current, runId);
    if (!isCurrent()) {
      await response.body?.cancel().catch(() => {});
      return;
    }
    if (!response.body) throw new InterruptedAgentStream('missing stream');
    const reader = response.body.getReader();
    agentReaderRef.current = reader;
    // Replayed traces may span hundreds of events. Consume only as many copies
    // as were already displayed in this turn, preserving real repeated calls.
    const previous = new Map<string, number>();
    if (replaying) {
      for (let i = messagesRef.current.length - 1; i >= 0; i--) {
        const item = messagesRef.current[i];
        if (item.role === 'user') break;
        const key = item.role + ':' + item.content;
        previous.set(key, (previous.get(key) || 0) + 1);
      }
    }
    const appendEventMessage = (message: Message) => {
      if (previous.size) {
        const key = message.role + ':' + message.content;
        const count = previous.get(key) || 0;
        if (count > 0) {
          if (count === 1) previous.delete(key);
          else previous.set(key, count - 1);
          return;
        }
      }
      addMessage(message);
    };
    const turnBuf = createStreamTurnBuffer();
    let previewFlushTimer: ReturnType<typeof setTimeout> | null = null;
    let lastPreviewFlushAt = 0;
    const flushPreviewNow = () => {
      if (previewFlushTimer) {
        clearTimeout(previewFlushTimer);
        previewFlushTimer = null;
      }
      if (!isCurrentAiRun(aiRunIdRef.current, runId)) return;
      lastPreviewFlushAt = Date.now();
      setStreamingContent(turnBuf.getContent());
      const steps = turnBuf.getThoughtSteps({ trim: false });
      setStreamingThoughtSteps(steps);
      setStreamingReasoning(steps.map(s => s.content).join('\n\n'));
    };
    const schedulePreviewFlush = () => {
      const elapsed = Date.now() - lastPreviewFlushAt;
      if (elapsed >= 80) {
        flushPreviewNow();
      } else if (!previewFlushTimer) {
        previewFlushTimer = setTimeout(() => {
          previewFlushTimer = null;
          flushPreviewNow();
        }, Math.max(16, 80 - elapsed));
      }
    };
    const clearPreviewTimer = () => {
      if (previewFlushTimer) {
        clearTimeout(previewFlushTimer);
        previewFlushTimer = null;
      }
    };
    let completed = false;
    try {
      for await (const event of readAgentEvents(reader, isCurrent)) {
        if (!isCurrent()) return;
        if (typeof event.requestId === 'string' && event.requestId) aiRequestIdRef.current = event.requestId;

        switch (event.type) {
          case 'status':
            if (event.message) setAiStatus(String(event.message));
            break;
          case 'compacted': {
            // 服务端或 DSH 0.3.0 上下文自动压缩：早期消息已被摘要替换；DSH 0.3.0 额外附带 token 与摘要预览。
            const compactedCount = Number(event.count) || 0;
            const tokens = typeof event.tokens === 'number' && event.tokens > 0 ? event.tokens : 0;
            const summaryText = typeof event.summary === 'string' ? event.summary.trim() : '';
            const modelName = typeof event.model === 'string' && event.model ? event.model : '';
            if (compactedCount > 0 || summaryText) {
              const extraMeta = [
                tokens > 0 ? `~${tokens.toLocaleString()} tokens` : '',
                modelName ? (isEnglish ? `via ${modelName}` : `摘要模型 ${modelName}`) : '',
              ].filter(Boolean).join(' · ');
              const headline = compactedCount > 0
                ? (isEnglish
                  ? `[🗜️ Context compacted] ${compactedCount} earlier messages were compressed into a summary to fit the model context.${extraMeta ? ` (${extraMeta})` : ''}`
                  : `[🗜️ 上下文压缩] 早期 ${compactedCount} 条消息已压缩为摘要，以适配模型上下文长度。${extraMeta ? `（${extraMeta}）` : ''}`)
                : (isEnglish
                  ? `[🗜️ Context compacted] Earlier history compressed into a summary.${extraMeta ? ` (${extraMeta})` : ''}`
                  : `[🗜️ 上下文压缩] 早期对话已压缩为摘要。${extraMeta ? `（${extraMeta}）` : ''}`);
              appendEventMessage({
                role: 'system',
                content: summaryText ? `${headline}\n\n${summaryText.slice(0, 1600)}` : headline,
              });
            }
            break;
          }
          case 'dsh_session': {
            if (typeof event.sessionId === 'string' && event.sessionId.trim()) {
              onDshSessionIdChange?.(event.sessionId.trim());
            }
            break;
          }
          case 'dsh_plan_mode': {
            const active = event.active === true;
            setAiStatus(active
              ? (isEnglish ? 'DSH Plan Mode active…' : 'DSH 任务规划模式进行中…')
              : (isEnglish ? 'DSH Plan Mode finished' : 'DSH 已退出任务规划模式'));
            break;
          }
          case 'dsh_todo': {
            const todos = Array.isArray(event.todos) ? event.todos : [];
            if (todos.length > 0) {
              const steps = todos
                .filter((item: any) => item && typeof item.content === 'string' && item.content.trim())
                .map((item: any, idx: number) => ({
                  id: `dsh-todo-${idx + 1}`,
                  title: String(item.content).trim(),
                  status: item.status === 'completed' ? 'done' : item.status === 'in_progress' ? 'running' : 'pending',
                }));
              if (steps.length > 0) {
                const doneCount = steps.filter((s: any) => s.status === 'done').length;
                const allDone = doneCount === steps.length;
                persistAgentPlan({
                  source: 'dsh',
                  goal: agentPlanRef.current?.source === 'dsh' && agentPlanRef.current?.goal
                    ? agentPlanRef.current.goal
                    : (isEnglish ? 'DSH Task Plan' : 'DSH 任务规划'),
                  brief: isEnglish
                    ? `${doneCount}/${steps.length} steps completed`
                    : `共 ${steps.length} 步，已完成 ${doneCount} 步`,
                  status: allDone ? 'completed' : 'active',
                  createdAt: agentPlanRef.current?.createdAt || Date.now(),
                  updatedAt: Date.now(),
                  steps,
                });
              }
              const lines = todos.map((item: any) => {
                const icon = item.status === 'completed' ? '✓' : item.status === 'in_progress' ? '▸' : '○';
                return `${icon} ${String(item.content || '')}`;
              }).join('\n');
              appendEventMessage({
                role: 'system',
                content: `[📋 ${isEnglish ? 'DSH Todo' : 'DSH 任务清单'}]\n${lines}`,
              });
            }
            break;
          }
          case 'dsh_goal': {
            const goal = event.goal;
            if (goal && typeof goal === 'object') {
              const roundInfo = typeof goal.roundsStarted === 'number' && typeof goal.maxGoalRounds === 'number'
                ? ` (${goal.roundsStarted}/${goal.maxGoalRounds})`
                : '';
              appendEventMessage({
                role: 'system',
                content: `[🎯 ${isEnglish ? 'DSH Goal' : 'DSH 多轮目标'} · ${String(goal.phase || event.operation || 'active')}${roundInfo}] ${String(goal.objective || '')}`,
              });
            }
            break;
          }
          case 'dsh_subagent': {
            const idTail = typeof event.childSessionId === 'string' ? event.childSessionId.slice(-8) : '';
            if (event.status === 'started') {
              appendEventMessage({
                role: 'system',
                content: isEnglish
                  ? `[🤖 Subagent started] Delegated subtask to child session ${idTail}`
                  : `[🤖 子智能体启动] 已派发子任务并行处理（${idTail}）`,
              });
            } else {
              const outcomeText = event.outcome === 'ok'
                ? (isEnglish ? 'completed' : '已完成')
                : String(event.stopReason || 'stopped');
              const preview = typeof event.preview === 'string' && event.preview ? `\n${event.preview}` : '';
              appendEventMessage({
                role: 'system',
                content: isEnglish
                  ? `[🤖 Subagent ${outcomeText}] Child ${idTail}${preview}`
                  : `[🤖 子智能体${outcomeText}] 会话 ${idTail}${preview}`,
              });
            }
            break;
          }
          case 'ptc_subcall': {
            if (event.phase === 'end') {
              const name = String(event.name || 'tool');
              const summary = typeof event.result === 'string' ? event.result.slice(0, 600) : '';
              appendEventMessage({
                role: 'system',
                content: `[⚙️ PTC ${name}] ${summary || (event.failed ? 'failed' : 'ok')}`,
              });
            }
            break;
          }
          case 'content':
            turnBuf.appendContent(typeof event.content === 'string' ? event.content : '');
            schedulePreviewFlush();
            setAiStatus('AI 正在组织结果…');
            break;
          case 'reasoning':
            turnBuf.appendReasoning(
              typeof event.content === 'string' ? event.content : '',
              typeof event.step === 'number' ? event.step : undefined,
            );
            schedulePreviewFlush();
            setAiStatus(workflowRunContext ? '流程执行器正在核对当前步骤…' : 'AI 正在推理和规划…');
            break;
          case 'tool_call':
            turnBuf.markToolBoundary();
            flushPreviewNow();
            setAiStatus(event.name === 'run_command' ? t('AI 正在执行计算资源命令…') : (isEnglish ? `AI is using ${event.name || 'a tool'}…` : `AI 正在使用 ${event.name || '工具'}…`));
            // 保留“显示 AI 正在运行什么代码”的能力：run_command 在聊天中显示命令
            if (event.name === 'run_command') {
              const args = typeof event.args === 'string' ? event.args : JSON.stringify(event.args);
              const command = (event.args as { command?: string })?.command || args;
              appendEventMessage({ role: 'system', content: `[AI 执行命令] ${command}` });
            } else if (event.name !== 'ask_user') {
              appendEventMessage({
                role: 'system',
                content: `[🔧 ${event.name}] ${typeof event.args === 'string' ? event.args : JSON.stringify(event.args)}`,
              });
            }
            break;
          case 'tool_result':
            if (event.name) setAiStatus(isEnglish ? `Finished ${event.name}, continuing…` : `${event.name} 执行完成，继续处理…`);
            // 命令类工具的输出保留在上下文但不在 UI 中直接展示
            if (event.name === 'run_command') {
              appendEventMessage({
                role: 'system',
                content: `[命令输出]\n${event.result || ''}`,
              });
            } else if (event.name !== 'ask_user') {
              appendEventMessage({
                role: 'system',
                content: `[📋 ${event.name}] ${event.result || ''}`,
              });
            }
            break;
          case 'step':
            turnBuf.markStepBoundary();
            flushPreviewNow();
            // Step indicator: show for first few steps only
            if (event.step && event.step <= 3) {
              appendEventMessage({ role: 'system', content: `[Agent step ${event.step}]` });
            }
            break;
          case 'plan': {
            const plan = event.plan;
            persistAgentPlan(plan || null);
            const steps = Array.isArray(plan?.steps)
              ? plan.steps.map((step: any) => `${step.id}. ${step.title}（验证：${step.verification}）`).join('\n')
              : '';
            appendEventMessage({ role: 'system', content: `[Agent 计划]\n目标：${plan?.goal || userText}\n${steps}` });
            break;
          }
          case 'plan_update': {
            const previousStep = Array.isArray(agentPlanRef.current?.steps)
              ? agentPlanRef.current.steps.find((item: any) => String(item.id) === String(event.stepId))
              : null;
            if (event.plan) persistAgentPlan(event.plan);
            const step = Array.isArray(event.plan?.steps)
              ? event.plan.steps.find((item: any) => String(item.id) === String(event.stepId))
              : null;
            if (step && (previousStep?.status !== step.status || step.summary !== previousStep?.summary)) {
              const detail = step.summary ? `：${step.summary}` : '';
              appendEventMessage({ role: 'system', content: `[计划进度] ${step.id}. ${step.title} → ${step.status}${detail}` });
            }
            break;
          }
          case 'ask': {
            clearPreviewTimer();
            const question = String(event.question || (isEnglish ? 'Please confirm the next step.' : '请确认下一步。'));
            const askThoughts = turnBuf.getThoughtSteps();
            const preAskText = turnBuf.getContent().trim();
            if (preAskText) {
              appendEventMessage({ role: 'assistant', content: preAskText, ...(askThoughts.length > 0 ? { thoughtSteps: askThoughts } : {}) });
              turnBuf.resetReasoning();
            }
            turnBuf.resetContent();
            setStreamingContent('');
            setStreamingReasoning('');
            setStreamingThoughtSteps([]);
            userQuestions.handleEvent(event);
            setAiStatus(isEnglish ? 'Waiting for your answer…' : '正在等待你回答…');
            const remainingThoughts = turnBuf.getThoughtSteps();
            turnBuf.resetReasoning();
            appendEventMessage({
              role: 'assistant',
              content: formatUserQuestionMessage(question, event.options, isEnglish, event.optionDetails, event.questions),
              ...(remainingThoughts.length > 0 ? { thoughtSteps: remainingThoughts } : {}),
            });
            break;
          }
          case 'ask_resolved':
            userQuestions.handleEvent(event);
            break;
          case 'confirm': {
            commandApprovals.handleEvent(event);
            break;
          }
          case 'confirm_resolved':
            commandApprovals.handleEvent(event);
            break;
          case 'plan_review': {
            planReviews.handleEvent(event);
            setAiStatus(isEnglish ? 'Waiting for plan approval…' : '等待你审批计划…');
            break;
          }
          case 'plan_review_resolved': {
            planReviews.handleEvent(event);
            if (event.action === 'approve' || event.action === 'edit') {
              setAiStatus(isEnglish ? 'Plan approved, continuing…' : '计划已批准，继续执行…');
            }
            break;
          }
          case 'steer_applied':
            setSteerNotice(isEnglish ? 'Steer delivered — the AI is responding to it.' : '插话已注入，AI 正在响应你的最新指示。');
            break;
          case 'steer_unconsumed':
            setSteerNotice(isEnglish ? 'The turn ended before the steer was consumed; it is saved in the conversation.' : '本轮在插话生效前已结束，内容已存入对话，下一轮生效。');
            break;
          case 'ask_done': {
            setAiStatus(isEnglish ? 'Waiting for your answer…' : '正在等待你回答…');
            const askDoneText = turnBuf.getContent().trim();
            const askDoneThoughts = turnBuf.getThoughtSteps();
            if (askDoneText) {
              appendEventMessage({ role: 'assistant', content: askDoneText, ...(askDoneThoughts.length > 0 ? { thoughtSteps: askDoneThoughts } : {}) });
            }
            turnBuf.resetAll();
            break;
          }
          case 'done': {
            const isAskDone = event.content === '__ASK__';
            commandApprovals.clear();
            if (!isAskDone) userQuestions.clear();
            planReviews.clear();
            setSteerNotice('');
            setAiStatus(isAskDone
              ? (isEnglish ? 'Waiting for your answer…' : '正在等待你回答…')
              : (isEnglish ? 'Agent turn ended' : 'Agent 本轮已结束'));
            const bufferedText = turnBuf.getContent();
            const finalText = resolveAgentDoneText(event.authoritative ? '' : bufferedText, event.content);
            const collectedThoughts = turnBuf.getThoughtSteps();
            const thoughtSteps = collectedThoughts.length > 0 ? collectedThoughts : undefined;
            if (finalText) {
              appendEventMessage({ role: 'assistant', content: finalText, ...(thoughtSteps ? { thoughtSteps } : {}) });
            } else if (isAgentDoneCancelled(bufferedText, event.content)) {
              appendEventMessage({ role: 'system', content: '[🛑 Agent cancelled]' });
            }
            if (replaying && activeConversationId && !isAskDone && finalText) {
              void syncAttachedResult(activeConversationId, runId, finalText);
            }
            if (agentPlanRef.current?.status === 'cancelled'
              || (Array.isArray(agentPlanRef.current?.steps) && agentPlanRef.current.steps.every((step: any) => step.status === 'done' || step.status === 'skipped'))) {
              if (!agentPlanRef.current?.brief) persistAgentPlan(null);
            }
            turnBuf.resetAll();
            break;
          }
          case 'ssh_dead':
            appendEventMessage({ role: 'system', content: '⚠️ SSH 会话已断开，请重新连接（对话已保留）' });
            setErrorMessage(event.error || 'SSH disconnected');
            setAiStatus('SSH 主连接已断开');
            break;
          case 'workflow_run_missing': {
            // 集群上的 RUN 目录/run.json 已被清理或移动：写入解绑标记（隐藏行），
            // 之后 findLatestWorkflowExecutionContext 不再把本对话绑回这个死运行，
            // 用户的新指令直接按普通对话处理，不再每轮重复同一个报错。
            const goneRunDir = String(event.runDir || '');
            const note = isEnglish
              ? `⚠️ The workflow run state no longer exists on the cluster (run.json under ${goneRunDir} is missing — the directory was probably cleaned up or moved). This conversation has left workflow execution mode; new messages will run as a normal chat.`
              : `⚠️ 流程运行状态在集群上已不存在（${goneRunDir} 下的 run.json 丢失，目录可能已被清理或移动）。本对话已退出流程执行模式，之后的消息将按普通对话处理。`;
            appendEventMessage({ role: 'system', content: `${formatWorkflowRunDetached(goneRunDir)}\n${note}` });
            setAiStatus(isEnglish ? 'Workflow run detached' : '已退出流程执行模式');
            break;
          }
          case 'error':
            commandApprovals.clear();
            userQuestions.clear();
            planReviews.clear();
            setSteerNotice('');
            appendEventMessage({ role: 'system', content: `[❌ Error] ${event.error}` });
            setErrorMessage(String(event.error || 'AI 请求出错'));
            if (event.code === 'already_running' && event.requestId) setReconnectRequestId(event.requestId);
            if (
              event.code === 'dsh_session_busy'
              || /本对话的 DSH 任务仍在执行|A DSH task in this conversation is still running/i.test(String(event.error || ''))
            ) {
              const sid = typeof event.dshSessionId === 'string' && event.dshSessionId.trim()
                ? event.dshSessionId.trim()
                : (dshSessionId || '__current__');
              setBusyDshSessionId(sid);
              setBusyDshNeedsForceRestart(false);
            }
            setAiStatus('AI 本轮已结束');
            break;
        }
      }
      completed = true;
    } catch (error) {
      // Only expose a preview as an incomplete reply when no replay is possible.
      if (isCurrent() && !aiRequestIdRef.current && turnBuf.getContent().trim()) {
        const note = isEnglish ? 'Connection interrupted. This reply may be incomplete.' : '连接中断，回答可能不完整。';
        addMessage({ role: 'assistant', content: `${turnBuf.getContent()}\n\n*(${note})*` });
      }
      throw error;
    } finally {
      clearPreviewTimer();
      if (agentReaderRef.current === reader) agentReaderRef.current = null;
      await closeSseReader(reader, completed ? 'completed' : 'error');
    }
  };

  const runAgentTurn = async (requestMessages: Message[], replayRequestId = '', dshImages?: InlineImageAttachment[]) => {
    if (aiRunningRef.current) return;
    const runId = ++aiRunIdRef.current;
    const isCurrent = () => isCurrentAiRun(aiRunIdRef.current, runId);
    const controller = new AbortController();
    abortRef.current = controller;
    aiRunningRef.current = true;
    aiRequestIdRef.current = replayRequestId;
    turnIdRef.current = replayRequestId ? '' : uuidv4();
    const workflowRunContext = findLatestWorkflowExecutionContext(requestMessages);
    const userText = latestUserMessage(requestMessages)?.content || '';
    setErrorMessage('');
    setReconnectRequestId('');
    setBusyDshSessionId('');
    setBusyDshNeedsForceRestart(false);
    setSteerNotice('');
    setIsAiLoading(true);
    setIsStreaming(true);
    setStreamingReasoning('');
    setStreamingThoughtSteps([]);
    setStreamingReasoningOpen(null);
    setStreamingContent('');
    setAiStatus(replayRequestId ? '正在恢复后台任务…' : workflowRunContext ? '正在恢复流程进度…' : '正在连接 TRACE Agent…');

    const attach = async (requestId: string) => {
      const response = await fetch(`/api/ai/stream/attach?requestId=${encodeURIComponent(requestId)}`, {
        headers: sessionId ? { 'X-SSH-Session-Id': sessionId } : {},
        signal: controller.signal,
      });
      if (response.status === 404) {
        if (!isCurrent()) return;
        commandApprovals.clear();
        userQuestions.clear();
        planReviews.clear();
        lastUserTextRef.current = '';
        setErrorMessage(isEnglish ? 'This run has expired. Reopen the conversation to check saved results.' : '任务的实时记录已过期，请重新打开对话查看已保存的结果。');
        return;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      await consumeAgentStream(response, runId, userText, true, workflowRunContext);
    };
    try {
      if (replayRequestId) {
        await attach(replayRequestId);
      } else {
        const response = await openAgentRequest(requestMessages, workflowRunContext, turnIdRef.current, controller.signal, dshImages);
        if (isCurrent()) onRunActivity?.();
        try {
          await consumeAgentStream(response, runId, userText, false, workflowRunContext);
        } catch (error) {
          if (!isCurrent() || !(error instanceof InterruptedAgentStream) || !aiRequestIdRef.current) throw error;
          setAiStatus(isEnglish ? 'Reconnecting to the running task…' : '连接中断，正在接续原任务…');
          // GET replays this exact run. A new POST could repeat completed actions.
          await attach(aiRequestIdRef.current);
        }
      }
    } catch (error) {
      if (!isCurrent() || controller.signal.aborted) return;
      if (aiRequestIdRef.current) {
        setReconnectRequestId(aiRequestIdRef.current);
        setErrorMessage(isEnglish ? 'Connection lost. Reconnect to check the original task.' : '连接中断，请重新连接查看原任务进度。');
      } else {
        const message = error instanceof InterruptedAgentStream
          ? (isEnglish ? 'The stream closed before completion.' : '连接在任务完成前中断，请检查任务状态。')
          : error instanceof Error ? error.message : String(error);
        addMessage({ role: 'system', content: `[✗ Agent error] ${message}` });
        setErrorMessage(message);
      }
    } finally {
      if (isCurrent()) {
        aiRunningRef.current = false;
        aiRequestIdRef.current = '';
        turnIdRef.current = '';
        abortRef.current = null;
        clearTurnPreview();
        onTurnCompleted?.();
      }
      onRunActivity?.();
    }
  };

  // 回到某对话时：若它仍在后台运行，自动 attach 接续实时流；若已于切走期间完成，立即从服务端拉取最新结果
  useEffect(() => {
    if ((!activeConversationId && !conversationContextId) || aiRunningRef.current) return;
    let cancelled = false;
    const observedRun = aiRunIdRef.current;
    const canRestore = () => !cancelled && !aiRunningRef.current && aiRunIdRef.current === observedRun;
    void (async () => {
      try {
        const qs = new URLSearchParams();
        if (activeConversationId) qs.set('conversationId', activeConversationId);
        if (conversationContextId) qs.set('conversationContextId', conversationContextId);
        const res = await fetch(`/api/ai/active?${qs.toString()}`, {
          credentials: 'include' as RequestCredentials,
          headers: sessionId ? { 'X-SSH-Session-Id': sessionId } : {},
        });
        const data = await res.json();
        if (!canRestore() || !data?.success) return;
        if (data.running && data.requestId) {
          await runAgentTurn(messagesRef.current, String(data.requestId));
          return;
        }
        if (data.completedRecently) {
          if (activeConversationId) {
            const convRes = await fetch(`/api/conversations/${activeConversationId}`, {
              credentials: 'include' as RequestCredentials,
              headers: sessionId ? { 'X-SSH-Session-Id': sessionId } : {},
            });
            const convData = await convRes.json();
            if (canRestore() && convData?.success && Array.isArray(convData.conversation?.messages)) {
              const loaded: Message[] = convData.conversation.messages.filter(
                (m: any) => m && ['system', 'user', 'assistant'].includes(m.role) && typeof m.content === 'string',
              );
              const localTail = messagesRef.current.at(-1);
              const serverTail = loaded.at(-1);
              const serverHasNewerReply = Boolean(
                serverTail && serverTail.role === 'assistant'
                && (!localTail || localTail.role !== 'assistant' || localTail.content !== serverTail.content),
              );
              if (loaded.length > messagesRef.current.length || serverHasNewerReply) {
                onMessagesChange(loaded);
              }
              if (typeof convData.conversation?.dshSessionId === 'string' && convData.conversation.dshSessionId.trim()) {
                onDshSessionIdChange?.(convData.conversation.dshSessionId.trim());
              }
            }
          } else if (typeof data.terminalContent === 'string' && data.terminalContent.trim()) {
            const text = data.terminalContent.trim();
            const recoveredThoughts = Array.isArray(data.terminalThoughtSteps)
              ? data.terminalThoughtSteps.filter((s: any) => s && typeof s.content === 'string' && s.content.trim())
              : undefined;
            if (data.terminal === 'error') {
              setErrorMessage(text);
            } else if (text !== '__CANCELLED__' && text !== '__ASK__' && messagesRef.current.at(-1)?.content !== text) {
              addMessage({
                role: 'assistant',
                content: text,
                ...(recoveredThoughts && recoveredThoughts.length > 0 ? { thoughtSteps: recoveredThoughts } : {}),
              });
            }
          }
        }
      } catch { /* 查询失败不影响对话 */ }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeConversationId, conversationContextId]);

  const submitToAI = async (
    userText: string,
    options: { appendUserMessage: boolean; dshImages?: InlineImageAttachment[] } = { appendUserMessage: true },
  ) => {
    const trimmed = userText.trim();
    if (!trimmed) return;
    // Only the explicit Stop action can interrupt a running turn.
    if (aiRunningRef.current) {
      setInputValue(previous => previous || trimmed);
      setSteerNotice(isEnglish ? 'A task is running. Send your message to that task or stop it first.' : '当前任务正在运行，可发送补充说明或先停止任务。');
      return;
    }
    lastUserTextRef.current = trimmed;
    userQuestions.clear();
    commandApprovals.clear();
    planReviews.clear();
    const requestMessages = buildOutgoingMessages(messagesRef.current, trimmed, options.appendUserMessage);
    if (options.appendUserMessage) addMessage({ role: 'user', content: trimmed });
    await runAgentTurn(requestMessages, '', options.dshImages);
  };

  const chatInputRef = useRef<HTMLTextAreaElement>(null);
  React.useImperativeHandle(workspaceActionsRef, () => ({
    openSettings: () => {
      setShowSettings(true);
    },
    useSkill: reference => {
      const line = isEnglish ? `Use skill “${reference}”` : `参考技能「${reference}」`;
      setInputValue(previous => previous.split('\n').includes(line) ? previous : `${line}\n${previous}`);
      requestAnimationFrame(() => {
        const input = chatInputRef.current;
        input?.focus();
        if (input) input.setSelectionRange(input.value.length, input.value.length);
      });
    },
  }), [isEnglish]);

  /**
   * dsh 的 ask_user_question 不是新一轮对话：必须保持当前 SSE，只把答案
   * 回给服务端挂起项。否则会取消原流，并把答案错送成新 prompt。
   */
  const answerLiveQuestion = async (answer: string): Promise<boolean> => {
    const pending = userQuestions.pending;
    if (!pending?.id) return false;
    const trimmed = answer.trim();
    if (!trimmed) return true;
    await userQuestions.reply({ selected: [], custom: trimmed });
    return true;
  };

  const resetChatInputHeight = () => {
    const el = chatInputRef.current;
    if (el) el.style.height = 'auto';
  };

  // 自动增高：上限 192px（约 8 行），超出后内部滚动
  const autoResizeChatInput = () => {
    const el = chatInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 192)}px`;
  };

  // A failed steer is ambiguous. Keep the draft, attachments and original stream
  // intact until the server confirms delivery to this particular run.
  const steerActiveRun = async (text: string) => {
    const requestId = aiRequestIdRef.current;
    const runId = aiRunIdRef.current;
    if (!requestId) {
      setSteerNotice(isEnglish ? 'Connecting to the task. Send again when it is ready.' : '正在连接任务，请在连接后再次发送。');
      return;
    }
    if (sendingSteerRef.current === runId) return;
    sendingSteerRef.current = runId;
    const unverified = isEnglish
      ? 'Message delivery could not be verified. Your draft is still here.'
      : '暂时无法确认插话是否送达，已保留输入内容。';
    try {
      const response = await fetch('/api/ai/steer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId, text }),
        signal: AbortSignal.timeout(10_000),
      });
      const receipt = await response.json().catch(() => null);
      if (!isCurrentAiRun(aiRunIdRef.current, runId)) return;
      if (!response.ok || !receipt?.success) {
        setSteerNotice(receipt?.error || unverified);
        return;
      }
      setInputValue(current => current === inputValue ? '' : current);
      setAttachments(current => current.filter(file => !attachments.some(sent => sent.id === file.id)));
      if (chatInputRef.current?.value === inputValue) resetChatInputHeight();
      addMessage({ role: 'user', content: text });
      if (aiRunningRef.current) {
        setSteerNotice(receipt.delivered === 'question'
          ? (isEnglish ? 'Your message was delivered as the answer to the pending question.' : '插话已作为当前问题的回答送达。')
          : (isEnglish ? 'Noted — the AI will respond after its current step.' : '已插话，AI 将在当前步骤后响应。'));
      }
    } catch {
      if (isCurrentAiRun(aiRunIdRef.current, runId)) setSteerNotice(unverified);
    } finally {
      if (sendingSteerRef.current === runId) sendingSteerRef.current = null;
    }
  };

  const submitChatInput = async () => {
    const baseText = inputValue.trim();
    if ((!baseText && attachments.length === 0) || isChatInputDisabled) return;
    if (!isAiSetup && workspaceLayout) {
      setShowSettings(true);
      return;
    }
    // 附件路径随消息文本一起发给 AI；若为图片附件，同时收集内联图像供 DSH 0.3.0 视觉通道直读
    const userText = appendAttachmentRefs(baseText, attachments, isEnglish);
    const dshImages = attachments
      .map(item => item.inlineImage)
      .filter((img): img is InlineImageAttachment => Boolean(img))
      .slice(0, 4);
    if (pendingAsk && userQuestions.busy) return;
    if (!pendingAsk && aiRunningRef.current) {
      await steerActiveRun(userText);
      return;
    }
    if (pendingAsk?.fields?.length) {
      if (pendingAsk.fields.length > 1) {
        setDeferredQuestionKey('');
        messagesContainerRef.current?.querySelector<HTMLElement>('[data-question-form]')?.scrollIntoView?.({ block: 'start' });
        return;
      }
      const field = pendingAsk.fields[0];
      setInputValue('');
      setAttachments([]);
      resetChatInputHeight();
      await userQuestions.reply({ selected: [], answers: [{ id: field.id, selected: [], custom: userText }] });
      return;
    }
    resetChatInputHeight();
    setInputValue('');
    if (attachments.length > 0) setAttachments([]);
    if (pendingAsk?.id && await answerLiveQuestion(userText)) return;
    await submitToAI(userText, { appendUserMessage: true, ...(dshImages.length > 0 ? { dshImages } : {}) });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitChatInput();
  };

  // 使用流程：组合执行指令并直接发送给 AI（用户可在聊天里看到完整指令）；
  // preserveContext=true（有留空参数需在对话中推断确认）时优先留在当前对话保留上下文；
  // 启动/恢复正式运行（dedicatedConversation）则交给 App 开专属对话，避免串进当前聊天
  const handleUseWorkflow = useCallback((message: string, options?: { dedicatedConversation?: boolean; preserveContext?: boolean }) => {
    if (options?.preserveContext) {
      if (hasFormalWorkflowRunInMessages(messagesRef.current) && onStartWorkflowRun) {
        onStartWorkflowRun(message, { carryPriorSummary: true });
        return;
      }
      setActiveTab('chat');
      setWfMatches([]);
      void submitToAI(message, { appendUserMessage: true });
      return;
    }
    if (options?.dedicatedConversation && onStartWorkflowRun) {
      onStartWorkflowRun(message);
      return;
    }
    setActiveTab('chat');
    setWfMatches([]);
    void submitToAI(message, { appendUserMessage: true });
  }, [submitToAI, onStartWorkflowRun]);

  // 输入关键词自动匹配流程（400ms 防抖）
  useEffect(() => {
    const text = inputValue.trim();
    if (text.length < 2 || activeTab !== 'chat') {
      setWfMatches([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const matches = await matchWorkflowsApi(text);
        setWfMatches(matches.filter(m => m.score >= 8).slice(0, 2));
      } catch { /* ignore */ }
    }, 400);
    return () => clearTimeout(timer);
  }, [inputValue, activeTab]);

  useEffect(() => {
    // 只有属于本标签（本集群）且匹配当前对话上下文的触发才响应；切换/保活隐藏标签互不干扰
    if (!triggerAI || triggerAI.tabId !== sessionId) return;
    if (triggerAI.contextId && triggerAI.contextId !== conversationContextId) return;
    if (triggerAI.count !== lastTriggerRef.current.agent) {
      lastTriggerRef.current.agent = triggerAI.count;
      const msg = latestUserMessage(messagesRef.current);
      if (msg) void submitToAI(msg.content, { appendUserMessage: false });
    }
  }, [triggerAI]);

  // 作业完成唤醒：服务端向对话追加 user/assistant 两条消息后广播 ai:resumed。
  // 事件指向当前激活对话时，重新拉取该对话并回写消息；不匹配则交给系统通知通道提示。
  const lastAiResumedKeyRef = useRef(''); // 防重复：同一 jobId+conversationId 只处理一次
  useEffect(() => {
    if (!socket) return;
    const handler = async (payload: { type?: string; conversationId?: string; jobId?: string; eventId?: string; preview?: string }) => {
      const observedRun = aiRunIdRef.current;
      const convId = payload?.conversationId;
      if (!convId || !activeConversationId || convId !== activeConversationId) return;
      const dedupKey = `${payload.eventId || payload.jobId || ''}:${convId}`;
      if (lastAiResumedKeyRef.current === dedupKey) return;
      lastAiResumedKeyRef.current = dedupKey;
      try {
        const res = await fetch(`/api/conversations/${convId}`, {
          credentials: 'include' as RequestCredentials,
          headers: sessionId ? { 'X-SSH-Session-Id': sessionId } : {},
        });
        const data = await res.json();
        if (aiRunIdRef.current !== observedRun || aiRunningRef.current) return;
        if (!data?.success || !Array.isArray(data.conversation?.messages)) return;
        // 服务端存档就是客户端保存时的 {role, content, thoughtSteps?} 形状（同 App.tsx 加载对话），
        // 这里只做防御性过滤，保证不破坏当前渲染
        const loaded: Message[] = data.conversation.messages.filter(
          (m: any) => m && (m.role === 'system' || m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string',
        );
        if (loaded.length >= messagesRef.current.length) onMessagesChange(loaded);
      } catch (e) {
        console.error('[ai:resumed] 刷新对话失败', e);
      }
    };
    socket.on('ai:resumed', handler);
    return () => { socket.off('ai:resumed', handler); };
  }, [socket, activeConversationId, sessionId, onMessagesChange]);

  const handleStop = () => {
    const requestId = aiRequestIdRef.current;
    const turnId = turnIdRef.current;
    aiRunningRef.current = false;
    const stopId = ++aiRunIdRef.current;
    abortRef.current?.abort();
    abortRef.current = null;
    void closeSseReader(agentReaderRef.current, 'stale-run');
    agentReaderRef.current = null;
    aiRequestIdRef.current = '';
    turnIdRef.current = '';
    // Closing the client stream detaches a task. Cancel the exact server turn,
    // even before the first SSE event, without interrupting the user's terminal.
    if (requestId || turnId) {
      void fetch('/api/ai/abort', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestId ? { requestId } : { turnId }),
        signal: AbortSignal.timeout(10_000),
      }).then(async response => {
        if (response.status !== 404 && (!response.ok || !(await response.json()).success)) throw new Error();
        if (!isCurrentAiRun(aiRunIdRef.current, stopId)) return;
        if (response.status === 404) {
          setSteerNotice(isEnglish ? 'The task had already ended.' : '任务已结束。');
        } else {
          addMessage({ role: 'system', content: isEnglish ? '[Agent stopped]' : '[Agent 已停止]' });
        }
      }).catch(() => {
        if (!isCurrentAiRun(aiRunIdRef.current, stopId)) return;
        lastUserTextRef.current = '';
        setReconnectRequestId(requestId);
        setErrorMessage(isEnglish ? 'Stop was not confirmed. Check the task status.' : '暂时无法确认任务是否已停止，请核对任务状态。');
      }).finally(() => onRunActivity?.());
    }
    commandApprovals.clear();
    userQuestions.clear();
    planReviews.clear();
    setSteerNotice('');
    clearTurnPreview();
    setAiStatus('AI 已停止');
  };

  // 流程卡片与 DSH 取消用的真实集群会话：本地工作台（App 传入 'local-workbench'）视为未连接集群
  const clusterSessionId = sessionId && sessionId !== 'local-workbench' ? sessionId : null;

  const handleStopOldDshTask = async (forceRestart = false) => {
    if (isStoppingOldDsh) return;
    setIsStoppingOldDsh(true);
    try {
      const targetSid = busyDshSessionId && busyDshSessionId !== '__current__'
        ? busyDshSessionId
        : (dshSessionId || undefined);
      const res = await fetch('/api/ai/dsh/cancel', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(clusterSessionId ? { 'X-SSH-Session-Id': clusterSessionId } : {}),
        },
        body: JSON.stringify({
          ...(targetSid ? { dshSessionId: targetSid } : {}),
          ...(activeConversationId ? { conversationId: activeConversationId } : {}),
          ...(conversationContextId ? { conversationContextId } : {}),
          ...(clusterSessionId ? { sessionId: clusterSessionId } : {}),
          forceRestart,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      if (data.status === 'cancelling') {
        setBusyDshNeedsForceRestart(true);
        setErrorMessage(isEnglish
          ? 'Cancel signal sent, but the old DSH turn has not exited yet while another chat is using DSH. Wait a moment or click "Force restart DSH" (cluster jobs are unaffected).'
          : '已发送取消信号，但旧任务暂未退出（且另有对话在使用 DSH）。可稍等片刻，或点击「强制重启 DSH 引擎」（不影响已提交的集群作业）。');
        return;
      }
      setBusyDshSessionId('');
      setBusyDshNeedsForceRestart(false);
      setErrorMessage('');
      setAiStatus(isEnglish ? 'Old DSH task stopped' : '旧 DSH 任务已停止');
      addMessage({
        role: 'system',
        content: isEnglish
          ? '[🛑 Stopped the previous DSH background turn (submitted cluster jobs are unaffected). You can send a new instruction now.]'
          : '[🛑 已停止旧的 DSH 后台任务（已提交的集群作业未受影响），现在可以继续发新指令。]',
      });
    } catch (err) {
      setErrorMessage(toDisplayError(err, isEnglish ? 'Failed to stop the old DSH task.' : '停止旧 DSH 任务失败，请重试。'));
    } finally {
      setIsStoppingOldDsh(false);
    }
  };

  const handleInputChange = (val: string) => {
    setInputValue(val);
    autoResizeChatInput();
  };

  // 回答送达中（userQuestions.busy）不再禁用输入框：送达有 10s 超时兜底，
  // 期间用户应能继续输入；busy 仍驱动问答卡/对话框的 loading 展示。
  const isChatInputDisabled = shouldDisableChatInput(isAiLoading, loadingConversationId) || (pendingAsk?.fields?.length ?? 0) > 1;
  // 稳定引用：MessageBubble/memo 子树共享，避免每次渲染击穿 memo
  const handleOpenWebPanel = useCallback((request: WebPanelRequest) => {
    onOpenWebPanel?.(request);
  }, [onOpenWebPanel]);
  // 流程配置卡"确认运行"（参数齐备时开专属对话；有留空参数需推断确认时优先留在当前对话）
  // 与运行卡"续跑/补齐"共用的提交通路：追加用户消息并触发 AI
  const sendWorkflowMessage = (text: string, options?: { dedicatedConversation?: boolean; preserveContext?: boolean }) => {
    if (options?.preserveContext) {
      if (hasFormalWorkflowRunInMessages(messagesRef.current) && onStartWorkflowRun) {
        onStartWorkflowRun(text, { carryPriorSummary: true });
        return;
      }
      void submitToAI(text, { appendUserMessage: true });
      return;
    }
    if (options?.dedicatedConversation && onStartWorkflowRun) {
      onStartWorkflowRun(text);
      return;
    }
    void submitToAI(text, { appendUserMessage: true });
  };
  const [expandExecutionDetails, setExpandExecutionDetails] = useState(false);
  // MessageBubble 的 React.memo 依赖 msg 引用稳定：strip 派生对象按 message 引用缓存
  // （WeakMap），同一 message 引用复用同一 msg 对象，避免每次渲染新建击穿 memo。
  const strippedMessagesRef = useRef(new WeakMap<Message, Message | null>());
  const getStrippedMessage = (message: Message, strip: (content: string) => string): Message | null => {
    if (strippedMessagesRef.current.has(message)) return strippedMessagesRef.current.get(message) ?? null;
    const remainder = strip(message.content);
    const derived = remainder ? { ...message, content: remainder } : null;
    strippedMessagesRef.current.set(message, derived);
    return derived;
  };
  // reportBasePaths 每次返回新数组会击穿含 .html 气泡的 memo：缓存上次的 Map 与 messages，
  // 与上次渲染引用相等的前缀条目直接复用旧数组，只有真正变化的 index 才新建。
  const reportContextsCacheRef = useRef<{ messages: Message[]; map: Map<number, string[]> } | null>(null);
  const reportContexts = useMemo(() => {
    const prev = reportContextsCacheRef.current;
    let sharedPrefix = 0;
    if (prev) {
      const limit = Math.min(prev.messages.length, messages.length);
      while (sharedPrefix < limit && prev.messages[sharedPrefix] === messages[sharedPrefix]) sharedPrefix += 1;
    }
    const next = new Map<number, string[]>();
    messages.forEach((message, i) => {
      if (!/\.x?html?\b/i.test(message.content)) return;
      const cached = prev && i < sharedPrefix ? prev.map.get(i) : undefined;
      next.set(i, cached ?? reportBasePaths(messages.slice(0, i + 1)));
    });
    reportContextsCacheRef.current = { messages, map: next };
    return next;
  }, [messages]);
  // Rendering and model context budgets are independent: never discard older chat rows.
  const conversationTimeline = useMemo(() => buildConversationTimeline(messages, 0), [messages]);
  // contentVisibility 虚拟化只对长对话启用：短对话下估算高/真实高切换会引起布局抖动
  const runCardIndices = useMemo(() => {
    const indices = new Map<string, number>();
    messages.forEach((message, index) => {
      const context = message.role === 'user' ? parseWorkflowExecutionContext(message.content) : null;
      if (context && !indices.has(workflowRunIdentity(context))) indices.set(workflowRunIdentity(context), index);
    });
    return indices;
  }, [messages]);
  // 流程上下文：裸相对路径(results/x.png)的解析基准 + 建议选项的状态感知来源
  const workflowRunDir = findLatestWorkflowExecutionContext(messages)?.runDir ?? null;

  // 对话内文件链接点击预览（集群 SFTP + 本地工作区统一走软件内 FilePreview，绝不跳外部 127.0.0.1 空白网页）
  const [chatFilePreview, setChatFilePreview] = useState<{ file: FileEntry; source: 'remote' | 'local'; sessionId?: string } | null>(null);
  const [chatFileLinkStatus, setChatFileLinkStatus] = useState<{ kind: 'loading' | 'error'; text: string } | null>(null);
  const chatFileLinkReqRef = useRef(0);

  const handleOpenChatFileLink = useCallback(async (request: ChatFileLinkRequest, extraBases?: string[]) => {
    const reqId = ++chatFileLinkReqRef.current;
    const rawPath = cleanExtractedPath(request.path);
    if (!rawPath) return;

    const targetSessionId = request.sessionId || sessionId || null;
    const isClusterTarget = Boolean(targetSessionId && targetSessionId !== 'local-workbench');
    const localWorkspaces = loadAgentWorkspaces();
    const effectiveWorkspaces = request.workspace
      ? [request.workspace, ...localWorkspaces.filter(w => w.toLowerCase() !== request.workspace!.toLowerCase())]
      : localWorkspaces;
    const dirInfo = extractWorkingDirectoryInfo(messagesRef.current, {
      isRemote: isClusterTarget && !isWindowsAbsolutePath(rawPath),
      localWorkspaces: effectiveWorkspaces,
    });
    const mergedBases = [
      ...(workflowRunDir ? [workflowRunDir] : []),
      ...(extraBases || []),
      ...dirInfo.candidateDirs,
    ];

    setChatFileLinkStatus({
      kind: 'loading',
      text: isClusterTarget && !isWindowsAbsolutePath(rawPath)
        ? `正在从集群打开 ${rawPath.split(/[\\/]/).pop() || rawPath}…`
        : `正在打开 ${rawPath.split(/[\\/]/).pop() || rawPath}…`,
    });

    const tryStatLocal = async (inputPath: string): Promise<FileEntry | null> => {
      const localCandidates = resolveLocalPathCandidates(inputPath, mergedBases);
      for (const candidate of localCandidates) {
        if (window.traceDesktop?.localFiles?.stat) {
          try {
            const entry = await window.traceDesktop.localFiles.stat(candidate);
            if (entry) return entry;
          } catch { /* try next candidate */ }
        }
        try {
          const parent = parentDirOf(candidate);
          const wsList = parent
            ? [parent, ...effectiveWorkspaces.filter(w => w.toLowerCase() !== parent.toLowerCase())]
            : effectiveWorkspaces;
          const params = new URLSearchParams({ path: candidate });
          if (wsList[0]) params.set('workspace', wsList[0]);
          if (wsList.length > 1) params.set('workspaces', JSON.stringify(wsList));
          const res = await fetch(`/api/local/files/info?${params.toString()}`);
          const data = await res.json().catch(() => ({}));
          if (res.ok && data.entry) return data.entry as FileEntry;
        } catch { /* try next candidate */ }
      }
      return null;
    };

    try {
      if (isClusterTarget && targetSessionId && !isWindowsAbsolutePath(rawPath)) {
        const remoteCandidates = resolveRemotePathCandidates(rawPath, mergedBases);
        let entry: FileEntry | null = null;
        let lastErr: unknown = null;
        for (const candidate of remoteCandidates) {
          try {
            entry = (await statRemote(targetSessionId, candidate)).entry;
            break;
          } catch (err) {
            lastErr = err;
          }
        }
        // 兜底：若为裸文件名或子目录省略路径，在当前集群工作目录下快速检索一次
        if (!entry && dirInfo.primaryDir && dirInfo.primaryDir.startsWith('/')) {
          const baseName = rawPath.split(/[\\/]/).pop() || '';
          if (baseName && /^[A-Za-z0-9._ -]{1,128}$/.test(baseName)) {
            try {
              const found = await searchRemote(targetSessionId, dirInfo.primaryDir, baseName);
              entry = found.entries.find(e => e.kind === 'file' && e.name === baseName) ?? found.entries[0] ?? null;
            } catch { /* ignore fallback search errors */ }
          }
        }
        // 若集群侧不存在且属于本地点相对路径（例如 .dsh-vision-toolkit/...），尝试本地兜底
        if (!entry && rawPath.startsWith('.')) {
          const localEntry = await tryStatLocal(rawPath);
          if (localEntry) {
            if (reqId !== chatFileLinkReqRef.current) return;
            setChatFileLinkStatus(null);
            setChatFilePreview({ file: localEntry, source: 'local' });
            return;
          }
        }
        if (reqId !== chatFileLinkReqRef.current) return;
        if (!entry) {
          throw lastErr || new Error(`未在集群找到文件：${rawPath}`);
        }
        setChatFileLinkStatus(null);
        if (entry.kind === 'directory') {
          if (onOpenRemoteFolder) {
            onOpenRemoteFolder(entry.path, targetSessionId);
          } else {
            setChatFileLinkStatus({ kind: 'error', text: `该链接指向集群目录：${entry.path}` });
          }
          return;
        }
        setChatFilePreview({ file: entry, source: 'remote', sessionId: targetSessionId });
        return;
      }

      // 本地路径或未连接集群时的本地工作台
      const localEntry = await tryStatLocal(rawPath);
      if (reqId !== chatFileLinkReqRef.current) return;
      if (localEntry) {
        setChatFileLinkStatus(null);
        if (localEntry.kind === 'directory') {
          if (onOpenRemoteFolder) {
            onOpenRemoteFolder(localEntry.path, 'local');
          } else {
            setChatFileLinkStatus({ kind: 'error', text: `该链接指向本地目录：${localEntry.path}` });
          }
          return;
        }
        setChatFilePreview({ file: localEntry, source: 'local' });
        return;
      }
      if (rawPath.startsWith('/') && !isWindowsAbsolutePath(rawPath)) {
        setChatFileLinkStatus({
          kind: 'error',
          text: `未在本地找到 ${rawPath}；该路径位于集群上，请先连接或切换到对应集群后点击预览。`,
        });
        return;
      }
      setChatFileLinkStatus({ kind: 'error', text: `未找到本地文件：${rawPath}` });
    } catch (err) {
      if (reqId !== chatFileLinkReqRef.current) return;
      setChatFileLinkStatus({ kind: 'error', text: toDisplayError(err, `无法预览文件：${rawPath}`) });
    }
  }, [sessionId, workflowRunDir, onOpenRemoteFolder]);

  const handleOpenStreamingFileLink = useCallback(
    (request: ChatFileLinkRequest) => { void handleOpenChatFileLink(request); },
    [handleOpenChatFileLink],
  );
  const lastConversationalMessage = [...messages].reverse().find(message => message.role !== 'system' && message.content.trim());
  const suggestionContextText = messages.slice(-8).map(m => m.content).join('\n');
  const interactiveQuestionIndex = useMemo(() => {
    if (!pendingAsk?.transcript) return -1;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'assistant' && messages[i].content === pendingAsk.transcript) return i;
    }
    return -1;
  }, [messages, pendingAsk?.transcript]);
  const followUpSuggestions = !isAiLoading && !isStreaming && !pendingAsk && lastConversationalMessage?.role === 'assistant'
    ? buildFollowUpSuggestions(lastConversationalMessage.content, isEnglish, suggestionContextText)
    : [];

  const desktopProviders = !!window.traceDesktop && !isPublicWeb() && !IS_COMPETITION_EDITION;
  const modelLabel = savedAiProfile.provider === 'ollama' ? (isEnglish ? 'Local' : '本机')
    : savedAiProfile.provider === 'step-plan' ? 'Step Plan'
    : savedAiProfile.provider === 'deepseek' && hasTeamDeepSeek()
      ? providerChoice(savedAiProfile) === 'team-deepseek' ? (isEnglish ? 'Team default' : '团队默认') : (isEnglish ? 'Personal' : '个人')
      : null;
  const modelBusy = !!(isAiLoading || isStreaming || savingAiSettings || pendingAsk || pendingPlanReview);
  const desktopPanel = !desktopProviders ? null : aiProvider === 'ollama' ? (
    <LocalModelsPanel english={isEnglish} installState={modelInstall} disabled={modelBusy || modelInstall?.phase === 'installing'}
      activeModel={savedAiProfile.provider === 'ollama' ? savedAiProfile.model : ''}
      onUse={model => { setAiSettingsError(''); return installAndUseLocalModel(model, isEnglish); }} />
  ) : aiProvider === 'step-plan' ? (
    <StepPlanSettings ref={stepPlanRef} english={isEnglish} model={aiModel}
      onModelChange={setAiModel} disabled={modelBusy}
      onRemoved={() => {
        providerDrafts.current.delete('step-plan');
        setAiApiKey('');
        removeStepPlanProfile(sessionId);
      }} />
  ) : null;
  const openProvider = (provider: 'step-plan' | 'ollama') => {
    if (provider !== aiProvider) changeAiProvider(provider);
    setShowSettings(true);
  };

  //  Render 
  if (!isOpen) return null;

  return (
    <div className={`relative h-full flex flex-col bg-scholar-900 ${workspaceLayout ? 'trace-chat-workspace' : 'border-r border-scholar-700'}`}>
      {!workspaceLayout && <>
      {/* 主工作台使用轻量标题栏；旧侧栏模式仍保留原标签导航。 */}
      <div className={`border-b border-scholar-700 bg-scholar-900 flex items-center justify-between gap-2 shrink-0 ${workspaceLayout ? 'h-14 px-5' : 'px-2 py-2'}`}>
        {workspaceLayout ? (
          <div className="lab-chat-title min-w-0">
            <div className="flex items-center gap-2">
              {activeTab !== 'chat' && (
                <button type="button" onClick={() => setActiveTab('chat')} className="text-xs text-accent hover:underline">返回对话</button>
              )}
              <h1 className="truncate text-sm font-semibold text-scholar-50">{activeTab === 'skills' ? '技能库' : 'AI 工作台'}</h1>
            </div>
            {activeTab === 'chat' && <p className="mt-0.5 text-[10px] text-scholar-500">对话、文件与流程保持在同一个任务上下文中</p>}
          </div>
        ) : (
        <div className="flex bg-scholar-800 rounded-lg p-0.5 gap-0.5 min-w-0 overflow-x-auto shrink">
          <button
            onClick={() => setActiveTab('chat')}
            className={`px-2 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              activeTab === 'chat' ? 'bg-scholar-900 text-scholar-50 shadow-sm' : 'text-scholar-400 hover:text-scholar-200'
            }`}
          >
            <Bot className="w-3.5 h-3.5 shrink-0" /> AI 助理
          </button>
          <button
            onClick={() => { setActiveTab('skills'); loadSkills(); }}
            className={`px-2 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              activeTab === 'skills' ? 'bg-scholar-900 text-scholar-50 shadow-sm' : 'text-scholar-400 hover:text-scholar-200'
            }`}
          >
            <Brain className="w-3.5 h-3.5 shrink-0" /> {t(`技能库 (${skills.length})`)}
          </button>
          {!workspaceLayout && (
            <button
              onClick={() => setActiveTab('workflows')}
              className={`px-2 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                activeTab === 'workflows' ? 'bg-scholar-900 text-scholar-50 shadow-sm' : 'text-scholar-400 hover:text-scholar-200'
              }`}
            >
              <GitBranch className="w-3.5 h-3.5 shrink-0" /> 流程
            </button>
          )}
        </div>
        )}
        <div className="flex items-center gap-0.5 shrink-0">
          <LanguageToggle />
          {workspaceLayout && onOpenComputeBackend && (
            <button
              type="button"
              onClick={onOpenComputeBackend}
              className="mr-2 flex max-w-[250px] items-center gap-2 rounded-full border border-scholar-700 bg-scholar-950/55 px-3 py-1.5 text-[11px] text-scholar-300 transition-colors hover:border-accent/35 hover:text-scholar-100"
              title="打开计算资源"
            >
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${workspaceTargetConnected ? 'bg-emerald-500' : 'bg-scholar-500'}`} />
              <Cpu className="h-3.5 w-3.5 shrink-0 text-accent" />
              <span className="truncate">{workspaceTargetLabel || '本地 AI'}</span>
            </button>
          )}
          {workspaceLayout && activeTab === 'chat' && (
            <button onClick={() => { setActiveTab('skills'); loadSkills(); }} className="btn-ghost !px-2 !py-1.5 text-xs" aria-label="技能库" title="技能库">
              <Brain className="w-4 h-4" /> <span className="max-md:hidden">{t(`技能库 (${skills.length})`)}</span>
            </button>
          )}
          {isAiSetup && activeTab === 'chat' && (
            <>
              {onNewChat && (
                <button onClick={() => { agentPlanRef.current = null; setAgentPlan(null); onNewChat(); }} className="btn-ghost !px-2 !py-1.5 text-xs" aria-label="新对话" title="新对话">
                  <MessageSquarePlus className="w-4 h-4" /> <span className="max-md:hidden">新对话</span>
                </button>
              )}
              {onSaveToCluster && (
                <button
                  onClick={handleSaveToClusterClick}
                  disabled={saveState === 'saving'}
                  className={`btn-ghost !px-2 !py-1.5 text-xs ${
                    saveState === 'saved' ? '!text-emerald-600' :
                    saveState === 'error' ? '!text-red-600' :
                    saveState === 'saving' ? '!text-accent animate-pulse' : ''
                  }`}
                  aria-label="保存对话到计算资源"
                  title={saveState === 'saved' ? '已保存' : saveState === 'error' ? '保存失败，点击重试' : '保存对话到计算资源'}
                >
                  {saveState === 'saved' ? <Check className="w-4 h-4" /> :
                   saveState === 'saving' ? <Loader2 className="w-4 h-4 animate-spin" /> :
                   <Save className="w-4 h-4" />}
                  <span className="max-md:hidden">保存</span>
                </button>
              )}
              <button onClick={() => setShowSettings(!showSettings)} className="btn-ghost !px-2 !py-1.5 text-xs" data-active={showSettings} aria-label="AI 设置" title="AI 设置">
                <Settings className="w-4 h-4" /> <span className="max-md:hidden">设置</span>
              </button>
            </>
          )}
        </div>
      </div>

      {!workspaceLayout && activeTab === 'chat' && jobStatusBar}

      </>}

      {/* TRACE Lab 工作台模式：同样在主对话顶部渲染集群作业与自动续跑监控条（此前被 {!workspaceLayout} 误隐藏） */}
      {workspaceLayout && activeTab === 'chat' && clusterSessionId && jobStatusBar}

      {/* AI 设置作为全视口侧滑抽屉，避免局限于主区域而裁切居中欢迎文案。 */}
      <AnimatePresence>
        {showSettings && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[70] flex justify-end bg-[rgb(var(--scrim-rgb)/0.38)] backdrop-blur-[2px]"
            onClick={closeSettingsDrawer}
          >
            <motion.div
              initial={{ x: 28, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 28, opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="flex h-full w-[min(440px,92vw)] flex-col border-l border-scholar-700 bg-scholar-900 shadow-lg"
              onClick={event => event.stopPropagation()}
            >
              <div className="flex h-14 shrink-0 items-center justify-between border-b border-scholar-700 px-4">
                <div>
                  <p className="text-sm font-semibold text-scholar-50">AI 与执行设置</p>
                  <p className="mt-0.5 text-[10px] text-scholar-500">模型、规划和命令确认策略</p>
                </div>
                <button type="button" onClick={closeSettingsDrawer} className="btn-icon" aria-label="关闭 AI 设置">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
                <AIProfileFields
                  datalistId="ai-model-options-settings"
                  desktopPanel={desktopPanel}
                  disabled={savingAiSettings}
                  aiProvider={aiProvider}
                  aiApiKey={aiApiKey}
                  aiModel={aiModel}
                  aiBaseUrl={aiBaseUrl}
                  onProviderChange={changeAiProvider}
                  onApiKeyChange={setAiApiKey}
                  onModelChange={setAiModel}
                  onBaseUrlChange={setAiBaseUrl}
                  kimiOAuth={kimiOAuth}
                  onStartKimiOAuth={startKimiOAuth}
                  onLogoutKimiOAuth={logoutKimiOAuth}
                />
                <AgentSettingsFields
                  engine={agentEngine}
                  onEngineChange={setAgentEngine}
                  planningPolicy={agentPlanningPolicy}
                  confirmationPolicy={agentConfirmationPolicy}
                  pathPolicy={agentPathPolicy}
                  maxCommands={agentMaxCommands}
                  maxSteps={agentMaxSteps}
                  planReview={agentPlanReview}
                  answerPolish={agentAnswerPolish}
                  dshReasoningEffort={dshReasoningEffort}
                  dshTodoReminder={dshTodoReminder}
                  dshVersion={dshRuntimeVersion}
                  onPlanningPolicyChange={setAgentPlanningPolicy}
                  onConfirmationPolicyChange={setAgentConfirmationPolicy}
                  onPathPolicyChange={setAgentPathPolicy}
                  onMaxCommandsChange={setAgentMaxCommands}
                  onMaxStepsChange={setAgentMaxSteps}
                  onPlanReviewChange={setAgentPlanReview}
                  onAnswerPolishChange={setAgentAnswerPolish}
                  onDshReasoningEffortChange={setDshReasoningEffort}
                  onDshTodoReminderChange={setDshTodoReminder}
                />
                {!isPublicWeb() && (
                  <div className="rounded-lg border border-scholar-700 bg-scholar-950/60 p-3 space-y-2" data-testid="settings-update-card">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-scholar-100">软件版本与在线更新</p>
                        <p className="text-[10px] text-scholar-400">支持 GitHub Releases 差量增量在线升级与自定义更新源</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setShowSettings(false);
                          window.dispatchEvent(new CustomEvent('trace_lab-open-update-center'));
                        }}
                        className="btn-primary !px-2.5 !py-1 text-xs whitespace-nowrap"
                        data-testid="settings-open-update-btn"
                      >
                        <RefreshCw className="h-3.5 w-3.5" /> 检查更新
                      </button>
                    </div>
                  </div>
                )}
              </div>
              <div className="shrink-0 border-t border-scholar-700 p-4">
                {aiSettingsError && <p role="alert" className="mb-2 text-sm text-[var(--color-danger)]">{aiSettingsError}</p>}
                <button
                  type="button"
                  disabled={savingAiSettings || (!!desktopPanel && (modelBusy || (aiProvider === 'ollama' && (!aiModel || modelInstall?.phase === 'installing'))))}
                  onClick={() => void persistAiProfile()}
                  className="btn-primary w-full justify-center"
                >
                  {savingAiSettings ? '正在保存…' : '保存设置'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Skills panel */}
      {activeTab === 'skills' ? (
        <SkillsPanelInline
          skills={skills}
          onSkillsChange={loadSkills}
          onSaveSkill={handleSaveSkill}
          sessionId={sessionId}
        />
      ) : activeTab === 'workflows' ? (
        /* Workflow panel */
        <WorkflowPanel
          onUseWorkflow={handleUseWorkflow}
          onOpenRunner={setRunnerWorkflow}
          aiProfile={savedAiProfile}
          sessionId={sessionId}
          socket={socket}
        />
      ) : !isAiSetup && !workspaceLayout ? (
        /* AI Setup */
        <div className="flex-1 overflow-y-auto px-6 py-10">
          <div className="mx-auto max-w-2xl">
          <div className="mb-6 text-center">
            <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-lg bg-accent/10 text-accent">
              <Bot className="h-6 w-6" />
            </span>
            <h2 className="text-xl font-semibold text-scholar-50">配置你的 AI 工作台</h2>
            <p className="mt-2 text-sm text-scholar-400">完成一次配置后，就可以直接从对话开始科研计算任务。</p>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              persistAiProfile();
            }}
            className="space-y-4 rounded-lg border border-scholar-700 bg-scholar-950/45 p-5 shadow-sm"
          >
            <AIProfileFields
              datalistId="ai-model-options-setup"
              desktopPanel={desktopPanel}
              disabled={savingAiSettings}
              aiProvider={aiProvider}
              aiApiKey={aiApiKey}
              aiModel={aiModel}
              aiBaseUrl={aiBaseUrl}
              onProviderChange={changeAiProvider}
              onApiKeyChange={setAiApiKey}
              onModelChange={setAiModel}
              onBaseUrlChange={setAiBaseUrl}
              kimiOAuth={kimiOAuth}
              onStartKimiOAuth={startKimiOAuth}
              onLogoutKimiOAuth={logoutKimiOAuth}
              apiKeyRequired
            />
            <details className="lab-setup-advanced">
              <summary>更多执行设置（可选）</summary>
              <p className="lab-empty">可先保留默认设置，之后在侧边“设置”中调整。</p>
            <AgentSettingsFields
              engine={agentEngine}
              onEngineChange={setAgentEngine}
              planningPolicy={agentPlanningPolicy}
              confirmationPolicy={agentConfirmationPolicy}
              pathPolicy={agentPathPolicy}
              maxCommands={agentMaxCommands}
              maxSteps={agentMaxSteps}
              planReview={agentPlanReview}
              answerPolish={agentAnswerPolish}
              dshReasoningEffort={dshReasoningEffort}
              dshTodoReminder={dshTodoReminder}
              dshVersion={dshRuntimeVersion}
              onPlanningPolicyChange={setAgentPlanningPolicy}
              onConfirmationPolicyChange={setAgentConfirmationPolicy}
              onPathPolicyChange={setAgentPathPolicy}
              onMaxCommandsChange={setAgentMaxCommands}
              onMaxStepsChange={setAgentMaxSteps}
              onPlanReviewChange={setAgentPlanReview}
              onAnswerPolishChange={setAgentAnswerPolish}
              onDshReasoningEffortChange={setDshReasoningEffort}
              onDshTodoReminderChange={setDshTodoReminder}
            />
            </details>
            <button type="submit" disabled={savingAiSettings} className="btn-primary w-full">
              {savingAiSettings ? '正在保存…' : '保存并开始'}
            </button>
            {aiSettingsError && <p role="alert" className="text-sm text-[var(--color-danger)]">{aiSettingsError}</p>}
          </form>
          </div>
        </div>
      ) : (
        /* Chat area */
        <div className="flex-1 flex flex-col min-h-0">
          {/* 任务清单面板：有计划时显示进度与当前步骤，无计划整条隐藏 */}
          <div className={workspaceLayout ? 'lab-inline-agent-plan' : undefined}><AgentPlanPanel plan={agentPlan} english={isEnglish} /></div>
          {/* Error banner */}
          {errorMessage && (
            <div className="mx-3 mt-2 p-2 bg-[rgb(var(--danger-rgb)/0.08)] border border-[rgb(var(--danger-rgb)/0.3)] rounded-lg flex items-start gap-2 text-[var(--color-danger)] text-xs shrink-0">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="flex-1">{errorMessage}</div>
              {busyDshSessionId && !isAiLoading ? (
                <button
                  type="button"
                  disabled={isStoppingOldDsh}
                  onClick={() => void handleStopOldDshTask(busyDshNeedsForceRestart)}
                  className="text-xs px-2 py-0.5 rounded bg-[rgb(var(--danger-rgb)/0.14)] hover:bg-[rgb(var(--danger-rgb)/0.22)] text-[var(--color-danger)] shrink-0 font-medium disabled:opacity-50"
                  title={isEnglish ? 'Stop the stuck DSH turn without affecting submitted cluster jobs' : '停止阻塞的旧 DSH 后台回合（不会终止集群作业）'}
                >
                  {isStoppingOldDsh
                    ? (isEnglish ? 'Stopping…' : '正在停止…')
                    : busyDshNeedsForceRestart
                      ? (isEnglish ? 'Force restart DSH' : '强制重启 DSH 引擎')
                      : (isEnglish ? 'Stop old task' : '停止旧任务')}
                </button>
              ) : reconnectRequestId && !isAiLoading ? (
                <button type="button" onClick={() => void runAgentTurn(messagesRef.current, reconnectRequestId)}
                  className="text-xs text-accent hover:underline shrink-0 font-medium">
                  {isEnglish ? 'Reconnect' : '重新连接'}
                </button>
              ) : lastUserTextRef.current && !isAiLoading && (
                <button
                  onClick={() => {
                    setErrorMessage('');
                    void submitToAI(lastUserTextRef.current, { appendUserMessage: false });
                  }}
                  className="text-xs text-accent hover:underline shrink-0 font-medium"
                  title="从已保存的流程或 Agent 进度继续"
                >
                  继续
                </button>
              )}
              <button onClick={() => { setErrorMessage(''); setBusyDshSessionId(''); setBusyDshNeedsForceRestart(false); }} className="text-red-500 hover:text-red-700 shrink-0" aria-label="关闭"><X className="w-3.5 h-3.5" /></button>
            </div>
          )}
          {/* Messages */}
          <div className="relative flex-1 min-h-0 flex flex-col">
          <div ref={messagesContainerRef} onScroll={handleMessagesScroll} data-chat-messages className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-3">
            <div ref={messagesContentRef} className={loadingConversationId || (messages.length === 0 && !isAiLoading) ? "h-full" : "space-y-1"}>
            {loadingConversationId && (
              <div className="flex flex-col items-center justify-center h-full text-scholar-400 text-xs gap-3 px-4">
                <Loader2 className="w-8 h-8 animate-spin text-accent" />
                <p className="text-scholar-300 font-medium">加载对话中...</p>
              </div>
            )}
            {!loadingConversationId && messages.length === 0 && !isAiLoading && workspaceLayout && (
              <div className="lab-chat-start">
                <div className="lab-chat-start-content">
                  <span className="lab-chat-mark"><FlaskConical size={24} strokeWidth={1.5} /></span>
                  <h1>{isEnglish ? 'What are you working on?' : '今天想分析什么？'}</h1>
                  <p>{isEnglish ? 'Describe your question or attach a file to get started.' : '描述你的研究问题，也可以附上要分析的文件。'}</p>
                  <div className="lab-chat-starters">
                    {[
                      ['帮我制定分析计划', 'Help me plan an analysis', '请帮我把研究问题拆成可核对的分析步骤，先问我需要补充哪些信息。'],
                      ['检查数据与样本', 'Check my data and samples', '请帮我检查数据格式、样本信息和质控指标，先列出需要核对的项目。'],
                      ['整理分析结果', 'Summarize results', '请帮我整理分析结果，区分观察、解释和还需验证的结论。'],
                    ].map(([label, english, prompt]) => <button type="button" key={label} onClick={() => {
                      setInputValue(isEnglish ? english : prompt);
                      requestAnimationFrame(() => { autoResizeChatInput(); chatInputRef.current?.focus(); });
                    }}><ArrowUpRight size={14} />{isEnglish ? english : label}</button>)}
                  </div>
                </div>
              </div>
            )}
            {!loadingConversationId && messages.length === 0 && !isAiLoading && !workspaceLayout && (
              <div className="flex flex-col items-center justify-center h-full text-scholar-400 text-xs gap-3 px-4 pb-10">
                <span className="mb-1 flex h-12 w-12 items-center justify-center rounded-lg bg-accent/10 text-accent"><Bot className="w-6 h-6" /></span>
                <p className="text-lg text-scholar-100 font-semibold">今天想完成什么任务？</p>
                <p className="text-center max-w-lg text-sm leading-6">可以先讨论方案，也可以选择左侧文件或流程；需要计算时，TRACE 会调用后台计算资源。</p>
                <div className="grid grid-cols-2 gap-2 w-full max-w-2xl mt-3">
                  {['对当前目录的 FASTQ 文件做质控分析',
                    '查看计算资源作业状态并分析资源使用',
                    '用 BLAST 搜索同源序列',
                    'GO/KEGG 通路富集分析',
                    '查看队列和节点资源'].map((s, i) => (
                    <button
                      key={i}
                      onClick={() => {
                            setInputValue(t(s));
                            requestAnimationFrame(() => autoResizeChatInput());
                          }}
                      className="text-left px-3.5 py-3 bg-scholar-950/45 hover:bg-scholar-800 border border-scholar-700 rounded-lg text-scholar-300 hover:text-scholar-100 transition-colors"
                    >{t(s)}</button>
                  ))}
                </div>
              </div>
            )}
            {messages.length > 0 && (
              <div className="lab-chat-history sticky top-0 z-10 flex items-center justify-between rounded-lg border border-scholar-700 bg-scholar-900/95 [overflow-anchor:none] px-3 py-2 text-xs text-scholar-300">
                <span>{isEnglish ? `${messages.length} records · complete history` : `${messages.length} 条记录 · 完整对话`}</span>
                <button type="button" aria-pressed={expandExecutionDetails} onClick={() => setExpandExecutionDetails(value => !value)} className="text-accent hover:underline">
                  {isEnglish ? (expandExecutionDetails ? 'Collapse execution details' : 'Expand execution details') : (expandExecutionDetails ? '收起执行记录' : '展开执行记录')}
                </button>
              </div>
            )}
            {conversationTimeline.map(item => {
              if (item.type === 'execution') return <ExecutionTrace key={item.key} items={item.items} sessionId={sessionId} workspace={agentWorkspace || undefined} expandDetails={expandExecutionDetails} />;
              const { message, absoluteIndex } = item;
              if (message.role === 'system' && message.content.startsWith(PLAN_DOCUMENT_PREFIX)) {
                const document = readPlanDocument(message.content);
                if (!document || (pendingPlanReview && pendingPlanReview.createdAt === document.createdAt)) return null;
                return <PlanDocumentCard key={document.createdAt} plan={document} english={isEnglish} />;
              }
              if (absoluteIndex === interactiveQuestionIndex && pendingAsk?.key !== deferredQuestionKey) return null;
              const actions = message.role === 'assistant' && onForkFromMessage && (
                <ResponseActions
                  content={stripWorkflowRunDetachedMarkers(stripWorkflowExecutionMarkers(stripWorkflowConfigureDirectives(message.content))).trim()}
                  onFork={() => onForkFromMessage(absoluteIndex)}
                  busy={isAiLoading}
                />
              );
              // 正式流程运行标记：不显示原始协议文本，渲染对话内嵌运行卡
              if (message.role === 'user') {
                const runContext = parseWorkflowExecutionContext(message.content);
                if (runContext) {
                  const stripped = getStrippedMessage(message, stripWorkflowExecutionMarkers);
                  const showCard = runCardIndices.get(workflowRunIdentity(runContext)) === absoluteIndex;
                  return (
                    <div key={absoluteIndex} className="mx-1 mb-3 max-w-[95%]">
                      {stripped && <MessageBubble msg={stripped} index={absoluteIndex} sessionId={sessionId} workspace={agentWorkspace || undefined} workflowRunDir={workflowRunDir} remoteBasePaths={reportContexts.get(absoluteIndex)} onOpenWebPanel={handleOpenWebPanel} onOpenFileLink={handleOpenChatFileLink} expandDetails={expandExecutionDetails} />}
                      {showCard && <WorkflowRunCard
                        context={runContext}
                        sessionId={clusterSessionId}
                        socket={socket}
                        onOpenRemoteFolder={path => onOpenRemoteFolder?.(path, clusterSessionId)}
                        onSendMessage={sendWorkflowMessage}
                        onOpenReport={clusterSessionId && onOpenWebPanel
                          ? path => handleOpenWebPanel({ remotePath: path, sessionId: clusterSessionId, title: '分析报告' })
                          : undefined}
                      />}
                    </div>
                  );
                }
              }
              // 流程配置标记：AI 或匹配 chips 插入，渲染点点点配置卡
              if (message.role !== 'system') {
                const directive = parseWorkflowConfigureDirective(message.content);
                if (directive) {
                  const stripped = getStrippedMessage(message, stripWorkflowConfigureDirectives);
                  return (
                    <div key={absoluteIndex} className="mx-1 mb-3 max-w-[95%] space-y-1.5">
                      {stripped && <MessageBubble msg={stripped} index={absoluteIndex} sessionId={sessionId} workspace={agentWorkspace || undefined} workflowRunDir={workflowRunDir} remoteBasePaths={reportContexts.get(absoluteIndex)} onOpenWebPanel={handleOpenWebPanel} onOpenFileLink={handleOpenChatFileLink} expandDetails={expandExecutionDetails} />}
                      <WorkflowConfigCard
                        workflowId={directive.workflowId}
                        sessionId={clusterSessionId}
                        onPickRemoteFolder={onPickRemoteFolder}
                        onSendMessage={sendWorkflowMessage}
                        onOpenRunner={setRunnerWorkflow}
                      />
                      {actions}
                    </div>
                  );
                }
              }
              return <div key={absoluteIndex}><MessageBubble msg={message} index={absoluteIndex} sessionId={sessionId} workspace={agentWorkspace || undefined} workflowRunDir={workflowRunDir} remoteBasePaths={reportContexts.get(absoluteIndex)} onOpenWebPanel={handleOpenWebPanel} onOpenFileLink={handleOpenChatFileLink} expandDetails={expandExecutionDetails} />{actions}</div>;
            })}

            <div className="space-y-1 [overflow-anchor:none]">
            {/* Streaming preview */}
            {(isStreaming && !pendingAsk && !pendingPlanReview) && (() => {
              const hasStreamingThoughts = streamingThoughtSteps.length > 0 || Boolean(streamingReasoning.trim());
              const liveSteps = streamingThoughtSteps.length > 0
                ? streamingThoughtSteps
                : (streamingReasoning.trim() ? [{ step: 1, content: streamingReasoning }] : []);
              const isActivelyThinking = hasStreamingThoughts && (!streamingContent.trim() || liveSteps.length > 0);
              const isThinkingPanelOpen = streamingReasoningOpen ?? isActivelyThinking;
              return (
              <div className="flex flex-col items-start mb-3">
                <div data-streaming-bubble="true" className="p-2.5 rounded-lg max-w-[95%] w-full bg-scholar-800 text-scholar-100 border border-scholar-700/60">
                  {hasStreamingThoughts && (
                    <div data-streaming-reasoning="true" className="mb-2.5 rounded-lg border border-scholar-700/70 bg-scholar-950/35 px-2.5 py-2">
                      <button
                        type="button"
                        onClick={() => setStreamingReasoningOpen(!isThinkingPanelOpen)}
                        className="flex w-full items-center gap-1.5 text-left text-[11px] text-accent hover:text-scholar-100 select-none"
                      >
                        {isThinkingPanelOpen ? <ChevronDown className="w-3.5 h-3.5 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 shrink-0" />}
                        <Brain className={`w-3.5 h-3.5 shrink-0 ${isActivelyThinking ? 'animate-pulse' : ''}`} />
                        <span className="font-medium">
                          {isActivelyThinking
                            ? (isEnglish ? `Thinking · Step ${liveSteps.length}` : `正在思考 · 第 ${liveSteps.length} 步`)
                            : (isEnglish ? `Reasoning · ${liveSteps.length} ${liveSteps.length === 1 ? 'step' : 'steps'}` : `思考过程 · 共 ${liveSteps.length} 步`)}
                        </span>
                        <span className="ml-auto text-[10px] text-scholar-400">
                          {isThinkingPanelOpen
                            ? (isEnglish ? 'Collapse' : '收起')
                            : (isEnglish ? 'Expand' : '点击展开')}
                        </span>
                      </button>
                      {isThinkingPanelOpen && (
                        <div
                          ref={streamingReasoningBoxRef}
                          data-user-content="true"
                          className="mt-2 max-h-64 overflow-y-auto space-y-2 pr-1"
                        >
                          {liveSteps.map((stepItem, idx) => (
                            <div key={stepItem.step ?? idx} className="bg-scholar-900/65 border border-scholar-700/60 rounded-md p-2 text-[11px] leading-relaxed text-scholar-300 whitespace-pre-wrap break-words">
                              {liveSteps.length > 1 && (
                                <div className="text-[10px] text-accent/85 mb-1 font-medium">
                                  {isEnglish ? `Step ${idx + 1}` : `第 ${idx + 1} 步`}
                                </div>
                              )}
                              {stepItem.content}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {streamingContent && (
                    <div data-user-content="true"><MarkdownMessage content={streamingContent} onOpenWebPanel={handleOpenWebPanel} onOpenFileLink={handleOpenStreamingFileLink} sessionId={sessionId} workspace={agentWorkspace || undefined} /></div>
                  )}
                  <div className="flex items-center gap-2 mt-2 text-scholar-400">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span className="text-xs">{t(aiStatus)}</span>
                  </div>
                </div>
              </div>
              );
            })()}

            {/* Loading indicator (non-streaming) */}
            {isAiLoading && !isStreaming && !pendingAsk && !pendingPlanReview && (
              <div className="flex items-start mb-3">
                <div className="p-2.5 rounded-lg bg-scholar-800 border border-scholar-700/60 text-scholar-300 flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> {t(aiStatus)}
                </div>
              </div>
            )}

          {pendingPlanReview && (
            <PlanReviewCard
              key={pendingPlanReview.id}
              review={pendingPlanReview}
              english={isEnglish}
              busy={planReviews.busy}
              error={planReviews.error}
              onDecide={planReviews.decide}
            />
          )}
            {pendingAsk?.fields ? <QuestionForm key={pendingAsk.key} fields={pendingAsk.fields}
              english={isEnglish} busy={userQuestions.busy} error={userQuestions.error}
              open={pendingAsk.key !== deferredQuestionKey} prompt={pendingAsk.question} draft={pendingAsk.draft}
              onDefer={() => setDeferredQuestionKey(pendingAsk.key)} onReply={userQuestions.reply} onPickPath={onPickRemoteFolder} />
              : pendingAsk && <AIQuestionDialog key={pendingAsk.key} question={pendingAsk} english={isEnglish} open={pendingAsk.key !== deferredQuestionKey}
            busy={userQuestions.busy} error={userQuestions.error} count={userQuestions.count}
            onReply={userQuestions.reply} onPickPath={onPickRemoteFolder} onDefer={() => setDeferredQuestionKey(pendingAsk.key)} />}
            {followUpSuggestions.length > 0 && (
              <div className="ml-1 mb-3 max-w-[95%]">
                <p className="text-xs text-scholar-400 mb-1.5">
                  {isEnglish ? 'You can choose a next step:' : '你可以选择下一步：'}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {followUpSuggestions.map(option => (
                    <button
                      key={option}
                      type="button"
                      onClick={() => void submitToAI(option, { appendUserMessage: true })}
                      className="px-2.5 py-1.5 text-xs rounded-full border border-accent/25 bg-accent/5 text-accent hover:bg-accent/15 transition-colors"
                    >
                      {option}
                    </button>
                  ))}
                </div>
              </div>
            )}

            </div>
            </div>
          </div>
          {/* 上翻阅读时的"回到底部"直达按钮:新消息落地自动贴底后消失 */}
          {!atBottom && (
            <button type="button" onClick={jumpToBottom}
              className="absolute bottom-4 right-4 z-10 flex items-center gap-1.5 rounded-full border border-accent/50 bg-scholar-900/95 px-3 py-1.5 text-xs text-accent shadow-lg shadow-black/40 hover:bg-scholar-800">
              <ArrowDown className="w-3.5 h-3.5" />{isEnglish ? 'Back to bottom' : '回到底部'}
            </button>
          )}
          </div>

          {/* 信任全部 / 命令审批 / 挂起问答提示条：Lab 模式下与对话正文同宽居中 */}
          <div className={workspaceLayout ? 'mx-auto w-full max-w-[810px] shrink-0' : 'shrink-0'}>
          {confirmMode === 'trust_all' && !pendingCommand && (
            <div className="mx-3 mb-1 flex items-center gap-1.5 text-[10px] text-scholar-400">
              <ShieldCheck className="w-3 h-3 text-accent" />
              <span>{isEnglish ? 'Routine commands are trusted; high-risk operations still require one-shot confirmation.' : '已信任常规命令，高风险操作仍需单次确认。'}</span>
              <button type="button" onClick={() => applyConfirmMode('ask')} className="text-accent hover:underline">取消信任</button>
            </div>
          )}

          {/*  Confirmation Dialog  */}
          {commandApprovals.notice && !pendingCommand && (
            <div role="status" className="mx-3 mb-2 text-xs text-scholar-300">{commandApprovals.notice}</div>
          )}
          {pendingCommand && (
            <div role="dialog" aria-label={isEnglish ? 'Command approval' : '命令确认'} data-testid="command-approval"
              className="mx-3 mb-2 p-3 bg-accent/5 border border-accent/30 rounded-lg overflow-hidden">
              <div className="flex items-start gap-2 mb-2">
                <AlertCircle className="w-4 h-4 text-accent shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0 overflow-hidden">
                  <p className="text-sm text-accent font-medium">{isEnglish ? 'Command approval' : '命令确认'}
                    {commandApprovals.count > 1 ? ` (${commandApprovals.count})` : ''}</p>
                  <p className="text-xs text-scholar-300 mt-1">{commandApprovals.pending?.risk === 'destructive'
                    ? isEnglish ? 'High-risk operation. Review the exact target; permission applies to this command only.' : '高风险操作，请核对准确目标；允许仅对本条命令生效。'
                    : isEnglish ? 'Awaiting your decision. No permission has been granted.' : '正在等待你的确认，尚未授予执行许可。'}</p>
                  {pendingCommandDirWarning && (
                    <p className="text-[10px] text-[var(--color-danger)] mt-1">⚠ 命令可能访问工作目录以外的路径</p>
                  )}
                  <pre data-user-content="true" className="trace-code-surface mt-1.5 p-2.5 rounded-md text-xs overflow-x-auto max-h-28 overflow-y-auto whitespace-pre-wrap break-all leading-relaxed">
                    {pendingCommand}
                  </pre>
                </div>
              </div>
              {commandApprovals.error && <p role="alert" className="text-xs text-[var(--color-danger)] mb-2">{commandApprovals.error}</p>}
              <div className="flex gap-2 justify-end">
                <button disabled={commandApprovals.busy} onClick={() => void commandApprovals.decide(commandApprovals.pending!.id, 'reject')}
                  className="px-3 py-1.5 text-xs bg-[rgb(var(--danger-rgb)/0.15)] text-[var(--color-danger)] border border-[rgb(var(--danger-rgb)/0.3)] rounded-lg hover:bg-[rgb(var(--danger-rgb)/0.25)] transition-colors">
                  {isEnglish ? 'Reject' : '拒绝'}
                </button>
                {commandApprovals.pending?.risk !== 'destructive' && commandApprovals.pending?.risk !== 'unknown' && <button disabled={commandApprovals.busy} onClick={() => void commandApprovals.decide(commandApprovals.pending!.id, 'trust')}
                  title={isEnglish ? 'Allow this command and trust future routine commands; high-risk operations still need confirmation.' : '允许本条并信任后续常规命令；高风险操作仍需单次确认。'}
                  className="px-3 py-1.5 text-xs bg-scholar-900 text-scholar-200 border border-scholar-600 rounded-lg hover:bg-scholar-800 transition-colors">
                  {isEnglish ? 'Trust routine commands' : '信任常规命令'}
                </button>}
                <button disabled={commandApprovals.busy} onClick={() => void commandApprovals.decide(commandApprovals.pending!.id, 'execute')}
                  className="px-3 py-1.5 text-xs bg-accent/15 text-accent border border-accent/30 rounded-lg hover:bg-accent/25 font-medium transition-colors">
                  {commandApprovals.busy ? isEnglish ? 'Sending…' : '正在送达…' : isEnglish ? 'Allow once' : '允许本次'}
                </button>
              </div>
            </div>
          )}


          {userQuestions.notice && !pendingAsk && <p role="status" className="mx-3 mb-2 text-xs text-scholar-300">{userQuestions.notice}</p>}
          {planReviews.notice && !pendingPlanReview && <p role="status" className="mx-3 mb-2 text-xs text-scholar-300">{planReviews.notice}</p>}
          {pendingAsk && pendingAsk.key === deferredQuestionKey && <div className="mx-3 mb-2 flex items-center justify-between gap-2 rounded-lg border border-accent/30 bg-accent/5 p-3">
            <div className="min-w-0">
              <p className="text-sm text-scholar-200">{userQuestions.busy
                ? isEnglish ? 'Sending your answer…' : '正在送达你的回答…'
                : isEnglish ? 'The agent is waiting for your answer.' : 'Agent 正在等待你的回答。'}</p>
              {userQuestions.error && <p role="alert" className="mt-1 text-sm text-[var(--color-danger)]">{userQuestions.error}</p>}
            </div>
            <button type="button" onClick={() => setDeferredQuestionKey('')} className="px-3 py-1.5 text-sm text-accent">{isEnglish ? 'Answer question' : '回答问题'}</button>
          </div>}
          </div>


          {/* Input */}
          <div data-chat-composer className="px-3 pt-2 pb-4 shrink-0 bg-gradient-to-t from-scholar-900 via-scholar-900 to-scholar-900/80">
            {desktopProviders && workspaceLayout && modelInstall && !showSettings && (
              <div className="lab-chat-setup-note" role="status" data-i18n-skip="true">
                <span className="min-w-0 break-words text-scholar-100">
                  <strong>{modelInstall.model}</strong> · {t(modelInstall.message)}
                </span>
                {modelInstall.phase !== 'active' && (
                  <button type="button" onClick={() => openProvider('ollama')}>
                    {modelInstall.phase === 'installing' ? (isEnglish ? 'View progress' : '查看进度') : (isEnglish ? 'Manage models' : '管理模型')}
                  </button>
                )}
                {modelInstall.phase !== 'installing' && <button type="button" aria-label={isEnglish ? 'Dismiss' : '关闭提示'}
                  onClick={localModelInstall.dismiss}><X size={14}/></button>}
              </div>
            )}
            {workspaceLayout && !isAiSetup && modelInstall?.phase !== 'installing' && <div className="lab-chat-setup-note">
              {desktopProviders ? <div className="flex flex-wrap items-center gap-3">
                {window.traceDesktop?.localModels && <button type="button" onClick={() => openProvider('ollama')}>
                  <Cpu size={14}/>{isEnglish ? 'Install local model' : '安装本地模型'}
                </button>}
                <button type="button" onClick={() => openProvider('step-plan')}>Step Plan</button>
              </div> : <span>{isEnglish ? 'Connect an AI service to send messages.' : '连接 AI 服务后即可发送消息。'}</span>}
              <button type="button" onClick={() => setShowSettings(true)}>{isEnglish ? 'Set up AI' : '配置 AI'} <ArrowUpRight size={13} /></button>
            </div>}
            {/* 关键词匹配到的流程 */}
            {wfMatches.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 mb-2">
                <span className="text-[10px] text-scholar-400">匹配流程:</span>
                {wfMatches.map(w => (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => {
                      // 点击不再发送文本协议，改为向对话插入一张流程配置卡（与 AI 输出标记同一条渲染通路）
                      setWfMatches([]);
                      const directive = formatWorkflowConfigureDirective({ workflowId: w.id });
                      addMessage({
                        role: 'assistant',
                        content: isEnglish
                          ? `Matched workflow "${t(w.name)}"${w.description ? `: ${t(w.description)}` : ''}. Confirm parameters and inputs in the card below, then click "Confirm and run".\n${directive}`
                          : `匹配到流程「${w.name}」${w.description ? `：${w.description}` : ''}。请在下方卡片中确认参数与输入，点"确认运行"即可开始。\n${directive}`,
                      });
                    }}
                    className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-full bg-accent/10 text-accent border border-accent/25 hover:bg-accent/20 transition-colors"
                    title={w.description ? t(w.description) : undefined}
                  >
                    <GitBranch className="w-3 h-3" /> {t(w.name)}
                  </button>
                ))}
              </div>
            )}
            {/* 智能体引擎快捷切换栏：即时生效并持久化，无需进深层抽屉也不被 API Key 校验阻塞 */}
            {(!workspaceLayout || isAiSetup) && !IS_COMPETITION_EDITION && !isPublicWeb() && (
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]" data-testid="quick-agent-engine-bar">
                <div className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
                  <span className="text-scholar-400">智能体引擎</span>
                  <select
                    aria-label="快捷切换智能体引擎"
                    data-testid="quick-agent-engine-select"
                    value={agentEngine}
                    disabled={isStreaming}
                    onChange={e => handleQuickEngineChange(e.target.value as AgentEnginePreference)}
                    className="rounded-md border border-scholar-700 bg-scholar-900/80 px-2 py-0.5 text-[11px] text-scholar-100 focus:border-accent focus:outline-none disabled:opacity-50"
                  >
                    <option value="auto">智能选择（原生推荐）</option>
                    <option value="native">TRACE 原生智能体</option>
                    <option value="dsh">{dshRuntimeVersion ? `DSH 智能体 (v${dshRuntimeVersion})` : 'DSH 智能体'}</option>
                    <option value="langgraph">LangGraph 智能体</option>
                  </select>
                  {desktopProviders && modelLabel && (
                    <button type="button" className="rounded-md border border-scholar-700 px-2 py-0.5 font-medium text-accent"
                      onClick={() => setShowSettings(true)}>
                      {modelLabel} · {savedAiProfile.model}
                    </button>
                  )}
                  {agentEngine === 'dsh' && clusterSessionId && savedAiProfile.provider === 'deepseek' && (
                    <div className="inline-flex flex-wrap items-center gap-1" data-testid="dsh-030-quick-tools">
                      <select
                        aria-label="DSH 推理深度"
                        data-testid="dsh-reasoning-effort-select"
                        value={dshReasoningEffort}
                        disabled={isStreaming}
                        onChange={e => handleQuickDshEffortChange(e.target.value as DshReasoningEffort)}
                        title="DSH 0.3.0 推理深度"
                        className="rounded-md border border-scholar-700 bg-scholar-900/80 px-1.5 py-0.5 text-[10px] text-scholar-200 focus:border-accent focus:outline-none disabled:opacity-50"
                      >
                        <option value="high">推理: 高</option>
                        <option value="max">推理: 极致</option>
                        <option value="low">推理: 低</option>
                        <option value="off">推理: 关</option>
                      </select>
                      <button
                        type="button"
                        disabled={isStreaming || isChatInputDisabled}
                        onClick={() => {
                          setInputValue(prev => (prev.trim().startsWith('/plan') ? prev : `/plan ${prev.trim()}`));
                          requestAnimationFrame(() => { autoResizeChatInput(); chatInputRef.current?.focus(); });
                        }}
                        title="进入 DSH 0.3.0 原生 /plan 任务规划模式（先勘察并制定详细方案，确认后再执行）"
                        className="rounded-md border border-scholar-700/80 bg-scholar-900/70 px-1.5 py-0.5 text-[10px] text-scholar-300 hover:border-accent/50 hover:text-accent transition-colors disabled:opacity-40"
                      >
                        /plan 规划
                      </button>
                      <button
                        type="button"
                        disabled={isStreaming || isChatInputDisabled}
                        onClick={() => void submitToAI('/compact', { appendUserMessage: true })}
                        title="执行 DSH 0.3.0 原生 /compact 压缩早期上下文并生成摘要"
                        className="rounded-md border border-scholar-700/80 bg-scholar-900/70 px-1.5 py-0.5 text-[10px] text-scholar-300 hover:border-accent/50 hover:text-accent transition-colors disabled:opacity-40"
                      >
                        /compact 压缩
                      </button>
                      <button
                        type="button"
                        disabled={isStreaming || isChatInputDisabled}
                        onClick={() => {
                          setInputValue(prev => (prev.trim().startsWith('/goal') ? prev : `/goal ${prev.trim()}`));
                          requestAnimationFrame(() => { autoResizeChatInput(); chatInputRef.current?.focus(); });
                        }}
                        title="使用 DSH 0.3.0 原生 /goal 启动多轮目标自主推进"
                        className="rounded-md border border-scholar-700/80 bg-scholar-900/70 px-1.5 py-0.5 text-[10px] text-scholar-300 hover:border-accent/50 hover:text-accent transition-colors disabled:opacity-40"
                      >
                        /goal 目标
                      </button>
                      <button
                        type="button"
                        disabled={isStreaming || isChatInputDisabled}
                        onClick={() => {
                          const prefix = isEnglish
                            ? 'Use the built-in office skill and document_* tools to handle this document (Word/PPT/Excel/PDF): '
                            : '请使用内置 office 技能与 document_* 工具处理文档（Word/PPT/Excel/PDF）：';
                          setInputValue(prev => (prev.trim() ? `${prefix}${prev.trim()}` : prefix));
                          requestAnimationFrame(() => { autoResizeChatInput(); chatInputRef.current?.focus(); });
                        }}
                        title="调用 DSH 0.3.0 内置 /office 技能与 document_* 工具处理 Word/PPT/Excel/PDF"
                        className="rounded-md border border-scholar-700/80 bg-scholar-900/70 px-1.5 py-0.5 text-[10px] text-scholar-300 hover:border-accent/50 hover:text-accent transition-colors disabled:opacity-40"
                      >
                        /office 文档
                      </button>
                    </div>
                  )}
                  {agentEngine === 'dsh' && (!clusterSessionId || savedAiProfile.provider !== 'deepseek') && (
                    <span className="text-[10px] text-[var(--color-warn)]">
                      {!clusterSessionId
                        ? '本地模式自动回退原生引擎'
                        : `需 DeepSeek 服务商（当前 ${savedAiProfile.provider} 将回退原生）`}
                    </span>
                  )}
                  {agentEngine === 'langgraph' && (!clusterSessionId || savedAiProfile.provider === 'kimi-oauth' || savedAiProfile.provider === 'gemini') && (
                    <span className="text-[10px] text-[var(--color-warn)]">
                      {!clusterSessionId
                        ? '本地模式自动回退原生引擎'
                        : `当前 ${savedAiProfile.provider} 自动回退原生`}
                    </span>
                  )}
                </div>
              </div>
            )}
            {/* Agent 本地工作区：仅本地模式显示，避免连接 HPC 集群时干扰 */}
            {!clusterSessionId && (!workspaceLayout || isAiSetup) && !IS_COMPETITION_EDITION && !isPublicWeb() && (
              <div className="mb-2">
                {needsAgentWorkspaceHint(sessionId, agentWorkspace) && (
                  <div className="mb-1 text-[10px] text-[var(--color-warn)]">
                    {t('本地文件分析需要指定工作区目录')}
                  </div>
                )}
                <div className="flex items-center gap-1.5">
                {window.traceDesktop?.dialog ? (
                  <>
                    <button
                      type="button"
                      onClick={() => void handlePickAgentWorkspace()}
                      className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-md bg-scholar-800 text-scholar-300 border border-scholar-700 hover:text-scholar-100 hover:border-scholar-500 transition-colors shrink-0"
                      title={t('工作区（dsh 引擎本地工具的落点目录）')}
                    >
                      <FolderOpen className="w-3 h-3" /> {t('添加工作文件夹')}
                    </button>
                    <div className="flex min-w-0 flex-1 flex-wrap gap-1">
                      {agentWorkspaces.length > 0 ? agentWorkspaces.map(workspace => (
                        <span key={workspace} data-user-content="true" className="inline-flex max-w-[240px] items-center gap-1 rounded bg-scholar-800 px-1.5 py-0.5 text-[10px] text-scholar-300" title={workspace}>
                          <span className="truncate">{workspace.length > 34 ? `…${workspace.slice(-33)}` : workspace}</span>
                          <button type="button" onClick={() => handleRemoveAgentWorkspace(workspace)} className="text-scholar-500 hover:text-scholar-100" aria-label={t('清除')}>
                            <X className="h-2.5 w-2.5" />
                          </button>
                        </span>
                      )) : (
                        <span className="text-[10px] text-scholar-400">{t('未设置工作区（默认数据目录）')}</span>
                      )}
                    </div>
                    {agentWorkspaces.length > 0 && (
                      <button
                        type="button"
                        onClick={handleClearAgentWorkspace}
                        className="text-scholar-500 hover:text-scholar-300 shrink-0"
                        title={t('清除')}
                        aria-label={t('清除')}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </>
                ) : (
                  <input
                    key={agentWorkspaces.join('|')}
                    type="text"
                    defaultValue=""
                    onBlur={e => handleWorkspaceInputBlur(e.target.value)}
                    placeholder={t('添加本地工作区路径；多个路径用分号分隔')}
                    title={t('工作区（dsh 引擎本地工具的落点目录）')}
                    className="flex-1 min-w-0 bg-scholar-950 border border-scholar-700 rounded-md px-2 py-1 text-[11px] text-scholar-300 placeholder-scholar-500 focus:outline-none focus:ring-1 focus:ring-accent/50 focus:border-accent"
                  />
                )}
                {workspaceError && (
                  <span className="text-[10px] text-red-500 shrink-0">{workspaceError}</span>
                )}
                </div>
              </div>
            )}
            {/* 附件 chips：quiet pill（细发丝边框 + 低饱和底、× 悬停才显现）——参照 OpenMAIC composer-pill 的登记法 */}
            {attachments.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 mb-2" data-testid="chat-attachments">
                {attachments.map(item => (
                  <span
                    key={item.id}
                    className="group inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-full border border-scholar-700/60 bg-scholar-800/45 text-scholar-300"
                    title={item.refPath} data-user-content="true"
                  >
                    <Paperclip className="w-3 h-3 text-accent shrink-0" />
                    <span className="max-w-[180px] truncate">{item.name}</span>
                    <button
                      type="button"
                      onClick={() => removeAttachment(item.id)}
                      aria-label={`${t('移除附件')}: ${item.name}`}
                      className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-scholar-500 hover:text-scholar-100 shrink-0 transition-opacity"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            {attachmentError && (
              <div className="mb-1 text-[10px] text-[var(--color-warn)]" data-testid="chat-attachment-error">{attachmentError}</div>
            )}
            {/* 输入区：参照 OpenMAIC composer 的处理——聚焦时给一条 accent 描边 + 轻微上浮 + 分层投影，
                让"当前唯一该被注意的控件"有明确的 focused state */}
            <form
              onSubmit={handleSubmit}
              onClick={e => {
                if (e.target === e.currentTarget && !isChatInputDisabled) {
                  chatInputRef.current?.focus();
                }
              }}
              className="flex items-end gap-2 rounded-xl border border-scholar-600/70 bg-scholar-950/70 p-2 shadow-[0_1px_2px_rgb(var(--scrim-rgb)/0.18)] transition-all duration-150 focus-within:-translate-y-px focus-within:border-accent/70 focus-within:shadow-[0_0_0_1px_rgb(var(--accent-rgb)/0.45),0_1px_2px_rgb(var(--scrim-rgb)/0.18),0_10px_30px_-12px_rgb(var(--accent-rgb)/0.30)]"
            >
              <input
                ref={attachmentInputRef}
                type="file"
                multiple
                className="hidden"
                data-testid="chat-attachment-input"
                onChange={e => {
                  void handleAttachmentFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={handleAttachClick}
                disabled={isChatInputDisabled || attachmentBusy}
                className="p-2 rounded-lg text-scholar-400 hover:text-scholar-100 hover:bg-scholar-800 transition-colors disabled:opacity-40"
                title={t('添加附件')}
                aria-label={t('添加附件')}
              >
                {attachmentBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Paperclip className="w-4 h-4" />}
              </button>
              <textarea
                ref={chatInputRef}
                rows={1}
                value={inputValue}
                onChange={e => handleInputChange(e.target.value)}
                onKeyDown={e => {
                  if (shouldSubmitOnKey({ key: e.key, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing })) {
                    e.preventDefault();
                    void submitChatInput();
                  }
                }}
                placeholder={(pendingAsk?.fields?.length ?? 0) > 1 ? (isEnglish ? 'Answer the questions above…' : '请在上方逐项选择并提交回答…') : workspaceLayout ? (isEnglish ? 'Describe your task…' : '输入研究问题或任务描述…') : '输入任务描述...'}
                aria-label={isEnglish ? 'Task message' : '任务消息'}
                className="flex-1 min-h-[36px] bg-transparent border-0 rounded-md px-2 py-2 text-sm leading-5 text-scholar-50 resize-none overflow-y-auto max-h-48 focus:outline-none"
                disabled={isChatInputDisabled}
              />
              {isAiLoading ? (
                <button
                  type="button"
                  onClick={handleStop}
                  className="bg-[var(--color-danger)] hover:brightness-90 text-white p-2.5 rounded-md transition-all"
                  title={isEnglish ? 'Stop' : '停止'}
                  aria-label={isEnglish ? 'Stop' : '停止'}
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                </button>
              ) : null}
              <button
                type="submit"
                disabled={(!inputValue.trim() && attachments.length === 0) || isChatInputDisabled}
                className="bg-accent text-[var(--lab-on-primary,#fff)] p-2.5 rounded-md disabled:opacity-40 hover:bg-accent-dark transition-colors"
                title={isEnglish ? 'Send' : '发送'}
                aria-label={isEnglish ? 'Send' : '发送'}
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
            {isAiLoading && (
              <p className="text-xs text-scholar-400 mt-1 text-center">
                {t(aiStatus)}{isEnglish
                  ? ' — You can stop at any time; an AI timeout will not disconnect the compute resource.'
                  : '，可随时停止；AI 超时不会断开计算资源'}
              </p>
            )}
            {steerNotice && (
              <p role="status" className="text-xs text-accent mt-1 text-center">{steerNotice}</p>
            )}
          </div>
        </div>
      )}

      {/* 对话文件链接打开状态 / 错误提示条 */}
      {chatFileLinkStatus && (
        <div
          role={chatFileLinkStatus.kind === 'error' ? 'alert' : 'status'}
          className={`fixed bottom-5 right-5 z-[65] flex max-w-md items-center gap-2 rounded-lg border px-3 py-2 text-xs shadow-xl ${
            chatFileLinkStatus.kind === 'error'
              ? 'border-amber-500/40 bg-scholar-900/95 text-amber-200'
              : 'border-accent/40 bg-scholar-900/95 text-scholar-100'
          }`}
        >
          {chatFileLinkStatus.kind === 'loading'
            ? <Loader2 className="w-3.5 h-3.5 animate-spin text-accent shrink-0" />
            : <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
          <span className="flex-1 break-all">{chatFileLinkStatus.text}</span>
          <button
            type="button"
            onClick={() => setChatFileLinkStatus(null)}
            className="text-scholar-400 hover:text-scholar-100 p-0.5 shrink-0"
            aria-label="关闭提示"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 对话文件链接软件内直接预览（支持集群 SFTP 与本地文件，支持 Markdown / 代码 / 表格 / PDF / 图片 / HTML） */}
      {chatFilePreview && (
        <FilePreview
          file={chatFilePreview.file}
          source={chatFilePreview.source}
          sessionId={chatFilePreview.sessionId}
          onClose={() => setChatFilePreview(null)}
        />
      )}

      {/* 流程可视化运行面板（抽屉）：从流程页签打开，运行后保持监控 */}
      {runnerWorkflow && (
        <FlowRunnerDrawer
          workflow={runnerWorkflow}
          sessionId={clusterSessionId}
          socket={socket}
          onClose={() => setRunnerWorkflow(null)}
          onConnectCompute={onOpenComputeBackend}
          onRun={handleUseWorkflow}
          onPickFolder={onPickRemoteFolder}
          onOpenRunFolder={path => onOpenRemoteFolder?.(path, sessionId)}
        />
      )}
    </div>
  );
}

//  Inline Skills Panel 
function SkillsPanelInline({
  skills, onSkillsChange, onSaveSkill, sessionId
}: {
  skills: Skill[];
  onSkillsChange: () => void;
  onSaveSkill: (filename: string, content: string) => Promise<boolean>;
  sessionId?: string | null;
}) {
  const { t, isEnglish } = useI18n();
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<string[]>([]);
  const [isAddingSkill, setIsAddingSkill] = useState(false);
  const [newSkillName, setNewSkillName] = useState('');
  const [newSkillContent, setNewSkillContent] = useState('');
  const [expandedSkill, setExpandedSkill] = useState<string | null>(null);
  const [skillContents, setSkillContents] = useState<Record<string, string>>({});
  const [loadingSkill, setLoadingSkill] = useState<string | null>(null);
  const [expandedCats, setExpandedCats] = useState<Set<string>>(new Set());
  const [expandedSubs, setExpandedSubs] = useState<Set<string>>(new Set());

  const handleSearch = async () => {
    if (!searchQuery.trim()) return;
    try {
      const res = await fetch('/api/skills/search?q=' + encodeURIComponent(searchQuery), {
        headers: sessionId ? { 'X-SSH-Session-Id': sessionId } : {},
      });
      const data = await res.json();
      setSearchResults(data.success ? data.results : []);
    } catch { /* ignore */ }
  };

  // Group: category -> sub-category -> skills
  const grouped = React.useMemo(() => {
    const map = new Map<string, Map<string, Skill[]>>();
    for (const s of skills) {
      const cat = (s as any).category || 'other';
      const parts = s.filename.split('/').filter(Boolean);
      const sub = parts.length >= 2 && parts[0] === cat ? parts[1] : (parts[0] || '__root__');
      if (!map.has(cat)) map.set(cat, new Map());
      const subs = map.get(cat)!;
      if (!subs.has(sub)) subs.set(sub, []);
      subs.get(sub)!.push(s);
    }
    const order = ['system', 'lsf', 'cluster', 'hpc', 'bio', 'ai', 'nature', 'imported', 'user'];
    return [...map.entries()].sort((a, b) => {
      const ai = order.indexOf(a[0]), bi = order.indexOf(b[0]);
      if (ai >= 0 && bi >= 0) return ai - bi;
      if (ai >= 0) return -1; if (bi >= 0) return 1;
      return a[0].localeCompare(b[0]);
    });
  }, [skills]);

  // Auto-expand first category
  React.useEffect(() => {
    if (grouped.length > 0 && expandedCats.size === 0) {
      setExpandedCats(new Set([grouped[0][0]]));
    }
  }, [grouped]);

  const toggleCat = (cat: string) => {
    setExpandedCats(prev => { const n = new Set(prev); if (n.has(cat)) n.delete(cat); else n.add(cat); return n; });
  };
  const toggleSub = (key: string) => {
    setExpandedSubs(prev => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  };

  const toggleSkill = async (skill: Skill) => {
    if (expandedSkill === skill.filename) {
      setExpandedSkill(null);
      return;
    }
    setExpandedSkill(skill.filename);
    if (skill.content || skillContents[skill.filename] !== undefined) return;
    setLoadingSkill(skill.filename);
    try {
      const res = await fetch('/api/skills/content?filename=' + encodeURIComponent(skill.filename), {
        headers: sessionId ? { 'X-SSH-Session-Id': sessionId } : {},
      });
      const data = await res.json();
      setSkillContents(prev => ({
        ...prev,
        [skill.filename]: data.success ? String(data.content || '') : `${isEnglish ? 'Read failed: ' : '读取失败：'}${t(data.error || `HTTP ${res.status}`)}`,
      }));
    } catch (error: any) {
      setSkillContents(prev => ({ ...prev, [skill.filename]: `${isEnglish ? 'Read failed: ' : '读取失败：'}${t(error?.message || String(error))}` }));
    } finally {
      setLoadingSkill(current => current === skill.filename ? null : current);
    }
  };

  const CAT_LABELS: Record<string, string> = {
    system: 'System', user: 'User', imported: 'Imported',
    bio: 'Bio', nature: 'Nature', lsf: 'LSF', cluster: 'Cluster',
    hpc: 'HPC', ai: 'AI',
  };


  return (
    <div className="flex-1 overflow-y-auto flex flex-col">
      {/* Search */}
      <div className="shrink-0 p-3 pb-1 flex gap-1">
        <input type="text" value={searchQuery} onChange={e => setSearchQuery(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && handleSearch()} placeholder="Search skills..."
          className="flex-1 bg-scholar-950 border border-scholar-700 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-accent/50 focus:border-accent" />
        <button onClick={handleSearch} className="p-1.5 bg-scholar-700 text-scholar-200 hover:bg-scholar-600 rounded-lg">
          <Search className="w-3.5 h-3.5" />
        </button>
      </div>
      {searchResults.length > 0 && (
        <div className="mx-3 p-2 bg-scholar-950 border border-scholar-700 rounded-lg max-h-40 overflow-y-auto">
          {searchResults.map((r, i) => (<pre key={i} className="text-xs text-scholar-300 whitespace-pre-wrap mb-2 last:mb-0">{r}</pre>))}
        </div>
      )}

      {/* Toolbar */}
      <div className="flex justify-between items-center shrink-0 px-3 py-2">
        <span className="text-[10px] text-scholar-500">{skills.length} skills</span>
        <button onClick={() => setIsAddingSkill(!isAddingSkill)}
          className="p-1 bg-scholar-700 text-scholar-200 hover:bg-scholar-600 rounded text-[10px] flex items-center gap-1">
          + New
        </button>
      </div>

      {isAddingSkill && (
        <form onSubmit={async (e) => { e.preventDefault(); await onSaveSkill(newSkillName, newSkillContent); setIsAddingSkill(false); setNewSkillName(''); setNewSkillContent(''); onSkillsChange(); }}
          className="mx-3 bg-scholar-950 p-3 rounded-lg border border-scholar-700 space-y-2 shrink-0 mb-2">
          <input type="text" required value={newSkillName} onChange={e => setNewSkillName(e.target.value)}
            placeholder="Skill name" className="w-full bg-scholar-900 border border-scholar-600 rounded p-2 text-xs focus:outline-none" />
          <textarea required value={newSkillContent} onChange={e => setNewSkillContent(e.target.value)}
            placeholder="Content (Markdown)" className="w-full bg-scholar-900 border border-scholar-600 rounded p-2 text-xs h-24 focus:outline-none" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setIsAddingSkill(false)} className="px-3 py-1 text-xs text-scholar-300">Cancel</button>
            <button type="submit" className="px-3 py-1.5 text-xs bg-accent text-white rounded hover:bg-accent-dark transition-colors">Add</button>
          </div>
        </form>
      )}

      {/* Category tree */}
      <div className="flex-1 px-1 space-y-0.5 overflow-y-auto">
        {grouped.map(([cat, subMap]) => {
          const isOpen = expandedCats.has(cat);
          
          const label = CAT_LABELS[cat] || cat;
          const subEntries = [...subMap.entries()].sort(([a], [b]) => a === '__root__' ? 1 : b === '__root__' ? -1 : a.localeCompare(b));
          const totalCount = subEntries.reduce((sum, [, ss]) => sum + ss.length, 0);
          return (
            <div key={cat}>
              <button onClick={() => toggleCat(cat)}
                className="w-full flex items-center gap-2 px-2.5 py-2 hover:bg-scholar-800/40 transition-colors text-left rounded-lg group">
                {isOpen ? <ChevronDown className="w-3.5 h-3.5 text-accent shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 text-scholar-500 shrink-0" />}
                
                {isOpen ? <FolderOpen className="w-3.5 h-3.5 text-accent/70 shrink-0" /> : <Folder className="w-3.5 h-3.5 text-scholar-500 shrink-0" />}
                <span className="text-xs font-medium text-scholar-200 truncate">{label}</span>
                <span className="text-[10px] text-scholar-400 ml-auto shrink-0 bg-scholar-800/50 px-1.5 py-0.5 rounded-full">{totalCount}</span>
              </button>
              {isOpen && (
                <div className="ml-5 border-l border-scholar-700/40 pl-2">
                  {subEntries.map(([sub, subSkills]) => {
                    const subKey = cat + '/' + sub;
                    const hasSubs = sub !== '__root__' && subMap.size > 1;
                    const subOpen = !hasSubs || expandedSubs.has(subKey);
                    return (
                      <div key={sub}>
                        {hasSubs && (
                          <button onClick={() => toggleSub(subKey)}
                            className="w-full flex items-center gap-1.5 px-2 py-1.5 hover:bg-scholar-800/30 transition-colors text-left rounded">
                            {subOpen ? <ChevronDown className="w-3 h-3 text-scholar-400 shrink-0" /> : <ChevronRight className="w-3 h-3 text-scholar-500 shrink-0" />}
                            <FolderTree className="w-3 h-3 text-scholar-500 shrink-0" />
                            <span className="text-[11px] text-scholar-300 truncate">{sub}</span>
                            <span className="text-[9px] text-scholar-400 ml-auto">{subSkills.length}</span>
                          </button>
                        )}
                        {subOpen && subSkills.map(s => {
                          const name = (s as any).name || s.filename.replace(/^.*[\\/]/, '').replace(/\.(md|txt)$/i, '');
                          const isExpanded = expandedSkill === s.filename;
                          return (
                            <div key={s.filename} className={hasSubs ? 'ml-4' : ''}>
                               <button onClick={() => { void toggleSkill(s); }}
                                className="w-full flex items-start gap-1.5 px-2 py-1.5 hover:bg-scholar-800/30 transition-colors text-left group rounded">
                                <FileText className="w-3 h-3 text-scholar-400 shrink-0 mt-0.5" />
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span data-user-content="true" className="text-[11px] text-scholar-300 truncate group-hover:text-scholar-100">{name}</span>
                                    {(s as any).source === 'cluster' && <span className="text-[8px] px-1 rounded bg-accent/10 text-accent shrink-0">remote</span>}
                                  </div>
                                  {(s as any).description && <p data-user-content="true" className="text-[10px] text-scholar-500 truncate mt-0.5">{(s as any).description}</p>}
                                </div>
                              </button>
                               {isExpanded && (
                                 <pre className="mx-2 mb-1 mt-0.5 text-[10px] text-scholar-300 whitespace-pre-wrap max-h-60 overflow-y-auto bg-scholar-950/80 p-2.5 rounded border border-scholar-800/50 leading-relaxed">
                                   {loadingSkill === s.filename
                                     ? t('正在读取技能正文…')
                                     : (skillContents[s.filename] ?? s.content ?? s.filename).slice(0, 3000)}
                                   {(skillContents[s.filename] ?? s.content ?? '').length > 3000 && '\n\n... (truncated)'}
                                 </pre>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
        {skills.length === 0 && <p className="text-center text-scholar-400 text-xs mt-8">No skills loaded</p>}
      </div>
    </div>
  );
}
