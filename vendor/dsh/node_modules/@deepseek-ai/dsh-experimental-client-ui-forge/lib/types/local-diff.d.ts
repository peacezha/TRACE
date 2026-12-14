/**
 * Local changes of a Session's checkout: where the `branch` scope forks, the
 * patch of one scope with its untracked files, the new-side text of one file,
 * and the size of the `branch` scope for the panel's card. Git runs through
 * the Session's Git runner; untracked and working-tree files are read through
 * `ctx.fs`, both within `maxDiffBytes`.
 */
import type { Context } from '@deepseek-ai/cordis';
import type { Session } from '@deepseek-ai/dsh-session';
import type { Git, GitConfig, Inspection } from './git.ts';
import type { FileLayers } from './layers.ts';
import type { ForgeBaseBranches, ForgeCheckout, ForgeLocalChanges, ForgeLocalCommits, ForgeLocalDiff, ForgeLocalScope, ForgeSessionWorktree } from './types.ts';
/** Git limits plus the size limits of local diffs. */
export interface DiffConfig extends GitConfig {
    /** Largest patch, untracked file, or new-side file in bytes. */
    readonly maxDiffBytes: number;
    /** Most untracked files listed. */
    readonly maxUntrackedFiles: number;
}
/** The commit the `branch` scope compares with and the name the panel shows for it. */
export interface ForkPoint {
    /** Full commit object name. */
    readonly commit: string;
    /** Branch such as `origin/master`, the created worktree's base branch, or an abbreviated commit. */
    readonly label: string;
    /**
     * Whether `commit` is the commit the worktree the Session created started at, which stands in while that
     * worktree has no base branch to find a merge base with.
     */
    readonly worktree: boolean;
}
/** Thrown when a patch, a file list, or a file exceeds `maxDiffBytes`. */
export declare class DiffTooLarge extends Error {
    name: string;
}
/** Thrown when filter configuration cannot be read completely; no comparison has run. */
export declare class FilterConfigError extends Error {
    name: string;
}
/** Thrown for the `branch` scope of a checkout without a fork point. */
export declare class NoForkPoint extends Error {
    name: string;
}
/** Thrown when the base branch chosen for the `branch` scope does not exist. */
export declare class BaseMissing extends Error {
    name: string;
}
/** Thrown when the branch a scope reads in place of the checked-out one does not exist. */
export declare class HeadMissing extends Error {
    name: string;
}
/** Thrown when chosen commits are not among the commits of the `branch` scope, or are out of order. */
export declare class CommitsMissing extends Error {
    name: string;
}
/** Thrown when chosen commits of the `branch` scope are not a run in which each commit's first parent is the one before it. */
export declare class CommitsNotLinear extends Error {
    name: string;
}
/**
 * The Session's own HEAD, which a branch shown in place of the Session's checkout is compared with while no base
 * branch is chosen: a reader of another branch asks what it changed since it left the Session's work.
 */
export interface SessionHead {
    /** Full object name of the commit the Session's HEAD names. */
    readonly commit: string;
    /** Name the panel shows for it: the checked-out branch, or the abbreviated commit of a detached HEAD. */
    readonly label: string;
    /** Full ref of the checked-out branch, which the automatic base stands for in a base listing; null when HEAD is detached. */
    readonly ref: string | null;
}
/**
 * Read the Session's own HEAD.
 * @param git - runner bound to the Session's checkout.
 * @param checkout - that checkout.
 * @returns the commit and its name, or null while the checked-out branch has no commit.
 * @throws an Error when Git fails.
 */
export declare function sessionHead(git: Git, checkout: ForgeCheckout): Promise<SessionHead | null>;
/**
 * Find where the `branch` scope forks while no base branch is chosen. For a branch shown in place of the Session's
 * checkout: the merge base of the tip with the Session's own HEAD. For the Session's checkout: the fork point of the
 * worktree the Session created while the checkout is that worktree, as {@link worktreeForkPoint} finds it, else the
 * merge base of HEAD with the default branch of the first remote that names one, in the order the panel recognizes
 * code hosts.
 * @param git - runner bound to the checkout.
 * @param inspection - the checkout and its remotes.
 * @param created - worktree the checkout's Session created, or null.
 * @param tip - revision the scope shows: HEAD for the checkout, or a branch ref, which no created worktree applies to.
 * @param against - the Session's own HEAD while the scope shows another branch, or null for the Session's checkout.
 * @returns the fork point, or null when the tip shares no history with what it is compared with, or no remote names
 * a default branch for the Session's checkout.
 */
export declare function forkPoint(git: Git, inspection: Inspection, created: ForgeSessionWorktree | null, tip?: string, against?: SessionHead | null): Promise<ForkPoint | null>;
/**
 * Find where the `branch` scope forks from a chosen base branch: the merge base of the tip with it.
 * @param git - runner bound to the checkout.
 * @param ref - full ref name under `refs/heads/` or `refs/remotes/`.
 * @param tip - revision the scope shows: HEAD for the checkout, or a branch ref.
 * @returns the fork point, or null when the tip shares no history with the branch or has no commit.
 * @throws BaseMissing when the ref does not exist; an Error for another ref name or when Git fails.
 */
export declare function chosenForkPoint(git: Git, ref: string, tip?: string): Promise<ForkPoint | null>;
/**
 * Check the branch a scope shows in place of the checkout.
 * @param git - runner bound to a checkout of the repository.
 * @param ref - full ref name under `refs/heads/` or `refs/remotes/`.
 * @returns the ref, which Git may receive as a revision.
 * @throws HeadMissing when the ref does not exist; an Error for another ref name or when Git fails.
 */
export declare function branchTip(git: Git, ref: string): Promise<string>;
/**
 * List the branches the `branch` scope can compare with.
 * @param git - runner bound to the checkout.
 * @param inspection - the checkout and its remotes.
 * @param created - worktree the checkout's Session created, or null.
 * @param query - text the branch names must contain, ignoring case; empty for every branch.
 * @param limit - most branches in each group.
 * @param tip - revision the scope shows: HEAD for the checkout, or a branch ref, which the listing leaves out.
 * @param against - the Session's own HEAD while the scope shows another branch, or null for the Session's checkout;
 * the listing leaves its branch out, because the automatic fork point already compares with it.
 * @returns the automatic fork point, then remote-tracking and local branches, most recently committed first; a local
 * branch that a worktree has checked out names the directory Git registered for it.
 * @throws an Error when Git fails or prints more than the runner's output limit.
 */
export declare function baseBranches(git: Git, inspection: Inspection, created: ForgeSessionWorktree | null, query: string, limit: number, tip?: string, against?: SessionHead | null): Promise<ForgeBaseBranches>;
/**
 * Find the worktree of the repository that has each branch checked out.
 * @param git - runner bound to a checkout of the repository.
 * @returns the directory Git registered for each checked-out branch, by full ref name, without a worktree that Git
 * marks as gone and one without a branch. {@link parseWorktrees} says why a caller confirms the directory.
 * @throws an Error when Git fails or prints more than the runner's output limit.
 */
export declare function branchWorktrees(git: Git): Promise<ReadonlyMap<string, string>>;
/**
 * Read changes at `root` with command-local clean/process filter overrides and without
 * submodule working-tree inspection. Git's built-in newline, ident, and encoding conversions still apply.
 * Each file's layer follows `layers` and the root `.gitattributes` of the new side: the index for `staged`,
 * else the working tree.
 * @param ctx - context that provides `fs`, `subprocess`, `sandbox`, and `sandboxPolicy`.
 * @param config - Git and size limits.
 * @param session - Session whose sandbox policy and execution world apply.
 * @param root - top-level directory of the checkout the scope reads: the Session's own, or the worktree of its `head`.
 * @param fork - fork point of the `branch` scope, or null without one.
 * @param scope - which changes to read; its `head` is already resolved into `root` and `tip`.
 * @param layers - classifier of each file's review layer.
 * @param signal - cancellation of every command and read.
 * @param tip - `HEAD` to read the checkout at `root` with its working tree, or a verified branch ref that the
 * `branch` scope reads from its commits alone.
 * @returns tracked files in Git's order, then untracked files unless the scope is `staged` or reads a branch's commits.
 * @throws NoForkPoint for the `branch` scope without `fork`; FilterConfigError when filter configuration
 * cannot be read within `maxDiffBytes`; DiffTooLarge for oversized comparison output or `.gitattributes`;
 * an Error when Git or the `.gitattributes` read fails.
 */
export declare function localDiff(ctx: Context, config: DiffConfig, session: Session, root: string, fork: ForkPoint | null, scope: ForgeLocalScope, layers: FileLayers, signal: AbortSignal, tip?: string): Promise<ForgeLocalDiff>;
/**
 * Read the new side of one file in a scope, which supplies the unchanged
 * lines between hunks: the index for `staged`, the last chosen commit for
 * chosen commits of the `branch` scope, the branch for a head read from its commits, else the working tree.
 * @param ctx - context that provides `fs`, `subprocess`, `sandbox`, and `sandboxPolicy`.
 * @param config - Git and size limits.
 * @param session - Session whose sandbox policy and execution world apply.
 * @param root - top-level directory of the checkout.
 * @param scope - the scope whose new side to read.
 * @param path - path relative to `root`, as the diff names it.
 * @param signal - cancellation.
 * @param tip - `HEAD` for the checkout at `root`, or a verified branch ref whose commits the `branch` scope reads.
 * @returns the text.
 * @throws DiffTooLarge over `maxDiffBytes`; an Error for a path outside the checkout, binary content, or a failed read.
 */
export declare function localText(ctx: Context, config: DiffConfig, session: Session, root: string, scope: ForgeLocalScope, path: string, signal: AbortSignal, tip?: string): Promise<string>;
/**
 * Read the old side of one changed file in a scope: the fork point for the `branch` scope, the first parent of the
 * first chosen commit for chosen commits, the index for `unstaged`, else HEAD.
 * @param ctx - context that provides `subprocess`, `sandbox`, and `sandboxPolicy`.
 * @param config - Git and size limits.
 * @param session - Session whose sandbox policy and execution world apply.
 * @param root - top-level directory of the checkout.
 * @param scope - the scope whose old side to read.
 * @param fork - the `branch` scope's fork point, or null for other scopes.
 * @param path - path relative to `root` on the old side, as the diff names it.
 * @param signal - cancellation.
 * @returns the text, or null when the old side has no such file or holds binary content.
 * @throws NoForkPoint for the `branch` scope without `fork`; CommitsMissing for a chosen commit that is not a full
 * object name; DiffTooLarge over `maxDiffBytes`; an Error for a path outside the checkout or a failed read.
 */
export declare function localOldText(ctx: Context, config: DiffConfig, session: Session, root: string, scope: ForgeLocalScope, fork: ForkPoint | null, path: string, signal: AbortSignal): Promise<string | null>;
/**
 * Measure the `branch` scope for the panel's card.
 * @param ctx - context that provides `fs`, `subprocess`, `sandbox`, and `sandboxPolicy`.
 * @param config - Git and size limits.
 * @param session - Session whose sandbox policy and execution world apply.
 * @param inspection - the checkout and its remotes.
 * @param created - worktree the Session created, or null.
 * @param signal - cancellation of every command and read.
 * @returns the base and the changed files, or null without a fork point.
 * @throws FilterConfigError when filter configuration cannot be read within `maxOutputBytes`;
 * DiffTooLarge when the untracked file list exceeds `maxDiffBytes`; an Error when Git fails.
 */
export declare function localChanges(ctx: Context, config: DiffConfig, session: Session, inspection: Inspection, created: ForgeSessionWorktree | null, signal: AbortSignal): Promise<ForgeLocalChanges | null>;
/**
 * Count the commits the checkout has beyond a change request's head, which a
 * change request diff does not show yet.
 * @param git - runner bound to the Session's directory.
 * @param branch - the change request's head branch.
 * @param commit - the change request's head commit.
 * @returns the count, or null on another branch, outside a checkout, or without the commit locally.
 */
export declare function aheadOf(git: Git, branch: string, commit: string): Promise<number | null>;
/**
 * List the commits of the `branch` scope: those reachable from the tip but not from the fork point, parents before children.
 * @param git - runner bound to the checkout, whose output limit bounds the listing.
 * @param fork - fork point of the `branch` scope.
 * @param limit - most commits listed.
 * @param tip - revision the scope shows: HEAD for the checkout, or a branch ref.
 * @returns the newest `limit` commits, ending with the tip's commit, and the tip's commit.
 * @throws an Error when Git fails or prints more than the runner's output limit.
 */
export declare function localCommits(git: Git, fork: ForkPoint, limit: number, tip?: string): Promise<ForgeLocalCommits>;
/**
 * Whether a diff path stays inside the checkout: relative, without NUL, and without a `..` segment.
 * @param path - path as a diff names it.
 * @returns whether Git and the filesystem may receive it relative to the checkout root.
 */
export declare function insideCheckout(path: string): boolean;
//# sourceMappingURL=local-diff.d.ts.map