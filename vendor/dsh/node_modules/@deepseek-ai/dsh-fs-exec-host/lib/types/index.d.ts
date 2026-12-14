/**
 * The `FileSystem` operations of a registered execution host: {@link fileOperation} runs where the file lives
 * through `ctx.execHosts`. `@deepseek-ai/dsh-exec-host` is imported only for types; callers pass the registry they
 * read with `ctx.get('execHosts')`. A mutation takes its sandbox policy per call, as every `FileSystem` mutation
 * does, and its runs carry it to the exec host, which enforces it itself — the daemon's file guard refuses a denied
 * write before it touches the file, so a denial arrives as `FS_SANDBOX_DENIED` here. The rules themselves are
 * `fileOperation` from `@deepseek-ai/dsh-util-file-operations`, the same function `LocalFileSystem` runs on this host,
 * so an exec host's files and the local provider's cannot diverge.
 * @module @deepseek-ai/dsh-fs-exec-host
 */
import type { ExecHostHandle, ExecHostRegistry } from '@deepseek-ai/dsh-exec-host';
import { type FileSystem } from '@deepseek-ai/dsh-fs';
import { type SharedFileOperations } from '@deepseek-ai/dsh-util-file-operations';
/**
 * The `FileSystem` operations one registered exec host provides. A mutation's `sandboxPolicy` names paths on that
 * machine; the exec host enforces it there, and an omitted policy runs the mutation unconfined.
 */
export type ExecHostFileOperations = Pick<FileSystem, 'resolve' | 'processPath' | 'stat' | 'lstat' | 'readText' | 'streamText' | 'readBytes' | 'listDir' | 'writeText' | 'writeBytes' | 'editText' | 'patchText' | 'deleteFile' | 'moveFile'> & Pick<SharedFileOperations, 'readRegular'>;
/**
 * The file operations of the exec hosts of one registry. Construct one per registry instance, such as when the
 * service loads; the constructor defines the exec-host functions once and contacts no exec host.
 */
export declare class ExecHostFiles {
    private readonly runners;
    private readonly maxMessageBytes;
    /** @param execHosts - the registry that runs the operations. */
    constructor(execHosts: Pick<ExecHostRegistry, 'define' | 'limits'>);
    /**
     * File operations on one registered exec host, with the rules of the local filesystem. A target's `targetKey` is
     * the handle and the exec host's realpath separated by NUL, so targets of different exec hosts, and of the local
     * filesystem, never share a key; `processPath` is that realpath. Relative paths resolve against `cwd`, else the
     * daemon's working directory; `~` is not expanded. Reads carry no sandbox policy, because no mode restricts reading;
     * each run of a mutation carries the mutation's `sandboxPolicy`, which the exec host enforces against its own
     * paths. Each operation is one run, except that a patch or move loads its source,
     * applies the hunks here, and stores under the loaded version; no lock spans two runs, so another writer in the
     * exec host between a version check and publication is not detected. A result larger than half the connection's
     * message limit fails `FS_TOO_LARGE`; `streamText` yields the whole text as one chunk.
     * @param handle - the exec host.
     * @returns operations whose targets belong to `handle`.
     */
    files(handle: ExecHostHandle): ExecHostFileOperations;
}
//# sourceMappingURL=index.d.ts.map