// 流程运行专属对话：每次"启动运行"都开一个全新对话（独立上下文键 + 运行协议作为首条消息），
// 避免执行过程串进当前聊天。这里集中放可单测的纯逻辑：对话种子与存档标题派生。
import { parseWorkflowExecutionContext } from '@/shared/workflowExecution';

/** 新对话的 AI 上下文键；与 App 既有实现一致（crypto.randomUUID 优先）。 */
export function createConversationContextId(): string {
  return globalThis.crypto?.randomUUID?.() || `conversation-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** 专属对话种子：替换当前对话的完整补丁（全新上下文键 + 空存档引用 + 首条运行协议消息）。 */
export interface WorkflowRunConversationSeed {
  activeConversationId: null;
  conversationContextId: string;
  conversationSummary: string;
  messages: { role: 'user'; content: string }[];
}

/** 为一次流程运行生成专属对话种子；连续两次调用产生两个相互独立的上下文键。 */
export function seedWorkflowRunConversation(message: string, conversationSummary = ''): WorkflowRunConversationSeed {
  return {
    activeConversationId: null,
    conversationContextId: createConversationContextId(),
    conversationSummary,
    messages: [{ role: 'user', content: message }],
  };
}

/** 标题派生所需的最小消息形状（与 App/AIChat 的 Message 结构兼容）。 */
export interface ConversationTitleMessage {
  role: string;
  content: string;
}

/** 判断对话消息中是否已经绑定过正式流程运行。 */
export function hasFormalWorkflowRunInMessages(messages: readonly ConversationTitleMessage[]): boolean {
  return messages.some(m => m.role === 'user' && Boolean(parseWorkflowExecutionContext(m.content)));
}

/**
 * 从最近对话消息里提炼简明上下文线索（路径、物种、参数与目标），
 * 供新开专属流程对话时由 AI 推断未填参数并向用户确认，避免切换对话后丢失上文。
 */
export function summarizePriorMessagesForWorkflow(messages: readonly ConversationTitleMessage[]): string {
  const relevant = messages
    .filter(m => (m.role === 'user' || m.role === 'assistant') && m.content.trim())
    .slice(-10);
  if (relevant.length === 0) return '';
  const pathHits = new Set<string>();
  const lines: string[] = [];
  for (const msg of relevant) {
    const cleaned = msg.content.replace(/\[TRACE_WORKFLOW_RUN\][\s\S]*?\[\/TRACE_WORKFLOW_RUN\]/g, '').trim();
    if (!cleaned) continue;
    for (const match of cleaned.matchAll(/(?:~\/|\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.+-]+)+)/g)) {
      if (match[0].length >= 4 && match[0].length <= 240) pathHits.add(match[0]);
    }
    const roleLabel = msg.role === 'user' ? '用户' : 'AI';
    lines.push(`${roleLabel}: ${cleaned.replace(/\s+/g, ' ').slice(0, 180)}`);
  }
  if (lines.length === 0) return '';
  const parts: string[] = ['近期对话上下文线索（用于推断留空路径与参数，须在对话中请用户确认）：'];
  if (pathHits.size > 0) parts.push(`提及路径：${[...pathHits].slice(0, 12).join('、')}`);
  parts.push(...lines.slice(-6));
  return parts.join('\n').slice(0, 1600);
}

/**
 * 运行协议消息 → 「流程：<名>」；非运行协议（或协议里取不到流程名）→ null。
 * 协议首行是 [TRACE_WORKFLOW_RUN] 标记，不能直接当标题；
 * 流程名出现在协议正文的「开始或继续/继续成品流程「<名>」」句中。
 */
export function workflowRunConversationTitle(firstUserContent: string): string | null {
  if (!parseWorkflowExecutionContext(firstUserContent)) return null;
  const name = /流程「([^」]+)」/.exec(firstUserContent)?.[1]?.trim();
  if (!name) return null;
  return `流程：${name}`.slice(0, 40);
}

/**
 * 自动保存的对话标题：首条用户消息是流程运行协议时派生「流程：<名>」，
 * 否则沿用既有规则（首条用户消息前 40 字，空则回退 fallback）。
 */
export function deriveConversationTitle(
  messages: readonly ConversationTitleMessage[],
  fallback: string,
): string {
  const firstUser = messages.find(m => m.role === 'user')?.content ?? '';
  return workflowRunConversationTitle(firstUser) ?? (firstUser.slice(0, 40) || fallback);
}
