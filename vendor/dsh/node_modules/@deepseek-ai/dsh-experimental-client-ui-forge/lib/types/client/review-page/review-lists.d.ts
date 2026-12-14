/**
 * What the review page's list column shows from the Host's list frames: one section per list with its items and the
 * text they are searched by, the hint each item carries, the repositories the lists name by host, and the hosts whose
 * read failed.
 */
import type { ChangeRequestState, ChangeRequestSummary, ForgeFailure, ForgeViewerFilter, ForgeViewerOrder } from '@deepseek-ai/dsh-experimental-forge/types';
import type { SearchKeys } from '@deepseek-ai/dsh-util-text-search';
import type { ForgeReviewFrame } from '../../types.ts';
import type { ForgePanelKey } from '../locales.ts';
import { type ChangeRequestTone } from '../status.ts';
/** The lists in the order the page shows them. */
export declare const REVIEW_FILTERS: readonly ForgeViewerFilter[];
/** The states in the order the menu offers them and a choice of several names them. */
export declare const REVIEW_STATES: readonly ChangeRequestState[];
/** The orders in the order the menu offers them. */
export declare const REVIEW_ORDERS: readonly ForgeViewerOrder[];
/** One listed change request with the host it was listed on. */
export interface ReviewItem {
    /** The change request. */
    readonly summary: ChangeRequestSummary;
    /** Forge family of the provider that listed it. */
    readonly forge: string;
    /** Host it was listed on. */
    readonly host: string;
}
/** One list section. */
export interface ReviewSection {
    /** The list. */
    readonly filter: ForgeViewerFilter;
    /** Items of every host and state in the lists' order; null before any host read the list. */
    readonly items: readonly ReviewItem[] | null;
    /** Size of the whole list summed over the hosts read. */
    readonly total: number;
    /** Whether some host listed fewer change requests than its total. */
    readonly truncated: boolean;
    /** Whether some host has neither read the list nor failed to, so its change requests are still to come. */
    readonly pending: boolean;
}
/** A repository the lists name, on the host that listed it. */
export interface ReviewRepository {
    /** Host the repository was listed on. */
    readonly host: string;
    /** Owner or namespace. */
    readonly owner: string;
    /** Repository name. */
    readonly name: string;
}
/** What the reader narrowed the lists to: every repository of one host, or one repository. */
export type ReviewScope = {
    readonly host: string;
} | ReviewRepository;
/** A host whose latest read of some list failed. */
export interface ReviewHostFailure {
    /** Forge family of the provider that lists on the host. */
    readonly forge: string;
    /** The host. */
    readonly host: string;
    /** The first failure among the host's lists, in page order. */
    readonly failure: ForgeFailure;
    /** The command that signs the provider's CLI in to the host, or null when the failure is another or the provider names none. */
    readonly signIn: string | null;
}
/**
 * The repository a scope names.
 * @param scope - the reader's scope, or null for every repository of every host.
 * @returns the repository, or null for a scope that names a host only or none.
 */
export declare function scopeRepository(scope: ReviewScope | null): ReviewRepository | null;
/**
 * Whether two scopes narrow the lists to the same host or repository.
 * @param left - one scope, or null for none.
 * @param right - the other scope, or null for none.
 * @returns whether they are the same.
 */
export declare function sameScope(left: ReviewScope | null, right: ReviewScope | null): boolean;
/**
 * Build the list sections from one frame.
 * @param frame - the latest frame, or undefined before the first.
 * @param directOnly - whether the review-requested list leaves out requests made only of one of the user's teams.
 * @param host - the host the reader narrowed the lists to, or null for every host of the frame.
 * @param order - the order the lists were read in, which the items of several hosts and states are merged in.
 * @returns one section per list some host offers, in page order, each with every item in `order`.
 */
export declare function reviewSections(frame: ForgeReviewFrame | undefined, directOnly: boolean, host: string | null, order: ForgeViewerOrder): readonly ReviewSection[];
/**
 * List the hosts whose latest read of some list failed, so the page reports each once.
 * @param frame - the latest frame, or undefined before the first.
 * @param host - the host the reader narrowed the lists to, or null for every host of the frame.
 * @returns the hosts in frame order, each with the first failure among its lists.
 */
export declare function reviewFailures(frame: ForgeReviewFrame | undefined, host: string | null): readonly ReviewHostFailure[];
/**
 * The text a listed change request is searched by under the client search rule: its title, number, repository, author,
 * and host each match as a substring or a word-start fuzzy subsequence.
 * @param item - the listed change request.
 * @returns the search keys.
 */
export declare function reviewSearchKeys(item: ReviewItem): SearchKeys;
/**
 * List the repositories the lists name, by host, then owner, then name.
 * @param frame - the latest frame, or undefined before the first.
 * @returns distinct repositories.
 */
export declare function reviewRepositories(frame: ForgeReviewFrame | undefined): readonly ReviewRepository[];
/**
 * Whether a frame holds every list of every host from a settled read, so the repositories it names are all the lists
 * name.
 * @param frame - the latest frame, or undefined before the first.
 * @returns true once no read is in flight and no list is unread or failed.
 */
export declare function reviewListsComplete(frame: ForgeReviewFrame | undefined): boolean;
/**
 * List the authors the lists name.
 * @param frame - the latest frame, or undefined before the first.
 * @returns distinct logins, as {@link mergeAuthors} orders them.
 */
export declare function reviewAuthors(frame: ForgeReviewFrame | undefined): readonly string[];
/**
 * Merge author logins into one list without duplicates, by name without regard to case.
 * @param groups - lists of logins.
 * @returns the distinct logins, sorted.
 */
export declare function mergeAuthors(...groups: readonly (readonly string[])[]): string[];
/**
 * Merge repositories into one list without duplicates, by host, then owner, then name.
 * @param groups - lists of repositories.
 * @returns the distinct repositories, sorted as {@link reviewRepositories} sorts.
 */
export declare function mergeRepositories(...groups: readonly (readonly ReviewRepository[])[]): readonly ReviewRepository[];
/** The hint an item carries: a dictionary key and its values. */
export interface ReviewHint {
    /** Dictionary key of the hint text. */
    readonly key: ForgePanelKey;
    /** Values interpolated into the text. */
    readonly params: Readonly<Record<string, string>>;
    /** `error` for a hint that asks for the user's action, `success` for an approval, otherwise none. */
    readonly tone: 'error' | 'success' | undefined;
}
/**
 * Pick the one hint an open item shows, most urgent first: the user requested changes and a review is asked again, a
 * review asked of one of the user's teams, the user approved the latest commit, a draft, and on the user's own change
 * requests the review decision. A merged or closed item shows none, since no step of its review is left.
 * @param summary - the item.
 * @param filter - the list the item shows in.
 * @returns the hint, or undefined without one.
 */
export declare function reviewHint(summary: ChangeRequestSummary, filter: ForgeViewerFilter): ReviewHint | undefined;
/**
 * The time a listed change request shows: the one its lists are ordered by.
 * @param summary - the listed change request.
 * @param order - the order of the lists.
 * @returns the ISO 8601 creation time in the two creation orders, else the update time.
 */
export declare function summaryTime(summary: ChangeRequestSummary, order: ForgeViewerOrder): string;
/**
 * The tone of a listed change request as its glyph draws it.
 * @param summary - the item.
 * @returns the tone.
 */
export declare function summaryTone(summary: ChangeRequestSummary): ChangeRequestTone;
/**
 * The checks outcome the glyph of a listed change request marks.
 * @param summary - the item.
 * @returns the outcome of an open item whose head commit has checks, else undefined.
 */
export declare function summaryChecks(summary: ChangeRequestSummary): Exclude<ChangeRequestSummary['checksRollup'], 'none'> | undefined;
/**
 * Read the search text as a change request URL to open directly.
 * @param query - search text.
 * @returns the URL, or undefined when the text is not one absolute HTTP(S) URL.
 */
export declare function pastedUrl(query: string): string | undefined;
/**
 * Prepare a change request description for Markdown rendering: an HTML image becomes a Markdown image, which the
 * renderer shows while it drops other HTML, and each attachment address the host signed is replaced by its signed URL.
 * @param body - the description as written.
 * @param images - signed URL of each attachment address.
 * @returns the Markdown to render.
 */
export declare function descriptionMarkdown(body: string, images: Readonly<Record<string, string>>): string;
//# sourceMappingURL=review-lists.d.ts.map