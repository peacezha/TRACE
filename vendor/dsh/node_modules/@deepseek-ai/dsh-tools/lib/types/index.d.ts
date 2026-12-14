/** Scoped tool contributions routed to the selected root registry, which answers lookups and dispatch. @module */
import { Service } from '@deepseek-ai/cordis';
import type { Context } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import type { ScopeKey } from '@deepseek-ai/dsh-scope';
import type { ToolRegistry, ToolBatchInput, ToolBatchResult } from './registry.ts';
import './events.ts';
import type { ToolDefinition, ToolRestriction, ToolExecution, ToolGuard, ToolGuardDenial } from './contracts.ts';
import type { ToolStep } from './step.ts';
declare module '@deepseek-ai/dsh-system-prompt' {
    interface AssembleContext {
        /** Model step whose declared entries the assembly lists; absent when inspecting the root's current entries. */
        toolStep?: ToolStep;
    }
}
declare module '@deepseek-ai/dsh-llm' {
    interface MessageSourceMap {
        /** Tool availability changes supplied by the tool registry. */
        'tool-registry': {
            kind: 'tool-registry';
        };
    }
}
declare module '@deepseek-ai/cordis' {
    interface Context {
        tools: ToolsService;
    }
}
/**
 * `ctx.tools`: routes scoped tool contributions to the root registry each
 * scope selects, answers lookups and dispatch from that root, and applies
 * scoped restrictions and guards. A root receives the registrations its
 * scope sees when it is selected; a native root offers them as model
 * entries, and a PTC root binds them in programs.
 */
export declare class ToolsService extends Service implements ToolRegistry {
    static inject: string[];
    static Config: z<Schemastery.ObjectS<NoInfer<{
        mode: z<never, never, "plain">;
        maxParallelSubCalls: z<never, never, "plain">;
    }>>, Schemastery.ObjectT<NoInfer<{
        mode: z<never, never, "plain">;
        maxParallelSubCalls: z<never, never, "plain">;
    }>>, "plain">;
    /** Emit `tools/change` from this service's own context, which outlives a caller that unloads. */
    private readonly notifyChange;
    private readonly layers;
    /** Root selections by scope key; ended scopes release theirs, while an unloaded selection stays recorded. */
    private readonly roots;
    /** The `roots` key of the unscoped selection, which serves every scope without its own. */
    private readonly unscoped;
    /** Host registries by scope key, keyed like `roots`. */
    private readonly hosts;
    private readonly guards;
    private viewing;
    /** Whether `ctx.tools` is calling into a root, which must not read `ctx.tools`. */
    private callingRoot;
    /** Roots that already include the registrations, which serve every scope that selects them. */
    private readonly includedRoots;
    /** Registered tools with guidance by section name; their registrations render the shared section. */
    private readonly guidanceTools;
    /** The registrations each scope sees, which every selected root includes. */
    private readonly registrations;
    constructor(ctx: Context);
    /**
     * Register in the calling scope. The tool reaches the root the scope
     * selects and the roots its descendant scopes select: a native root offers
     * it as an entry, a PTC root binds it in programs. Nearer scopes shadow
     * farther ones; duplicates within one scope, a name an inclusion in the
     * scope already offers, and the reserved `run_code` name fail. A tool's
     * `guidance` registers its system prompt section in the same effect; the
     * section renders while the viewing scope's registrations resolve the tool.
     * @param tool - tool schema, execution, and optional finalization, presentation, or guidance.
     * @returns the exact disposer that unregisters the tool and its guidance.
     * @throws ToolCompositionError when the scope's inclusions already offer another definition with the name.
     */
    register(tool: ToolDefinition): () => void;
    /**
     * Render a guidance section for the viewing scope.
     * @param tools - the tools that share the section.
     * @param guidance - guidance of the registration the system prompt renders.
     * @param context - the assembly context, whose scope views the tools.
     * @returns the section text, or empty text when the scope's registrations resolve none of the tools.
     * @throws ToolCompositionError when the deciding scope offers several definitions under one of the names.
     */
    private guidanceText;
    /**
     * Include another registry's entries in the calling scope; they reach roots
     * as registrations do. Each query reads the source for the viewing scope.
     * Descendant scopes inherit the entries, so their restrictions apply; the
     * including scope's own restrictions do not.
     * @param registry - source that keeps ownership of its definitions.
     * @returns the exact disposer that removes this inclusion.
     * @throws ToolCompositionError when the scope already offers another definition under one of the source's names,
     * when the source itself offers several definitions under one of them, or when the source includes this service.
     */
    include(registry: Pick<ToolRegistry, 'get' | 'getAll'>): () => void;
    /**
     * The calling scope's existing layer; the global layer for an unscoped context.
     * Conflicts are checked against every name a contribution can offer, before it
     * publishes, so a conflicting plugin fails at load. Later changes inside an
     * included registry fail the queries that reach them.
     */
    private ownLayer;
    /**
     * Run one read of contributions, rejecting a read that re-enters through an inclusion.
     * @param read - lookup over this service's layers and their inclusions.
     * @returns the lookup result.
     * @throws ToolCompositionError when an included registry reads this service again.
     */
    private read;
    /**
     * Restrict inherited tools for the calling scope. Restrictions intersect;
     * the scope's own registrations and inclusions stay visible. `allow` names
     * must be ones an inherited registration or inclusion can offer; an
     * inclusion contributes its unscoped entries, so a tool a provider adds to
     * Agents later can be allowed in advance. `deny` accepts any name, so a
     * scope can deny a tool before anything offers it.
     * @param filter - inherited-tool mask: `allow` (keep only) and/or `deny` (remove).
     * @returns the exact disposer that lifts this restriction.
     * @throws Error when the context is unscoped, the filter is empty, a name is `run_code`, or an `allow` name is not inherited.
     */
    restrict(filter: ToolRestriction): () => void;
    /**
     * Resolve the deciding candidates a scope sees. Restrictions across the scope
     * chain intersect over inherited tools; the viewing scope's own contributions
     * remain exempt. The nearest place offering a name decides it.
     * @param scope - the viewing scope, or undefined for the unscoped view.
     * @returns visible candidates by name.
     */
    private visible;
    /**
     * Collect the names a scope's contributions can offer before restrictions,
     * including every entry its inclusions offer to any Agent.
     * @param scope - the viewing scope, or undefined for the unscoped view.
     * @returns known and restrictable names.
     */
    private names;
    /**
     * Resolve one registration as a scope sees it: nearer contributions shadow
     * farther ones, and a restricted inherited tool reads as absent.
     * @param name - the tool name as registered or included.
     * @param scope - the viewing scope (the agent); omitted selects the unscoped view.
     * @returns the registration the scope resolves, or undefined when none is visible.
     * @throws ToolCompositionError when the deciding scope offers several definitions.
     */
    private registered;
    /**
     * Resolve one entry of the root a scope selects: a native root resolves the
     * scope's registrations, a PTC root only its program entry.
     * @param name - entry name.
     * @param scope - the viewing scope (the agent); omitted reads the root the unscoped context selects.
     * @returns the root's entry, or undefined when the root has none with that name.
     * @throws ToolRegistryUnavailableError when the scope's selected root is missing or unloaded.
     * @throws ToolCompositionError when the deciding scope offers several definitions, or when the root
     * or an included registry reads `ctx.tools`.
     */
    get(name: string, scope?: ScopeKey): ToolDefinition | undefined;
    /**
     * List the entries of the root a scope selects, which its model steps
     * declare: a native root lists the scope's registrations after shadowing and
     * restrictions, a PTC root only its program entry.
     * @param scope - the viewing scope (the agent); omitted reads the root the unscoped context selects.
     * @returns the root's entries.
     * @throws ToolRegistryUnavailableError when the scope's selected root is missing or unloaded.
     * @throws ToolCompositionError when a visible name has several definitions in its deciding scope, or
     * when the root or an included registry reads `ctx.tools`.
     */
    getAll(scope?: ScopeKey): readonly ToolDefinition[];
    /**
     * Run one call into a root registry. A root receives the registrations from
     * `setRoot()`, so a root that reads `ctx.tools` during the call would read
     * itself; that read fails instead of recursing. A read that arrives while the
     * registrations are being read comes from an included registry and fails as
     * an inclusion cycle.
     * @param call - lookup or inclusion on a root registry.
     * @returns the call's result.
     * @throws ToolCompositionError when the root or an included registry reads `ctx.tools` during the call.
     */
    private callRoot;
    /**
     * Select the root registry for the calling scope; an unscoped call selects
     * the root for every scope without its own. Agents use the nearest selected root. The
     * root includes the registrations each viewing scope sees, and keeps them
     * after unloading so accepted batches settle their calls; selecting the
     * same registry again does not include them twice. A root must not include
     * or read `ctx.tools`: such a read fails with `ToolCompositionError` when
     * the root is selected or, for a root that reads it later, in the lookup or
     * batch that reaches it. Register tools through `ctx.tools`: a tool
     * registered directly in a root skips the scope's conflict check, so another
     * definition registered under its name through `ctx.tools` is accepted and
     * the next `ctx.tools.getAll()` throws. Selecting or unloading a root emits
     * `tools/change`; every observer runs, and an observer that throws fails the
     * selection, which restores the scope's earlier selection, or none, and
     * emits `tools/change` again.
     * @param registry - initialized root owned by the contributing plugin.
     * @returns the effect disposer. Unloading leaves the selection unavailable until it is replaced.
     * @throws Error when the calling scope already has a live root.
     * @throws ToolCompositionError when the root's own entries conflict with the registrations, or when the root reads `ctx.tools`.
     * @throws an `AggregateError` whose `errors` holds the observer failures when a `tools/change` observer fails the selection.
     */
    setRoot(registry: ToolRegistry): () => void;
    /**
     * Resolve the nearest root selected along the scope chain, ending with the unscoped selection.
     * @param scope - Agent or preset scope; omitted reads only the unscoped selection.
     * @returns the selected root; throws when it is missing or unloaded.
     */
    private selectBaseRoot;
    /**
     * The registry that answers a scope's lookups: the nearest host
     * registry, which reads the scope's root, else the root itself.
     * @param scope - Agent or preset scope; omitted reads only the unscoped selections.
     * @throws ToolRegistryUnavailableError when the scope's root is missing or unloaded.
     */
    private selectRoot;
    /**
     * Select the execution host registry for the calling scope and the scopes
     * below it without their own. `ctx.tools` includes the root each viewing
     * scope selects in it, resolved at every query, so it stays above any root
     * the scope selects, including one that loads later or reloads; lookups,
     * declarations, and calls then go through it. It offers the root's entries
     * on execution hosts, such as copies with `resolveHost` whose
     * `origin` names the root's definition, and must not read `ctx.tools`.
     * Selecting or removing it emits `tools/change`.
     * @param registry - the execution host registry; its `include()` receives, once, a view of the root each scope selects.
     * @returns the effect disposer that removes the registry and its inclusion.
     * @throws Error when the calling scope already has a host registry.
     * @throws ToolCompositionError when the registry reads `ctx.tools` or offers conflicting entries for the calling scope's root.
     */
    setHosts(registry: ToolRegistry): () => void;
    /**
     * Execute a complete batch of calls to the entries of the root the Agent
     * selects, or the unscoped context's root for a standalone call. Each call runs the entry the root
     * resolves for the Agent; with a model step, only the exact entry the step
     * declared, and any other call fails as `UNKNOWN_TOOL`. A call naming a
     * tool the Agent can reach only from the root's entries, such as a program
     * binding, fails as `UNKNOWN_TOOL` before `tools/pre-execute`, approval,
     * guards, and execution wrappers, and its message names the entries the
     * Agent can call directly. An accepted batch settles through the root it
     * started with even if that root unloads. With log, root call/result events are committed to
     * the Agent's Session; without log, they are omitted. One outcome is
     * returned per input call in input order, including skipped calls on abort,
     * and the batch never settles while started work is still running.
     * Internal failures reject with ToolBatchExecutionError after draining,
     * preserving committed outcomes and context; callers must stop dependent
     * work and repair missing log results.
     * @param input - original calls, cancellation, optional concurrency override, Agent, model step, and logging step.
     * @returns settled results, deferred context, and whether a success concludes the turn.
     * @throws ToolRegistryUnavailableError when the Agent's selected root is missing or unloaded.
     */
    execute(input: ToolBatchInput): Promise<ToolBatchResult>;
    /**
     * Register a monotonic denial in the calling scope.
     * @param guard - evaluated after extensible pre-execute policy by the shared pipeline.
     * @returns the effect disposer that removes this guard.
     */
    guard(guard: ToolGuard): () => void;
    /**
     * Check global and inherited guards after pre-execute policy and approval resolve.
     * @param exec - invocation whose guards are checked before dispatch.
     * @returns the first denial with its optional structured identity, or undefined when no guard denies.
     */
    checkGuards(exec: ToolExecution): ToolGuardDenial | undefined;
}
export default ToolsService;
export * from './contracts.ts';
export * from './registry.ts';
export * from './schema.ts';
export * from './json-schema.ts';
export * from './presentation.ts';
export type { ToolStep } from './step.ts';
export type { AgentToolRegistry } from './agent-tools.ts';
export type { NativeToolRegistry } from './native-registry.ts';
export { ToolsService as ToolRuntime };
//# sourceMappingURL=index.d.ts.map