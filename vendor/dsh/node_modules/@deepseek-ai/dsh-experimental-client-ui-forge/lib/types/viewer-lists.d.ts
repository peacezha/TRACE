/**
 * The review page's lists of the signed-in user's change requests and its navigation count. Lists are read only while
 * some reader streams them and the count only while some reader streams it; neither joins the forge's status polling.
 * Readers of one repository scope share one poller, which reads every list of every due host each round, hosts in
 * parallel and each host's lists one after another, so one host has at most one read in flight. A host whose read
 * failed is read again later each time, as status polling waits after consecutive failures, while the other hosts
 * keep their cadence. A scope that names a repository reads only the host the repository is on. The lists of a scope
 * stay after its last reader leaves, with the time each host is due, so its next reader starts with them and reads
 * only the hosts that are due by then.
 */
import type { ForgeFailure, ForgeViewerFilter, ForgeViewerList, ForgeViewerQuery, ForgeViewerSource } from '@deepseek-ai/dsh-experimental-forge/types';
import type { ForgeReviewCountFrame, ForgeReviewFrame, ForgeReviewQuery } from './types.ts';
/** What the hub reads through the forge registry. */
export interface ViewerListSources {
    /** The viewer lists every registered provider offers. */
    readonly sources: () => readonly ForgeViewerSource[];
    /** Read one list. */
    readonly list: (forge: string, query: ForgeViewerQuery, signal: AbortSignal) => Promise<ForgeViewerList | ForgeFailure>;
    /** Read the size of every list on one host. */
    readonly count: (forge: string, host: string, signal: AbortSignal) => Promise<ReadonlyMap<ForgeViewerFilter, number> | ForgeFailure>;
    /** The command that signs the provider's CLI in to a host, or null when the provider names none. */
    readonly signIn: (forge: string, host: string, signal: AbortSignal) => Promise<string | null>;
    /** Report a read that rejected instead of resolving to a failure. */
    readonly report: (error: unknown) => void;
}
/** Cadence and size of the reads. */
export interface ViewerListTiming {
    /** Milliseconds between two rounds of a list poller. */
    readonly listIntervalMs: number;
    /** Milliseconds between two rounds of the count poller. */
    readonly countIntervalMs: number;
    /** Largest delay in milliseconds before a host is read again after consecutive failed reads. */
    readonly maxBackoffMs: number;
    /** Most change requests one list read asks for, before each provider's own limit. */
    readonly pageSize: number;
}
/** A stream's latest undelivered frame; a newer frame replaces one the reader has not taken. */
export declare class Reader<T> {
    private readonly signal;
    private pending;
    private wake;
    private ended;
    private readonly abort;
    constructor(signal: AbortSignal);
    /**
     * Offer a frame, replacing one the reader has not taken; ignored after the stream ended.
     * @param frame - the frame.
     */
    push(frame: T): void;
    /** End the stream once the reader took the frame it waits for. */
    end(): void;
    /** End the stream and stop following its abort signal. */
    dispose(): void;
    /**
     * Yield each latest frame as the reader takes it, until the stream ends.
     * @returns the frames.
     */
    frames(): AsyncIterable<T>;
}
/** Streams the review page's lists and navigation count, reading them only while streamed. */
export declare class ViewerLists {
    private readonly sources;
    private readonly timing;
    private readonly scopes;
    private readonly countReaders;
    private readonly counts;
    private readonly countSchedule;
    private countPoller;
    private disposed;
    /**
     * @param sources - the registry reads and the report of a rejected read.
     * @param timing - cadence and size of the reads.
     */
    constructor(sources: ViewerListSources, timing: ViewerListTiming);
    /**
     * Stream the lists of one query: the lists read so far first, then a frame after each read settles. Streams of the
     * same repository, states, order, and author share their reads. The stream ends when `signal` aborts or the hub is
     * disposed; the last stream of a query stops its reads and leaves its lists for the query's next stream, which reads
     * a host again only once the host is due. The hub keeps the lists of the {@link KEPT_SCOPES} queries left last.
     * @param query - the repository, states, order, and author to list.
     * @param signal - ends the stream.
     * @returns frames, each complete.
     */
    lists(query: ForgeReviewQuery, signal: AbortSignal): AsyncIterable<ForgeReviewFrame>;
    /** Hold a scope that lost its last reader as the one left last, and drop the scopes left before the kept ones. */
    private keep;
    /**
     * Stream the navigation count: the latest count first, then each change. The stream ends when `signal` aborts or the
     * hub is disposed; the last stream stops the count reads.
     * @param signal - ends the stream.
     * @returns frames, each complete.
     */
    count(signal: AbortSignal): AsyncIterable<ForgeReviewCountFrame>;
    /** Stop the count reads; a disposed hub already stopped them. */
    private stopCounting;
    /** Read every streamed list and the count again at once, and drop the lists no reader streams, which their next reader reads anew. */
    refresh(): void;
    /** Forget hosts that no longer have a provider, publish that, and read the hosts that gained one. */
    sourcesChanged(): void;
    /**
     * End every stream and stop every read.
     * @returns settles once every poller stopped.
     */
    dispose(): Promise<void>;
    /**
     * Read every list of the scope's due hosts once, of every host when `forced`.
     * @returns milliseconds until the scope's next host is due.
     */
    private readScope;
    /** The sign-in command the scope already holds for the host, else the one its provider names now, else null. */
    private signInOf;
    /**
     * Read the count of every due host once, of every host when `forced`.
     * @returns milliseconds until the next host is due.
     */
    private readCounts;
    /** Run one read, turning a rejection into an `unavailable` failure and reporting it unless `signal` aborted. */
    private read;
    /**
     * Read one list in each of `states` at the same time and join what they hold: the change requests state after state
     * and the sum of their sizes. The first state in that order that fails fails the list.
     */
    private readStates;
    /** Record one list read; resolves to whether it succeeded. */
    private settle;
    private publish;
    private publishCount;
    private countFrame;
    private delay;
}
//# sourceMappingURL=viewer-lists.d.ts.map