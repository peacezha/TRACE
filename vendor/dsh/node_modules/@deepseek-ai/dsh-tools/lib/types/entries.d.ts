import type { ScopeKey } from '@deepseek-ai/dsh-scope';
import type { ToolDefinition } from './contracts.ts';
import type { ToolRegistry } from './registry.ts';
/** The read methods of a registry that another registry includes. */
export type ToolSource = Pick<ToolRegistry, 'get' | 'getAll'>;
/** Several different definitions that one place offers under one name. */
declare class AmbiguousCandidate {
    readonly definitions: readonly ToolDefinition[];
    /** @param definitions - the conflicting definitions in the order the place offers them. */
    constructor(definitions: readonly ToolDefinition[]);
}
/** One place's resolution of a name: a definition, or several conflicting ones. */
export type ToolCandidate = ToolDefinition | AmbiguousCandidate;
/**
 * Add one definition to a place's candidate for its name; the same definition
 * reached twice stays one candidate, and different definitions conflict.
 * @param existing - the candidate collected so far, if any.
 * @param definition - a definition the place offers under the same name.
 * @returns the merged candidate.
 */
export declare function mergeToolCandidate(existing: ToolCandidate | undefined, definition: ToolDefinition): ToolCandidate;
/**
 * Validate one definition before a registry retains it.
 * @param definition - definition supplied to `register()`.
 * @throws TypeError when the output declaration or timeout is invalid.
 * @throws Error when the definition uses the reserved `run_code` name.
 */
export declare function assertToolDefinition(definition: ToolDefinition): void;
/**
 * Collect one place's candidates: its own registrations, then the entries of
 * each included registry for the viewing scope. The same definition reached
 * twice stays one candidate; different definitions under one name conflict.
 * @param own - definitions this place offers itself; a repeated name merges like an included one.
 * @param sources - registries included in this place.
 * @param scope - viewing scope passed to every included registry.
 * @returns candidates by name in first-seen order.
 */
export declare function collectToolCandidates(own: Iterable<ToolDefinition>, sources: Iterable<ToolSource>, scope: ScopeKey | undefined): Map<string, ToolCandidate>;
/**
 * Find one name among a place's registration and its included registries.
 * @param own - the place's own registration with the name, if any.
 * @param sources - registries included in the place.
 * @param name - tool name to find.
 * @param scope - viewing scope passed to every included registry.
 * @returns the definition, the conflicting definitions when several differ, or undefined.
 */
export declare function findToolCandidate(own: ToolDefinition | undefined, sources: Iterable<ToolSource>, name: string, scope: ScopeKey | undefined): ToolCandidate | undefined;
/**
 * Resolve one deciding candidate.
 * @param name - tool name being resolved.
 * @param candidate - the deciding place's candidate, if any.
 * @returns the definition, or undefined when no place offers the name.
 * @throws ToolCompositionError when the deciding place offers several definitions.
 */
export declare function resolveToolCandidate(name: string, candidate: ToolCandidate | undefined): ToolDefinition | undefined;
/**
 * Resolve every visible candidate.
 * @param candidates - deciding candidates by name.
 * @returns definitions in candidate order.
 * @throws ToolCompositionError when any visible name is ambiguous.
 */
export declare function resolveToolCandidates(candidates: ReadonlyMap<string, ToolCandidate>): ToolDefinition[];
/**
 * List every definition of the candidates, keeping each conflict's definitions
 * so a registry that includes this list decides the name in its own place.
 * @param candidates - candidates by name.
 * @returns definitions in candidate order.
 */
export declare function listToolCandidates(candidates: ReadonlyMap<string, ToolCandidate>): ToolDefinition[];
/**
 * Resolve a registry listing to one definition per name.
 * @param definitions - a registry's `getAll()` result.
 * @returns definitions in first-seen order.
 * @throws ToolCompositionError when the listing offers several definitions under one name.
 */
export declare function resolveToolList(definitions: readonly ToolDefinition[]): ToolDefinition[];
/**
 * Registrations and inclusions of a registry that has no scopes. Queries pass
 * the viewing scope to included registries, so a scoped source such as
 * `ctx.tools` still resolves per Agent.
 */
export declare class ToolEntries {
    private readonly owner;
    private readonly own;
    private readonly sources;
    private resolving;
    /** @param owner - registry label used in duplicate and cycle diagnostics. */
    constructor(owner: string);
    /**
     * Add one definition.
     * @param tool - validated definition with a name unique among this registry's registrations.
     * @returns the idempotent disposer for this registration.
     * @throws Error when the name is already registered here or reserved.
     * @throws ToolCompositionError when an inclusion already offers another definition with the name.
     */
    register(tool: ToolDefinition): () => void;
    /**
     * Include another registry's entries.
     * @param registry - live source.
     * @returns the idempotent disposer for this inclusion.
     * @throws ToolCompositionError when this registry then offers two definitions under one of the source's names or
     * the source cycles.
     */
    include(registry: Pick<ToolRegistry, 'get' | 'getAll'>): () => void;
    /** Resolve the names one contribution offers in the unscoped view, undoing it before rethrowing. */
    private composed;
    /**
     * Resolve one name.
     * @param name - tool name.
     * @param scope - viewing scope passed to included registries.
     * @returns the definition, or undefined.
     * @throws ToolCompositionError on conflicting candidates or an inclusion cycle.
     */
    get(name: string, scope?: ScopeKey): ToolDefinition | undefined;
    /**
     * List every definition. A name with several definitions lists each of them;
     * `get()` and {@link resolveAll} report the conflict.
     * @param scope - viewing scope passed to included registries.
     * @returns definitions in registration order, then inclusion order.
     * @throws ToolCompositionError on an inclusion cycle.
     */
    getAll(scope?: ScopeKey): readonly ToolDefinition[];
    /**
     * List one definition per name.
     * @param scope - viewing scope passed to included registries.
     * @returns definitions in registration order, then inclusion order.
     * @throws ToolCompositionError on conflicting candidates or an inclusion cycle.
     */
    resolveAll(scope?: ScopeKey): readonly ToolDefinition[];
    private candidates;
    private resolve;
}
export {};
//# sourceMappingURL=entries.d.ts.map