/** Dialog that names the new branch of a requested worktree, from the New Session option or after a failed attempt. */
import { type ReactNode } from 'react';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { NS } from './locales.ts';
/**
 * Outcome of a worktree request: accepted; refused for its branch name, which the dialog shows; or failed otherwise,
 * which the request reports itself.
 */
export type WorktreeRequestResult = 'accepted' | 'invalid-name' | 'branch-exists' | 'failed';
/** The browser's last choice of whether a new name starts with the prefix. */
export interface WorktreePrefixChoice {
    /** @returns whether the field of a request without a name starts with the prefix; true until the user unchecks it. */
    readonly get: () => boolean;
    /** @param prefixed - whether the user's checkbox click or requested name keeps the prefix. */
    readonly set: (prefixed: boolean) => void;
}
/** Props of the naming dialog. */
export interface WorktreeNameDialogProps extends PropsLocale<typeof NS> {
    /** `name` names the branch of the open request; `retry` renames it after a failed attempt, then tries again. */
    readonly mode: 'name' | 'retry';
    /** The chosen name the field starts with, or null for a request without one. */
    readonly initial: string | null;
    /** Prefix of generated names; a field that holds only the prefix names no branch yet. */
    readonly prefix: string;
    /** Whether a field without a chosen name starts with the prefix; the dialog records each checkbox click and each requested name. */
    readonly prefixChoice: WorktreePrefixChoice;
    /** Base of the request, or null for HEAD. */
    readonly from: string | null;
    /** Whether the request already names its branch, which offers a return to generated names. */
    readonly named: boolean;
    /**
     * Request the worktree on `name`, or on generated names for null; in `retry` mode the caller also tries again
     * once the request is accepted.
     */
    readonly submit: (name: string | null) => Promise<WorktreeRequestResult>;
    /** Close the dialog without a request. */
    readonly close: () => void;
}
/**
 * Render the dialog: one branch name field checked against Git's branch-name rules while it is typed, and checked by
 * the Host when it is confirmed, and, for a non-empty prefix, a checkbox that is checked while the field starts with
 * the prefix and adds or removes it. Each click and each requested name records whether the name starts with the
 * prefix. A refused name keeps the dialog open with the reason under the field; an accepted request closes it.
 * @param props - mode, chosen name, prefix, the remembered prefix choice, base, the request, and copy.
 * @returns the dialog.
 */
export declare function WorktreeNameDialog({ mode, initial, prefix, prefixChoice, from, named, submit, close, t, }: WorktreeNameDialogProps): ReactNode;
//# sourceMappingURL=WorktreeNameDialog.d.ts.map