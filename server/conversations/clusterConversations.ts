// 集群端对话存档：对话记录保存在集群用户家目录 ~/trace_lab_conversations/ 下，
// 与 ~/trace_lab_skills 同级，跨设备登录同一集群账号即可看到同一份对话记录。
// 目录结构：
//   ~/trace_lab_conversations/<id>.json   单个对话的完整记录
//   ~/trace_lab_conversations/index.json  摘要索引（列表页只读它，避免逐个拉取全文）
import path from 'node:path';
import { SftpFileService } from '../files/sftpFileService';

export interface ConversationClusterBinding {
  profileId: string;
  host: string;
  port: number;
  username: string;
  label?: string;
}

export interface ConversationSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  contextKey?: string;
  dshSessionId?: string;
  clusterBinding?: ConversationClusterBinding;
  /** 对话归属的计算目标：'local-workbench' 或集群 sessionId；旧记录缺省按本地处理。 */
  scopeKey?: string;
}

export interface ConversationRecordLike {
  id: string;
  contextKey?: string;
  dshSessionId?: string;
  clusterBinding?: ConversationClusterBinding;
  /** 对话归属的计算目标：'local-workbench' 或集群 sessionId；旧记录缺省按本地处理。 */
  scopeKey?: string;
  title: string;
  messages: unknown[];
  summary?: string;
  memory?: string;
  skillHints?: string[];
  createdAt: number;
  updatedAt: number;
}

const REMOTE_DIR = 'trace_lab_conversations';
const INDEX_FILE = 'index.json';
const MAX_CONVERSATION_BYTES = 50 * 1024 * 1024; // readPreview 上限 50 MiB

const stages = { directory: '准备集群存档目录', read: '读取集群原对话', write: '写入集群对话' };

function missing(error: unknown): boolean {
  if (error instanceof SyntaxError) return false;
  const code = (error as { code?: string | number })?.code;
  return code === 'ENOENT' || code === 2 || (code == null && /^(?:no such (?:file|directory)|file not found)\b/i.test(String((error as Error)?.message)));
}

/** SFTP v3 code 4 is ambiguous. Only report a specific cause when the server supplied one. */
export class ConversationStorageError extends Error {
  readonly reason: string;
  constructor(readonly stage: keyof typeof stages, cause: unknown) {
    const code = String((cause as { code?: unknown })?.code ?? '');
    const message = String((cause as Error)?.message || '');
    const [reason, hint] =
      cause instanceof SyntaxError ? ['corrupt', '原存档内容不完整，已停止覆盖'] :
      code === 'EDQUOT' || /quota exceeded/i.test(message) ? ['quota', '集群存储配额已用尽'] :
      code === 'ENOSPC' || /no space left/i.test(message) ? ['space', '集群存储空间不足'] :
      ['3', 'EPERM', 'EACCES', 'EROFS'].includes(code) || /permission denied|read.only file system/i.test(message)
        ? ['permission', '请检查 ~/trace_lab_conversations 的访问权限'] :
      ['6', '7', 'ECONNRESET', 'EPIPE', 'ENOTCONN'].includes(code) || /not connected|sftp is not ready|connection (?:lost|closed)/i.test(message)
        ? ['disconnected', '文件通道已断开，请重新连接集群'] :
      /超出存档上限/.test(message) ? ['size', '对话超过 50 MiB，已停止覆盖'] :
      ['sftp', '请检查集群存储配额、目录权限和文件连接后重试'];
    super(`${stages[stage]}失败。${hint}`, { cause });
    this.reason = reason;
  }
}

export class ClusterConversationStore {
  private pending = Promise.resolve();
  private indexNeedsRepair = false;

  private serialize<T>(action: () => Promise<T>): Promise<T> {
    const result = this.pending.then(action);
    this.pending = result.then(() => undefined, () => undefined);
    return result;
  }

  constructor(
    private readonly service: SftpFileService,
    private readonly home: string,
  ) {}

  private get dir(): string {
    return path.posix.join(this.home, REMOTE_DIR);
  }

  private filePath(id: string, directory = this.dir): string {
    if (!/^[\w-]+$/.test(id)) throw new Error('非法的对话 ID');
    return path.posix.join(directory, `${id}.json`);
  }

  private async ensureDir(): Promise<void> {
    try {
      await this.service.mkdir(this.dir);
    } catch (error) {
      // SFTP may also return code 4 when the directory already exists.
      const entry = await this.service.stat(this.dir).catch(() => undefined);
      if (entry?.kind !== 'directory') throw new ConversationStorageError('directory', error);
    }
    // 部分 Lustre/GPFS/NFS 集群文件系统不支持 SFTP chmod（SETSTAT），不应阻断对话落盘
    await this.service.chmod(this.dir, 0o700).catch(() => undefined);
  }

  /** 对话摘要列表（按更新时间倒序）。索引缺失时扫描目录重建。 */
  async list(): Promise<ConversationSummary[]> {
    return this.serialize(async () => (await this.readSummaries(this.dir, true))
      .sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0)));
  }

  private async readSummaries(directory: string, repair = false): Promise<ConversationSummary[]> {
    if (this.indexNeedsRepair) return this.scanSummaries(directory, repair);
    try {
      const raw = await this.service.readPreview(path.posix.join(directory, INDEX_FILE), 4 * 1024 * 1024);
      const parsed = JSON.parse(raw.toString('utf8'));
      const list = Array.isArray(parsed) ? parsed : parsed?.conversations;
      if (Array.isArray(list)) {
        return list.filter(s => s && typeof s.id === 'string');
      }
    } catch { /* 索引不存在/损坏 → 扫描重建 */ }
    return this.scanSummaries(directory, repair);
  }

  private async scanSummaries(directory: string, repair: boolean): Promise<ConversationSummary[]> {
    let entries;
    try {
      entries = await this.service.list(directory);
    } catch (error) {
      if (missing(error)) return [];
      throw new ConversationStorageError('read', error);
    }
    const summaries: ConversationSummary[] = [];
    for (const entry of entries) {
      if (entry.kind !== 'file' || !entry.name.endsWith('.json') || entry.name === INDEX_FILE) continue;
      try {
        const raw = await this.service.readPreview(entry.path, MAX_CONVERSATION_BYTES);
        summaries.push(toSummary(JSON.parse(raw.toString('utf8')) as ConversationRecordLike));
      } catch { /* 跳过损坏的存档文件 */ }
    }
    summaries.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    if (repair) await this.updateIndex(summaries);
    return summaries;
  }

  async get(id: string): Promise<ConversationRecordLike | undefined> {
    const file = this.filePath(id);
    for (let attempt = 0; ; attempt++) {
      try {
        const raw = await this.service.readPreview(file, MAX_CONVERSATION_BYTES + 1);
        if (raw.length > MAX_CONVERSATION_BYTES) throw new Error('超出存档上限');
        const record = JSON.parse(raw.toString('utf8')) as ConversationRecordLike;
        if (record?.id !== id || !Array.isArray(record.messages)) throw new SyntaxError('Invalid archive');
        return record;
      } catch (error) {
        if (missing(error)) return undefined;
        const code = (error as { code?: string | number })?.code;
        if (attempt === 0 && (String(code) === '4' || (code == null && (error as Error)?.message === 'Failure'))) {
          await new Promise(resolve => setTimeout(resolve, 200));
          continue;
        }
        throw new ConversationStorageError('read', error);
      }
    }
  }

  async save(record: ConversationRecordLike): Promise<void> {
    const file = this.filePath(record.id);
    return this.serialize(async () => {
      const content = JSON.stringify(record);
      if (Buffer.byteLength(content) > MAX_CONVERSATION_BYTES) {
        throw new ConversationStorageError('write', new Error('超出存档上限'));
      }
      await this.ensureDir();
      try {
        await this.service.writeFileAtomic(file, content);
      } catch (error) {
        throw new ConversationStorageError('write', error);
      }
      try {
        const rest = (await this.readSummaries(this.dir)).filter(s => s.id !== record.id);
        await this.updateIndex([toSummary(record), ...rest].sort((a, b) => b.updatedAt - a.updatedAt));
      } catch {
        // The archive was published. Never retry a successful creation just to refresh the list.
        this.indexNeedsRepair = true;
      }
    });
  }

  async remove(id: string): Promise<void> {
    return this.serialize(async () => {
      await this.service.remove(this.filePath(id), false).catch(error => {
        if (!missing(error)) throw error;
      });
      const rest = (await this.readSummaries(this.dir)).filter(s => s.id !== id);
      await this.updateIndex(rest);
    });
  }

  private async updateIndex(summaries: ConversationSummary[]): Promise<void> {
    try {
      await this.service.writeFileAtomic(path.posix.join(this.dir, INDEX_FILE), JSON.stringify(summaries));
      this.indexNeedsRepair = false;
    } catch {
      this.indexNeedsRepair = true;
    }
  }
}

function toSummary(record: ConversationRecordLike): ConversationSummary {
  return {
    id: record.id,
    title: record.title || '对话',
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    messageCount: Array.isArray(record.messages) ? record.messages.length : 0,
    ...(record.contextKey ? { contextKey: record.contextKey } : {}),
    ...(record.dshSessionId ? { dshSessionId: record.dshSessionId } : {}),
    ...(record.clusterBinding ? { clusterBinding: record.clusterBinding } : {}),
    scopeKey: record.scopeKey,
  };
}
