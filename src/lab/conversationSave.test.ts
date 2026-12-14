import { describe, expect, it, vi } from 'vitest';
import {
  conversationStorageKey, findConversation, queueConversationWrite,
  readSaveResponse, saveErrorMessage, saveLocalCopy,
} from './conversationSave';

const snapshot = (context: string, sessionId = 'cluster-one') => ({
  sessionId, conversationContextId: context, activeConversationId: 'saved-' + context,
  messages: [{ role: 'user' as const, content: context }], conversationSummary: 'summary ' + context,
});

describe('conversation save recovery', () => {
  it('resolves the original background task with fresh connection state after switching tasks', () => {
    const active = { ...snapshot('B'), connectionState: 'connected' };
    const original = snapshot('A');
    const key = conversationStorageKey(original);
    const tasks = [{ snapshot: snapshot('A', 'cluster-two') }, { snapshot: original }];
    expect(findConversation(key, [active], tasks)).toEqual({ ...original, connectionState: 'connected' });
    expect(findConversation(key, [active], [])).toBeUndefined();
    expect(findConversation(key, [], tasks)).toBeUndefined();
    const newer = { ...original, messages: [{ role: 'assistant' as const, content: 'updated' }] };
    expect(findConversation(key, [newer], tasks)).toBe(newer);
  });

  it('serializes retry and autosave for one conversation, without blocking others on the same cluster', async () => {
    const queues = new Map<string, Promise<void>>();
    const key = conversationStorageKey(snapshot('A'));
    const order: string[] = [];
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    const first = queueConversationWrite(queues, key, async () => {
      order.push('A');
      await waiting;
      throw new Error('Failure');
    });
    const second = queueConversationWrite(queues, key, async () => { order.push('retry A'); });
    await queueConversationWrite(queues, conversationStorageKey(snapshot('B')), async () => { order.push('B'); });
    expect(order).toEqual(['A', 'B']);
    release();
    await expect(first).rejects.toThrow('Failure');
    await second;
    expect(order).toEqual(['A', 'B', 'retry A']);
    expect(queues.size).toBe(0);
  });

  it('saves a complete independent copy, using the same local id even after a response was lost', async () => {
    const original = snapshot('A');
    const ids = new Map<string, string>();
    const request = vi.fn(async (url: string, _init: RequestInit) =>
      Response.json({ success: true, conversation: { id: url.split('/').pop() } }));
    request.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(saveLocalCopy(original, ids, request)).rejects.toThrow();
    await saveLocalCopy(original, ids, request);
    await saveLocalCopy({ ...original, messages: [...original.messages, ...snapshot('new').messages] }, ids, request);
    const urls = request.mock.calls.map(call => call[0]);
    expect(new Set(urls).size).toBe(1);
    expect(urls[0]).toMatch(/^\/api\/conversations\/local-backup-[\w-]+$/);
    const req = request.mock.calls[2][1];
    expect(req.method).toBe('PUT');
    expect(new Headers(req.headers).get('X-SSH-Session-Id')).toBe('local-workbench');
    const body = JSON.parse(String(req.body));
    expect(body.scopeKey).toBe('local-workbench');
    expect(body.messages.map((item: { content: string }) => item.content)).toEqual(['A', 'new']);
    expect(body.contextKey).not.toBe(original.conversationContextId);
    expect(original.activeConversationId).toBe('saved-A');
    await saveLocalCopy(snapshot('B'), ids, request);
    expect(request.mock.calls[3][0]).not.toBe(urls[0]);
  });

  it('reports a real disconnected session and rejects ambiguous successes', async () => {
    await expect(readSaveResponse(Response.json({ error: '已断开' }, { status: 409 })))
      .rejects.toMatchObject({ status: 409, message: '已断开' });
    await expect(readSaveResponse(new Response('<html>'))).rejects.toThrow('未确认');
    await expect(readSaveResponse(Response.json({ success: false }))).rejects.toThrow('未确认');
    await expect(readSaveResponse(Response.json({ success: true, conversation: { id: 'B' } }), 'A'))
      .rejects.toThrow('未确认');
  });

  it('does not diagnose quota exhaustion solely from Failure', () => {
    expect(saveErrorMessage(new Error('Failure'), true)).toContain('集群未确认保存');
    expect(saveErrorMessage(new Error('Failure'), false)).toContain('本地工作台');
    expect(saveErrorMessage(new Error('写入集群对话失败。集群存储配额已用尽'), true)).toContain('配额已用尽');
  });
});
