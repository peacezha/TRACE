/**
 * The review page: the signed-in user's change requests beside the one the reader shows in full. The page reads its
 * lists and the shown change request through Host streams that run only while it is mounted, keeps the reader's choices
 * in its store, and shows one column at a time where the page is narrow.
 */
import { type ReactNode } from 'react';
import type { GlobalStandardProps, HostObservable, InjectFace, PropsLocale, PropsRenderFactories, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { ForgeReviewChangeRequest, ForgeReviewFrame, ForgeReviewQuery } from '../../types.ts';
import type { ChangeRequestActions } from '../ChangeRequestCard.tsx';
import type { ChangesTabInjected } from '../ChangesTab.tsx';
import type { NS } from '../locales.ts';
import type { createReviewStore } from './review-store.ts';
import type { HostStream } from '../source.ts';
/**
 * What the changes view of the review page reads and does, each naming the change request by URL; the page quotes
 * comments and threads into its own conversation, and the Status button of the detail's tab row opens the status the
 * view's header would open.
 */
export type ReviewChangesFace = Omit<ChangesTabInjected, 'keyedHooks' | 'hooks' | 'reconnect' | 'addReviewToInput' | 'addThreadToInput' | 'changeActions'>;
/** Business face of the review page. */
export interface ReviewPageInjected {
    readonly hooks: {
        /** The UI language; the renderer binds it as `useLocale`. */
        readonly locale: HostObservable<string>;
        /** Whether the Plugins page can be opened; the renderer binds it as `usePluginNavigation`. */
        readonly pluginNavigation: HostObservable<boolean>;
    };
    /** Open the list stream of one repository on its host, or of every repository of every host for null. */
    readonly openLists: (query: ForgeReviewQuery, signal: AbortSignal) => HostStream<ForgeReviewFrame>;
    /** Open the stream of one change request by URL. */
    readonly openChangeRequest: (url: string, signal: AbortSignal) => HostStream<ForgeReviewChangeRequest>;
    /** Subscribe to transport resets, after which open streams no longer deliver. */
    readonly subscribeReset: (listener: () => void) => () => void;
    /** Read every list again; settles once the Host accepted the request, after reporting a failure. */
    readonly refresh: () => Promise<void>;
    /** Open the Plugins page where the providers' hosts are listed, while `pluginNavigation` holds. */
    readonly openHostSettings: () => void;
    /** The card actions acting on one change request; `showChanges` opens the changes tab. */
    readonly actionsFor: (url: string, showChanges: () => void) => ChangeRequestActions;
    /** Copy text and report the outcome. */
    readonly copyText: (text: string) => void;
}
/** Full props of the review page. */
export type ReviewPageProps = InjectFace<ReviewPageInjected> & PropsStore<ReturnType<typeof createReviewStore>> & PropsLocale<typeof NS> & Pick<GlobalStandardProps, 'useMediaQuery'> & PropsRenderFactories;
/**
 * Render the review page.
 * @param props - the Host streams and reads, the card actions, the page store, the media query hook, and copy.
 * @returns the page.
 */
export declare function ReviewPage(props: ReviewPageProps): ReactNode;
//# sourceMappingURL=ReviewPage.d.ts.map