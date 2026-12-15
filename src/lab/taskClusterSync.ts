import type { LabTask, TaskClusterBinding } from './store';
import type { LoginProfile } from '../services/loginProfiles';

export function canonicalClusterProfileId(info: {
  host: string;
  port: string | number;
  username: string;
}): string {
  const host = String(info.host || '').trim().toLowerCase();
  const port = Number(info.port) || 22;
  const username = String(info.username || '').trim();
  return `${host}:${port}:${username}`;
}

export function clusterBindingFromConnInfo(
  info: { host: string; port: string | number; username: string },
  label?: string,
): TaskClusterBinding | null {
  const host = String(info.host || '').trim();
  const username = String(info.username || '').trim();
  if (!host || !username) return null;
  const port = Number(info.port) || 22;
  return {
    profileId: canonicalClusterProfileId({ host, port, username }),
    host,
    port,
    username,
    label: (label && label.trim()) || `${username}@${host}`,
  };
}

/** Parse legacy LabState.storageIdentities entry (`JSON.stringify([host, port, username])`). */
export function parseStorageIdentity(raw?: string): TaskClusterBinding | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length >= 3) {
      return clusterBindingFromConnInfo({
        host: String(parsed[0] || ''),
        port: Number(parsed[1]) || 22,
        username: String(parsed[2] || ''),
      });
    }
  } catch { /* ignore malformed entry */ }
  return null;
}

/**
 * Resolve the durable cluster a task belongs to:
 * 1) Explicit task.clusterBinding (survives restarts & offline states),
 * 2) Legacy LabState.storageIdentities[task.snapshot.sessionId],
 * 3) Any message.resourceSessionId mapped in storageIdentities.
 */
export function resolveTaskClusterBinding(
  task: Pick<LabTask, 'clusterBinding' | 'snapshot'> | undefined,
  storageIdentities?: Record<string, string>,
): TaskClusterBinding | null {
  if (!task) return null;
  if (task.clusterBinding?.host && task.clusterBinding?.username) {
    return {
      ...task.clusterBinding,
      profileId: task.clusterBinding.profileId || canonicalClusterProfileId(task.clusterBinding),
      port: Number(task.clusterBinding.port) || 22,
      label: task.clusterBinding.label || `${task.clusterBinding.username}@${task.clusterBinding.host}`,
    };
  }
  if (!storageIdentities) return null;
  const snapSession = task.snapshot?.sessionId;
  if (snapSession && snapSession !== 'local-workbench') {
    const fromSnap = parseStorageIdentity(storageIdentities[snapSession]);
    if (fromSnap) return fromSnap;
  }
  const messages = task.snapshot?.messages;
  if (Array.isArray(messages)) {
    for (let i = messages.length - 1; i >= 0; i--) {
      const rsid = messages[i]?.resourceSessionId;
      if (rsid && rsid !== 'local-workbench') {
        const fromMsg = parseStorageIdentity(storageIdentities[rsid]);
        if (fromMsg) return fromMsg;
      }
    }
  }
  return null;
}

/**
 * Pick the default cluster profile for tasks without an explicit cluster binding:
 * 1) Explicitly saved defaultClusterProfileId,
 * 2) Favorited profile (preferring saved password),
 * 3) Last-used host/port/username in localStorage,
 * 4) Most recently used profile with a saved password.
 */
export function resolveDefaultClusterProfile(
  profiles: readonly LoginProfile[],
  defaultProfileId?: string,
  lastUsed?: { host?: string; port?: string | number; username?: string },
): LoginProfile | null {
  if (!profiles.length) return null;
  if (defaultProfileId) {
    const exact = profiles.find(p => p.id === defaultProfileId);
    if (exact) return exact;
  }
  const favoriteWithPwd = profiles.find(p => p.favorite && p.hasSavedPassword);
  if (favoriteWithPwd) return favoriteWithPwd;
  const favorite = profiles.find(p => p.favorite);
  if (favorite) return favorite;
  if (lastUsed?.host && lastUsed?.username) {
    const key = canonicalClusterProfileId({
      host: lastUsed.host,
      port: lastUsed.port ?? 22,
      username: lastUsed.username,
    });
    const matched = profiles.find(p => p.id === key);
    if (matched) return matched;
  }
  const savedPwd = profiles.find(p => p.hasSavedPassword);
  return savedPwd ?? profiles[0] ?? null;
}

export function findConnectedClusterTab<T extends { kind: 'local' | 'cluster'; sessionId: string; connInfo: { host: string; port: string; username: string } }>(
  tabs: readonly T[],
  binding: TaskClusterBinding | null | undefined,
  preferredSessionId?: string | null,
): T | undefined {
  if (preferredSessionId && preferredSessionId !== 'local-workbench') {
    const direct = tabs.find(t => t.kind === 'cluster' && t.sessionId === preferredSessionId);
    if (direct) return direct;
  }
  if (!binding) return undefined;
  const targetProfileId = binding.profileId || canonicalClusterProfileId(binding);
  return tabs.find(
    t => t.kind === 'cluster' && canonicalClusterProfileId(t.connInfo) === targetProfileId,
  );
}

/**
 * Rebind a task's snapshot onto a cluster tab while preserving its conversation context
 * and DSH session ID (never wiping activeConversationId / conversationContextId on reconnect).
 */
export function preserveTaskContextForCluster<T extends {
  messages: any[];
  activeConversationId: string | null;
  conversationContextId: string;
  conversationSummary: string;
  dshSessionId?: string;
}>(
  saved: T,
  sameLogicalCluster: boolean,
): {
  messages: T['messages'];
  activeConversationId: string | null;
  conversationContextId: string;
  conversationSummary: string;
  dshSessionId?: string;
} {
  return {
    messages: saved.messages,
    activeConversationId: sameLogicalCluster ? saved.activeConversationId : saved.activeConversationId,
    conversationContextId: saved.conversationContextId || crypto.randomUUID(),
    conversationSummary: saved.conversationSummary || '',
    ...(saved.dshSessionId ? { dshSessionId: saved.dshSessionId } : {}),
  };
}
