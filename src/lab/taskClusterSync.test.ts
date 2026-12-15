import { describe, expect, it } from 'vitest';
import {
  canonicalClusterProfileId,
  findConnectedClusterTab,
  parseStorageIdentity,
  resolveDefaultClusterProfile,
  resolveTaskClusterBinding,
} from './taskClusterSync';
import type { LabTask } from './store';
import type { LoginProfile } from '../services/loginProfiles';

const makeTask = (overrides: Partial<LabTask> = {}): LabTask => ({
  id: 'task-1',
  projectId: 'quick',
  title: 'RNA-seq 差异分析',
  status: 'ready',
  notes: '',
  todos: [],
  updatedAt: '2026-12-15T00:00:00.000Z',
  ...overrides,
});

const makeProfile = (overrides: Partial<LoginProfile> = {}): LoginProfile => ({
  id: 'hpc.example.edu:22:alice',
  name: 'alice@hpc.example.edu',
  host: 'hpc.example.edu',
  port: '22',
  username: 'alice',
  hasSavedPassword: true,
  hasSavedTotp: false,
  lastUsedAt: 1000,
  ...overrides,
});

describe('taskClusterSync', () => {
  it('resolves durable clusterBinding directly and migrates legacy storageIdentities', () => {
    const explicit = resolveTaskClusterBinding(makeTask({
      clusterBinding: { profileId: 'hpc.test:22:bob', host: 'hpc.test', port: 22, username: 'bob', label: 'bob@hpc.test' },
    }));
    expect(explicit?.profileId).toBe('hpc.test:22:bob');

    const legacy = resolveTaskClusterBinding(
      makeTask({
        snapshot: {
          messages: [{ role: 'user', content: 'hi' }],
          activeConversationId: 'conv-1',
          conversationContextId: 'ctx-1',
          conversationSummary: '',
          sessionId: 'old-ephemeral-ssh',
        },
      }),
      { 'old-ephemeral-ssh': JSON.stringify(['211.69.141.131', '22', 'tmhan26']) },
    );
    expect(legacy).toMatchObject({
      profileId: '211.69.141.131:22:tmhan26',
      host: '211.69.141.131',
      port: 22,
      username: 'tmhan26',
    });
    expect(parseStorageIdentity('invalid-json')).toBeNull();
  });

  it('matches an already-connected cluster tab even after reconnect rotated ephemeral sessionId', () => {
    const tabs = [
      { kind: 'local' as const, sessionId: 'local-workbench', connInfo: { host: '本地工作台', port: '', username: 'AI' } },
      { kind: 'cluster' as const, sessionId: 'new-ssh-999', connInfo: { host: '211.69.141.131', port: '22', username: 'tmhan26' } },
    ];
    const binding = {
      profileId: canonicalClusterProfileId({ host: '211.69.141.131', port: 22, username: 'tmhan26' }),
      host: '211.69.141.131',
      port: 22,
      username: 'tmhan26',
    };
    const hit = findConnectedClusterTab(tabs, binding, 'stale-ssh-111');
    expect(hit?.sessionId).toBe('new-ssh-999');
  });

  it('selects default cluster profile prioritizing explicit default, favorite, lastUsed, and saved password', () => {
    const p1 = makeProfile({ id: 'a.edu:22:u1', host: 'a.edu', username: 'u1', hasSavedPassword: false, lastUsedAt: 3000 });
    const p2 = makeProfile({ id: 'b.edu:22:u2', host: 'b.edu', username: 'u2', hasSavedPassword: true, lastUsedAt: 2000 });
    const p3 = makeProfile({ id: 'c.edu:22:u3', host: 'c.edu', username: 'u3', favorite: true, hasSavedPassword: true, lastUsedAt: 1000 });

    expect(resolveDefaultClusterProfile([p1, p2, p3], 'b.edu:22:u2')?.id).toBe('b.edu:22:u2');
    expect(resolveDefaultClusterProfile([p1, p2, p3])?.id).toBe('c.edu:22:u3');
    expect(resolveDefaultClusterProfile([p1, p2], undefined, { host: 'a.edu', port: '22', username: 'u1' })?.id).toBe('a.edu:22:u1');
    expect(resolveDefaultClusterProfile([p1, p2])?.id).toBe('b.edu:22:u2');
  });
});
