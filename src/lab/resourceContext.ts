import type { Message } from '../App';

/** Changing execution location keeps task content but starts an independent run context. */
export function taskContextForResource(task: { messages: Message[]; conversationSummary: string; sessionId?: string }) {
  return {
    messages: task.messages.map(message => message.resourceSessionId ? message : {...message,resourceSessionId:task.sessionId || 'local-workbench'}),
    conversationSummary: task.conversationSummary,
    activeConversationId: null,
    conversationContextId: crypto.randomUUID(),
  };
}
