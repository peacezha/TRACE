import type { LabTask } from './store';
import { createConversationContextId, deriveConversationTitle } from '../features/workflows/runConversation';

type Snapshot = NonNullable<LabTask['snapshot']>;

export function conversationStorageKey(tab: Pick<Snapshot, 'sessionId' | 'conversationContextId'>): string {
  return `${tab.sessionId}\u0000${tab.conversationContextId}`;
}

/** Multiple tasks can share a connection. Never substitute its foreground conversation. */
export function findConversation<T extends Snapshot>(
  key: string, tabs: readonly T[], tasks: readonly Pick<LabTask, 'snapshot'>[],
): T | undefined {
  const live = tabs.find(tab => conversationStorageKey(tab) === key);
  if (live) return live;
  const snapshot = tasks.find(task => task.snapshot && conversationStorageKey(task.snapshot) === key)?.snapshot;
  const host = snapshot && tabs.find(tab => tab.sessionId === snapshot.sessionId);
  return host && snapshot ? { ...host, ...snapshot } : undefined;
}

export function queueConversationWrite(
  queues: Map<string, Promise<void>>, key: string, write: () => Promise<void>,
): Promise<void> {
  const previous = queues.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(write);
  queues.set(key, next);
  const release = () => { if (queues.get(key) === next) queues.delete(key); };
  void next.then(release, release);
  return next;
}

export function saveErrorMessage(error: unknown, cluster: boolean): string {
  const message = (error as Error)?.message?.trim();
  if (!message || /^(?:failure|error|failed to fetch|network error)$/i.test(message)) {
    return cluster
      ? '集群未确认保存。请检查连接、存储配额和目录权限后重试'
      : '本地工作台未确认保存。请检查可用空间和写入权限后重试';
  }
  return message;
}

export async function readSaveResponse(res: Response, expectedId?: string) {
  const body = await res.json().catch(() => null);
  if (!res.ok || body?.success !== true || !body?.conversation?.id || (expectedId && body.conversation.id !== expectedId)) {
    const detail = typeof body?.error === 'string' && body.error.trim()
      ? body.error.trim()
      : res.status === 413 ? '对话超过保存大小上限，未写入' : '服务未确认对话已保存，请重试';
    throw Object.assign(new Error(detail), { status: res.status });
  }
  return body;
}

/** A user-requested copy has its own identity. A repeat updates that copy without
 * rebinding the conversation to the local workbench or truncating a remote record. */
export async function saveLocalCopy(
  snapshot: Snapshot, ids: Map<string, string>,
  request: (url: string, options: RequestInit) => Promise<Response>,
) {
  const key = conversationStorageKey(snapshot);
  const id = ids.get(key) ?? `local-backup-${createConversationContextId()}`;
  ids.set(key, id);
  const res = await request(`/api/conversations/${id}`, {
    method: 'PUT', credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-SSH-Session-Id': 'local-workbench' },
    body: JSON.stringify({
      scopeKey: 'local-workbench', contextKey: id, messages: snapshot.messages,
      title: `本地副本 · ${deriveConversationTitle(snapshot.messages, '对话')}`,
    }),
  });
  await readSaveResponse(res, id);
}
