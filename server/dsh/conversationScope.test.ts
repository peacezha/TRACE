import { describe, expect, it } from 'vitest';
import { buildDshConversationKey, normalizeConversationContextKey } from './conversationScope';

describe('dsh conversation scope', () => {
  it('keeps two conversations on the same cluster in different dsh sessions', () => {
    const first = buildDshConversationKey({
      sshSessionId: 'ssh-one', conversationContextId: 'chat-a', requestId: 'request-a',
    });
    const second = buildDshConversationKey({
      sshSessionId: 'ssh-one', conversationContextId: 'chat-b', requestId: 'request-b',
    });
    expect(first).toBe('ssh-one:chat-a');
    expect(second).toBe('ssh-one:chat-b');
    expect(first).not.toBe(second);
  });

  it('uses a stable saved-conversation fallback for older clients', () => {
    expect(buildDshConversationKey({
      sshSessionId: 'ssh-one', conversationId: 'archive-7', requestId: 'request-a',
    })).toBe('ssh-one:saved-archive-7');
  });

  it('removes control characters from a client context key', () => {
    expect(normalizeConversationContextKey(' chat\u0000-key\n')).toBe('chat-key');
  });

  it('uses stable connectionKey over ephemeral sshSessionId so reconnects keep the same DSH session key', () => {
    const beforeReconnect = buildDshConversationKey({
      sshSessionId: 'ephemeral-ssh-1',
      connectionKey: 'tmhan26@211.69.141.131:22',
      conversationContextId: 'ctx-uuid-12345678',
      requestId: 'req-1',
    });
    const afterReconnect = buildDshConversationKey({
      sshSessionId: 'ephemeral-ssh-2',
      connectionKey: 'tmhan26@211.69.141.131:22',
      conversationContextId: 'ctx-uuid-12345678',
      requestId: 'req-2',
    });
    expect(beforeReconnect).toBe('tmhan26@211.69.141.131:22:ctx-uuid-12345678');
    expect(afterReconnect).toBe(beforeReconnect);
  });
});
