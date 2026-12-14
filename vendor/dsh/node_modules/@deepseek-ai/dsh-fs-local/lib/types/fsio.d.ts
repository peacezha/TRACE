/**
 * The shared file operations run on this machine with its native publication hooks, plus the local-only windowed and
 * streamed reads. Streams decode incrementally, so they apply the text rules of {@link fileOperation} chunk by chunk.
 * @module @deepseek-ai/dsh-fs-local/fsio
 */
import { type FsTargetKey } from '@deepseek-ai/dsh-fs';
import { type FileOperationHooks, type FileOperationRequest, type FileOperationResults } from '@deepseek-ai/dsh-util-file-operations';
/** A resolved local path: the absolute path shown to callers and its realpath identity. */
export interface LocalTarget {
    /** Absolute path (symlinks not resolved) — used for display. */
    displayPath: string;
    /** Realpath identity — used as the stable target key and the I/O path. */
    targetKey: FsTargetKey;
}
/**
 * Run one shared file operation on this machine. Win32 security-preserving replacement and this process's staging
 * names are the local defaults; `hooks` override them and supply test hooks.
 * @param request - the operation.
 * @param signal - cancels the operation at its checkpoints (`FS_ABORTED`).
 * @param hooks - native publication steps and test hooks.
 * @returns the operation's result.
 * @throws FsError for every filesystem failure; defects reject unchanged.
 */
export declare function localFileOperation<R extends FileOperationRequest>(request: R, signal?: AbortSignal, hooks?: FileOperationHooks): Promise<FileOperationResults[R['op']]>;
/**
 * Replace a leading `~` with the host user's home directory in a caller-supplied path.
 * `~/` is recognized on every platform and `~\` only on Windows; `~user` and later `~`
 * segments stay literal. The rest of the spelling is kept so parent traversal still resolves physically.
 * @param requested - requested path from a model, plugin, or other caller; never a directory entry name.
 * @returns the path with its home prefix replaced, or `requested` unchanged.
 */
export declare function expandHomePrefix(requested: string): string;
/**
 * Read the bytes at `[offset, offset + length)` of a regular file with no
 * decoding or binary rejection. The window is the bound: the stream opens at
 * `offset` and closes after `length` bytes, so no more than the window is ever
 * buffered whatever the file's size; a window at or past the end is empty.
 * @param target - the resolved file to read.
 * @param range - `offset`, the 0-based first byte, and `length`, the largest byte count.
 * @param signal - aborts the read (`FS_ABORTED`).
 * @returns the window's bytes, at most `length` long.
 */
export declare function readByteWindow(target: LocalTarget, range: {
    offset: number;
    length: number;
}, signal?: AbortSignal): Promise<Uint8Array>;
/**
 * Stream a whole regular UTF-8 text file as decoded text chunks: the text rules of a whole-file read (regular-file
 * check, NUL rejection in the leading sample, UTF-8 validation) applied across chunks by the shared text operation,
 * never holding the whole file.
 * @param target - the resolved file to stream.
 * @param signal - aborts the stream, including between chunks (`FS_ABORTED`).
 * @returns decoded text chunks in file order; chunk boundaries carry no meaning.
 */
export declare function streamWholeText(target: LocalTarget, signal?: AbortSignal): AsyncIterable<string>;
//# sourceMappingURL=fsio.d.ts.map