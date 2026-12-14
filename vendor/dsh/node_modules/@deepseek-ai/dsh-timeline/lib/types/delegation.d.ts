import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { ScopeKey, Scoped } from '@deepseek-ai/dsh-scope';
import type { TimelineStorage } from './storage.ts';
/**
 * Session ancestry alone also describes user forks; only origin identifies delegated work.
 * @param agent - the agent whose session or role is being checked.
 * @returns whether the agent is a delegated worker.
 */
export declare function isWorker(agent: Agent | undefined): boolean;
/** The Timeline installation that owns an agent's planning tools. */
export type OwnsAgent = (agent: Agent) => boolean;
/** One Timeline installation and the scope it registered its tools in; undefined is the unscoped context. */
export interface TimelineInstallation {
    readonly scope: ScopeKey | undefined;
}
declare module '@deepseek-ai/cordis' {
    interface Events {
        /**
         * Collect the Timeline installations that can manage one Agent; the
         * nearest one in the Agent's scope chain owns its planning tools. Each
         * installation answers with its own record.
         * Scope-filtered dispatch (`@deepseek-ai/dsh-scope`): an installation in a preset or Agent scope answers only for Agents in that scope.
         * @param installations - receives each answering installation's record.
         * @mode emit
         */
        'timeline/installation'(this: Scoped<Agent>, installations: TimelineInstallation[]): void;
    }
}
/**
 * The nearest installation in an Agent's scope chain owns the Agent, so an
 * enclosing installation cannot also manage an Agent under a scoped one. The
 * same Agents see the owner's planning tools under a native root and bind them
 * under a PTC root.
 * @param ctx - context that registered the planning tools.
 * @returns a predicate that checks whether this installation owns an agent.
 */
export declare function planningOwner(ctx: Context): OwnsAgent;
/**
 * Read loaded ancestry only. IDs are assignment references, never cross-session capabilities.
 * @param ctx - owning plugin context.
 * @param agent - the agent whose session or role is being checked.
 * @param storage - Timeline's session data service.
 * @returns guidance for the delegated worker, or empty text.
 */
export declare function delegationContext(ctx: Context, agent: Agent, storage: TimelineStorage): string;
/**
 * Workers report to their parent; only managers can use Timeline's session-local tools.
 * @param ctx - owning plugin context.
 * @param owns - whether this installation owns the agent's planning tools.
 */
export declare function installDelegation(ctx: Context, owns: OwnsAgent): void;
//# sourceMappingURL=delegation.d.ts.map