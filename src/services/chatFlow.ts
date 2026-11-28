export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

import { AGENT_PLAN_CHECKPOINT, PLAN_DOCUMENT_PREFIX } from '../../shared/chatPlan';
export { AGENT_PLAN_CHECKPOINT, serializeAgentPlanCheckpoint, findLatestAgentPlanCheckpoint, upsertAgentPlanCheckpoint } from '../../shared/chatPlan';

export function buildOutgoingMessages(
  currentMessages: ChatMessage[],
  userText: string,
  appendUserMessage: boolean,
): ChatMessage[] {
  if (!appendUserMessage) return currentMessages;
  return [...currentMessages, { role: 'user', content: userText }];
}

// 放宽受控连续窗口并先过滤噪音系统消息再切片，防止多步 Agent 轮次中的
// [Agent step N] / 计划检查点把早期真实对话挤出传输窗口。
const MAX_TRANSPORT_MESSAGES = 96;
const MAX_TRANSPORT_TOTAL_CHARS = 140_000;
const MAX_TRANSPORT_USER_CHARS = 10_000;
const MAX_TRANSPORT_ASSISTANT_CHARS = 10_000;
const MAX_TRANSPORT_SYSTEM_CHARS = 2_000;

function truncateForTransport(content: string, maxChars: number): string {
  if (content.length <= maxChars) return content;
  const omitted = content.length - maxChars;
  return `${content.slice(0, maxChars)}\n[... ${omitted} chars truncated for transport ...]`;
}

function isNoisySystemMessage(content: string): boolean {
  const text = content.trim();
  if (!text) return true;
  // 计划通过请求体的 resumePlan 独立传输，隐藏检查点只用于持久化恢复。
  if (text.startsWith(PLAN_DOCUMENT_PREFIX) || text.startsWith(AGENT_PLAN_CHECKPOINT + ' ')) return true;
  // 只过滤纯噪音的步数提示；工具调用/结果历史保留（截断后）供模型跨轮参考
  return /^\[Agent step \d+\]/.test(text);
}

function maxCharsForRole(role: ChatMessage['role']): number {
  if (role === 'user') return MAX_TRANSPORT_USER_CHARS;
  if (role === 'assistant') return MAX_TRANSPORT_ASSISTANT_CHARS;
  return MAX_TRANSPORT_SYSTEM_CHARS;
}

function fitMessagesToTransportBudget(messages: ChatMessage[]): ChatMessage[] {
  const kept: ChatMessage[] = [];
  let totalChars = 0;

  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    const nextTotal = totalChars + message.content.length;
    // 超预算即停止，保留最新的连续窗口，避免历史出现"空洞"
    if (nextTotal > MAX_TRANSPORT_TOTAL_CHARS && kept.length > 0) break;
    kept.push(message);
    totalChars = nextTotal;
  }

  return kept.reverse();
}

export function prepareMessagesForAiTransport(messages: ChatMessage[]): ChatMessage[] {
  const meaningful = messages
    .filter(message => message.role !== 'system' || !isNoisySystemMessage(message.content));
  const compacted = meaningful
    .slice(-MAX_TRANSPORT_MESSAGES)
    .map(message => ({
      ...message,
      content: truncateForTransport(message.content, maxCharsForRole(message.role)),
    }));

  return fitMessagesToTransportBudget(compacted);
}

export function latestUserMessage(messages: ChatMessage[]): ChatMessage | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user' && messages[i].content.trim()) {
      return messages[i];
    }
  }
  return null;
}

const AGENT_ASK_SENTINEL = '__ASK__';
const AGENT_CANCELLED_SENTINEL = '__CANCELLED__';

function resolveAgentDonePayload(streamedText: string, doneContent?: string): string {
  if (doneContent === AGENT_ASK_SENTINEL || doneContent === AGENT_CANCELLED_SENTINEL) return doneContent;
  return (streamedText.trim() || (doneContent || '').trim());
}

export function resolveAgentDoneText(streamedText: string, doneContent?: string): string {
  const text = resolveAgentDonePayload(streamedText, doneContent);
  if (text === AGENT_ASK_SENTINEL || text === AGENT_CANCELLED_SENTINEL) return '';
  return text;
}

export function isAgentDoneCancelled(streamedText: string, doneContent?: string): boolean {
  return resolveAgentDonePayload(streamedText, doneContent) === AGENT_CANCELLED_SENTINEL;
}

export function shouldRenderSystemMessage(content: string): boolean {
  const text = content.trim();
  if (!text) return false;
  if (text.startsWith(PLAN_DOCUMENT_PREFIX) || text.startsWith(AGENT_PLAN_CHECKPOINT + ' ')) return false;
  // 不渲染 Agent 步骤提示和命令类工具的原始输出
  if (/^\[Agent step \d+\]/.test(text)) return false;
  if (/^\[命令输出已隐藏\]/.test(text)) return false;
  // ask_user 已有正式问题卡片；隐藏旧会话中遗留的原始工具 JSON，避免重复提问。
  if (/^\[(?:🔧|📋)\s+ask_user\]/.test(text)) return false;
  return true;
}

export function shouldDisableChatInput(_isAiLoading: boolean, loadingConversationId?: string | null): boolean {
  return !!loadingConversationId;
}

export function isCurrentAiRun(currentRunId: number, runId: number): boolean {
  return currentRunId === runId;
}
