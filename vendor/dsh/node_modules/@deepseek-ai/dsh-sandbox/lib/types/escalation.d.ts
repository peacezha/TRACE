/**
 * The escalation vocabulary and choreography shared by every sandbox-enforcing
 * tool family (`@deepseek-ai/dsh-tool-bash`, `@deepseek-ai/dsh-tool-fs`): the
 * widening ladder, the argument-pairing validation, the model-facing
 * denial/hint markers, and {@link approveEscalation} — the ordered fail-closed
 * sequence that resolves a `sandbox_permissions` request through a
 * user-approval channel BEFORE anything executes. One home keeps the two
 * families' approval ordering and verbatim error texts from drifting apart.
 *
 * The channel is a minimal STRUCTURAL function shape ({@link EscalationAsk}),
 * not the approval service type: the tool layer — which owns the agent, the
 * call id, and the tool name — closes over `ctx.approval.request(...)` and
 * hands the closure down, so this package never depends on the approval or
 * agent packages.
 *
 * @module dsh-sandbox/escalation
 */
import { HarnessError } from '@deepseek-ai/dsh-error';
import type { SandboxMode } from './index.ts';
/**
 * Every {@link SandboxEscalationError} code:
 * - `SANDBOX_ESCALATION_INVALID_ARGUMENT` — the escalation fields are unpaired, the justification is blank, or the
 *   target or the call's effective mode is not a sandbox mode; the model corrects the request.
 * - `SANDBOX_ESCALATION_UNAVAILABLE` — the composition cannot ask for approval: no approval service, no calling Agent,
 *   or no approval channel.
 * - `SANDBOX_ESCALATION_REJECTED` — the user declined the escalation; the operation stays denied.
 * - `SANDBOX_ESCALATION_CANCELLED` — the approval request ended without a decision while the call itself was not cancelled.
 */
export declare const SANDBOX_ESCALATION_ERROR_CODES: readonly ["SANDBOX_ESCALATION_INVALID_ARGUMENT", "SANDBOX_ESCALATION_UNAVAILABLE", "SANDBOX_ESCALATION_REJECTED", "SANDBOX_ESCALATION_CANCELLED"];
/** One code from {@link SANDBOX_ESCALATION_ERROR_CODES}. */
export type SandboxEscalationErrorCode = typeof SANDBOX_ESCALATION_ERROR_CODES[number];
/** A `sandbox_permissions` request that did not produce a grant; nothing executed. */
export declare class SandboxEscalationError extends HarnessError {
    readonly code: SandboxEscalationErrorCode;
    /**
     * @param message - the model-facing explanation and the safe next step.
     * @param code - the failure class consumers route on.
     */
    constructor(message: string, code: SandboxEscalationErrorCode);
}
/**
 * The strictly-wider table: what a call whose effective mode is the key may
 * escalate TO. Checked at EXECUTION, never baked into a tool schema — the
 * schema's enum is {@link ESCALATION_TARGETS}, because schemas are
 * registry-global while the effective mode is per-call truth.
 */
export declare const WIDER_MODES: Record<string, readonly SandboxMode[]>;
/**
 * The closed escalation-target vocabulary — every mode a call could ever
 * escalate TO (`read-only` is the floor; nothing escalates to it). Advertised
 * whenever the mounted capability confines: cutting the enum down to the modes
 * wider than the composition's DEFAULT would strand a session whose effective
 * mode sits below it (a `danger-full-access` default would advertise nothing
 * while a narrower-switched session stays confined with no lever).
 */
export declare const ESCALATION_TARGETS: readonly SandboxMode[];
/**
 * Validate the escalation argument pairing a tool schema cannot express:
 * `sandbox_permissions` and `justification` travel together — an approval
 * prompt without a reason, or a reason driving nothing, is a malformed ask —
 * and the justification must be a non-empty sentence.
 * A violation throws {@link SandboxEscalationError} `SANDBOX_ESCALATION_INVALID_ARGUMENT`.
 * @param sandboxPermissions - the raw `sandbox_permissions` argument, if given.
 * @param justification - the raw `justification` argument, if given.
 */
export declare function validateEscalationArgs(sandboxPermissions: string | undefined, justification: string | undefined): void;
/**
 * The model-facing denial marker — the one vocabulary both enforcing families
 * teach and report, so the model recognizes a policy denial identically
 * whether the kernel refused a bash file effect or the filesystem provider's
 * fence refused a mutation.
 * @param mode - the mode the denied call ran under.
 * @returns the marker line, exactly as the model sees it.
 */
export declare function sandboxDenialMarker(mode: SandboxMode): string;
/**
 * The same-turn escalation hint that rides a denial when the composition
 * advertises the escalation fields — the nudge lives at the decision point so
 * the sanctioned retry does not depend on the model recalling the tool
 * description.
 * @param subject - the family's noun for the denied action (`command` for
 *   bash, `operation` for a filesystem mutation).
 * @returns the hint line, exactly as the model sees it.
 */
export declare function escalationHintMarker(subject: string): string;
/**
 * The model-facing `sandbox_permissions` parameter description, which carries
 * the escalation rules for every enforcing family.
 * @param subject - the family's noun for the denied action (`command` for
 *   bash, `operation` for a filesystem mutation).
 * @returns the parameter description, exactly as the model sees it.
 */
export declare function sandboxPermissionsDescription(subject: string): string;
/**
 * The closed outcome vocabulary of one escalation ask — structurally identical
 * to the approval seam's `ApprovalOutcome` so an `ApprovalService.request`
 * return is assignable without this package importing it.
 */
export type EscalationOutcome = 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable';
/**
 * The minimal approval-request shape {@link approveEscalation} needs —
 * structurally the approval seam's `ApprovalService`, generic over the agent
 * type `A` and call-id type `C` so this package resolves escalations through
 * `ctx.approval` without importing the approval or agent packages (the tool
 * layer infers `A`/`C` as its own `Agent`/`ToolCallId`).
 */
export interface EscalationApprover<A = object, C = string> {
    /**
     * Ask the human to approve one action, resolving to a closed outcome.
     * @param req - the audit request with optional localized displayReason and presentation lifetime signal.
     * @returns the human's decision as a closed {@link EscalationOutcome}.
     */
    request(req: {
        agent: A;
        toolName: string;
        callId: C;
        reason: string;
        displayReason?: {
            readonly en: string;
            readonly [locale: string]: string;
        };
        signal?: AbortSignal;
    }): Promise<EscalationOutcome>;
}
/**
 * The approval ingredients an escalating tool hands {@link approveEscalation}:
 * the approval requester (`ctx.approval`, or `undefined` when none is
 * composed), the calling agent (or `undefined` for an agent-less execution),
 * and the call's identity. The tool layer holds all of these; this package
 * only judges them.
 */
export interface EscalationApproval<A = object, C = string> {
    /** The approval requester (`ctx.approval`), or `undefined` when none is composed. */
    approver: EscalationApprover<A, C> | undefined;
    /** The calling agent, or `undefined` for an agent-less execution (fails closed). */
    agent: A | undefined;
    /** The tool-call id the approval prompt attaches to. */
    callId: C;
    /** The tool name recorded on the approval request. */
    toolName: string;
    /** The tool-execution abort signal the approval request rides, when present. */
    signal?: AbortSignal;
}
/** The execution host an escalated call runs on, as the approval prompt names it. */
export interface EscalationHost {
    /** The host's display name. */
    readonly name: string;
    /** The absolute directory on that machine the call runs in. */
    readonly directory: string;
}
/** One escalation request, as {@link approveEscalation} judges it. */
export interface EscalationRequest {
    /** The requested target mode (schema-pinned to {@link ESCALATION_TARGETS} when advertised). */
    requestedMode: string;
    /** The model's one-sentence reason, shown verbatim to the user inside the audit reason. */
    justification: string;
    /** The call's effective mode (session override ?? composition default); requesting it or a weaker mode needs no approval. */
    effectiveMode: SandboxMode;
    /** The family's noun for the escalated action in user-facing texts (`command` for bash, `operation` for fs). */
    subject: string;
    /**
     * The execution host the call runs on, which the prompt and the audit reason name; absent for a call on this
     * host. The approval is asked on this host either way, before the call reaches that machine.
     */
    host?: EscalationHost;
}
/**
 * Resolve a sandbox permission request before execution. The sandbox never
 * narrows a call: a target that is the call's effective mode or weaker is a
 * no-op that returns the effective mode without approval. A strictly wider
 * mode requires approval and applies only to this call. Unknown modes,
 * missing approval services or agents for widening, and non-grant outcomes
 * throw {@link SandboxEscalationError} before execution; a `cancelled`
 * outcome while `approval.signal` is aborted rethrows the signal's reason.
 * @param request - the escalation to judge (see {@link EscalationRequest}).
 * @param approval - the approval ingredients the tool holds (see {@link EscalationApproval}).
 * @returns the granted mode, consumed by the one call that asked.
 */
export declare function approveEscalation<A, C>(request: EscalationRequest, approval: EscalationApproval<A, C>): Promise<SandboxMode>;
//# sourceMappingURL=escalation.d.ts.map