/** The browser's choice of whether a new worktree branch name starts with the prefix, kept in browser storage. */
import type { WorktreePrefixChoice } from './WorktreeNameDialog.tsx';
/**
 * Create the choice that every naming dialog of the plugin reads and records.
 * @returns the choice; true until the user leaves the prefix out, and true again for a stored value that is not a boolean.
 */
export declare function createWorktreePrefixChoice(): WorktreePrefixChoice;
//# sourceMappingURL=worktree-prefix-store.d.ts.map