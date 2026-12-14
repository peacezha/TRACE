/** Execution-period records, capacity slots, child serialization, and local result capture.
 * @module @deepseek-ai/dsh-subagent/activation
 */
import type { Agent, AgentHandle, ConsumedWorkFoldState } from '@deepseek-ai/dsh-agent';
import type { SessionEvent, SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session';
import type { AssistantOutputFold } from './assistant-output.ts';
import type { StructuredAttachment } from './structured.ts';
import type { SubagentResult, SubagentRun, SubagentRunId } from './types.ts';
/** Process-local capacity shared by every member of a subagent tree. */
export declare class ActivationPool {
    private readonly slots;
    /** Slots reserved by starting, resident, or stopping children. */
    get size(): number;
    /**
     * Reserve before reconstruction; release also tolerates unpublished rollback.
     * @param capacity - the maximum simultaneous activations in this pool.
     * @returns an idempotent slot release.
     */
    reserve(capacity: number): () => void;
}
/**
 * One residency epoch for a local child or an external execution.
 * The manager owns admission, execution handles, and resource release.
 */
interface ActivationBase {
    /** Return this epoch's slot after its handle has finished disposal. */
    readonly releaseSlot: () => void;
    /** The durable child this Activation is an epoch of. */
    readonly childId: SessionId;
    /** Unique identity shared by this residency epoch's start/end event pair. */
    readonly runId: SubagentRunId;
    /** Provider recorded at creation, retained across cold resumes. */
    readonly provider: string;
    /** Exact live subagent tree root owning this instance and its shared capacity. */
    readonly root: Agent;
    /** Verified creation ancestors, from subagent tree root to direct creator. */
    readonly ancestors: readonly SessionId[];
    /** Slash-separated names from the root; undefined when this child or a creator below the root has no name. */
    readonly path: string | undefined;
    readonly delivery: 'parent' | 'caller';
    readonly result: PromiseWithResolvers<SubagentResult>;
    /** Published synchronously before teardown; subsequent callers share this transaction. */
    closing: Promise<void> | undefined;
    /**
     * Whether local input was accepted or external startup completed, including
     * any required catalog publication. Until then, teardown owes the parent no
     * settlement notice, even if this epoch's start event was already published.
     */
    accepted: boolean;
    /**
     * Whether this local epoch was restored only to record durable child state.
     * It holds no capacity slot, publishes no lifecycle events, admits no input,
     * and closes before its child lock is released.
     */
    readonly maintenance: boolean;
}
/** Resources retained only for the selected execution kind. */
export type ActivationResource = {
    readonly kind: 'local';
    readonly handle: AgentHandle;
    /** Fold of every child event committed since this epoch began. */
    readonly output: AssistantOutputFold;
    /** {@link foldConsumedWorkForEvent} state over the same events; `undefined` before the first. */
    work: ConsumedWorkFoldState | undefined;
    /** The first error each fold threw; {@link captureLocalResult} rethrows it. */
    outputFailure: {
        error: unknown;
    } | undefined;
    workFailure: {
        error: unknown;
    } | undefined;
    readonly structured: StructuredAttachment | undefined;
    /** Latest live failure not superseded by a later committed turn ending. */
    failureAt: SessionLogOffset | undefined;
    /** Renewed when local settlement must recheck input. */
    poke: PromiseWithResolvers<void>;
    /**
     * Whether this child's settlement notice omits its closing text: true while
     * the child's last logged tool call was a message to its direct parent and
     * no input was claimed since.
     */
    omitClosingText: boolean;
} | {
    readonly kind: 'external';
    readonly run: SubagentRun;
    readonly controller: AbortController;
};
/** One managed execution period with its provider-specific resources. */
export type Activation = ActivationBase & ActivationResource;
/** Local residency with input admission and Session-backed result capture. */
export type LocalActivation = Extract<Activation, {
    kind: 'local';
}>;
/**
 * Read the live Agent retained by local execution.
 * @param activation - the managed local or external execution.
 * @returns the local Agent, absent for an external run.
 */
export declare function activationAgent(activation: Activation): Agent | undefined;
/**
 * Require local residency before accepting further input.
 * @param activation - execution targeted by message delivery.
 * @returns the local activation.
 * @throws when the external backend cannot accept another message.
 */
export declare function requireLocalActivation(activation: Activation): LocalActivation;
/**
 * Retain local failures whose turn ending could not be committed.
 * @param activation - exact local Agent and epoch receiving the scoped observers.
 * @param wake - notify its settlement watcher when failure changes readiness.
 */
export declare function observeLocalFailure(activation: LocalActivation, wake: () => void): void;
/**
 * Fold one committed child event into the result its epoch settles with.
 * `session/event` dispatch discards a listener exception, so each fold keeps
 * its first one and stops; {@link captureLocalResult} rethrows it.
 * @param activation - the resident local execution that owns the child.
 * @param event - the child Session event just committed.
 */
export declare function foldLocalResult(activation: LocalActivation, event: SessionEvent): void;
/**
 * Capture local output and retain failures without a later committed turn ending.
 * @param activation - the settled local execution and any structured result.
 * @returns final output, stop reason, committed structured value, and, when the
 *   accounting turn failed or the user stopped it, a diagnostic saying so.
 * @throws the first error a fold of this epoch's events threw; the stop-reason
 *   fold is not consulted after a retained live failure.
 */
export declare function captureLocalResult(activation: LocalActivation): SubagentResult;
/** Serialize each durable child's delivery, release, and disposal. */
export declare class ChildLock {
    private tails;
    /**
     * Run `operation` after every previously queued operation for `childId`.
     * @param childId - the durable child whose operations are linearized.
     * @param operation - the critical section to run in order.
     * @returns the operation's own settlement.
     */
    run<T>(childId: SessionId, operation: () => Promise<T>): Promise<T>;
}
export {};
//# sourceMappingURL=activation.d.ts.map