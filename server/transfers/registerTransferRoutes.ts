import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Express, Request, Response } from 'express';
import type { Server as SocketIOServer } from 'socket.io';
import type { SFTPWrapper } from 'ssh2';
import type { ClusterSession } from '../cluster/clusterSession';
import { resolveRequestSessionId } from '../cluster/sessionRequest';
import { TransferEngine, type TransferAdapter } from './transferEngine';
import { loadTasks } from './transferStore';
import type { TransferTask, ConflictPolicy, VerificationMode } from '../../shared/fileTransfer';

// ---------------------------------------------------------------------------
//  Types
// ---------------------------------------------------------------------------

export interface TransferRouteSession {
  cluster: ClusterSession;
  home: string;
  /** 直连互传需要主机信息（host/port/username） */
  info?: { host: string; port: number; username: string };
}

type ResolveTransferSession = (sessionId: string | undefined) => TransferRouteSession | undefined;

/** 会话保活钩子：connected → true；已知但断开 → 静默重连；未知/重连失败 → false */
type EnsureSessionAlive = (sessionId: string) => Promise<boolean>;

/**
 * 单流续传通道的缓冲区：ssh2 createReadStream/createWriteStream 默认 64KB，
 * 每块等一个 RTT；512KB 把每 RTT 搬运量放大 8 倍（续传 offset>0 走的就是这条路径）。
 */
const SFTP_STREAM_HIGH_WATER_MARK = 512 * 1024;
/** 并发流水线 SFTP 分块参数：32 并发 × 64KB = 2MB 滑动窗口，显著消除高延迟链路 RTT 瓶颈 */
const SFTP_PIPELINE_CHUNK_BYTES = 64 * 1024;
const SFTP_PIPELINE_CONCURRENCY = 32;
/** 单个 SFTP 请求（open/read/write/stat/rename）的硬超时，防止断网或对端无响应时永久挂死并发槽位 */
const SFTP_OP_TIMEOUT_MS = 45_000;
const SFTP_CLOSE_TIMEOUT_MS = 4_000;

function makeAbortError(): Error {
  return Object.assign(new Error('Transfer aborted'), { code: 'ABORT_ERR', name: 'AbortError' });
}

function raceSftpOperation<T>(
  operation: (resolve: (val: T) => void, reject: (err: unknown) => void) => void,
  options: { signal?: AbortSignal; timeoutMs?: number; label?: string } = {},
): Promise<T> {
  const { signal, timeoutMs = SFTP_OP_TIMEOUT_MS, label = 'SFTP operation' } = options;
  if (signal?.aborted) return Promise.reject(makeAbortError());
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = () => finish(() => reject(makeAbortError()));
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    const timer = timeoutMs > 0
      ? setTimeout(() => finish(() => reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s`))), timeoutMs)
      : null;
    timer?.unref?.();
    try {
      operation(
        val => finish(() => resolve(val)),
        err => finish(() => reject(err)),
      );
    } catch (err) {
      finish(() => reject(err));
    }
  });
}

function sftpOpenAsync(sftp: SFTPWrapper, filePath: string, flags: 'r' | 'w' | 'r+', signal?: AbortSignal): Promise<Buffer> {
  return raceSftpOperation<Buffer>(
    (resolve, reject) => {
      sftp.open(filePath, flags, (err, handle) => {
        if (err) reject(err);
        else resolve(handle);
      });
    },
    { signal, label: 'SFTP open' },
  );
}

function sftpCloseAsync(sftp: SFTPWrapper, handle: Buffer, fast = false): Promise<void> {
  return raceSftpOperation<void>(
    (resolve) => {
      sftp.close(handle, () => resolve());
    },
    { timeoutMs: fast ? 300 : SFTP_CLOSE_TIMEOUT_MS, label: 'SFTP close' },
  ).catch(() => {});
}

function sftpWriteAsync(
  sftp: SFTPWrapper,
  handle: Buffer,
  buf: Buffer,
  offset: number,
  length: number,
  position: number,
  signal?: AbortSignal,
): Promise<void> {
  return raceSftpOperation<void>(
    (resolve, reject) => {
      sftp.write(handle, buf, offset, length, position, err => {
        if (err) reject(err);
        else resolve();
      });
    },
    { signal, label: 'SFTP write' },
  );
}

function sftpReadAsync(
  sftp: SFTPWrapper,
  handle: Buffer,
  buf: Buffer,
  offset: number,
  length: number,
  position: number,
  signal?: AbortSignal,
): Promise<number> {
  return raceSftpOperation<number>(
    (resolve, reject) => {
      sftp.read(handle, buf, offset, length, position, (err, bytesRead) => {
        if (err) reject(err);
        else resolve(bytesRead);
      });
    },
    { signal, label: 'SFTP read' },
  );
}

async function pipelinedSftpUpload(
  sftp: SFTPWrapper,
  localPath: string,
  remotePath: string,
  offset: number,
  totalBytes: number,
  onProgress: (transferred: number) => void,
  signal: AbortSignal,
): Promise<void> {
  if (offset >= totalBytes) {
    onProgress(totalBytes);
    return;
  }
  const fh = await fs.promises.open(localPath, 'r');
  let remoteHandle: Buffer | null = null;
  try {
    remoteHandle = await sftpOpenAsync(sftp, remotePath, offset > 0 ? 'r+' : 'w', signal);
    let nextPos = offset;
    let ackedBytes = offset;
    let failed: unknown = null;

    const worker = async () => {
      const buf = Buffer.allocUnsafe(SFTP_PIPELINE_CHUNK_BYTES);
      while (!failed && !signal.aborted) {
        const pos = nextPos;
        if (pos >= totalBytes) break;
        const len = Math.min(SFTP_PIPELINE_CHUNK_BYTES, totalBytes - pos);
        nextPos += len;
        const { bytesRead } = await fh.read(buf, 0, len, pos);
        if (bytesRead <= 0) break;
        if (signal.aborted) break;
        // Must copy slice before next async write if buffer could overlap — each worker has its own buf
        await sftpWriteAsync(sftp, remoteHandle!, buf, 0, bytesRead, pos, signal);
        ackedBytes += bytesRead;
        onProgress(Math.min(totalBytes, ackedBytes));
      }
    };

    const workers = Array.from({ length: SFTP_PIPELINE_CONCURRENCY }, () =>
      worker().catch(err => {
        if (!failed) failed = err;
      }),
    );
    await Promise.all(workers);
    if (signal.aborted) throw makeAbortError();
    if (failed) throw failed;
  } finally {
    await fh.close().catch(() => {});
    if (remoteHandle) await sftpCloseAsync(sftp, remoteHandle, signal.aborted);
  }
}

async function pipelinedSftpDownload(
  sftp: SFTPWrapper,
  remotePath: string,
  localPath: string,
  offset: number,
  totalBytes: number,
  onProgress: (transferred: number) => void,
  signal: AbortSignal,
): Promise<void> {
  if (offset >= totalBytes) {
    onProgress(totalBytes);
    return;
  }
  await fs.promises.mkdir(path.dirname(localPath), { recursive: true });
  const fh = await fs.promises.open(localPath, offset > 0 ? 'r+' : 'w');
  let remoteHandle: Buffer | null = null;
  try {
    remoteHandle = await sftpOpenAsync(sftp, remotePath, 'r', signal);
    let nextPos = offset;
    let ackedBytes = offset;
    let failed: unknown = null;

    const worker = async () => {
      const buf = Buffer.allocUnsafe(SFTP_PIPELINE_CHUNK_BYTES);
      while (!failed && !signal.aborted) {
        const pos = nextPos;
        if (pos >= totalBytes) break;
        const len = Math.min(SFTP_PIPELINE_CHUNK_BYTES, totalBytes - pos);
        nextPos += len;
        const bytesRead = await sftpReadAsync(sftp, remoteHandle!, buf, 0, len, pos, signal);
        if (bytesRead <= 0) break;
        if (signal.aborted) break;
        await fh.write(buf, 0, bytesRead, pos);
        ackedBytes += bytesRead;
        onProgress(Math.min(totalBytes, ackedBytes));
      }
    };

    const workers = Array.from({ length: SFTP_PIPELINE_CONCURRENCY }, () =>
      worker().catch(err => {
        if (!failed) failed = err;
      }),
    );
    await Promise.all(workers);
    if (signal.aborted) throw makeAbortError();
    if (failed) throw failed;
  } finally {
    await fh.close().catch(() => {});
    if (remoteHandle) await sftpCloseAsync(sftp, remoteHandle, signal.aborted);
  }
}

// ---------------------------------------------------------------------------
//  Active-session registry（server.ts 会话淘汰循环据此跳过有传输的会话）
// ---------------------------------------------------------------------------

const registeredEngines = new Set<TransferEngine>();

/** 该会话是否还有活跃（queued/running/retrying）或暂停待续传的传输 */
export function hasActiveTransfersForSession(sessionId: string): boolean {
  for (const engine of registeredEngines) {
    if (engine.hasSessionActivity(sessionId)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
//  Production adapter
// ---------------------------------------------------------------------------

export function createTransferAdapter(
  resolveSession: ResolveTransferSession,
  ensureSessionAlive?: EnsureSessionAlive,
): TransferAdapter {
  const getSftp = (sessionId: string) => {
    const session = resolveSession(sessionId);
    if (!session) throw new Error('SSH session not found');
    return session.cluster.getSftp();
  };

  const statRemote = (remotePath: string, sessionId: string): Promise<{ size: number; mtime: number; mode?: number }> =>
    raceSftpOperation(
      (resolve, reject) => {
        getSftp(sessionId).stat(remotePath, (err, attrs) => {
          if (err) reject(err);
          else resolve({ size: attrs.size ?? 0, mtime: attrs.mtime ?? 0, mode: attrs.mode });
        });
      },
      { label: 'SFTP stat' },
    );

  return {
    ensureSessionAlive,

    remoteSize: async (remotePath, sessionId) => {
      const attrs = await statRemote(remotePath, sessionId);
      return attrs.size;
    },

    localSize: async (localPath) => {
      const stat = await fs.promises.stat(localPath);
      return stat.size;
    },

    remoteFingerprint: async (remotePath, sessionId) => {
      const attrs = await statRemote(remotePath, sessionId);
      return { size: attrs.size, mtime: attrs.mtime * 1000 };
    },

    localFingerprint: async (localPath) => {
      const stat = await fs.promises.stat(localPath);
      return { size: stat.size, mtime: stat.mtimeMs };
    },

    openLocalRead: (localPath, offset) =>
      fs.createReadStream(localPath, {
        start: offset,
        highWaterMark: SFTP_STREAM_HIGH_WATER_MARK,
      }),

    openRemoteWrite: (remotePath, offset, sessionId) => {
      const sftp = getSftp(sessionId);
      return sftp.createWriteStream(remotePath, {
        flags: offset > 0 ? 'r+' : 'w',
        start: offset,
        highWaterMark: SFTP_STREAM_HIGH_WATER_MARK,
      });
    },

    openRemoteRead: (remotePath, offset, sessionId) => {
      const sftp = getSftp(sessionId);
      return sftp.createReadStream(remotePath, { start: offset, highWaterMark: SFTP_STREAM_HIGH_WATER_MARK });
    },

    openLocalWrite: (localPath, offset) =>
      fs.createWriteStream(localPath, {
        flags: offset > 0 ? 'r+' : 'w',
        start: offset,
        highWaterMark: SFTP_STREAM_HIGH_WATER_MARK,
      }),

    fastUpload: async ({ localPath, remotePath, offset, totalBytes, sessionId, onProgress, signal }) => {
      const sftp = getSftp(sessionId);
      if (typeof sftp.open !== 'function' || typeof sftp.write !== 'function') {
        throw new Error('sftp.open unavailable');
      }
      await pipelinedSftpUpload(sftp, localPath, remotePath, offset, totalBytes, onProgress, signal);
    },

    fastDownload: async ({ remotePath, localPath, offset, totalBytes, sessionId, onProgress, signal }) => {
      const sftp = getSftp(sessionId);
      if (typeof sftp.open !== 'function' || typeof sftp.read !== 'function') {
        throw new Error('sftp.open unavailable');
      }
      await pipelinedSftpDownload(sftp, remotePath, localPath, offset, totalBytes, onProgress, signal);
    },

    verify: async (localPath, remotePath, mode, context) => {
      if (mode === 'size') {
        const localStat = await fs.promises.stat(localPath);
        const remoteSize = await statRemote(remotePath, context.sessionId);
        if (localStat.size !== remoteSize.size) {
          throw new Error('size mismatch');
        }
      } else {
        const localHash = await computeFileHash(localPath);
        const remoteHash = await computeRemoteHash(getSftp(context.sessionId).createReadStream(
          remotePath,
          { highWaterMark: SFTP_STREAM_HIGH_WATER_MARK },
        ));
        if (localHash !== remoteHash) {
          throw new Error('checksum mismatch');
        }
      }
    },

    verifyRemoteCopy: async (sourcePath, destinationPath, mode, context) => {
      if (mode === 'size') {
        const [source, destination] = await Promise.all([
          statRemote(sourcePath, context.sourceSessionId),
          statRemote(destinationPath, context.destinationSessionId),
        ]);
        if (source.size !== destination.size) throw new Error('size mismatch');
        return;
      }
      // 两端分别完整读取并计算 SHA256；任一流不可读都会 reject，绝不降级成 size。
      const [sourceHash, destinationHash] = await Promise.all([
        computeRemoteHash(getSftp(context.sourceSessionId).createReadStream(
          sourcePath,
          { highWaterMark: SFTP_STREAM_HIGH_WATER_MARK },
        )),
        computeRemoteHash(getSftp(context.destinationSessionId).createReadStream(
          destinationPath,
          { highWaterMark: SFTP_STREAM_HIGH_WATER_MARK },
        )),
      ]);
      if (sourceHash !== destinationHash) throw new Error('checksum mismatch');
    },

    remoteRename: async (from, to, sessionId) => {
      const sftp = getSftp(sessionId);
      await renameRemoteForOverwrite(sftp, from, to);
    },

    localRename: async (from, to) => {
      await renameLocalWithRetry(from, to);
    },

    remoteExists: async (remotePath, sessionId) => {
      try {
        const attrs = await statRemote(remotePath, sessionId);
        return ((attrs.mode ?? 0) & 0o170000) === 0o040000 ? 'directory' : 'file';
      } catch (error) {
        if (isMissingRemoteFile(error)) return false;
        throw error;
      }
    },

    localExists: async (localPath) => {
      try {
        const stat = await fs.promises.stat(localPath);
        return stat.isDirectory() ? 'directory' : 'file';
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return false;
        throw error;
      }
    },

    remoteCommitNew: async (from, to, sessionId) => {
      const sftp = getSftp(sessionId);
      await new Promise<void>((resolve, reject) => {
        // OpenSSH hardlink is an exclusive operation on the destination name.
        sftp.ext_openssh_hardlink(from, to, error => {
          if (error) reject(new Error(`无法新建目标文件 ${to}：${error.message}`));
          else resolve();
        });
      });
      await new Promise<void>(resolve => sftp.unlink(from, () => resolve()));
    },

    localCommitNew: async (from, to) => {
      await fs.promises.link(from, to);
      await fs.promises.unlink(from).catch(() => {});
    },

    remoteUnlink: async (path, sessionId) => {
      const sftp = getSftp(sessionId);
      await new Promise<void>((resolve, reject) => {
        sftp.unlink(path, (err) => {
          if (err) reject(err);
          else resolve();
        });
      });
    },

    localUnlink: async (path) => {
      await fs.promises.unlink(path).catch(() => {});
    },

    execRemote: async (command, sessionId, timeoutMs) => {
      const session = resolveSession(sessionId);
      if (!session) throw new Error('SSH session not found');
      return session.cluster.exec(command, timeoutMs ?? 30_000);
    },

    getSessionInfo: (sessionId) => {
      const session = resolveSession(sessionId) as { info?: { host: string; port: number; username: string } } | undefined;
      return session?.info;
    },

    prepareRemoteCopy: async ({
      sourcePath,
      destinationPath,
      sourceSessionId,
      destinationSessionId,
    }) => {
      const source = resolveSession(sourceSessionId);
      const destination = resolveSession(destinationSessionId);
      if (!source || !destination) throw new Error('集群互传权限预检失败：SSH 会话已失效');
      const quote = (value: string) => `'${value.replace(/'/g, `'"'"'`)}'`;

      // 源端当前账号：文件需 r，每层父目录需 x。只增加 owner 位，
      // 如当前用户不是 owner 则 chmod 会明确失败，不会放宽其他用户权限。
      const sourceParent = path.posix.dirname(sourcePath);
      const sourceCommand = [
        `f=${quote(sourcePath)}`,
        'if [ -d "$f" ]; then ([ -r "$f" ] && [ -x "$f" ]) || chmod u+rx "$f"; else [ -r "$f" ] || chmod u+r "$f"; fi',
        `p=${quote(sourceParent)}`,
        'while :; do [ -x "$p" ] || chmod u+x "$p" || exit 41; [ "$p" = / ] && break; n=$(dirname -- "$p"); [ "$n" = "$p" ] && break; p="$n"; done',
        '[ -r "$f" ] && { [ ! -d "$f" ] || [ -x "$f" ]; } || { echo "source path is not readable/traversable after user-only permission repair" >&2; exit 42; }',
      ].join('; ');
      await source.cluster.exec(sourceCommand, 20_000).catch(error => {
        throw new Error(`源文件权限不足：${error instanceof Error ? error.message : String(error)}`);
      });

      // 目标端：定位最近已存在的父目录，补当前 owner 的 wx，创建缺失
      // 目录后再检查最终父目录。这覆盖“上一层没有 x/w”的常见失败。
      const destinationParent = path.posix.dirname(destinationPath);
      const destinationCommand = [
        `target=${quote(destinationParent)}`,
        'p="$target"',
        'while [ ! -e "$p" ]; do n=$(dirname -- "$p"); [ "$n" = "$p" ] && break; p="$n"; done',
        '[ -d "$p" ] || { echo "nearest destination parent is not a directory" >&2; exit 43; }',
        'if [ ! -x "$p" ] || [ ! -w "$p" ]; then chmod u+rwx "$p" || exit 44; fi',
        'mkdir -p -- "$target"',
        'if [ ! -x "$target" ] || [ ! -w "$target" ]; then chmod u+rwx "$target" || exit 45; fi',
        '[ -x "$target" ] && [ -w "$target" ] || { echo "destination parent is not writable" >&2; exit 46; }',
      ].join('; ');
      await destination.cluster.exec(destinationCommand, 20_000).catch(error => {
        throw new Error(`目标目录及上层权限不足：${error instanceof Error ? error.message : String(error)}`);
      });
    },
  };
}

async function computeFileHash(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  const stream = fs.createReadStream(filePath, { highWaterMark: SFTP_STREAM_HIGH_WATER_MARK });
  await pipeline(stream, hash);
  return hash.digest('hex');
}

async function computeRemoteHash(stream: NodeJS.ReadableStream): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(stream, hash);
  return hash.digest('hex');
}

function sftpNoResult(invoke: (callback: (error?: Error) => void) => void, label = 'SFTP command'): Promise<void> {
  return raceSftpOperation<void>(
    (resolve, reject) => {
      invoke(error => error ? reject(error) : resolve());
    },
    { label },
  );
}

/** Windows 下覆盖已存在/只读/被杀软短暂占用的同名文件时，fs.rename 可能抛 EPERM/EBUSY/EEXIST；做有限次退避重试 */
async function renameLocalWithRetry(from: string, to: string): Promise<void> {
  const maxAttempts = 4;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      await fs.promises.rename(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === 'EISDIR') {
        throw new Error(`目标路径已存在同名目录，无法用文件覆盖：${to}`);
      }
      const isWindowsOverwriteConflict = code === 'EPERM' || code === 'EACCES' || code === 'EBUSY' || code === 'EEXIST';
      if (!isWindowsOverwriteConflict || attempt === maxAttempts - 1) {
        throw error;
      }
      try {
        const stat = await fs.promises.stat(to);
        if (stat.isDirectory()) {
          throw new Error(`目标路径已存在同名目录，无法用文件覆盖：${to}`);
        }
        await fs.promises.chmod(to, 0o666).catch(() => {});
      } catch (statError) {
        if (statError instanceof Error && statError.message.includes('同名目录')) throw statError;
      }
      await new Promise(resolve => setTimeout(resolve, 120 * (attempt + 1)));
    }
  }
}

function isMissingRemoteFile(error: unknown): boolean {
  const code = typeof error === 'object' && error !== null && 'code' in error
    ? (error as { code?: unknown }).code
    : undefined;
  const message = error instanceof Error ? error.message : String(error);
  return code === 2 || code === 'ENOENT' || /no such file|not found|does not exist/i.test(message);
}

async function remotePathKind(
  sftp: SFTPWrapper,
  remotePath: string,
): Promise<'file' | 'directory' | false> {
  try {
    const attrs = await raceSftpOperation<{ mode?: number }>(
      (resolve, reject) => {
        sftp.stat(remotePath, (error: Error | undefined, result?: { mode?: number }) => error ? reject(error) : resolve(result || {}));
      },
      { label: 'SFTP stat' },
    );
    return ((attrs.mode ?? 0) & 0o170000) === 0o040000 ? 'directory' : 'file';
  } catch (error) {
    if (isMissingRemoteFile(error)) return false;
    throw error;
  }
}

async function renameRemoteForOverwrite(
  sftp: SFTPWrapper,
  from: string,
  to: string,
): Promise<void> {
  if (typeof sftp.ext_openssh_rename === 'function') {
    try {
      await sftpNoResult(callback => sftp.ext_openssh_rename(from, to, callback), 'SFTP posix-rename');
      return;
    } catch {
      // Fall back to portable SFTP operations below.
    }
  }

  try {
    await sftpNoResult(callback => sftp.rename(from, to, callback), 'SFTP rename');
    return;
  } catch (renameError) {
    const existingKind = await remotePathKind(sftp, to);
    if (!existingKind) throw renameError;
    if (existingKind === 'directory') {
      throw new Error(`目标路径已存在同名目录，无法用文件覆盖：${to}`);
    }
    try {
      await sftpNoResult(callback => sftp.unlink(to, callback), 'SFTP unlink');
    } catch (unlinkError) {
      if (!isMissingRemoteFile(unlinkError)) throw unlinkError;
    }
    await sftpNoResult(callback => sftp.rename(from, to, callback), 'SFTP rename');
  }
}

// ---------------------------------------------------------------------------
//  Helpers
// ---------------------------------------------------------------------------

function sendError(res: Response, status: number, code: string, message: string): void {
  res.status(status).json({ error: { code, message } });
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${field} is required`);
  return value;
}

function optionalNumber(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error('must be a finite number');
  return n;
}

// ---------------------------------------------------------------------------
//  Route registration
// ---------------------------------------------------------------------------

export async function registerTransferRoutes(
  app: Express,
  io: SocketIOServer,
  resolveSession: ResolveTransferSession,
  ensureSessionAlive?: EnsureSessionAlive,
): Promise<void> {
  const adapter = createTransferAdapter(resolveSession, ensureSessionAlive);

  const engine = new TransferEngine(adapter, {
    concurrency: 4,
    emit: (event, data) => {
      if (event === 'transfer:updated') {
        io.emit('transfer:updated', data);
      }
      if (event === 'transfer:removed') {
        io.emit('transfer:removed', data);
      }
    },
  });
  registeredEngines.add(engine);

  const requestSessionId = (req: Request): string | undefined =>
    resolveRequestSessionId({
      cookie: (req.session as any)?.sshSessionId,
      header: req.get('X-SSH-Session-Id'),
      auth: undefined,
    }, id => Boolean(resolveSession(id)));

  // Helper to extract session from request
  const withSession = (req: Request, res: Response): TransferRouteSession | undefined => {
    const sessionId = requestSessionId(req);
    const session = sessionId ? resolveSession(sessionId) : undefined;
    if (!session) {
      sendError(res, 401, 'SSH_SESSION_REQUIRED', 'An active SSH session is required');
      return undefined;
    }
    return session;
  };

  // 文件夹展开/创建之前先做一次权限预检，因此空文件夹互传也能补足父目录权限。
  app.post('/api/transfers/preflight-remote-copy', async (req, res) => {
    const destinationSessionId = requestSessionId(req);
    // requestSessionId 会过滤已失效的会话。这里必须显式结束响应；之前的
    // 短路 return 会让浏览器请求永久 pending，界面表现为传输一直转圈。
    if (!destinationSessionId) {
      sendError(res, 401, 'SSH_SESSION_REQUIRED', 'An active SSH session is required');
      return;
    }
    try {
      const sourceSessionId = requiredString(req.body?.sourceSessionId, 'sourceSessionId');
      const sourcePath = requiredString(req.body?.sourcePath, 'sourcePath');
      const targetDirectory = requiredString(req.body?.targetDirectory, 'targetDirectory');
      if (!resolveSession(sourceSessionId)) throw new Error('源集群 SSH 会话已失效');
      await adapter.prepareRemoteCopy!({
        sourcePath,
        destinationPath: path.posix.join(targetDirectory, '.trace-permission-check'),
        sourceSessionId,
        destinationSessionId,
      });
      res.json({ ok: true });
    } catch (error) {
      sendError(res, 403, 'REMOTE_COPY_PERMISSION_DENIED', error instanceof Error ? error.message : String(error));
    }
  });

  const requireOwnedTask = (
    req: Request,
    res: Response,
    allowExplicitRebind = false,
  ): TransferTask | undefined => {
    const sessionId = requestSessionId(req);
    if (!sessionId) {
      sendError(res, 401, 'SSH_SESSION_REQUIRED', 'An active SSH session is required');
      return undefined;
    }
    const task = engine.getTask(String(req.params.id || ''));
    const identity = destinationIdentity(sessionId);
    const canRecover = Boolean(task?.destinationIdentity && task.destinationIdentity === identity
      && (!task.sessionId || !resolveSession(task.sessionId)) && task.direction !== 'remote-copy'
      && (task.state === 'paused' || task.state === 'failed'));
    const canRebindLegacy = allowExplicitRebind && !task?.sessionId && !task?.destinationIdentity;
    const canRebind = canRecover || canRebindLegacy;
    if (!task || (task.sessionId !== sessionId && !canRebind)) {
      sendError(res, 404, 'TRANSFER_NOT_FOUND', 'Transfer task not found for this SSH session');
      return undefined;
    }
    // 调用方可额外提交 profileId 做严格身份核对；旧客户端的显式 resume 本身即重绑意图。
    if (canRebind && req.body?.profileId !== undefined && req.body.profileId !== task.profileId) {
      sendError(res, 403, 'TRANSFER_PROFILE_MISMATCH', 'Transfer task belongs to a different host profile');
      return undefined;
    }
    if (canRecover) task.sessionId = sessionId;
    return task;
  };

  function destinationIdentity(sessionId: string): string | undefined {
    const info = resolveSession(sessionId)?.info;
    return info && createHash('sha256')
      .update(JSON.stringify([info.host.toLowerCase(), info.port, info.username]))
      .digest('hex');
  }

  // 单任务入队参数的解析与校验（POST /api/transfers 与 /api/transfers/batch 共用）
  const parseTransferInput = (
    body: any,
  ): Omit<TransferTask, 'id' | 'state' | 'createdAt' | 'updatedAt' | 'bytesPerSecond' | 'sessionId'> => {
    const direction = requiredString(body?.direction, 'direction');
    if (direction !== 'upload' && direction !== 'download' && direction !== 'remote-copy') {
      throw new Error('direction must be "upload", "download" or "remote-copy"');
    }
    const localPath = requiredString(body?.localPath, 'localPath');
    const remotePath = requiredString(body?.remotePath, 'remotePath');
    const totalBytes = optionalNumber(body?.totalBytes) ?? 0;
    const transferredBytes = optionalNumber(body?.transferredBytes) ?? 0;
    const conflictPolicy = (body?.conflictPolicy as string) || 'ask';
    const verificationMode = (body?.verificationMode as string) || 'size';
    // remote-copy：源集群会话（读取侧）；sessionId（body/路由解析）为目标写入侧
    const sourceSessionId = typeof body?.sourceSessionId === 'string' ? body.sourceSessionId : undefined;
    if (direction === 'remote-copy' && !sourceSessionId) {
      throw new Error('remote-copy requires sourceSessionId');
    }
    return {
      profileId: requiredString(body?.profileId, 'profileId'),
      direction: direction as 'upload' | 'download' | 'remote-copy',
      sourceSessionId,
      localPath,
      remotePath,
      temporaryPath: requiredString(body?.temporaryPath, 'temporaryPath'),
      totalBytes,
      transferredBytes,
      conflictPolicy: conflictPolicy as ConflictPolicy,
      protectExisting: body?.protectExisting === true || undefined,
      verificationMode: verificationMode as VerificationMode,
      retryCount: 0,
    };
  };

  const enqueueParsed = async (
    input: ReturnType<typeof parseTransferInput>,
    sessionId: string,
  ): Promise<TransferTask> => {
    const task = await engine.enqueueWithSourceFingerprint({
      ...input, destinationIdentity: destinationIdentity(sessionId),
    }, sessionId);
    // Auto-resume (starts immediately if capacity available)
    await engine.resume(task.id, sessionId);
    return { ...(engine.getTask(task.id) ?? task) };
  };

  // -----------------------------------------------------------------------
  //  GET /api/transfers — list tasks (?sessionId= 只返回该集群的任务，多标签页隔离)
  // -----------------------------------------------------------------------
  app.get('/api/transfers', (req, res) => {
    const sessionId = requestSessionId(req);
    if (!sessionId) {
      const desktopToken = process.env.TRACE_DESKTOP_TOKEN;
      if (desktopToken && req.header('X-TRACE-Desktop-Token') === desktopToken) {
        res.json({ transfers: engine.list() });
        return;
      }
      sendError(res, 401, 'SSH_SESSION_REQUIRED', 'An active SSH session is required');
      return;
    }
    const identity = destinationIdentity(sessionId);
    const transfers = engine.list().flatMap(task => {
      if (task.sessionId === sessionId) return [task];
      if (identity && task.destinationIdentity === identity && task.direction !== 'remote-copy'
        && (!task.sessionId || !resolveSession(task.sessionId))
        && (task.state === 'paused' || task.state === 'failed')) {
        return [{ ...task, sessionId }];
      }
      return [];
    });
    res.json({ transfers });
  });

  // -----------------------------------------------------------------------
  //  POST /api/transfers — enqueue new transfer
  // -----------------------------------------------------------------------
  app.post('/api/transfers', async (req, res) => {
    const session = withSession(req, res);
    if (!session) return;

    try {
      const task = await enqueueParsed(parseTransferInput(req.body), requestSessionId(req) || '');

      // Broadcast summary
      io.emit('transfer:summary', { total: engine.list().length });

      res.status(201).json({ transfer: task });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/is required|must be/.test(message)) {
        sendError(res, 400, 'INVALID_TRANSFER_REQUEST', message);
      } else {
        sendError(res, 500, 'TRANSFER_OPERATION_FAILED', message);
      }
    }
  });

  // -----------------------------------------------------------------------
  //  POST /api/transfers/batch — 批量入队（文件夹展开后一次提交，上限 500）
  // -----------------------------------------------------------------------
  app.post('/api/transfers/batch', async (req, res) => {
    const session = withSession(req, res);
    if (!session) return;

    try {
      const items = Array.isArray(req.body) ? req.body : req.body?.transfers;
      if (!Array.isArray(items) || items.length === 0) {
        throw new Error('transfers must be a non-empty array');
      }
      if (items.length > 500) {
        throw new Error('transfers must contain at most 500 items');
      }
      // 先整体校验：任一无效则全部不入队，错误信息带上索引便于定位
      const inputs = items.map((item, index) => {
        try {
          return parseTransferInput(item);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          throw new Error(`transfers[${index}]: ${message}`);
        }
      });
      const tasks: TransferTask[] = [];
      const failures: Array<{ index: number; message: string }> = [];
      const sessionId = requestSessionId(req)!;
      for (const [index, input] of inputs.entries()) {
        try {
          tasks.push(await enqueueParsed(input, sessionId));
        } catch (error) {
          failures.push({ index, message: error instanceof Error ? error.message : String(error) });
        }
      }

      const latestTasks = tasks.map(t => ({ ...(engine.getTask(t.id) ?? t) }));
      io.emit('transfer:summary', { total: engine.list().length });

      res.status(latestTasks.length ? 201 : 200).json({ transfers: latestTasks, failures });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/is required|must be|must contain|non-empty/.test(message)) {
        sendError(res, 400, 'INVALID_TRANSFER_REQUEST', message);
      } else {
        sendError(res, 500, 'TRANSFER_OPERATION_FAILED', message);
      }
    }
  });

  // -----------------------------------------------------------------------
  //  DELETE /api/transfers/completed — clear completed/cancelled tasks
  //  (registered before /:id so 'completed' is not treated as an id)
  // -----------------------------------------------------------------------
  app.delete('/api/transfers/completed', (req, res) => {
    const session = withSession(req, res);
    if (!session) return;

    const sessionId = requestSessionId(req)!;
    const removed = engine.clearCompleted(task => task.sessionId === sessionId);
    io.emit('transfer:summary', { total: engine.list().length });
    res.json({ ok: true, removed });
  });

  // -----------------------------------------------------------------------
  //  DELETE /api/transfers/:id — remove a task (?force=1 允许在任意状态一键取消并删除)
  // -----------------------------------------------------------------------
  app.delete('/api/transfers/:id', async (req, res) => {
    const force = req.query.force === '1' || req.query.force === 'true';
    if (!requireOwnedTask(req, res, force)) return;

    try {
      const id = requiredString(req.params.id, 'id');
      if (force) {
        await engine.forceRemove(id);
      } else {
        engine.remove(id);
      }
      io.emit('transfer:summary', { total: engine.list().length });
      res.json({ ok: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendError(res, 400, 'TRANSFER_REMOVE_FAILED', message);
    }
  });

  // -----------------------------------------------------------------------
  //  POST /api/transfers/:id/pause
  // -----------------------------------------------------------------------
  app.post('/api/transfers/:id/pause', async (req, res) => {
    if (!requireOwnedTask(req, res)) return;

    try {
      await engine.pause(requiredString(req.params.id, 'id'));
      io.emit('transfer:updated', engine.list().find(t => t.id === req.params.id));
      res.json({ ok: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendError(res, 400, 'TRANSFER_PAUSE_FAILED', message);
    }
  });

  // -----------------------------------------------------------------------
  //  POST /api/transfers/:id/resume
  // -----------------------------------------------------------------------
  app.post('/api/transfers/:id/resume', async (req, res) => {
    if (!requireOwnedTask(req, res, true)) return;

    try {
      const sessionId = requestSessionId(req);
      await engine.resume(requiredString(req.params.id, 'id'), sessionId || '');
      res.json({ ok: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendError(res, 400, 'TRANSFER_RESUME_FAILED', message);
    }
  });

  // -----------------------------------------------------------------------
  //  POST /api/transfers/:id/cancel
  // -----------------------------------------------------------------------
  app.post('/api/transfers/:id/cancel', async (req, res) => {
    if (!requireOwnedTask(req, res)) return;

    try {
      const id = requiredString(req.params.id, 'id');
      await engine.cancel(id);
      io.emit('transfer:summary', { total: engine.list().length });
      res.json({ ok: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendError(res, 400, 'TRANSFER_CANCEL_FAILED', message);
    }
  });

  // -----------------------------------------------------------------------
  //  POST /api/transfers/:id/retry
  // -----------------------------------------------------------------------
  app.post('/api/transfers/:id/retry', async (req, res) => {
    if (!requireOwnedTask(req, res, true)) return;

    try {
      const sessionId = requestSessionId(req);
      await engine.retry(requiredString(req.params.id, 'id'), sessionId || '');
      res.json({ ok: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendError(res, 400, 'TRANSFER_RETRY_FAILED', message);
    }
  });

  // -----------------------------------------------------------------------
  //  PUT /api/transfers/settings
  // -----------------------------------------------------------------------
  app.put('/api/transfers/settings', (req, res) => {
    const session = withSession(req, res);
    if (!session) return;

    try {
      const concurrency = req.body?.concurrency;
      if (concurrency !== undefined) {
        const c = Number(concurrency);
        if (!Number.isInteger(c) || c < 1 || c > 8) throw new Error('concurrency must be 1-8');
        engine.setConcurrency(c);
      }
      const bandwidthLimit = req.body?.bandwidthLimit;
      if (bandwidthLimit !== undefined) {
        engine.setBandwidthLimit(bandwidthLimit === null ? null : Number(bandwidthLimit));
      }
      res.json({ ok: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendError(res, 400, 'TRANSFER_SETTINGS_FAILED', message);
    }
  });

  // Restore persisted tasks — 必须放在所有路由注册之后（本函数是 async，
  // 调用方不 await；若恢复逻辑在路由注册前 await，路由会晚于 SPA 兜底
  // app.get('*') 注册，导致 GET /api/transfers 永远返回 index.html）
  const restored = await loadTasks();
  for (const task of restored) {
    // Use the internal task map directly so we don't re-generate IDs
    (engine as any).tasks.set(task.id, task);
    (engine as any).emitTaskUpdated(task);
  }
}
