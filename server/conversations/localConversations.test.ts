import { afterEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalConversationStore } from './localConversations';

const roots: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(roots.splice(0).map(root => fs.rm(root, { recursive: true, force: true })));
});

async function createStore(): Promise<LocalConversationStore> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'trace_lab-conversations-'));
  roots.push(root);
  return new LocalConversationStore(root);
}

describe('LocalConversationStore', () => {
  it('persists, lists, updates and removes conversations without an SSH session', async () => {
    const store = await createStore();
    await store.save({ id: 'c1', title: 'First', messages: [{ role: 'user', content: 'hi' }], createdAt: 1, updatedAt: 2 });
    expect(await store.list()).toEqual([{ id: 'c1', title: 'First', messageCount: 1, createdAt: 1, updatedAt: 2 }]);

    await store.save({ id: 'c1', title: 'Updated', messages: [], createdAt: 1, updatedAt: 3 });
    expect((await store.get('c1'))?.title).toBe('Updated');
    expect((await store.list())[0].messageCount).toBe(0);

    await store.remove('c1');
    expect(await store.list()).toEqual([]);
  });

  it('keeps the old local backup intact if the replacement remains locked', async () => {
    const store = await createStore();
    const previous = { id: 'local-backup-test', title: 'old', messages: [], createdAt: 1, updatedAt: 2 };
    await store.save(previous);
    const locked = vi.spyOn(fs, 'rename').mockRejectedValue(Object.assign(new Error('locked'), { code: 'EBUSY' }));
    await expect(store.save({ ...previous, title: 'new' })).rejects.toThrow('locked');
    expect(locked).toHaveBeenCalledTimes(5);
    expect(await store.get(previous.id)).toEqual(previous);
    expect((await fs.readdir(roots.at(-1)!)).sort()).toEqual(['index.json', 'local-backup-test.json']);
  });

  it('rejects path traversal ids', async () => {
    const store = await createStore();
    await expect(store.get('../escape')).rejects.toThrow('非法');
    await expect(store.save({ id: '../escape', title: 'x', messages: [], createdAt: 1, updatedAt: 1 })).rejects.toThrow('非法');
  });

  it('returns missing only for absent archives, not corrupted existing data', async () => {
    const store = await createStore();
    expect(await store.get('absent')).toBeUndefined();
    await fs.writeFile(path.join(roots.at(-1)!, 'broken.json'), '{broken');
    await expect(store.get('broken')).rejects.toThrow();
    expect(await fs.readFile(path.join(roots.at(-1)!, 'broken.json'), 'utf8')).toBe('{broken');
  });

  it('serializes overlapping concurrent saves cleanly without tmp filename collisions', async () => {
    const store = await createStore();
    await Promise.all([
      store.save({ id: 'same-id', title: 'v1', messages: [{ role: 'user', content: '1' }], createdAt: 1, updatedAt: 10 }),
      store.save({ id: 'same-id', title: 'v2', messages: [{ role: 'user', content: '2' }], createdAt: 1, updatedAt: 20 }),
      store.save({ id: 'other-id', title: 'other', messages: [{ role: 'user', content: 'o' }], createdAt: 1, updatedAt: 30 }),
    ]);
    expect((await store.get('same-id'))?.title).toBe('v2');
    const ids = (await store.list()).map(item => item.id).sort();
    expect(ids).toEqual(['other-id', 'same-id']);
  });
});
