/**
 * Writes a person makes from the changes view to a Session's checkout: staging, unstaging, and restoring whole files,
 * and returning index entries to an earlier state. The press is that person's authorization, so Git runs through the
 * mounted subprocess provider without the Session's sandbox policy, which bounds what the Agent does. Staging and
 * restoring run the clean and smudge filters the repository configures.
 */
import type { Context } from '@deepseek-ai/cordis';
import type { Session } from '@deepseek-ai/dsh-session';
import type { FileLayers } from './layers.ts';
import type { DiffConfig } from './local-diff.ts';
import type { ForgeLocalWrite, ForgeLocalWriteResult } from './types.ts';
/** Thrown before anything is written when a file's unstaged change differs from the change the reader saw. */
export declare class LocalChangesStale extends Error {
    name: string;
}
/**
 * Thrown before anything is written when a file listed as deleted has a directory at its path. Git takes a path for
 * the directory and everything in it, so staging the deletion would stage those files and restoring the file would
 * delete them.
 */
export declare class LocalPathReplaced extends Error {
    name: string;
}
/**
 * Apply one write to the checkout at `root`. `stage` and `restore` first read the `unstaged` scope again, under the
 * Session's sandbox policy as every read, and refuse the whole write when a file's change is not the one the reader
 * saw or a deleted file's path holds a directory; `unstage` and `reindex` change index entries only. The writing
 * commands run unconfined; paths reach Git as literal pathspecs, and a restore leaves submodules alone whatever
 * `submodule.recurse` says.
 * @param ctx - context that provides `fs`, `subprocess`, `sandbox`, and `sandboxPolicy`.
 * @param config - Git and size limits.
 * @param session - Session whose sandbox policy the reads use.
 * @param root - top-level directory of the checkout.
 * @param write - the write.
 * @param layers - classifier the `unstaged` scope is read with.
 * @param signal - cancellation of every command and read.
 * @returns the index before a `stage` or `unstage` as a tree, for undoing it.
 * @throws LocalChangesStale when a file changed since it was read; LocalPathReplaced when a deleted file's path holds
 * a directory; an Error for a path outside the checkout, a tree that is not a full object name, or a file that
 * {@link restorable} leaves out of a restore; the errors of {@link localDiff}; GitFailed when Git fails. A failure
 * after the first command leaves the paths of the earlier commands written.
 */
export declare function localWrite(ctx: Context, config: DiffConfig, session: Session, root: string, write: ForgeLocalWrite, layers: FileLayers, signal: AbortSignal): Promise<ForgeLocalWriteResult>;
//# sourceMappingURL=local-write.d.ts.map