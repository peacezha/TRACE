/**
 * Array-backed Session data and its read-only forwarding view.
 * @module @deepseek-ai/dsh-session-data/data-array
 */
import { SessionLogOffset, SessionSeq } from '@deepseek-ai/dsh-session';
import type { CheckSessionLogResult, SessionEvent, SessionHeader, SessionId } from '@deepseek-ai/dsh-session';
import type { ReadonlySessionData, SessionData, SessionDataService, SessionForkOptions, SessionStateEntry, SessionStateKeySelection, SessionStateSnapshot } from './data.ts';
/**
 * Array-backed Session data holding all array behavior. The `writable` flag
 * alone separates read-only instances (this class) from {@link ArraySessionData}.
 * `flush` and `close` do nothing. The data binds the `sessionData` service it
 * is constructed with, the service that creates it, for its whole lifetime: a
 * service mounted later never adopts the data. State reads go to that service,
 * which holds the data's State Map: after it unloads, its registrations are
 * released and reads serve their last states with `registered: false`.
 */
export declare class ReadonlyArraySessionData implements ReadonlySessionData {
    #private;
    readonly header: SessionHeader;
    readonly inheritedEventCount: SessionLogOffset;
    /** Accepted events; `append` grows them only on writable instances. */
    protected readonly events: SessionEvent[];
    /** Cached immutable full snapshot, reused until the next append. */
    protected eventsSnapshot: readonly SessionEvent[] | undefined;
    private view;
    /**
     * @param log - log from `checkSessionLog`; the data takes ownership of `log.events`.
     * @param service - the `sessionData` service the data binds: the service that creates it.
     */
    constructor(log: CheckSessionLogResult, service: SessionDataService);
    /**
     * The bound `sessionData` service. A private field behind a getter keeps the
     * service out of structural comparisons of data, which would otherwise walk
     * into its Cordis proxy.
     */
    protected get service(): SessionDataService;
    get seq(): SessionLogOffset;
    get isEmpty(): boolean;
    /**
     * Transitional synchronous random access for the projection registry only.
     * @deprecated Existing logic may remain unmigrated for now, but new calls are prohibited.
     * Use a Projection state or {@link ReadonlySessionData.readEvents}.
     * See the [Agent Note](../../../../.agents/notes/implemented/architecture/2026-09-09-deprecate-synchronous-session-event-reads.md).
     */
    eventAt(seq: SessionSeq): SessionEvent | undefined;
    /**
     * Transitional synchronous range read for the projection registry only.
     * @deprecated Existing logic may remain unmigrated for now, but new calls are prohibited.
     * Use a Projection state or {@link ReadonlySessionData.readEvents}.
     * See the [Agent Note](../../../../.agents/notes/implemented/architecture/2026-09-09-deprecate-synchronous-session-event-reads.md).
     */
    snapshotEvents(fromSeq?: SessionLogOffset, toSeqExclusive?: SessionLogOffset): readonly SessionEvent[];
    readEvents(fromSeq?: SessionLogOffset, toSeqExclusive?: SessionLogOffset): Promise<readonly SessionEvent[]>;
    /**
     * Return this data's read-only view: a read-only instance itself, otherwise one cached forwarding view.
     * @returns the same object on every call.
     */
    readonlyView(): ReadonlySessionData;
    getState(key: string): SessionStateEntry<unknown> | undefined;
    getStates(keys?: SessionStateKeySelection): SessionStateSnapshot;
    fork(_childId: SessionId, _options: SessionForkOptions): Promise<SessionData>;
    /** Whether this instance accepts `append`; writable subclasses override it to return true. */
    protected get writable(): boolean;
    /**
     * Add committed events to the in-memory log; see {@link SessionData.append}.
     * @param events - validated, deeply frozen events at the next sequence numbers.
     * @throws `HarnessError` with code {@link SESSION_DATA_READONLY} on a read-only instance.
     */
    append(events: readonly SessionEvent[]): void;
    /** Do nothing: array data owns no write handle; see {@link SessionData.flush}. */
    flush(): Promise<void>;
    /** Do nothing: array data owns no write handle; see {@link SessionData.close}. */
    close(): Promise<void>;
}
/** Writable array-backed {@link SessionData} without a write handle: {@link ReadonlyArraySessionData} with its `writable` flag set. */
export declare class ArraySessionData extends ReadonlyArraySessionData implements SessionData {
    protected get writable(): boolean;
}
/**
 * Append the tagged inherited marker that constructing a fresh fork child would
 * append, so storage can receive the complete child log before the Session exists.
 * Does nothing for an unseeded header or when the event at the inherited cut is already that marker.
 * @param log - log from `checkSessionLog`; `log.events` grows in place.
 */
export declare function appendInheritedSeedMarker(log: CheckSessionLogResult): void;
//# sourceMappingURL=data-array.d.ts.map