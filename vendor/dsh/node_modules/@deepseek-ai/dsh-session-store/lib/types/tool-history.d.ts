/**
 * Capability-independent tool history for request projection: the tool
 * declarations in force for a Session and the developer-message updates that
 * record historical additions. `Session.toolHistory()` reads the `toolHistory`
 * state the Store registers on `sessionData` ({@link toolHistoryStateDefinition})
 * and asks {@link snapshotToolHistory} for the snapshot.
 *
 * States are plain data that survives `JSON.stringify` and `JSON.parse`
 * unchanged. Each distinct tool definition is kept once in `pool`; every other
 * field refers to a definition by its index in that array. `advanceToolHistory`
 * forks a plain copy of a state and `transitions.apply` updates that copy in
 * place; freezing the snapshot belongs to the reader.
 *
 * @module @deepseek-ai/dsh-session-store/tool-history
 */
import type { MessageId, ToolHistory, ToolSchema } from '@deepseek-ai/dsh-llm';
import type { SessionEvent, SessionSeq } from '@deepseek-ai/dsh-session';
/** Newest-first immutable chain of committed headers, each recording its tool list as pool indexes; one node per `request/header` event. */
interface HeaderLink {
    readonly seq: SessionSeq;
    readonly tools: readonly number[];
    readonly prev: HeaderLink | undefined;
}
/** One developer-message update recorded by pool indexes: its durable message id and the definitions it adds. */
interface StoredUpdate {
    readonly messageId: MessageId;
    readonly additions: readonly number[];
}
/** Baseline tool indexes of the current declaration series and the updates recorded since it started, in log order. */
interface SeriesHistory {
    readonly tools: readonly number[];
    readonly updates: readonly StoredUpdate[];
}
/**
 * One state of the tool-history fold: plain data with no methods and no
 * Map/Set, so `JSON.parse(JSON.stringify(state))` is the same state a fold
 * would produce. A state returned to a reader is never modified again;
 * transitions write only to a fresh copy.
 */
export interface ToolHistoryState {
    /** Every distinct tool definition seen so far, stored once, as received; the same JSON text always maps to the same index. */
    pool: readonly ToolSchema[];
    /** Committed headers, newest first; additions may reference any earlier header by sequence number. */
    headers: HeaderLink | undefined;
    /** Definitions retained in the current declaration series, including removed tools,
     * recorded as tool name to the pool index of its latest declaration. */
    declared: Record<string, number>;
    /** Pool indexes of the active definitions from the latest request header. */
    active: readonly number[];
    /** Active names reconstructed from the baseline and recorded updates. */
    available: string[];
    /** Header that starts the current declaration series; absent before the first header. */
    baselineSeq: SessionSeq | undefined;
    /** Baseline and resolved updates of the current series, recorded by pool indexes. */
    history: SeriesHistory;
}
/**
 * Create the state before any event.
 * @returns an empty fold with no header, an empty pool and an empty history.
 */
declare function createToolHistoryState(): ToolHistoryState;
/**
 * Advance the fold by one committed event.
 * @param state - state covering all prior events.
 * @param event - the next committed event.
 * @returns the next state, or `state` itself for an event type the fold does not read.
 * @throws Error when a developer message adds a tool that the committed header it references did not declare.
 */
export declare function advanceToolHistory(state: ToolHistoryState, event: SessionEvent): ToolHistoryState;
/**
 * Read the tool history a state implies; freezing the result is the caller's job.
 * @param state - a state returned by {@link advanceToolHistory} or by the definition's `init`, also after a JSON round trip.
 * @returns the series history while its baseline and updates account for every active declaration,
 * otherwise the complete active declarations with no updates. Definitions are the pool's objects.
 */
export declare function snapshotToolHistory(state: ToolHistoryState): ToolHistory;
/**
 * State definition that `Session.toolHistory()` reads: the active tool
 * declarations of the current series with the additions recorded by developer
 * messages, or the complete active declarations alone while the latest header
 * lacks its update record. Before the first header the history is empty.
 */
export declare const toolHistoryStateDefinition: {
    key: "toolHistory";
    init: typeof createToolHistoryState;
    apply: typeof advanceToolHistory;
};
export {};
//# sourceMappingURL=tool-history.d.ts.map