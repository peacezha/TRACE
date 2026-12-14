/**
 * The review page's detail of one change request: its header with state, repository, labels, title, author, times, and
 * branches; the merge action beside the actions that open the change request on its code host, copy its link, and read
 * it again; and the summary, changes, and chat tabs with the Status button at the end of their row, which carries the
 * worst outcome of the merge state, the checks, and the review. The summary shows the description and the activity,
 * beside the status column where the detail is wide enough and the reader has not folded the column away; elsewhere
 * the Status button opens the status blocks in a panel over the tab. While the change request is read, a skeleton of
 * the same layout stands in for it. The header starts with the control that hides or shows the list column, or goes
 * back to it where the page shows one column; that control names the page while the list column, whose heading names
 * it, does not show, and its accessible name then starts with that name. Where the page shows one column, the header
 * folds to its first row and the tabs: by the button at the end of that row, and by itself once the shown tab's content
 * has scrolled.
 */
import { type ReactNode } from 'react';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { ChangeRequestActivity, ChangeRequestDescription } from '@deepseek-ai/dsh-experimental-forge/types';
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol';
import type { ForgeReviewChangeRequest } from '../../types.ts';
import { type ChangeRequestActions } from '../ChangeRequestCard.tsx';
import type { StreamRead } from './host-stream.ts';
import type { NS } from '../locales.ts';
import type { ReviewTab } from './review-store.ts';
type Translate = PropsLocale<typeof NS>['t'];
/** What the summary tab reads and writes on the code host. */
export interface ReviewSummaryFace {
    /** Read the description and labels of a change request. */
    readonly readDescription: (url: string, signal: AbortSignal) => Promise<RemoteResult<ChangeRequestDescription>>;
    /** Read the activity of a change request; null for a provider that reads none. */
    readonly readActivity: (url: string, signal: AbortSignal) => Promise<RemoteResult<ChangeRequestActivity | null>>;
    /** Add a comment to a change request's conversation. */
    readonly addComment: (url: string, body: string) => Promise<RemoteResult<void>>;
}
/** Props of the detail. */
export interface ReviewDetailProps extends ReviewSummaryFace {
    /** URL of the change request. */
    readonly url: string;
    /** The change request stream. */
    readonly read: StreamRead<ForgeReviewChangeRequest>;
    /** Shown tab. */
    readonly tab: ReviewTab;
    /** Show a tab. */
    readonly onTab: (tab: ReviewTab) => void;
    /** Show the changes tab with one commit chosen, named as the activity names it. */
    readonly onOpenCommit: (sha: string) => void;
    /** The page's list controls, or undefined for a right-Sidebar resource tab without a list column. */
    readonly navigation?: {
        /** Whether the list column hides. */
        readonly listHidden: boolean;
        /** Hide or show the list column. */
        readonly onToggleList: () => void;
        /** Leave the detail for the list, where the page shows one column. */
        readonly onBack: () => void;
    } | undefined;
    /** Whether the reader folded the status column away, where the detail is wide enough to show it beside the summary. */
    readonly statusHidden: boolean;
    /** Fold the status column away, or show it again. */
    readonly onToggleStatus: () => void;
    /** Current epoch milliseconds for relative times. */
    readonly now: number;
    /** Active UI language for numeric formatting. */
    readonly locale: string;
    /** The card actions, acting on this change request. */
    readonly actions: ChangeRequestActions;
    /** Open the providers' host lists, offered for a URL no provider serves; undefined while they cannot be opened. */
    readonly onAddHost: (() => void) | undefined;
    /** The changes tab's content, kept while the detail shows so pending review comments survive tab switches. */
    readonly renderChanges: (frame: ForgeReviewChangeRequest) => ReactNode;
    /** The chat tab's content. */
    readonly renderChat: (frame: ForgeReviewChangeRequest) => ReactNode;
    /** Quotes added to the conversation while the chat tab was not shown. */
    readonly unseenQuotes: number;
    /** Whether the page's primary pointer is coarse, which keeps the reviewer search from focusing its field. */
    readonly coarsePointer: boolean;
    /** Forge panel copy. */
    readonly t: Translate;
}
/**
 * Render the detail of one change request.
 * @param props - the change request stream, the tab, actions, the pointer accuracy, and copy.
 * @returns the detail.
 */
export declare function ReviewDetail({ url, read, tab, onTab, onOpenCommit, navigation, statusHidden, onToggleStatus, now, locale, actions, readDescription, readActivity, addComment, onAddHost, renderChanges, renderChat, unseenQuotes, coarsePointer, t, }: ReviewDetailProps): ReactNode;
export {};
//# sourceMappingURL=ReviewDetail.d.ts.map