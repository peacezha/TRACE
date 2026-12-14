/**
 * The surface fold: replays `surfaceOp` markers and message projections over a
 * session event log, as one complete pass ({@link foldSurface}) or
 * incrementally behind `session.surface` ({@link SurfaceManager}).
 *
 * @module @deepseek-ai/dsh-session-store/surface
 */
import type { Message } from '@deepseek-ai/dsh-llm';
import { SessionLogOffset, SessionSeq } from '@deepseek-ai/dsh-session';
import type { SessionEvent, SessionMessageProjection, SessionSurface, SurfaceFoldResult, SystemSurfaceNode } from '@deepseek-ai/dsh-session';
/**
 * Replay a complete session log through the canonical surface fold.
 * @param events - session events in contiguous seq order.
 * @param projections - pure interpreters for plugin-owned message changes; required definitions must be supplied.
 * @returns detached current sequences and replacement history.
 * @throws when an interpreter is missing or an event violates its projection, surface metadata, source attribution, or replacement rules.
 */
export declare function foldSurface(events: readonly SessionEvent[], projections?: readonly SessionMessageProjection[]): SurfaceFoldResult;
/** Incremental ordered surface view and append-boundary validator. */
export declare class SurfaceManager implements SessionSurface {
    private log;
    private readonly baseSeq;
    private readonly projections;
    /** Shared transition state; replacement history is not retained. */
    private _state;
    /** Last processed absolute seq. */
    private _lastProcessedSeq;
    /** Candidate already validated by `validateNext`, pending exact log admission. */
    private _pendingPlan;
    /**
     * @param log - Contiguous complete log or loaded event window.
     * @param baseSeq - Absolute sequence of the window's first event.
     * @param projections - live borrowed definitions; removing a used definition invalidates further reads.
     */
    constructor(log: readonly SessionEvent[], baseSeq?: SessionLogOffset, projections?: readonly SessionMessageProjection[]);
    /**
     * Validate the next candidate without mutating the committed surface.
     * @param event - candidate event that has not entered the log yet.
     */
    validateNext(event: SessionEvent): void;
    /**
     * Validate consecutive candidates against an isolated surface fold.
     * @param events - candidates immediately following the committed log.
     * @returns a callback adopting the validated fold after all candidates enter the log.
     */
    prepareBatch(events: readonly SessionEvent[]): () => void;
    /** Monotonic count of folded positional replacements. */
    get replaceGeneration(): number;
    /** Monotonic count of committed changes to existing model-visible content. */
    get contentGeneration(): number;
    /**
     * Project one message with every committed message projection applied.
     * @param event - message-producing or log-only event.
     * @returns its immutable projected message, or null when it produces none.
     */
    deriveEventMessage(event: SessionEvent): Message | null;
    /** Surface event sequences in model-visible order. */
    get nodes(): readonly SessionSeq[];
    /** System nodes in surface order, including nodes whose content array is empty; scans current nodes on each read. */
    get systemNodes(): readonly SystemSurfaceNode[];
    /** Fold events appended since the previous access. */
    private _processDelta;
    /** Cached messages cannot outlive the definitions that interpreted their log. */
    private _assertProjections;
}
//# sourceMappingURL=surface.d.ts.map