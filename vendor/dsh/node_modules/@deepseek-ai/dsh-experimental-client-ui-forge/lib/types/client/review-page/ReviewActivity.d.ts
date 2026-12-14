/**
 * The summary tab's activity of one change request: its comments, submitted reviews, commits, and changes of state,
 * oldest first, and the field that adds a comment.
 */
import { type ReactNode } from 'react';
import { type MarkdownLabels } from '@deepseek-ai/dsh-client-ui-primitives/client';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { ChangeRequestActivity } from '@deepseek-ai/dsh-experimental-forge/types';
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol';
import type { NS } from '../locales.ts';
type Translate = PropsLocale<typeof NS>['t'];
/** Props of the activity. */
export interface ReviewActivityProps {
    /** URL of the change request. */
    readonly url: string;
    /** A value that differs once the change request changed, after which the activity is read again. */
    readonly revision: string;
    /** Product name of the change request's code host, or null once its provider left. */
    readonly forge: string | null;
    /** Read the activity; null for a provider that reads none. */
    readonly read: (url: string, signal: AbortSignal) => Promise<RemoteResult<ChangeRequestActivity | null>>;
    /** Add a comment to the conversation. */
    readonly comment: (url: string, body: string) => Promise<RemoteResult<void>>;
    /** Show the changes tab. */
    readonly onOpenChanges: () => void;
    /** Show the changes tab with one commit chosen, named as the activity names it. */
    readonly onOpenCommit: (sha: string) => void;
    /** Open a web page in the browser. */
    readonly openLink: (url: string) => void;
    /** Current epoch milliseconds for relative times. */
    readonly now: number;
    /** Localized labels of rendered Markdown. */
    readonly markdown: MarkdownLabels;
    /** Forge panel copy. */
    readonly t: Translate;
}
/**
 * Render the activity of one change request, and nothing for a provider that reads none.
 * @param props - the change request, its reads and writes, and copy.
 * @returns the activity section.
 */
export declare function ReviewActivity({ url, revision, forge, read, comment, onOpenChanges, onOpenCommit, openLink, now, markdown, t, }: ReviewActivityProps): ReactNode;
export {};
//# sourceMappingURL=ReviewActivity.d.ts.map