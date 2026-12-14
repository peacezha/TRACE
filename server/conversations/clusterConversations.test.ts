import { describe, expect, it, vi } from 'vitest';
import { ClusterConversationStore } from './clusterConversations';
import type { SftpFileService } from '../files/sftpFileService';

// 内存版假 SFTP 文件系统：Map<路径, 文件内容>，目录仅记录存在性
function makeFakeService() {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const modes = new Map<string, number>();
  const accessed = new Set<string>();
  const service = {
    async mkdir(dir: string) {
      accessed.add(dir);
      if (dirs.has(dir)) throw new Error('mkdir: File exists');
      dirs.add(dir);
    },
    async list(dir: string) {
      accessed.add(dir);
      if (!dirs.has(dir)) throw new Error('No such directory');
      const prefix = dir.endsWith('/') ? dir : dir + '/';
      return [...files.keys()]
        .filter(p => p.startsWith(prefix) && !p.slice(prefix.length).includes('/'))
        .map(p => ({
          name: p.slice(prefix.length),
          path: p,
          kind: 'file' as const,
          size: files.get(p)!.length,
          modifiedAt: 0,
        }));
    },
    async readPreview(p: string) {
      accessed.add(p);
      const content = files.get(p);
      if (content === undefined) throw new Error('No such file');
      return Buffer.from(content, 'utf8');
    },
    async stat(dir: string) {
      if (!dirs.has(dir)) throw new Error('No such directory');
      return { kind: 'directory' };
    },
    async writeFileAtomic(p: string, content: string) {
      accessed.add(p);
      modes.set(p, 0o600);
      files.set(p, content);
    },
    async remove(p: string) {
      accessed.add(p);
      if (!files.delete(p)) throw new Error('No such file');
      return { removed: 1 };
    },
    async chmod(p: string, mode: number) {
      accessed.add(p);
      modes.set(p, mode);
    },
  };
  return { files, dirs, modes, accessed, service: service as unknown as SftpFileService };
}

const HOME = '/home/tester';
const sample = (id: string, title = '测试对话') => ({
  id,
  title,
  messages: [{ role: 'user', content: '你好' }],
  createdAt: 1000,
  updatedAt: 2000,
});

describe('ClusterConversationStore', () => {
  it.each(['hpclaw', 'trace'])('isolates Lab list, lookup, save and delete from %s archives with the same ID', async brand => {
    const { files, dirs, accessed, service } = makeFakeService();
    const legacyDir = `${HOME}/${brand}_conversations`;
    const original = JSON.stringify(sample('old-1', 'Original archive'));
    const index = JSON.stringify([{ id: 'old-1', title: 'Original archive' }]);
    dirs.add(legacyDir);
    files.set(`${legacyDir}/old-1.json`, original);
    files.set(`${legacyDir}/index.json`, index);
    const store = new ClusterConversationStore(service, HOME);
    expect(await store.list()).toEqual([]);
    expect(await store.get('old-1')).toBeUndefined();
    await store.save({ ...sample('old-1', 'New Lab conversation'), updatedAt: 3000 });
    expect((await store.list()).map(item => item.id)).toEqual(['old-1']);
    expect((await store.get('old-1'))?.title).toBe('New Lab conversation');
    await store.remove('old-1');
    expect(await store.list()).toEqual([]);
    expect(await store.get('old-1')).toBeUndefined();
    expect([...accessed].some(file => file.startsWith(legacyDir))).toBe(false);
    expect(files.get(`${legacyDir}/old-1.json`)).toBe(original);
    expect(files.get(`${legacyDir}/index.json`)).toBe(index);
  });

  it('save 后可 get 读取完整记录，且所有模式均限制目录和文件权限', async () => {
    const { files, modes, service } = makeFakeService();
    const store = new ClusterConversationStore(service, HOME);
    await store.save(sample('abc-1'));
    const record = await store.get('abc-1');
    expect(record?.title).toBe('测试对话');
    expect(files.has(`${HOME}/trace_lab_conversations/abc-1.json`)).toBe(true);
    expect(files.has(`${HOME}/trace_lab_conversations/index.json`)).toBe(true);
    expect(modes.get(`${HOME}/trace_lab_conversations`)).toBe(0o700);
    expect(modes.get(`${HOME}/trace_lab_conversations/abc-1.json`)).toBe(0o600);
    expect(modes.get(`${HOME}/trace_lab_conversations/index.json`)).toBe(0o600);
  });

  it('list 返回摘要（倒序），不含消息体', async () => {
    const { service } = makeFakeService();
    const store = new ClusterConversationStore(service, HOME);
    await store.save({ ...sample('a-1', '旧对话'), updatedAt: 100 });
    await store.save({ ...sample('b-2', '新对话'), updatedAt: 300 });
    await store.save({ ...sample('c-3', '中间'), updatedAt: 200 });
    const list = await store.list();
    expect(list.map(s => s.id)).toEqual(['b-2', 'c-3', 'a-1']);
    expect(list[0]).toMatchObject({ title: '新对话', messageCount: 1 });
    expect((list[0] as any).messages).toBeUndefined();
  });

  it('索引损坏时扫描目录重建列表', async () => {
    const { files, service } = makeFakeService();
    const store = new ClusterConversationStore(service, HOME);
    await store.save(sample('x-1'));
    await store.save(sample('y-2'));
    files.set(`${HOME}/trace_lab_conversations/index.json`, '{corrupted');
    const list = await store.list();
    expect(list.map(s => s.id).sort()).toEqual(['x-1', 'y-2']);
    const rebuilt = JSON.parse(files.get(`${HOME}/trace_lab_conversations/index.json`)!);
    expect(rebuilt.map((item: { id: string }) => item.id).sort()).toEqual(['x-1', 'y-2']);
  });

  it('集群目录不存在时 list 返回空数组', async () => {
    const { service } = makeFakeService();
    const store = new ClusterConversationStore(service, HOME);
    expect(await store.list()).toEqual([]);
    expect(await store.get('missing')).toBeUndefined();
  });

  it('remove 删除记录并更新索引', async () => {
    const { service } = makeFakeService();
    const store = new ClusterConversationStore(service, HOME);
    await store.save(sample('d-1'));
    await store.save(sample('d-2'));
    await store.remove('d-1');
    expect(await store.get('d-1')).toBeUndefined();
    expect((await store.list()).map(s => s.id)).toEqual(['d-2']);
  });

  it('拒绝非法对话 ID（防路径穿越）', async () => {
    const { service } = makeFakeService();
    const store = new ClusterConversationStore(service, HOME);
    await expect(store.get('../../etc/passwd')).rejects.toThrow('非法的对话 ID');
    await expect(store.remove('../../etc/passwd')).rejects.toThrow('非法的对话 ID');
    await expect(store.save({ ...sample('../../x'), messages: [] })).rejects.toThrow('非法的对话 ID');
  });

  it('does not turn a permission or connection failure into a missing archive', async () => {
    const { service } = makeFakeService();
    service.readPreview = async () => { throw new Error('Permission denied'); };
    await expect(new ClusterConversationStore(service, HOME).get('safe-id')).rejects.toMatchObject({
      stage: 'read', reason: 'permission', cause: { message: 'Permission denied' },
    });
  });

  it('does not mask a directory failure or treat it as a successful save', async () => {
    const { service, files } = makeFakeService();
    service.mkdir = async () => { throw Object.assign(new Error('Failure'), { code: 4 }); };
    await expect(new ClusterConversationStore(service, HOME).save(sample('draft'))).rejects.toMatchObject({
      stage: 'directory', reason: 'sftp', message: expect.stringContaining('存档目录'),
    });
    expect(files.size).toBe(0);
  });

  it('retries one ambiguous read, but never overwrites an unreadable or malformed archive', async () => {
    const { service, files } = makeFakeService();
    const store = new ClusterConversationStore(service, HOME);
    await store.save(sample('draft'));
    const read = vi.spyOn(service, 'readPreview').mockRejectedValueOnce(new Error('Failure'));
    expect((await store.get('draft'))?.title).toBe('测试对话');
    expect(read).toHaveBeenCalledTimes(2);
    const path = HOME + '/trace_lab_conversations/draft.json';
    files.set(path, '{"private-data":');
    await expect(store.get('draft')).rejects.toMatchObject({ stage: 'read', reason: 'corrupt' });
    expect(files.get(path)).toBe('{"private-data":');
  });

  it.each([
    [4, 'Failure', 'sftp'],
    ['EDQUOT', 'quota exceeded', 'quota'],
    ['ENOSPC', 'no space left', 'space'],
    [3, 'Failure', 'permission'],
    [7, 'Failure', 'disconnected'],
  ])('reports the write stage and keeps the old archive on error %s', async (code, message, reason) => {
    const { service } = makeFakeService();
    const store = new ClusterConversationStore(service, HOME);
    await store.save(sample('draft', 'original'));
    vi.spyOn(service, 'writeFileAtomic').mockRejectedValueOnce(Object.assign(new Error(message), { code }));
    await expect(store.save(sample('draft', 'new'))).rejects.toMatchObject({
      stage: 'write', reason, message: expect.stringContaining('写入集群对话失败'),
    });
    expect((await store.get('draft'))?.title).toBe('original');
    await store.save(sample('draft', 'retry'));
    expect((await store.get('draft'))?.title).toBe('retry');
  });

  it('repairs a stale but valid index after publication failure and serializes concurrent saves', async () => {
    const { service } = makeFakeService();
    const store = new ClusterConversationStore(service, HOME);
    await store.save(sample('a'));
    const write = service.writeFileAtomic.bind(service);
    let fail = true;
    service.writeFileAtomic = async (name, content) => {
      if (name.endsWith('/index.json') && fail) {
        fail = false;
        throw new Error('Failure');
      }
      return write(name, content);
    };
    await store.save(sample('b'));
    expect((await store.list()).map(item => item.id).sort()).toEqual(['a', 'b']);
    await Promise.all(['c', 'd', 'e'].map(id => store.save(sample(id))));
    expect((await store.list()).map(item => item.id).sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('succeeds even when cluster SFTP filesystem rejects chmod (Lustre/GPFS/NFS)', async () => {
    const { service } = makeFakeService();
    (service as any).chmod = async () => { throw new Error('Operation not supported'); };
    const store = new ClusterConversationStore(service, HOME);
    await expect(store.save(sample('chmod-unsupported'))).resolves.toBeUndefined();
    expect((await store.get('chmod-unsupported'))?.title).toBe('测试对话');
  });
});
