/**
 * The durable subagent-child descriptor: the versioned, model-hidden
 * `subagent/descriptor` session event that identifies every session-backed
 * subagent, including historical one-shot records. The manager appends each
 * continuable child's descriptor during unpublished setup. Current records
 * contain identity fields; model choices belong to the child's own
 * `model/selection` events. Historical continuable records may also carry an
 * initial route, persona, and tool restriction that cold resume reapplies.
 *
 * The descriptor deliberately snapshots explicit fields rather than the
 * merge-extensible `AgentOptions` object: an unrelated extension value cannot
 * make continuation fail merely because it is not JSON, and later composition
 * inputs require a deliberate {@link SUBAGENT_DESCRIPTOR_VERSION} change. It
 * omits `subagentDepth` — cold resume trusts the persisted header's
 * `delegationDepth` as the monotone floor — and `outputSchema`, which belongs
 * to one activation's result contract rather than durable child composition.
 * Per-activation knobs such as `maxTokens` are omitted for the same reason as
 * `outputSchema`: they budget one activation. Cold resume requires the exact
 * live subagent tree root for authorization. It neither restores the prior budget
 * nor inherits the parent's current one; the resumed route's defaults apply instead.
 *
 * @module @deepseek-ai/dsh-subagent/descriptor
 */
import type { SessionEvent } from '@deepseek-ai/dsh-session';
import type { ReasoningEffortId } from '@deepseek-ai/dsh-llm';
import type { ToolRestriction } from '@deepseek-ai/dsh-tools';
declare module '@deepseek-ai/dsh-session/types' {
    interface SessionEventMap {
        /**
         * Durable identity and lifecycle mode of a session-backed subagent child,
         * appended once when the child is established, before its first
         * request. Historical continuable records may also carry their initial
         * composition. Log-only: it carries no `surfaceOp`, never enters
         * model history, and survives compaction.
         */
        'subagent/descriptor': SubagentDescriptorData;
    }
}
/**
 * The current descriptor format version, stamped into every appended
 * `subagent/descriptor` event and required verbatim by {@link foldSubagentDescriptor}.
 * Supporting another composition input is a deliberate version change, never
 * an implicit extra field.
 */
export declare const SUBAGENT_DESCRIPTOR_VERSION = 3;
/** Fields shared by every supported `subagent/descriptor` payload. */
interface SubagentDescriptorBase {
    /** Descriptor format version ({@link SUBAGENT_DESCRIPTOR_VERSION}). */
    readonly version: number;
    /** Whether the child is a terminal one-shot run or a resumable conversation. */
    readonly mode: 'one-shot' | 'continuable';
    /** The `ctx.subagents` provider name that established the child. */
    readonly provider: string;
}
/** A session-backed subagent that cannot be cold-resumed after its run. */
export interface OneShotSubagentDescriptorData extends SubagentDescriptorBase {
    readonly mode: 'one-shot';
    /**
     * The initial delegation's short `description`, kept as the child's durable
     * creation label so enumeration can identify the conversation without
     * replaying parent tool results or exposing the child prompt.
     */
    readonly label?: string;
}
/**
 * A session-backed subagent that supports cold resume. Current writers record
 * only the identity fields; the optional composition fields come from
 * historical records and are reapplied on resume.
 */
export interface ContinuableSubagentDescriptorData extends SubagentDescriptorBase {
    readonly mode: 'continuable';
    /** The initial delegation's short `description`, used for durable enumeration. */
    readonly label: string;
    /** Resolved child `agentOptions.provider`, when one was declared. */
    readonly agentProvider?: string;
    /** Resolved child `agentOptions.model`, when one was declared. */
    readonly agentModel?: string;
    /** Resolved child `agentOptions.reasoningEffort`, when one was declared. */
    readonly agentReasoningEffort?: ReasoningEffortId;
    /** Per-child persona that shadows the deployment persona on resume. */
    readonly persona?: string;
    /** Child tool scoping reapplied on resume. */
    readonly toolFilter?: ToolRestriction;
}
/** The supported durable subagent identity and optional continuation composition. */
export type SubagentDescriptorData = OneShotSubagentDescriptorData | ContinuableSubagentDescriptorData;
/** Continuable identity fields before the writer stamps their format version. */
export type ContinuableSubagentDescriptorInput = Pick<ContinuableSubagentDescriptorData, 'mode' | 'provider' | 'label'>;
/**
 * Build the current continuable child identity record.
 * @param input - the caller-collected continuable identity fields.
 * @returns the versioned continuable descriptor payload.
 */
export declare function snapshotSubagentDescriptor(input: ContinuableSubagentDescriptorInput): ContinuableSubagentDescriptorData;
/**
 * Fold a persisted child log to its supported descriptor. The first
 * `subagent/descriptor` event is authoritative — the establishing provider
 * appends exactly one, so a later same-type event cannot rewrite the declared
 * composition.
 * @param events - the loaded child session events.
 * @returns the descriptor, or `undefined` when the log has none or its
 *   version is not {@link SUBAGENT_DESCRIPTOR_VERSION} (the child cannot be
 *   classified by this runtime).
 * @throws when a current-version persisted payload does not match its complete
 *   declared schema.
 */
export declare function foldSubagentDescriptor(events: readonly SessionEvent[]): SubagentDescriptorData | undefined;
export {};
//# sourceMappingURL=descriptor.d.ts.map