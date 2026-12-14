import { Context, Service } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import { type ScopeKey } from '@deepseek-ai/dsh-scope';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { Session } from '@deepseek-ai/dsh-session';
import type { AgentPresetDocument, AgentPresetRoster } from './types.ts';
import { type PresetDefinition } from './definition.ts';
import type { AgentPreset, Config } from './preset.ts';
import { type AgentPresetComposition, type AgentPresetInspection } from './composition-inventory.ts';
export { agentPresetProjectionDefinition } from './session.ts';
export { entryListProblem, type PresetDefinition } from './definition.ts';
export { auditRows, leakedServices, type PresetMount, type RowAudit } from './mount.ts';
export type { AgentPresetInspection } from './composition-inventory.ts';
export type { AgentPreset, Config } from './preset.ts';
declare module '@deepseek-ai/cordis' {
    interface Context {
        agentPresets: AgentPresetRegistry;
    }
}
/** Registry of YAML-declared presets and the revisions live Agents retain. */
export declare class AgentPresetRegistry extends TypertRemoteService {
    config: Config;
    static inject: string[];
    static Config: z<Schemastery.ObjectS<NoInfer<{
        default: z<string, string, "plain">;
        selectedDefault: z<string, string, "volatile">;
    }>>, Schemastery.ObjectT<NoInfer<{
        default: z<string, string, "plain">;
        selectedDefault: z<string, string, "volatile">;
    }>>, "plain">;
    private agentPresetProjectionHandle;
    private selectableProjectionHandle;
    private readonly owner;
    private readonly definitions;
    private readonly generations;
    private readonly bindings;
    private readonly switches;
    constructor(ctx: Context, config: Config);
    protected [Service.init](): Promise<void>;
    /**
     * Record the preset an Agent is composed under when its Session's log names none, so
     * the turn about to start runs under a logged composition. The agent event dispatch
     * contains a failed append; the driver's own `turn/start` append then reports the Session.
     * @param agent - Agent entering `running`.
     */
    private recordComposition;
    /** Default preset for a subsequently created session; undefined when the deployment configures none. */
    get defaultId(): string | undefined;
    /** The requested preset, or the default for a caller that names none. */
    private requested;
    /**
     * Read the preset recorded for a Session, including selections no longer in the roster.
     * @param session - Session whose committed preset selection is read.
     * @returns the recorded preset, or null when none was selected.
     */
    presetForSession(session: Session): string | null;
    /** Register and eagerly load a definition; activation failure remains visible in the roster.
     * @param definition Parsed configuration supplied by the declaring plugin.
     * @returns Definition disposer after activation or its diagnostic settles; the declaring plugin owns it.
     */
    register(definition: PresetDefinition): Promise<() => Promise<void>>;
    private activate;
    /**
     * Current activation diagnostic of a definition.
     *
     * A mount failure is final. A mounted tree is re-audited on every read: a
     * row waiting for a Host service activates by itself once that provider
     * finishes, so the audit waits for the Host Loader tree to settle before
     * reporting the row as unusable. Callers therefore must not run inside a
     * Host row's own activation, which the settlement would wait on.
     * @param record - the definition to audit.
     * @returns one line per unusable row, or undefined when the definition is usable.
     */
    private diagnostic;
    private collect;
    private generationFor;
    /** Inspect retained revisions, or the exact revision an Agent joined.
     * @param ctx - optional Agent context; omission includes all retained revisions.
     * @returns detached module references and isolation diagnostics; no match returns an empty list.
     */
    inspectCompositions(ctx?: Context): AgentPresetInspection[];
    /** Read every declared preset, including activation failures.
     * @returns Display metadata and loading diagnostics.
     */
    list(): Promise<AgentPreset[]>;
    /** Read the selection roster.
     * @returns Current presets, each marked when it is the default.
     */
    remoteExportList(): Promise<AgentPresetRoster>;
    /** Resolve an identity without starting an Agent.
     * @param id Explicit preset or the current default.
     * @returns Current metadata, including failure when activation failed.
     * @throws RemoteError `agent-preset/no-default` when `id` is omitted and no default is configured.
     */
    resolve(id?: string): Promise<AgentPreset>;
    /** Read one declaration's child plugin list as YAML, for viewing only.
     * @param agentPreset Preset identity.
     * @returns The declared composition beside its published metadata.
     */
    readDocument(agentPreset: string): Promise<AgentPresetDocument>;
    private retain;
    private bind;
    private join;
    /** Bind an unpublished Agent to the current preset revision.
     * @param ctx Agent context from its setup callback.
     * @param id Requested preset, or the default.
     * @returns Bound preset identity.
     */
    mount(ctx: Context, id?: string): Promise<AgentPreset>;
    /** Join a child to the exact revision retained by its parent.
     * @param ctx Child Agent context.
     * @param parent Parent Agent context.
     * @returns Inherited preset id, or undefined in a preset-free composition.
     */
    composeFrom(ctx: Context, parent: Context): string | undefined;
    /** Read the preset a live Agent uses.
     * @param ctx Agent context.
     * @returns Its preset id, if bound.
     */
    composedPreset(ctx: Context): string | undefined;
    /** Read the preset a Session's live Agent is composed under, which its log may not record yet.
     * @param agent Target Agent.
     * @returns Its preset id, or null when no preset composes it.
     */
    remoteComposedPreset(agent: Agent): Promise<string | null>;
    /** Read a service supplied inside an Agent's isolated preset group.
     * @param agent Agent whose composition is queried.
     * @param name Cordis service name.
     * @returns The service, or undefined.
     */
    serviceFor<K extends string & keyof Context>(agent: {
        ctx: Context;
    }, name: K): Context[K] | undefined;
    /** Rebind an Agent whose preset can still change; the caller owns that check.
     * @param ctx Agent context.
     * @param id Requested preset.
     * @returns The bound identity.
     */
    recompose(ctx: Context, id: string): Promise<AgentPreset>;
    /** Select a preset while no turn is running and none has started under the
     * Session's recorded preset. A Session that records no preset stays
     * selectable whatever turns its log holds. A Session whose log records the
     * preset and whose Agent runs its current revision keeps its composition;
     * nothing is logged or announced.
     * @param agent Target Agent.
     * @param agentPreset Requested identity.
     * @returns Committed preset identity.
     * @throws RemoteError `agent-preset/locked` once the Session's preset is fixed.
     */
    select(agent: Agent, agentPreset: string): Promise<string>;
    /** Read current registrations for cold transcript presentation.
     * @param id Preset identity or the default.
     * @returns A revision lease; dispose it after the scoped read completes.
     */
    acquireScope(id?: string): Promise<{
        key: ScopeKey;
    } & AsyncDisposable>;
    /** Read plugin rows without creating an Agent.
     * @returns Current declaration metadata and activation states.
     */
    compositionInventory(): Promise<AgentPresetComposition[]>;
}
export default AgentPresetRegistry;
//# sourceMappingURL=index.d.ts.map