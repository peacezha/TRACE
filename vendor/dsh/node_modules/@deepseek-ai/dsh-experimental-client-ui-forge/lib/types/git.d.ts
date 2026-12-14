/** Git queries in a Session's current directory, using its permissions and execution world. */
import type { Context } from '@deepseek-ai/cordis';
import type { Session } from '@deepseek-ai/dsh-session';
import type { GitRemote } from './parse.ts';
import type { ForgeCheckout } from './types.ts';
/** Resolved Git executable and process limits. */
export interface GitConfig {
    /** Git executable name or absolute path. */
    readonly gitCommand: string;
    /** Deadline in milliseconds for one command, including executable lookup and confinement. */
    readonly gitTimeoutMs: number;
    /** Termination grace period in milliseconds for each process. */
    readonly graceMs: number;
    /** Maximum captured bytes per output stream. */
    readonly maxOutputBytes: number;
}
/** Checkout facts with the upstream and remotes used to recognize the code host. */
export interface Inspection {
    /** Facts the panel shows. */
    readonly checkout: ForgeCheckout;
    /** Canonical Git directory shared by every checkout of the repository. */
    readonly commonDir: string;
    /** Upstream branch such as `origin/main`, or null when none is configured or HEAD is detached. */
    readonly upstream: string | null;
    /** Remotes in listed order. */
    readonly remotes: readonly GitRemote[];
}
/** Complete output of one Git command that exited with an allowed code. */
export interface GitOutput {
    readonly stdout: string;
    readonly stderr: string;
    readonly exitCode: number;
}
/** Runs one Git subcommand with optional command-local configuration; output with an exit code outside `allowedExitCodes` throws. */
export type Git = (name: string, args: readonly string[], allowedExitCodes?: readonly number[], configOverrides?: Readonly<Record<string, string>>) => Promise<GitOutput>;
/** Thrown when a Git command prints more than `maxOutputBytes` on standard output. */
export declare class GitOutputTooLarge extends Error {
    name: string;
}
/** Thrown when a Git command ends with an exit code its caller does not allow, or by a signal. */
export declare class GitFailed extends Error {
    readonly diagnostic: string;
    name: string;
    /**
     * @param command - the caller's name of the command.
     * @param outcome - the exit code, or the signal that ended the process.
     * @param diagnostic - first non-blank line Git printed on standard error, or `no diagnostic`.
     */
    constructor(command: string, outcome: number | string | null, diagnostic: string);
}
/**
 * Inspect the checkout containing `directory`. Every command runs through the
 * mounted subprocess provider under the Session's sandbox policy and reads
 * refs and configuration only, never the working tree.
 * The top-level and shared Git directories Git prints are resolved
 * through `ctx.fs` into canonical process paths, the form the
 * working-directory service records.
 * @param ctx - context that provides `fs`, `subprocess`, `sandbox`, and `sandboxPolicy`.
 * @param config - executable and process limits.
 * @param session - Session whose sandbox policy and execution world apply.
 * @param directory - absolute directory to inspect.
 * @param signal - cancellation of every command.
 * @returns the checkout facts, shared Git directory, upstream, and remotes, or undefined when `directory` is not inside a checkout.
 * @throws when Git cannot run, fails, times out, or prints more than `maxOutputBytes`.
 */
export declare function inspectCheckout(ctx: Context, config: GitConfig, session: Session, directory: string, signal: AbortSignal): Promise<Inspection | undefined>;
/**
 * Report whether a local branch exists, using the Session's permissions as in {@link inspectCheckout}.
 * @param ctx - context that provides `subprocess`, `sandbox`, and `sandboxPolicy`.
 * @param config - executable and process limits.
 * @param session - Session whose sandbox policy and execution world apply.
 * @param repositoryRoot - absolute root of a checkout of the repository.
 * @param branch - local branch name.
 * @param signal - cancellation of the command.
 * @returns whether `refs/heads/<branch>` exists.
 * @throws when Git cannot run, fails, times out, or prints more than `maxOutputBytes`.
 */
export declare function hasBranch(ctx: Context, config: GitConfig, session: Session, repositoryRoot: string, branch: string, signal: AbortSignal): Promise<boolean>;
/**
 * Bind the Git runner to one Session and directory: every command
 * runs under the Session's sandbox policy with the
 * scrubbed environment, the fixed command prefix, and `config`'s limits.
 * @param ctx - context that provides `subprocess`, `sandbox`, and `sandboxPolicy`.
 * @param config - executable and process limits.
 * @param session - Session whose sandbox policy and execution world apply.
 * @param directory - working directory of every command.
 * @param signal - cancellation of every command.
 * @param root - checkout that bounds the commands in place of the Session's workspace root: the source
 * repository of the Session's worktree, which is read while the worktree directory may be gone.
 * @returns the runner.
 */
export declare function gitIn(ctx: Context, config: GitConfig, session: Session, directory: string, signal: AbortSignal, root?: string): Git;
/**
 * Bind a Git runner that no Session's sandbox policy confines, for a write a person asked for in the interface: the
 * press is that person's authorization, as archiving is for the worktree service's removal of a checkout. Commands
 * keep the mounted subprocess provider, the scrubbed environment, the fixed command prefix, and `config`'s limits.
 * @param ctx - context that provides `subprocess`.
 * @param config - executable and process limits.
 * @param directory - working directory of every command.
 * @param signal - cancellation of every command.
 * @returns the runner.
 */
export declare function gitUnconfined(ctx: Context, config: GitConfig, directory: string, signal: AbortSignal): Git;
//# sourceMappingURL=git.d.ts.map