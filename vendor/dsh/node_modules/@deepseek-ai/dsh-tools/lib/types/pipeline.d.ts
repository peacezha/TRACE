/** Shared tool invocation policy, cancellation, and result settlement. @module */
import type { Context } from '@deepseek-ai/cordis';
import type { ScopeKey } from '@deepseek-ai/dsh-scope';
import type { ToolStep } from './step.ts';
import type { ToolDefinition, ToolExecutionInput, ToolExecutionMode, ToolRunContext, ToolExecutionResult } from './contracts.ts';
/** Registry-owned lookup and refusals for the calls one pipeline runs. */
export interface ToolExecutionSource {
    /**
     * Resolve the definition one call may execute. Registries apply the call's
     * model-step declarations here; undefined fails the call as `UNKNOWN_TOOL`.
     * A throw fails only that call. During preparation it fails the call before
     * policy: classification runs the call alone, and preparation settles it
     * with the error. Dispatch repeats the lookup, so a throw first met there
     * fails the call after `tools/pre-execute`, approval, guards, and
     * `tools/execute` wrappers, and `tools/post-execute` sees the failure. A
     * `ToolCompositionError` is logged with its message, and the call fails
     * with a message that tells the model the tool is misconfigured.
     * @param name - called tool name.
     * @param scope - calling Agent, or undefined for a standalone call.
     * @param toolStep - model step admitting the call, or undefined outside a step.
     * @returns the definition to execute, or undefined.
     */
    get(name: string, scope: ScopeKey | undefined, toolStep: ToolStep | undefined): ToolDefinition | undefined;
    /**
     * Refuse one call before extensible policy runs, for example a model-direct
     * call to a tool the registry offers only inside programs. A refused call
     * carries no definition and settles without `tools/pre-execute`, approval,
     * guards, `tools/execute`, `tools/post-execute`, or definition callbacks;
     * cancellation takes precedence over the refusal, and a throw refuses the
     * call with the thrown error, a `ToolCompositionError` replaced as `get`
     * describes. Omitted, or undefined, lets the call continue:
     * a call whose name resolves to no definition then runs policy and fails at
     * dispatch as `UNKNOWN_TOOL`.
     * @param exec - the call as the caller supplied it.
     * @returns the error the call settles with, or undefined.
     */
    reject?(exec: ToolExecutionInput): Error | undefined;
}
/** Prepared invocation; immediate results carry their post-execute requirement. */
export type ScheduledToolPreparation = {
    kind: 'dispatch';
    exec: ToolRunContext;
} | ({
    exec: ToolRunContext;
} & ScheduledToolDispatch);
/** A `post-result` receives post-execute; a `final-result` bypasses it. */
export type ScheduledToolDispatch = {
    kind: 'post-result';
    result: ToolExecutionResult;
} | {
    kind: 'final-result';
    result: ToolExecutionResult;
};
/**
 * Shared invocation stages for batch and program schedulers. Schedulers order
 * prepare and complete calls while dispatch may overlap. Use executeToolBatch
 * for complete calls, including a single-call batch.
 */
export declare class ToolExecutionPipeline {
    private readonly ctx;
    private readonly source;
    private readonly tools;
    /**
     * @param ctx - registry context owning policy events and approval lookup.
     * @param source - registry lookup and refusals for every call this pipeline runs.
     */
    constructor(ctx: Context, source: ToolExecutionSource);
    private resolveExecution;
    /**
     * Run one source lookup or refusal for a call being prepared or dispatched.
     * A composition failure, such as two definitions that appear under the
     * call's name during a step, is logged once with its message, and the call
     * fails with a message the model can act on.
     * @param call - name, call id, and Agent of the call the lookup serves.
     * @param lookup - source lookup or refusal.
     * @returns the lookup result.
     * @throws ToolCompositionError with the model-facing message when the lookup meets a composition failure.
     */
    private lookup;
    /**
     * The definition prepare captured for one call, while the source still offers exactly it; checked as dispatch starts.
     * @throws ToolNotFoundError when prepare captured none or the source now resolves another definition or none.
     * @throws ToolCompositionError when the lookup meets a composition failure.
     */
    private capturedDefinition;
    /**
     * The definition whose output contract a dispatched call's result follows. A
     * call that started keeps it even if its source withdraws the tool meanwhile.
     * @throws ToolNotFoundError when prepare captured no definition.
     */
    private dispatchedDefinition;
    /** Context deferred by a running tool body, keyed by its scheduler-owned execution. */
    private deferredContexts;
    /** Executions whose tool body declared the current turn complete. */
    private concludingExecutions;
    /** Original caller cancellation, kept outside the wrapper-mutable execution object. */
    private cancellationStates;
    /** Definition-owned final content transform snapshotted before policy begins. */
    private contentFinalizers;
    /** Execution-prepared content installed before post-execute policy. */
    private contentProjectors;
    /**
     * Classify a pending call through the caller's visible tool definition. Only
     * an exact `true` is parallel; unknown, hidden, undeclared, invalid, or
     * throwing classifiers are exclusive, and so is a call whose lookup throws,
     * which preparation then fails alone.
     * @param exec - call name, parsed arguments, and optional agent scope.
     * @returns the fail-closed scheduling mode.
     */
    executionMode(exec: ToolExecutionInput): ToolExecutionMode;
    private createExecution;
    /**
     * The target one call runs on: none for an `'explicit'` or `'independent'`
     * tool; otherwise a program call inherits the target its enclosing execution
     * was prepared with, and a root call asks its definition. The definition must
     * support it.
     * @param exec - the call with its snapshotted arguments.
     * @param definition - the definition the call resolved.
     * @returns the target, or undefined for the local host.
     * @throws HostUnsupportedError when the definition does not support the host.
     */
    private resolveCallHost;
    /**
     * Snapshot input, assign its correlation token, settle a call the source
     * refuses, and run ordered pre-execute policy and guards for the others.
     * A refused call reaches no policy, approval, guard, or execution wrapper.
     * Cancellation skips a body that has not started and takes precedence over
     * a refusal.
     * @param input - the caller-supplied execution input.
     * @returns the prepared execution plus the next scheduler stage.
     */
    prepare(input: ToolExecutionInput): Promise<ScheduledToolPreparation>;
    /** Whether the original caller signal is currently aborted. */
    private callerCancelled;
    /** Canonical cancellation outcome selected by whether the tool body started. */
    private cancellationResult;
    /**
     * Dispatch the registered body with the original caller signal fused back
     * into any around-wrapper replacement. Cancellation never abandons the body:
     * a started promise reaches quiescence before its outcome becomes `ABORTED`.
     * After cancellation, a thrown signal reason or an `Error` named
     * `AbortError` without `HarnessError` identity keeps its message, or the
     * canonical abort message for a messageless reason object, and gains the
     * `ABORTED` identity, whichever operation inside the body aborted; a
     * thrown `HarnessError` and any other failure stay unchanged.
     */
    private dispatchToolBody;
    /**
     * Run around-dispatch and the tool body. Tool and unknown-tool failures still
     * receive post-execute; pipeline failures are already final. Started bodies
     * drain on cancellation before a successful outcome becomes `ABORTED`. After
     * caller cancellation, a wrapper that throws the caller signal's reason or an
     * `Error` named `AbortError` without `HarnessError` identity keeps its message,
     * or the canonical abort message for a messageless reason object, and gains
     * `ABORTED`, or `ABORTED_BEFORE_DISPATCH` when the body never started; a
     * wrapper's `HarnessError` and other failures stay unchanged.
     * @param exec - the execution returned by this pipeline's prepare stage.
     * @returns whether the result still needs post-execute.
     */
    dispatch(exec: ToolRunContext): Promise<ScheduledToolDispatch>;
    /** Classify a failure thrown around dispatch; see {@link dispatch}. */
    private wrapperFailureResult;
    /**
     * Run post-execute when required, apply definition-owned content finalization,
     * and publish the lossless, frozen result. Policy and finalization failures
     * become error results. Cancellation replaces a successful outcome before
     * final materialization; tool-owned errors remain intact.
     * @param exec - the execution returned by this pipeline's prepare stage.
     * @param outcome - the preparation or dispatch result awaiting completion.
     * @returns the same materialized result delivered to final observers.
     */
    complete(exec: ToolRunContext, outcome: ScheduledToolDispatch): Promise<ToolExecutionResult>;
    /**
     * Materialize the candidate, apply definition-owned content finalization,
     * then materialize and notify the authoritative result.
     * @param exec - the prepared execution.
     * @param result - final result.
     * @returns the materialized final result.
     * @internal
     */
    private finish;
    /** Apply the snapshotted tool-owned content transform without exposing other result fields. */
    private applyFinalContent;
    /** Notify observers without exposing a mutation or error channel into the outcome. */
    private notifyResult;
    /**
     * Resolve an `ask` decision to allow/deny through the approval seam. The
     * seam is consumed opportunistically with `ctx.get('approval')` — a
     * deployment that composes no ApprovalService keeps the historical degrade
     * to deny, and an unmount mid-session degrades the same way on the next ask.
     * An agent-less execution also degrades: without an agent there is no
     * session to audit to and no UI to route to. Otherwise the outcome maps
     * one-to-one — `allowed-once` proceeds; the three non-grants deny with
     * distinct reasons so the model can tell a human "no" from an absent
     * approval channel. Every denial carries `ApprovalError` with
     * `APPROVAL_REJECTED`, `APPROVAL_CANCELLED`, or `APPROVAL_UNAVAILABLE`.
     */
    private serviceAsk;
    /**
     * Run the `tools/post-execute` waterfall over a dispatched `result` and apply
     * its {@link PostToolDecision}: `accept` keeps the call successful (replacing
     * `content` when given), `block` turns it into an `isError` whose content is
     * the corrective `feedback`. Either decision may attach `additionalContexts`,
     * which are ferried on the returned result for the loop's active-batch FIFO.
     * Context deferred by the tool body survives an accepted result but is
     * discarded when the outer call is blocked; a block exposes only context the
     * blocking decision explicitly supplied.
     * Runs inside `execute`'s outer try/catch (a throwing listener → isError).
     */
    private postExecute;
    /** Registry-normalized results and the exact dispatch that validated each value. */
    private readonly canonicalResults;
    /** Mark one registry-normalized result as canonical only for its owning dispatch. */
    private markCanonical;
    /** Snapshot, validate, render, and optionally project one successful body value. */
    private createSuccessResult;
    /** Normalize an around-dispatch wrapper's authored result through the owning output contract. */
    private normalizeDispatchResult;
    /** Materialize the authoritative commit outcome once, immediately before `tools/result`. */
    private materializeFinalResult;
}
export { DEFAULT_MAX_PARALLEL_TOOL_CALLS, executeToolBatch } from './batch.ts';
export { ToolEntries } from './entries.ts';
export { ToolStep } from './step.ts';
export { NativeToolRegistry } from './native-registry.ts';
export { AgentToolRegistry } from './agent-tools.ts';
//# sourceMappingURL=pipeline.d.ts.map