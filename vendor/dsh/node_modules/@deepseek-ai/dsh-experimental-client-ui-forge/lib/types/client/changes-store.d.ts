/**
 * Choices of each changes tab: the local scope, what local changes show in place of the Session's own checkout,
 * the base branch of the `branch` scope, the commits shown, the review layer, whether test files
 * hide, the side-by-side view, line wrapping, and the navigation it last
 * applied. One bucket per tab, so two views in one Session keep their own
 * choices; the bucket ends with the tab record's signal.
 */
import { type EngineStoreHandle } from '@deepseek-ai/dsh-client-store';
import type { ForgeBaseBranch, ForgeChangeCommits, ForgeFileLayer, ForgeLocalScope } from '../types.ts';
/** The branch local changes show in place of the Session's checked-out one. */
export interface ChangesHead {
    /** Full ref name of the branch. */
    readonly ref: string;
    /** The ref without its prefix, which the picker shows. */
    readonly name: string;
    /**
     * Top-level directory of the worktree that has the branch checked out, as last listed or read; null when none has,
     * so the branch has the `branch` scope alone.
     */
    readonly worktree: string | null;
}
/** Files a changes tab shows: every file, or the files of one review layer. */
export type ChangesLens = 'all' | ForgeFileLayer;
/** One changes tab's choices. */
export interface ChangesTabState {
    /** Local changes shown; a change request view ignores it. */
    scope: ForgeLocalScope['kind'];
    /** What local changes show in place of the Session's own checkout, or null for that checkout. */
    head: ChangesHead | null;
    /** Branch the `branch` scope compares with, or null for the automatic fork point; other scopes keep it. */
    base: ForgeBaseBranch | null;
    /**
     * Commits shown instead of the whole change request or `branch` scope, or null for all of them. Only a change request
     * view holds changes up to one commit.
     */
    commits: ForgeChangeCommits | null;
    /** Review layer whose files show. */
    lens: ChangesLens;
    /** Identity of the Host filter lens that keeps some of the shown files, or null for none. */
    filterLens: string | null;
    /** Whether files of the `test` layer hide from the file tree and the diff. */
    hideTests: boolean;
    /** Whether deletions and additions show in two columns. */
    split: boolean;
    /** Whether long lines wrap instead of being cut at the column edge. */
    wrap: boolean;
    /** The navigation revision last applied, whose file the view scrolled to. */
    navigated: number;
}
/** Every changes tab's choices, keyed by tab id. */
export interface ChangesState {
    byTab: Record<string, ChangesTabState>;
}
/** The changes store's write set; every action names the tab it writes. */
export type ChangesActions = {
    navigated: (draft: ChangesState, tabId: string, revision: number) => void;
    scoped: (draft: ChangesState, tabId: string, scope: ForgeLocalScope['kind']) => void;
    headed: (draft: ChangesState, tabId: string, head: ChangesHead | null) => void;
    rooted: (draft: ChangesState, tabId: string, worktree: string | null) => void;
    based: (draft: ChangesState, tabId: string, base: ForgeBaseBranch | null) => void;
    committed: (draft: ChangesState, tabId: string, commits: ForgeChangeCommits | null) => void;
    lensed: (draft: ChangesState, tabId: string, lens: ChangesLens) => void;
    filtered: (draft: ChangesState, tabId: string, lens: string | null) => void;
    toggledTests: (draft: ChangesState, tabId: string) => void;
    toggledSplit: (draft: ChangesState, tabId: string) => void;
    toggledWrap: (draft: ChangesState, tabId: string) => void;
    forget: (draft: ChangesState, tabId: string) => void;
};
/** The changes store's actions, also part of the review page's store, whose changes view writes the same choices. */
export declare const changesActions: ChangesActions;
/**
 * Declare the changes tab's store; the registration declares it as an
 * exclusive store, so the framework mints one instance per Session.
 * @returns the store handle to declare on the registration.
 */
export declare function createChangesStore(): EngineStoreHandle<ChangesState, ChangesActions>;
//# sourceMappingURL=changes-store.d.ts.map