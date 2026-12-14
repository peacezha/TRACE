/**
 * Event-sourced session service: append-only session log, in-memory store, and
 * the derived LLM message history. Persistence is a plugin concern (subscribe
 * to `session/event`, drain on `session/flush`).
 *
 * @module @deepseek-ai/dsh-session-store
 */
import { Context, Service } from '@deepseek-ai/cordis';
import type { Message, ToolHistory } from '@deepseek-ai/dsh-llm';
import { SessionLogOffset, SessionSeq } from '@deepseek-ai/dsh-session';
import type { EpochHeader, PluginRecord, PluginRecordMap, PluginRecordType, RequestContext, SessionEvent, SessionEventInput, SessionEventMap, SessionEventType, SessionConstructionOptions, SessionHeader, SessionId, SessionMessageProjection, SessionSurface, SurfaceEventType, SurfaceIntent } from '@deepseek-ai/dsh-session';
import type { Session as SessionInterface, SessionStore as SessionStoreInterface } from '@deepseek-ai/dsh-session';
import type { ReadonlySessionData, SessionData } from '@deepseek-ai/dsh-session-data';
export { SessionPreparation } from './preparation.ts';
export type { SessionPreparationOptions } from './preparation.ts';
export { foldSurface } from './surface.ts';
export { canonicalHeader, headerEquals } from './request-header.ts';
export { validateSessionLog } from './validation.ts';
/**
 * Append one experimental plugin record: an event marked `ignorable` whose
 * type is declared in {@link PluginRecordMap}, outside {@link SessionEventMap}.
 * The plugin record catalog lists it separately from released event schemas.
 * A reader that does not recognize the type retains and skips the record, which never
 * enters the model-visible surface, and fork and resume carry it with the rest
 * of the log. A Session format migration retains records on a best-effort
 * basis, so a record holds plugin-owned state that its owner can lose without
 * changing how the rest of the log is interpreted.
 *
 * Only production source under `packages/experimental/` may call this
 * function; the `verify-plugin-record-callers` gate rejects any other
 * production caller in this repository. Read records back with
 * {@link pluginRecordOf}.
 * @param session - the Session whose log receives the record.
 * @param type - declared record name: `plugin:` followed by slash-separated
 *   segments of lowercase letters, digits, `.`, `_`, and `-`, each starting
 *   with a letter or digit.
 * @param data - JSON payload, snapshotted before it enters the log.
 * @returns the sequence number of the committed record.
 * @throws when a store-owned Session is unentered or its creation announcement
 *   has not completed, when `type` is outside
 *   that grammar, when `data` is not losslessly
 *   JSON-serializable, or when the call reenters another append's publication;
 *   a rejected record does not change the log.
 */
export declare function appendPluginRecord<K extends Extract<keyof PluginRecordMap, PluginRecordType>>(session: SessionInterface, type: K, data: NoInfer<PluginRecordMap[K]>): SessionSeq;
/**
 * Read one committed event as a plugin record. The V3-to-V4 format edge also
 * renames each unknown ignorable V3 event into the `plugin:` namespace, so an
 * owner names its records under its own package name and validates `data`.
 * @param event - any committed Session event, live or restored.
 * @returns the record, or undefined when the event is not an ignorable event
 *   whose type follows the plugin record grammar.
 */
export declare function pluginRecordOf(event: SessionEvent): PluginRecord | undefined;
/**
 * An event-sourced session: an append-only log of {@link SessionEvent}s.
 *
 * Plain class (not a Service) — instances are constructed over session data,
 * and plugins reach live instances through `ctx.sessions`.
 */
export declare class Session implements SessionInterface {
    #private;
    /**
     * Surface-accepted references to the data's events, read by the surface and
     * the incremental folds. Transitional: it holds the same event objects as the
     * data's log, and every append pushes to both.
     */
    private log;
    /** The data this Session was constructed from; every append and event read goes through it. */
    private readonly data;
    private batchPublication;
    /** Single incremental owner of surface acceptance and projection state. */
    private readonly surfaceManager;
    get surface(): SessionSurface;
    readonly header: SessionHeader;
    readonly inheritedEventCount: SessionLogOffset;
    get id(): SessionId;
    readonly firstLiveSeq: SessionLogOffset;
    readonly firstLifecycleSeq: SessionLogOffset;
    /**
     * Construct a detached Session over data that no other Session was
     * constructed from: replay its events through the surface and append the
     * marker that `mode` requires. Appends go through the data.
     * @param data - writable data whose header, events, and inherited cut are validated.
     * @param options.mode - `create` for new data, `restore` for opened stored data.
     * @param options.projections - pure interpreters for plugin-owned message changes.
     * @returns a detached session.
     * @throws when an event fails surface replay or requires a missing message interpreter.
     */
    static fromData(data: SessionData, options: SessionConstructionOptions & {
        readonly projections?: readonly SessionMessageProjection[];
    }): Session;
    private constructor();
    /**
     * Return the immutable event stored at one exact sequence number.
     * @deprecated Existing logic may remain unmigrated for now, but new calls are prohibited.
     * See the [Agent Note](../../../../.agents/notes/implemented/architecture/2026-09-09-deprecate-synchronous-session-event-reads.md).
     * @param seq - event sequence number.
     * @returns the accepted event, or undefined when the log does not contain it.
     */
    eventAt(seq: SessionSeq): SessionEvent | undefined;
    /**
     * Materialize an immutable snapshot of a half-open event sequence range.
     * A full current snapshot is reused until the next append; every previously
     * returned snapshot remains stable after later appends.
     * @deprecated Existing logic may remain unmigrated for now, but new calls are prohibited.
     * See the [Agent Note](../../../../.agents/notes/implemented/architecture/2026-09-09-deprecate-synchronous-session-event-reads.md).
     * @param fromSeq - non-negative inclusive sequence number; defaults to the log start.
     * @param toSeqExclusive - non-negative exclusive sequence number; defaults to the current end.
     * @returns a frozen array of the selected deeply frozen events.
     */
    snapshotEvents(fromSeq?: SessionLogOffset, toSeqExclusive?: SessionLogOffset): readonly SessionEvent[];
    /**
     * Read an immutable snapshot of a half-open event sequence range.
     * The range is captured when the call starts; later appends do not change the result.
     * @param fromSeq - non-negative inclusive sequence number; defaults to the log start.
     * @param toSeqExclusive - non-negative exclusive sequence number; defaults to the current end.
     * @returns a frozen array of the selected deeply frozen events.
     */
    readEvents(fromSeq?: SessionLogOffset, toSeqExclusive?: SessionLogOffset): Promise<readonly SessionEvent[]>;
    /**
     * Return the read-only view of this Session's data: the same object on every
     * call, sharing the log and seeing later appends.
     * @returns the data's view.
     */
    readonlyView(): ReadonlySessionData;
    /**
     * Return this Session's events after its fork-inherited prefix.
     * @deprecated Existing logic may remain unmigrated for now, but new calls are prohibited.
     * See the [Agent Note](../../../../.agents/notes/implemented/architecture/2026-09-09-deprecate-synchronous-session-event-reads.md).
     * @returns a fresh array containing child-owned events in log order.
     */
    ownEvents(): readonly SessionEvent[];
    isOwnSeq(seq: SessionSeq): boolean;
    get seq(): SessionLogOffset;
    get currentBatchPublication(): SessionEvent | undefined;
    append(inputs: readonly SessionEventInput[]): readonly SessionEvent[];
    append<T extends SessionEventType>(type: T, data: SessionEventMap[T], ...opts: T extends SurfaceEventType ? [opts: SurfaceIntent<T>] : []): SessionEvent<T>;
    /**
     * Require announced membership for store-owned Sessions and refuse reentrant publication.
     * @returns the current store attachment, or undefined for an independent Session.
     */
    private publicationEntry;
    /**
     * Accept one frozen candidate at the next sequence number, enter it into the
     * log, and notify `session/event` observers with per-listener containment.
     * @param event - the candidate built at the current log length.
     * @param entry - the attachment read before the candidate was built.
     */
    private commit;
    /** Header {@link requestHeader} froze last; the same object is not frozen again. */
    private frozenHeader;
    /**
     * The {@link EpochHeader} in force after the log's last header event — the
     * header the NEXT request will be compared against — or undefined before
     * the first `request/header` snapshot. Read from the `requestHeader` state
     * the Store registers on `sessionData`.
     * @returns the immutable header, or undefined when no header event exists yet.
     */
    requestHeader(): EpochHeader | undefined;
    /** Route metadata {@link requestContext} froze last; the same object is not frozen again. */
    private frozenContext;
    /**
     * Return the latest resolved route metadata, or `undefined` before the first
     * `request/context` event. Read from the `requestContext` state the Store
     * registers on `sessionData`.
     * @returns the latest immutable route metadata.
     */
    requestContext(): RequestContext | undefined;
    /** Tool history {@link toolHistory} froze last; the same object is not frozen again. */
    private frozenToolHistory;
    /**
     * Return the capability-independent tool history for request projection.
     * Read from the `toolHistory` state the Store registers on `sessionData`.
     * @returns the immutable snapshot: the current series' active declarations
     * with the historical additions recorded by developer messages, or the
     * complete active declarations alone while the latest header lacks its
     * update record.
     * @throws `HarnessError` with code `SESSION_STATE_UNREGISTERED` when the state is not registered.
     */
    toolHistory(): ToolHistory;
    /** The derived-message cache: frozen projections, extended per unseen node. */
    private derived;
    /** Surface position (nodes projected) the cache has reached. */
    private derivedNodes;
    /** {@link SurfaceManager.contentGeneration} the cache was built under. */
    private derivedGeneration;
    deriveMessages(): Message[];
    deriveEventMessage(event: SessionEvent): Message | null;
}
/**
 * In-memory session store (`ctx.sessions`).
 *
 * Persistence is intentionally not implemented here — the agent lifecycle
 * attaches a session-log writer to each published session's write handle;
 * a session published outside that lifecycle persists nothing.
 */
export declare class SessionStore extends Service implements SessionStoreInterface {
    private store;
    private readonly projections;
    get messageProjections(): readonly SessionMessageProjection[];
    registerMessageProjection(projection: SessionMessageProjection): () => Promise<void>;
    constructor(ctx: Context);
    /**
     * Construct a store-owned, unentered Session from data that no other Session
     * was constructed from, with the store's message interpreters. Pairs with
     * {@link enter} + {@link announce}.
     * @param data - writable data; the caller still owns it when this throws.
     * @param options.mode - `create` for new data, `restore` for opened stored data.
     * @returns the store-owned session, not yet entered and read-only until announced.
     * @throws if a session with the data's id already exists or surface replay fails.
     */
    prepare(data: SessionData, options: SessionConstructionOptions): Session;
    enter(session: SessionInterface): () => void;
    /** Remove one exact entered session and emit its paired disposal when announced. */
    private detachEntered;
    announce(session: SessionInterface): void;
    /** Emit the paired teardown notification with per-listener containment. */
    private emitDisposed;
    flush(session: SessionInterface): Promise<boolean>;
    /** Return the exact live entry; detached/prepared objects reject. */
    private liveEntryFor;
    get(id: SessionId): SessionInterface | undefined;
    list(): SessionInterface[];
}
export default SessionStore;
//# sourceMappingURL=index.d.ts.map