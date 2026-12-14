/**
 * The status control in the header of a change request's changes view: a button that draws the worst outcome of the
 * merge state, the checks, and the review, as the review page's Status button does, and opens the change request's
 * status blocks in a panel over the view, where the Session panel's card is out of sight.
 */
import { type ReactNode } from 'react';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { ChangeRequestSnapshot } from '@deepseek-ai/dsh-experimental-forge/types';
import type { NS } from './locales.ts';
import { type StatusActions } from './review-page/ReviewStatus.tsx';
import type { ChangeRequestEntry } from './status.ts';
/** What the status blocks need beyond the change request: the language of numbers, the pointer, and the actions they run. */
export interface ChangeStatusFacts {
    /** Active UI language for numeric formatting. */
    readonly locale: string;
    /** Whether the primary pointer is coarse, so the blocks' explanations open on a press. */
    readonly coarsePointer: boolean;
    /** The actions the blocks run on the change request. */
    readonly actions: StatusActions;
}
/** The actions a surface with a Session binding always offers the status blocks, beyond opening a link. */
export type BoundStatusActions = {
    readonly [K in Exclude<keyof StatusActions, 'openLink' | 'viewChanges'>]-?: NonNullable<StatusActions[K]>;
};
/** Props of the status control. */
export interface ChangeStatusProps extends ChangeStatusFacts, PropsLocale<typeof NS> {
    /** The change request. */
    readonly entry: ChangeRequestEntry;
    /** Its latest snapshot. */
    readonly snapshot: ChangeRequestSnapshot;
}
/**
 * Render the button and, while open, the panel. A press outside the panel, or Escape, closes it; a press or a key in
 * a menu that a block opens belongs to that menu. Opening hands the keyboard to the panel, and Escape hands it back to
 * the button. The button is its mark alone, so its tooltip and its accessible name say what it opens. The owner
 * renders the control only while it has the change request's entry, which a hidden tab does not, so the panel and the
 * menus of its blocks leave with a tab that hides.
 * @param props - the change request, its snapshot, the number locale, the pointer, the actions, and copy.
 * @returns the button with its panel.
 */
export declare function ChangeStatus({ entry, snapshot, locale, coarsePointer, actions, t }: ChangeStatusProps): ReactNode;
//# sourceMappingURL=ChangeStatus.d.ts.map