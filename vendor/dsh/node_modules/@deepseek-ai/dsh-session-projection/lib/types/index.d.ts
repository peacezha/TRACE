/**
 * Service Definition and drive registry for the session-projection capability seam: the merge-extensible client-view type
 * table, the `ProjectionDefinition` state-driven computation unit contract,
 * and the `ctx.sessionProjections` registry that DRIVES every registered unit
 * forward eagerly over committed session events. Domain host plugins
 * contribute pure folds and optional client views; the framework owns the
 * subscription, the per-session state cells (held by `sessionData`), and change notification;
 * carriers consume the snapshot read face and the change feed. Neither side
 * knows the other
 * (capability-seam three-way split). Design authority: the session-projection
 * RFC (.agents/notes/proposed/architecture/2026-07-27-session-projection-and-command-log.md).
 *
 * Whole-value event rule (load-bearing): a state-carrying log event MUST
 * carry the complete post-change state, never a bare delta — it keeps every
 * unit's transition trivially cheap and every served value self-describing.
 *
 * @module @deepseek-ai/dsh-session-projection
 */
import { Context, Service } from '@deepseek-ai/cordis';
import type { ZodType } from 'zod';
import { SessionLogOffset, SessionSeq } from '@deepseek-ai/dsh-session';
import type { Session, SessionEvent, SessionHeader, SessionSeqCursor } from '@deepseek-ai/dsh-session';
import type { ReadonlySessionData } from '@deepseek-ai/dsh-session-data';
declare module '@deepseek-ai/cordis' {
    interface Context {
        sessionProjections: SessionProjectionRegistry;
    }
}
import type { SessionProjectionMap, SessionProjectionViewValue } from './types.ts';
export type { SessionProjectionMap, SessionProjectionSummaryExcluded, SessionProjectionSummaryExcludedKey, SessionProjectionSummaryValues, SessionProjectionViewValue, SessionProjectionViewValues, } from './types.ts';
/** An effect-owned registration with a reader retained independently of registration. */
export interface ProjectionHandle<S> {
    /**
     * Read the current state, including after unregistering, by folding new
     * Session events with this handle's original unit. Do not mutate the live value.
     * After the final release, a read also advances the released cell that
     * `sessionData.getStates()` serves, until the key registers again.
     * A unit whose transition threw stays at the prefix it accepted; reading it
     * throws that value.
     * @param session - Session whose committed events are folded.
     * @returns the projection state at the Session's current cursor.
     * @throws the value the unit's `apply` threw, once it has thrown for this Session.
     */
    stateOf(session: Session): S;
    /**
     * Create a reader for one exact Session without reading state or preparing it.
     * The reader retains this unit after unregistration and owns no disposal.
     * @param session - Session whose committed events the bound reader folds.
     * @returns a synchronous callback with the same state and failures as `stateOf(session)`.
     */
    readerFor(session: Session): () => S;
    /**
     * Unregister from global drives and snapshots without invalidating this reader.
     * @returns a promise that resolves when this registration is released.
     */
    dispose(): Promise<void>;
}
/**
 * One domain's state-driven computation unit: a pure synchronous fold plus
 * declarations and an optional client view — never an opaque getter. The framework drives
 * `apply` on every committed session event; the domain holds no
 * subscriptions and owns only the computation. All functions MUST be
 * synchronous (an async unit would tear the carriers' consistency cut), and
 * `state` MUST be plain JSON (the persisted-cache precondition).
 */
export interface ProjectionDefinition<K extends string, S> {
    /** The projection key this unit owns. */
    key: K;
    /** Validates persisted state before it seeds a fold. */
    stateSchema: ZodType<S>;
    /**
     * State for the empty log and its immutable Session metadata.
     * @param header - immutable metadata for the Session being projected.
     * @param inheritedEventCount - exact fork-inherited prefix length.
     * @returns the initial state.
     */
    init(header: SessionHeader, inheritedEventCount: SessionLogOffset): NoInfer<S>;
    /**
     * Pure transition: previous state + one committed event → next state. A
     * unit uninterested in an event MUST return the same state reference — an
     * unchanged reference (`Object.is`) produces zero downstream work.
     * @param state - the state covering all prior events.
     * @param event - the next committed session event.
     * @returns the next state (same reference when the event is not the unit's).
     */
    apply(state: NoInfer<S>, event: SessionEvent): NoInfer<S>;
    /** Client view. Omit for host-only units. */
    wire?: K extends keyof SessionProjectionMap ? {
        /** Validates the wire payload before it leaves the host. */
        viewSchema: ZodType<SessionProjectionViewValue<SessionProjectionMap[K]>>;
        /**
         * State → wire payload (the read-side projection). The live drive keeps
         * the two latest raw results and compares them with `Object.is`; an
         * object-valued view must reuse its reference to suppress publication
         * across internal-only state changes.
         * @param state - the current state.
         * @returns the whole current value for this unit's key.
         */
        view(state: NoInfer<S>): SessionProjectionViewValue<SessionProjectionMap[K]>;
        /**
         * Whether a Session summary carries this unit; omitted means `true`.
         * Declare `false` on a key whose map entry carries the
         * `SessionProjectionSummaryExcluded` mark: the runtime key set follows this
         * field, while the client view type follows the mark.
         * @default true
         */
        summary?: boolean;
    } : never;
    /**
     * Non-negative persisted-cache invalidation version. Bump when state fields or fold
     * semantics change, except for optional additions whose absence preserves historical
     * meaning and whose old-checkpoint suffix replay matches full replay. Test that
     * equivalence before retaining a version; schema acceptance alone is insufficient.
     */
    stateVersion: number;
}
/**
 * Change-feed listener: one unit's raw `view` result changed by `Object.is`
 * for one session, or this view pass compared the unit for the first time.
 * `value` is the schema-validated output; `seq` is the unit's watermark at
 * emission: the driven event's seq, the log position the value reflects through.
 */
export type ProjectionChangeListener = (session: Session, key: Extract<keyof SessionProjectionMap, string>, value: unknown, seq: SessionSeq) => void;
/**
 * Event-level change-feed listener: one driven event changed the raw `view`
 * result of at least one client-visible unit by `Object.is`, or compared a
 * unit for the first time, for one session.
 * `changes` holds one entry per such unit in registration order, each with the
 * unit's `key` and its schema-validated view as `val`; `seq` is the seq of the
 * driven event, the log position the values reflect through.
 */
export type ProjectionEventChangeListener = (session: Session, changes: readonly {
    readonly key: Extract<keyof SessionProjectionMap, string>;
    readonly val: unknown;
}[], seq: SessionSeq) => void;
/**
 * One read's client-visible key selection: an explicit key list, or a derived
 * set such as {@link SessionProjectionRegistry.summaryKeys}. A set is used as
 * given; only a list is copied into one.
 */
export type ProjectionKeySelection = readonly Extract<keyof SessionProjectionMap, string>[] | ReadonlySet<Extract<keyof SessionProjectionMap, string>>;
/**
 * Position and registration status of one key a {@link ProjectionSnapshot} read.
 */
export interface ProjectionStateMeta {
    /** Seq of the last event folded into the served state; for a stopped unit, the end of the prefix it accepted. */
    seq: SessionSeqCursor;
    /** The unit's `stateVersion` that produced the state. */
    stateVersion: number;
    /** Whether a live registration still advances this key. Always `true` here: a released unit appears in no snapshot. */
    registered: boolean;
    /**
     * Whether the unit's transition threw on the event after {@link seq}. The key then stays at
     * `seq` for this Session: its state is the prefix the transition accepted, and no later event
     * reaches it. The thrown value is the read's `error`.
     */
    error: boolean;
}
/**
 * One consistent read cut over one session. `asOfSeq` is the shared watermark —
 * the seq of the last event every live value reflects (`-1` for an empty log).
 * `values` holds the client-visible units only; `meta` covers every key the read
 * folded or decoded, so a selection-free fold also reports its host-only keys.
 */
export interface ProjectionSnapshot {
    /** Seq of the last event the values reflect; -1 for an empty log. A stopped key's value reflects only `meta[key].seq`. */
    asOfSeq: SessionSeqCursor;
    /** Whole current client value per registered key. */
    values: Partial<SessionProjectionMap>;
    /** Position and status per key the read folded or decoded; a superset of the `values` keys. */
    meta: Record<string, ProjectionStateMeta>;
    /**
     * The value the first stopped key among those in `values` threw, present exactly when
     * such a key failed; a caller that treats any failed transition as its own failure throws
     * it. A Host-only key's stop shows in `meta` only, so a client-visible read never fails
     * for a unit it does not serve.
     */
    error?: unknown;
}
/**
 * `ctx.sessionProjections`: the projection unit table and its drive. Each
 * unit's state is registered on `sessionData`, whose prepended `session/event`
 * listener folds it over committed events before this service's own listener
 * runs; `publishView` then compares each client-visible unit's state with the
 * reference it last compared and notifies the change feed only when its raw
 * view changes by `Object.is`.
 * Cells build lazily — a unit registered after events flowed, or a session
 * older than the registry, folds `init` over the in-memory log on first
 * touch (event or read). Consumers declare `sessionProjections` as a required
 * injection, await registration during activation, and retain its ready handle.
 * A transition that throws stops its unit for that Session at the event
 * before the throw: the cell keeps the accepted prefix and folds nothing
 * more, while other units keep driving; `sessionData` warns once for a stop
 * met by its drive. Reads report the stopped unit through the snapshot's `meta`/`error`,
 * handle reads throw the value, and checkpoints keep its row at the stopped seq.
 * Registrants sharing a key share one unit and are counted. The last release
 * removes the unit from live drives and client snapshots, while
 * checkpoints keep each Session's last cell of it until the key registers
 * again and the new unit refolds the log; retained handles still fold new
 * events on demand using the original unit.
 */
export declare class SessionProjectionRegistry extends Service {
    static inject: string[];
    private readonly viewCells;
    /** Stable summary key set; dropped whenever the key table changes. */
    private summaryKeySet;
    private readonly listeners;
    private readonly eventListeners;
    /** Keys whose deprecated registry-level read has already been reported. */
    private readonly deprecatedStateOfKeys;
    /**
     * Create and install the registry as `ctx.sessionProjections`.
     * @param ctx - Cordis context that owns the service.
     */
    constructor(ctx: Context);
    /**
     * Register one domain's unit on the calling context's fiber. Fiber or handle
     * disposal releases one reference; the final release removes live participation.
     * Retained handles remain readable after release.
     * Callers must await registration before publishing consumers; registration may perform asynchronous work.
     * @param definition - key, state schema, pure unit functions, and stateVersion.
     * @returns an awaitable yielding a ready handle; the callable runtime value is deprecated.
     */
    register<K extends keyof SessionProjectionMap, S>(definition: Omit<ProjectionDefinition<K, S>, 'wire'> & {
        wire: NonNullable<ProjectionDefinition<K, S>['wire']>;
    }): Promise<ProjectionHandle<S>>;
    /**
     * Register one host-only unit. Its state is omitted from client snapshots
     * and always checkpointed like every other unit.
     * Callers must await registration before publishing consumers; registration may perform asynchronous work.
     * @param definition - key, state schema, pure unit functions, and stateVersion.
     * @returns an awaitable yielding a ready handle; the callable runtime value is deprecated.
     */
    register<K extends string, S>(definition: ProjectionDefinition<K, S> & {
        key: Exclude<K, keyof SessionProjectionMap>;
    }): Promise<ProjectionHandle<S>>;
    /** Install one unit; `onEffect` receives its release before the asynchronous handoff. */
    private acquire;
    /**
     * Read a currently registered unit at the Session cursor. Unrelated wire
     * views are not produced.
     * The returned state is live; do not mutate it. A released key has no value.
     * The first read of each key logs one deprecation warning per registry.
     * @param session - Session whose committed events are folded.
     * @param key - key of the registered projection.
     * @returns the current state, or `undefined` when the unit is not registered.
     * @throws the value the unit's `apply` threw, once it has thrown for this Session.
     * @deprecated Use an awaited registration's `handle.stateOf(session)` or the owning domain service.
     */
    stateOf(session: Session, key: string): unknown;
    /**
     * Subscribe to the change feed. The registration is an effect on the
     * calling context's fiber.
     * @param listener - called once per client-visible unit whose raw view changed by `Object.is` or that this pass
     *   compares for the first time, per driven event; `seq` is the driven event's seq, the watermark the value reflects through.
     * @returns the exact disposer that unsubscribes.
     */
    onChanged(listener: ProjectionChangeListener): () => void;
    /**
     * Subscribe to the event-level change feed. The registration is an effect on
     * the calling context's fiber. The listener runs synchronously inside the
     * committed event's `session/event` handling, once after every unit has been
     * driven and after every {@link onChanged} call for that event. If an
     * {@link onChanged} listener throws during that drive, the listener still
     * receives the changes made before the throw.
     * @param listener - called once per driven event that changed at least one client-visible unit's raw view by
     *   `Object.is`, or compared one for the first time; `seq` is that event's seq, the watermark the values reflect through.
     * @returns the exact disposer that unsubscribes.
     */
    onEventChanged(listener: ProjectionEventChangeListener): () => void;
    /**
     * One consistent cut over the selected registered units for one Session or
     * session data, read from the `sessionData` state cells (missing cells fold
     * lazily over the in-memory log). Only the selected units are computed; a
     * selection-free read folds every registered unit, reporting Host-only units
     * in `meta` without a value. Fully synchronous — every value and `asOfSeq`
     * reflect the same log position. Each value passes its unit's `viewSchema`
     * before leaving. A unit whose transition threw does not fail the read: its
     * value is the view of the prefix it accepted, its `meta.error` is `true`, and
     * the first such client-visible unit's thrown value is the snapshot's `error`.
     * @param subject - the Session or its data, writable or view; state is keyed by the data's view.
     * @param keys - optional key selection; only these units are computed.
     * @returns the snapshot; `values` is empty when no selected client-visible unit is registered.
     */
    getProjections(subject: Session | ReadonlySessionData, keys?: ProjectionKeySelection): ProjectionSnapshot;
    /**
     * {@link getProjections} for a Session.
     * @param session - the session whose projection values are read.
     * @param keys - optional key selection; only these units are computed.
     * @returns the snapshot; `values` is empty when no selected client-visible unit is registered.
     * @deprecated Use `getProjections(session, keys)`.
     */
    snapshot(session: Session, keys?: ProjectionKeySelection): ProjectionSnapshot;
    /**
     * {@link getProjections} for session data.
     * @param data - the session data's view (`readonlyView()`); state is keyed by it.
     * @param keys - optional key selection; only these units are computed.
     * @returns the snapshot; `values` is empty when no selected client-visible unit is registered.
     * @deprecated Use `getProjections(data, keys)`.
     */
    snapshotData(data: ReadonlySessionData, keys?: ProjectionKeySelection): ProjectionSnapshot;
    /**
     * The keys a Session summary carries: every registered client-visible key
     * whose unit does not declare `summary: false`. The returned set is stable —
     * the same instance on every call — until a registration or its disposal
     * changes the key table, so a consumer may hold it across rows. Callers pass
     * it to a key-taking read face such as `getProjections(session, summaryKeys())`
     * or `getProjectionsFromCache(header, summaryKeys())`; those faces use the set as-is.
     * @returns the current summary key set; do not mutate it.
     */
    summaryKeys(): ReadonlySet<Extract<keyof SessionProjectionMap, string>>;
    /** Rebuild the summary key set from the current registrations. */
    private deriveSummaryKeys;
    /**
     * The zero-I/O read: runs each unit's `view` on the decoded state; runs no
     * transition and opens no log. The states come from `sessionData`'s
     * persisted cache for the header's lifecycle (`sessionData.getStatesFromCache`),
     * for every selected registered unit with a usable stored state. `values` holds the
     * client-visible units; `meta` covers every registered unit whose row
     * decoded, Host-only units included, each at its row's own seq with
     * `error: false` (a row holds no stop), so a selection without a
     * client-visible unit returns empty `values` beside its `meta`. Values are
     * as stale as their rows, never wrong, and never from an unrelated log;
     * `asOfSeq` is the stored record's own position, which the header cannot
     * relate to the log a caller later opens.
     * @param header - the Session's header, the only identity witness.
     * @param keys - optional key selection; only these units are read.
     * @param options - `acceptLowerFormatVersion: true` also accepts a record written under a lower
     *   Session format version than the header's; omitted, the record must carry the header's.
     * @returns the viewed block, or `undefined` when `sessionData` serves no stored state for the selection.
     */
    getProjectionsFromCache(header: SessionHeader, keys?: ProjectionKeySelection, options?: {
        readonly acceptLowerFormatVersion?: boolean;
    }): ProjectionSnapshot | undefined;
    /**
     * View pass of the eager drive: compare each client-visible unit's state
     * with the reference this pass last compared — a unit without one publishes
     * its current view once — notify per-key listeners on each changed raw view
     * reference, then event listeners once. It runs only on the event whose seq
     * is the log's folded watermark, so a published seq is the watermark its
     * values reflect through. Stopped units publish nothing and are not warned
     * again. When a per-key listener throws, event listeners still receive the
     * changes collected before the throw, and the error then propagates.
     */
    private publishView;
    /** Return one schema-validated wire value. */
    private viewCell;
}
export default SessionProjectionRegistry;
//# sourceMappingURL=index.d.ts.map