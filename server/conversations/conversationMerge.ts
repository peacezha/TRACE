import type { AIMessage } from '../ai/types';

function sameMessage(a: AIMessage | undefined, b: AIMessage | undefined): boolean {
  if (!a || !b) return false;
  return a.role === b.role && (a.content || '').trim() === (b.content || '').trim();
}

function isPrefixMatch(existing: AIMessage[], incoming: AIMessage[]): boolean {
  if (incoming.length === 0 || incoming.length >= existing.length) return false;
  for (let i = 0; i < incoming.length - 1; i += 1) {
    if (!sameMessage(existing[i], incoming[i])) return false;
  }
  const lastIn = incoming[incoming.length - 1];
  const atPos = existing[incoming.length - 1];
  if (sameMessage(atPos, lastIn)) return true;
  // Also allow the final incoming message to be a partial streaming prefix of existing[n-1]
  if (
    atPos
    && lastIn
    && atPos.role === lastIn.role
    && (lastIn.content || '').trim().length > 0
    && (atPos.content || '').trim().startsWith((lastIn.content || '').trim())
  ) {
    return true;
  }
  return false;
}

/**
 * Prevent a stale frontend auto-save snapshot from wiping out newer messages that
 * the server already appended asynchronously (e.g., detached background run finish
 * or job-watcher auto-resume). Explicit truncations (fork/edit) pass allowTruncate=true.
 */
export function mergeConversationMessagesForSave(
  existingMessages: AIMessage[] | undefined,
  incomingMessages: AIMessage[] | undefined,
  options: { allowTruncate?: boolean } = {},
): { messages: AIMessage[]; mergedFromServer: boolean } {
  const existing = Array.isArray(existingMessages) ? existingMessages : [];
  const incoming = Array.isArray(incomingMessages) ? incomingMessages : [];
  if (incoming.length === 0) {
    return { messages: existing, mergedFromServer: existing.length > 0 };
  }
  if (options.allowTruncate || existing.length <= incoming.length) {
    return { messages: incoming, mergedFromServer: false };
  }
  if (isPrefixMatch(existing, incoming)) {
    return { messages: existing, mergedFromServer: true };
  }
  // Even if minor transient system/status messages shifted indices, check whether
  // the last non-system incoming message matches an earlier message in existing
  // that already has a newer assistant/system reply appended after it.
  const lastMeaningfulIn = [...incoming].reverse().find(m => m.role === 'user' || m.role === 'assistant');
  if (lastMeaningfulIn) {
    let matchIndex = -1;
    for (let i = existing.length - 1; i >= 0; i -= 1) {
      if (sameMessage(existing[i], lastMeaningfulIn)) {
        matchIndex = i;
        break;
      }
    }
    if (matchIndex >= 0 && matchIndex < existing.length - 1) {
      const trailing = existing.slice(matchIndex + 1);
      const hasNewerServerReply = trailing.some(m => m.role === 'assistant' && (m.content || '').trim().length > 0);
      if (hasNewerServerReply) {
        return { messages: existing, mergedFromServer: true };
      }
    }
  }
  return { messages: incoming, mergedFromServer: false };
}
