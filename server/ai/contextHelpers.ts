import type { AIProfile, AIMessage } from './types';
import { normalizeAIProfile } from './providerAdapters';

export function profileFromBody(body: any): AIProfile {
  return normalizeAIProfile(body.profile || {
    provider: body.provider,
    baseUrl: body.baseUrl,
    model: body.model,
    apiKey: body.apiKey,
    temperature: body.temperature,
  });
}

export function messagesFromBody(body: any): AIMessage[] {
  return (body.messages || []).map((m: any) => ({
    role: m.role || 'user',
    content: m.content || '',
  }));
}

// The client trims old turns and shortens long messages in transit. Only join a
// contiguous overlap, never the first occurrence of a common reply such as “继续”.
function matchesTransport(saved: AIMessage, incoming: AIMessage): boolean {
  if (saved.role !== incoming.role) return false;
  if (saved.content === incoming.content) return true;
  const marker = /\n\[\.\.\. (\d+) chars truncated for transport \.\.\.\]$/.exec(incoming.content);
  return !!marker && saved.content.length === marker.index + Number(marker[1])
    && saved.content.startsWith(incoming.content.slice(0, marker.index));
}

export function restoreConversationWindow(saved: AIMessage[], incoming: AIMessage[]): AIMessage[] {
  if (!incoming.length || !saved.length) return incoming;
  const history = saved.filter(message => message.role !== 'system'
    || !/^(?:\[(?:TRACE|HPCLAW)_(?:AGENT_PLAN|PLAN_DOCUMENT)\] |\[Agent step \d+\])/.test(message.content.trim()));
  const limit = Math.min(history.length, incoming.length);
  for (let count = limit; count > 0; count--) {
    const offset = history.length - count;
    if (!matchesTransport(history[offset], incoming[0])) continue;
    let i = 1;
    while (i < count && matchesTransport(history[offset + i], incoming[i])) i++;
    if (i === count) return [...history, ...incoming.slice(count)];
  }
  return incoming;
}
