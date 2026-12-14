/**
 * Picker of the branch the local changes view shows: the Session's checked-out one, or another local or
 * remote-tracking branch, which is read in the worktree that has it checked out, else from its commits.
 */
import type { ReactNode } from 'react';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol';
import type { ForgeBaseBranches } from '../types.ts';
import type { ChangesHead } from './changes-store.ts';
import type { NS } from './locales.ts';
/** Props of the head picker. */
export interface HeadMenuProps extends PropsLocale<typeof NS> {
    /** Chosen branch, or null for the Session's own checkout. */
    readonly chosen: ChangesHead | null;
    /** Name of the Session's own checkout: its branch, its commit while HEAD is detached, or Git's name for neither. */
    readonly own: string;
    /** Whether the chosen branch no longer exists. */
    readonly missing: boolean;
    /** Whether the owning tab is visible; a hidden tab keeps the menu closed. */
    readonly visible: boolean;
    /** Read the branches, other than the Session's checked-out one, whose names contain `query`; `signal` aborts the read. */
    readonly list: (query: string, signal: AbortSignal) => Promise<RemoteResult<ForgeBaseBranches>>;
    /** Show a branch, or the Session's own checkout for null. */
    readonly choose: (head: ChangesHead | null) => void;
}
/**
 * Render the trigger and, while open, the searchable menu: the Session's own checkout, then local and remote-tracking
 * branches. A branch that a worktree has checked out carries a tag and names that worktree's directory for the pointer.
 * Opening and each search read the branches again; rows already shown follow the search at once until the new listing
 * arrives.
 * @param props - the choice, the own checkout's name, the listing read, the choose action, and copy.
 * @returns the trigger with its portalled menu.
 */
export declare function HeadMenu({ chosen, own, missing, visible, list, choose, t }: HeadMenuProps): ReactNode;
//# sourceMappingURL=HeadMenu.d.ts.map