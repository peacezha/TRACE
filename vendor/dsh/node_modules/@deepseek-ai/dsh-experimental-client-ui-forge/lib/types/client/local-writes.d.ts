/** The writes the changes view makes to local changes: their requests, their one confirmation, and their notices. */
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol';
import type { ForgeDiffFile, ForgeLocalWrite, ForgeLocalWriteResult } from '../types.ts';
import type { ForgePanelKey } from './locales.ts';
import type { NoticeOptions } from './source.ts';
/** A write a reader asks for on files of the shown scope. */
export type LocalWriteKind = 'stage' | 'unstage' | 'restore';
/** What the writes need from the view. */
export interface LocalWritesDeps {
    /** Send one write to the Host; never retried. */
    readonly localWrite: (write: ForgeLocalWrite) => Promise<RemoteResult<ForgeLocalWriteResult>>;
    /** Show a notice. */
    readonly report: (key: ForgePanelKey, options?: NoticeOptions) => void;
    /** Read the shown scope again. */
    readonly reread: () => void;
    /** Whether the shown scope is being read again; until it ends, the shown files can be ones a write already changed. */
    readonly rereading: boolean;
}
/** The writes of one changes view. */
export interface LocalWrites {
    /** Whether a write is in flight or the scope is read again; no write of the shown files starts until both end. */
    readonly writing: boolean;
    /** The file whose restoration waits for the reader's answer, with the two answers; null while none waits. */
    readonly restoring: {
        readonly file: ForgeDiffFile;
        readonly confirm: () => void;
        readonly cancel: () => void;
    } | null;
    /** Stage or unstage the files at once; ask before restoring the first of them. Without files, or while `writing`, nothing happens. */
    readonly write: (kind: LocalWriteKind, files: readonly ForgeDiffFile[]) => void;
}
/**
 * Build the request for one kind of write.
 * @param kind - the write.
 * @param files - files of the shown scope: `unstaged` for staging and restoring, `staged` for unstaging.
 * @returns the request, which names each staged or restored file with the digest of the change shown.
 */
export declare function writeRequest(kind: LocalWriteKind, files: readonly ForgeDiffFile[]): ForgeLocalWrite;
/**
 * Hold the writes of one changes view. Every settled write reads the scope again, since even a failed one can have
 * changed some of its paths. A staged or unstaged set reports with an undo that returns the index entries of those
 * paths to their state before the write; a restoration cannot be undone, so it waits for a confirmation.
 * @param deps - the Remote write, the notice reporter, and the reread of the shown scope.
 * @returns the state and actions of the writes.
 */
export declare function useLocalWrites(deps: LocalWritesDeps): LocalWrites;
//# sourceMappingURL=local-writes.d.ts.map