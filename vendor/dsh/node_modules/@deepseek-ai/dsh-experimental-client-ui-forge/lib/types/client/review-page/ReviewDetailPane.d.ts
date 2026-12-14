/**
 * The review page's change request detail: its conversation, its summary, changes, and chat tabs, and the changes view
 * of one change request.
 */
import { type ReactNode } from 'react';
import type { FactoryComponentPropsOf, HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { ForgeReviewThread } from '@deepseek-ai/dsh-experimental-forge/types';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import type { ForgeReviewChangeRequest } from '../../types.ts';
import type { ChangeRequestActions } from '../ChangeRequestCard.tsx';
import { type StreamRead } from './host-stream.ts';
import { type ReviewChatFace } from './ReviewChat.tsx';
import { type ReviewSummaryFace } from './ReviewDetail.tsx';
import type { ReviewSelection } from '../review.ts';
import type { HostStream } from '../source.ts';
import { type ReviewTab } from './review-store.ts';
import type { ReviewChangesFace, ReviewPageProps } from './ReviewPage.tsx';
/** The page store handles the detail's page occurrence reads. */
export type ReviewDetailPageFace = Pick<ReviewPageProps, 'useStore' | 'actions'>;
/** Services the review detail Factory receives from the forge panel. */
export interface ForgeReviewDetailInjected extends ReviewSummaryFace {
    readonly hooks: {
        readonly locale: HostObservable<string>;
        readonly pluginNavigation: HostObservable<boolean>;
    };
    readonly openChangeRequest: (url: string, signal: AbortSignal) => HostStream<ForgeReviewChangeRequest>;
    readonly subscribeReset: (listener: () => void) => () => void;
    readonly actionsFor: (url: string, showChanges: () => void) => ChangeRequestActions;
    readonly changes: ReviewChangesFace;
    readonly chat: ReviewChatFace;
    readonly quoteReview: (sessionId: SessionId, selection: ReviewSelection) => boolean;
    readonly quoteThread: (sessionId: SessionId, thread: ForgeReviewThread, url: string, range: string | null) => boolean;
    readonly openHostSettings: () => void;
}
/** State the page keeps while showing one change request. */
interface ReviewDetailPageViewData {
    readonly url: string;
    readonly read: StreamRead<ForgeReviewChangeRequest>;
    readonly tab: ReviewTab;
    readonly statusHidden: boolean;
    readonly now: number;
    readonly locale: string;
    readonly cardActions: ChangeRequestActions;
    readonly conversationId: SessionId | undefined;
    readonly onConversation: (sessionId: SessionId | null) => void;
    readonly unseenQuotes: number;
    readonly coarsePointer: boolean;
}
/** The page's occurrence input: the page keeps the shown state and its own store handles. */
export interface ForgeReviewDetailPageInput extends ReviewDetailPageViewData {
    /** The detail fills the review page beside the list column. */
    readonly placement: 'page';
    /** The page's list controls. */
    readonly navigation: {
        readonly listHidden: boolean;
        readonly onToggleList: () => void;
        readonly onBack: () => void;
    };
    /** The page store handles for the detail's occurrence state. */
    readonly page: ReviewDetailPageFace;
}
/** The resource tab's occurrence input. */
export interface ForgeReviewDetailTabInput {
    /** Web URL of the change request. */
    readonly url: string;
    /** The detail fills a right-Sidebar resource tab. */
    readonly placement: 'tab';
    /** Whether the host shows the tab. */
    readonly visible: boolean;
    /** Stable identity of this resource tab occurrence. */
    readonly tabId: string;
}
/** Inputs of the detail Factory occurrences. */
export type ForgeReviewDetailInput = ForgeReviewDetailPageInput | ForgeReviewDetailTabInput;
/** Complete props of the detail Factory component. */
export type ReviewDetailPaneProps = FactoryComponentPropsOf<'forge.review.detail'>;
/**
 * Render one occurrence of the review detail Factory.
 * @param props - the occurrence input, injected services, store, and standard hooks.
 * @returns the detail.
 */
export declare function ReviewDetailPane(props: ReviewDetailPaneProps): ReactNode;
export {};
//# sourceMappingURL=ReviewDetailPane.d.ts.map