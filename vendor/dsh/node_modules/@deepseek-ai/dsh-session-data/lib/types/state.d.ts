/**
 * The State Map behind `ctx.sessionData`: the registration table of state
 * definitions and, per data view, one cell per key holding the state and the
 * seq of the last event folded into it.
 * @module @deepseek-ai/dsh-session-data/state
 */
import type { Context } from '@deepseek-ai/cordis';
import type { ZodType } from 'zod';
import { SessionLogOffset } from '@deepseek-ai/dsh-session';
import type { Session, SessionEvent, SessionHeader, SessionSeqCursor } from '@deepseek-ai/dsh-session';
import type { ReadonlySessionData, SessionStateEntry, SessionStateHandle, SessionStateKeySelection, SessionStateRegistration, SessionStateSnapshot, SessionStoredStateRows } from './data.ts';
/**
 * `HarnessError` code with which `register` refuses to share a key that is
 * live at another `stateVersion`.
 */
export declare const SESSION_STATE_VERSION_CONFLICT = "SESSION_STATE_VERSION_CONFLICT";
/**
 * `HarnessError` code of a drive asked to fold across a seq the committed log
 * does not hold; the Session log invariant keeps it from firing.
 */
export declare const SESSION_STATE_LOG_GAP = "SESSION_STATE_LOG_GAP";
/** One key whose transition threw during an advance, reported once by the service. */
export interface SessionStateFailure {
    readonly key: string;
    /** Seq of the last event the key accepted; the failing event is the one after it. */
    readonly seq: SessionSeqCursor;
    readonly error: unknown;
}
/** Type-erased registration the registry drives (the registration contract already proved the typed form). */
interface ErasedStateDefinition {
    key: string;
    init(header: SessionHeader, inheritedEventCount: SessionLogOffset): unknown;
    apply(state: unknown, event: SessionEvent): unknown;
    stateVersion: number | undefined;
    stateSchema: ZodType | undefined;
}
/** Per-session per-key watermark cell. */
interface StateCell {
    state: unknown;
    /** Seq of the last event `apply` accepted (regardless of change). */
    observedSeq: SessionSeqCursor;
    /** Set when `apply` threw on the event after `observedSeq`; the cell then folds nothing more. */
    failure?: {
        readonly error: unknown;
    };
}
/**
 * One shared definition generation and its per-session cells. After the final
 * release the entry stays in the table as a released predecessor until its key
 * registers again, keeping its definition closures referenced; acquired
 * readers retain it beyond that replacement.
 *
 * `refs` exists because one definition already serves every session — the
 * cells are keyed by each session's data view — while registrants are per-session:
 * an agent preset mounts the same tool package once per agent, so N sessions
 * on one preset register the same key N times. Without a count the first
 * registrant would own the disposer, and its session ending would strip the
 * state from every other live session.
 */
export interface StateEntry {
    readonly def: ErasedStateDefinition;
    readonly cells: WeakMap<ReadonlySessionData, StateCell>;
    /**
     * Live registrants sharing this generation. `0` marks a released predecessor: the
     * registry no longer advances its cells and serves them frozen, with `registered`
     * false, while a retained handle read can still advance them.
     */
    refs: number;
}
/**
 * The registry key of a Session or session data: its data's read-only view.
 * A view passed directly is its own key.
 * @param source - a Session, writable data, or a view.
 * @returns the view the cells are keyed by.
 */
export declare function viewOf(source: Session | ReadonlySessionData): ReadonlySessionData;
/**
 * Convert a log offset to the inclusive cursor immediately before it.
 * @param offset - a log offset.
 * @returns the cursor of the event before `offset`; -1 for offset 0.
 */
export declare function cursorBefore(offset: SessionLogOffset): SessionSeqCursor;
/**
 * The registration table and the per-view cells of one `sessionData` service.
 * Cells build lazily — a key registered after events flowed, or a session
 * older than the registry, folds `init` over the in-memory log on first
 * touch (event or read). A transition that throws stops its key for that
 * data at the event before the throw: the cell keeps the accepted prefix and
 * folds nothing more, while other keys keep advancing; reads report the stop
 * through the entry's `meta`/`error`, and handle reads throw the value.
 * Registrants sharing a key share one generation and are counted. The last
 * release stops advancing the generation; `getState` and `getStates` keep
 * serving each data's existing cell of it frozen, with `registered` false, until
 * the key registers again and the new generation refolds the log; retained
 * handles still fold new events on demand using the original generation.
 */
export declare class SessionStateRegistry {
    private readonly entries;
    /**
     * Retain one registration on `ctx`'s fiber: share the live generation of its
     * key, or start a new one. Conflicts throw synchronously inside the effect.
     * @param ctx - the registrant's context, whose fiber owns the effect.
     * @param registration - key, initial state, transition, and persisted form.
     * @returns the generation retained and the effect disposer releasing it.
     * @throws `HarnessError` with code {@link SESSION_STATE_VERSION_CONFLICT}, synchronously, when the key is
     *   live at another `stateVersion`.
     */
    retain<K extends string, S>(ctx: Context, registration: SessionStateRegistration<K, S>): {
        entry: StateEntry;
        dispose: () => Promise<void>;
    };
    /**
     * Build the handle of one retained generation.
     * @param entry - the generation the handle reads.
     * @param dispose - the effect disposer releasing the registration.
     * @returns the handle.
     */
    handleFor<S>(entry: StateEntry, dispose: () => Promise<void>): SessionStateHandle<S>;
    /**
     * Advance every live generation through one committed event in registration
     * order — lazily build or catch up its cell over the log prefix, then apply.
     * A transition that throws stops its key at the event before, records the
     * thrown value, and folds nothing more; the other keys still advance.
     * @param view - the data view whose events are folded.
     * @param event - the committed event every live cell reaches.
     * @returns the keys whose transition threw during this advance, with the seq they stopped at and the thrown values.
     */
    advance(view: ReadonlySessionData, event: SessionEvent): SessionStateFailure[];
    /**
     * Read one key's state at the log end: a live generation advances first; a
     * released generation serves its existing cell without advancing.
     * @param view - the data view whose state is read.
     * @param key - the state key.
     * @returns the state and its meta, or `undefined` when the key is not registered or a released generation has no cell for `view`.
     */
    getState(view: ReadonlySessionData, key: string): SessionStateEntry<unknown> | undefined;
    /**
     * Read every selected key as {@link getState} does.
     * @param view - the data view whose states are read.
     * @param keys - optional key selection; omitted reads every key in the table. A released
     *   generation is served either way, frozen, when it has a cell for `view`.
     * @returns the states and meta per served key at the log end.
     */
    getStates(view: ReadonlySessionData, keys?: SessionStateKeySelection): SessionStateSnapshot;
    /**
     * Decode stored rows through the registration table: a row is served when
     * its key is live, its `ver` equals the generation's `stateVersion`, and its
     * `val` passes the generation's `stateSchema`; any other row is skipped.
     * @param rows - stored rows keyed by state key.
     * @param keys - optional key selection; omitted decodes every row.
     * @returns the decoded states with `asOfSeq` at the lowest served row, or `undefined` when no row decodes.
     */
    decodeCheckpoint(rows: SessionStoredStateRows, keys?: SessionStateKeySelection): SessionStateSnapshot | undefined;
    /**
     * Install the rows {@link decodeCheckpoint} accepts as the starting cells of
     * `data`, then fold each seeded key to the log end to validate its row. A row
     * past the log end, or one whose key already has a cell past the row, is
     * skipped. A row whose key cannot be folded through the log (its transition
     * throws) is discarded, and the key folds from `init` on its first read like
     * a key without a row; a key without a row is not folded here. Nothing
     * throws: a failure met while folding from `init` is reported through that
     * read's meta. The State Map checks only `stateSchema` and `apply`; a
     * definition's own view of the state is its own responsibility, and a view
     * that rejects the restored state fails where it is viewed.
     * @param data - a Session, writable data, or a view; cells are keyed by the data's view, as every read resolves them.
     * @param rows - stored rows keyed by state key.
     */
    restoreFromCheckpoint(data: Session | ReadonlySessionData, rows: SessionStoredStateRows): void;
    /** The selected rows a live generation accepts, in row order; see {@link decodeCheckpoint}. */
    private decodeRows;
    /** Read one generation for `view`; see {@link getState}. A released generation is read without advancing. */
    private readEntry;
    /** Fold one generation from init over `events`, producing a cell watermarked at the last accepted event. */
    private buildCell;
    /** Read (or lazily build, folding the full in-memory log) one generation's cell. */
    private cellFor;
    /** Advance one existing cell through a contiguous Session prefix; a stopped cell stays where it is. */
    private advanceCell;
}
export {};
//# sourceMappingURL=state.d.ts.map