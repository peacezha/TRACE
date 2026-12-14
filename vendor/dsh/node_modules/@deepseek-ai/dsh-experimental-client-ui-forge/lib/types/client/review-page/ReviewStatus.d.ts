/**
 * The status blocks of a change request, which the review page's summary shows as a column and a change request's
 * changes view in the Session's right sidebar opens from its header: the merge state, the checks that need attention,
 * each reviewer with their outcome, and the unresolved review threads with the linked issues, each in a block of its
 * own. A finished change request shows how it ended, its unresolved review threads, and its reviewers. The blocks
 * read the facts and run the actions of the Session panel's change request card.
 */
import { type ReactNode } from 'react';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { ChangeRequestSnapshot } from '@deepseek-ai/dsh-experimental-forge/types';
import { type ChangeRequestActions } from '../ChangeRequestCard.tsx';
import type { NS } from '../locales.ts';
import { type ChangeRequestEntry } from '../status.ts';
type Translate = PropsLocale<typeof NS>['t'];
/** The actions the status blocks run. */
export type StatusActions = Pick<ChangeRequestActions, 'openLink' | 'readChecks' | 'rerunChecks' | 'requestReviews' | 'reviewerCandidates' | 'updateBranch' | 'viewChanges'>;
/** Props of the status blocks. */
export interface StatusProps {
    /** The change request. */
    readonly frame: ChangeRequestEntry;
    /** Its latest snapshot. */
    readonly snapshot: ChangeRequestSnapshot;
    /** The actions the surface offers on it. */
    readonly actions: StatusActions;
    /** Forge panel copy. */
    readonly t: Translate;
}
/**
 * Render the status blocks.
 * @param props - the change request, its snapshot, how rows name it, the current time, the actions, the number
 * locale, whether the page's primary pointer is coarse, which keeps the reviewer search from focusing its field,
 * whether unresolved review threads show as a row that opens the changes, which the changes view itself leaves out,
 * and copy.
 * @returns the blocks.
 */
export declare function ReviewStatus({ frame, snapshot, name, now, actions, locale, coarsePointer, threads, t }: StatusProps & {
    readonly name: string;
    readonly now: number;
    readonly locale: string;
    readonly coarsePointer: boolean;
    readonly threads?: boolean | undefined;
}): ReactNode;
export {};
//# sourceMappingURL=ReviewStatus.d.ts.map