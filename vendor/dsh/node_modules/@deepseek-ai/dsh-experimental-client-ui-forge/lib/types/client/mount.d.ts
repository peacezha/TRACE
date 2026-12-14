/** Remote contribution and slot registrations of the forge panel. */
import type { Context } from '@deepseek-ai/cordis';
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol';
import { type HostForge } from './HostSettings.tsx';
/**
 * Services required before the Remote contribution mounts, including the `uiResponsive` owner of the `useMediaQuery`
 * prop that the change requests section and the review page read.
 */
export declare const inject: string[];
/** The Forge bundle, whose page on the Plugins page lists the rows below. */
export declare const FORGE_BUNDLE = "@deepseek-ai/dsh-experimental-forge-bundle";
/** The worktree row of the Forge bundle, whose Plugins page carries the archive cleanup switch. */
export declare const WORKTREE_ROW_KEY = "@deepseek-ai/dsh-experimental-forge-bundle#worktree";
/** The Loader entry id the worktree service's settings namespace follows. */
export declare const WORKTREE_NS = "worktree";
/**
 * The provider rows of the Forge bundle whose Plugins pages carry a host list. A row's id is also the Loader entry id
 * its settings namespace follows.
 */
export declare const HOST_ROWS: readonly {
    readonly forge: HostForge;
    readonly row: string;
}[];
/**
 * Mount the forge panel Remote, then the UI that calls it; the UI is withdrawn before the Remote.
 * @param ctx - client plugin lifetime.
 * @param contribution - generated forge panel Remote definitions.
 * @returns the disposer that removes both contributions.
 */
export declare function mountForgePanel(ctx: Context, contribution: TypertRemoteContribution): Promise<() => Promise<void>>;
//# sourceMappingURL=mount.d.ts.map