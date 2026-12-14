/**
 * MCP server manager (`ctx.mcpManager`): one fleet of `dsh-mcp-client`
 * instances built from two sources. Volatile `Config.servers` holds configured
 * entries, which Settings exposes under the owning Loader entry id with profile
 * inheritance and revision checks; plugins contribute registered entries for
 * their own lifetime through `register()`, among them a
 * `@deepseek-ai/dsh-mcp-manager/server` row, which registers the server its
 * config declares. Every change to either source
 * reconciles the live instance set: new entries mount, removed or disabled
 * entries unmount, and a changed entry is rebuilt. Connection handling stays
 * entirely in mcp-client, which the manager reaches only through the
 * `McpClientHost` it creates: the host validates entries' client fields and
 * mounts, probes, and authorizes servers. The manager owns entry validation of
 * its own fields, instance lifecycle, the aggregated status registry, and the
 * `restart`, `probe`, and `watch` operations a management surface calls through Remote.
 *
 * Service package (default-exports the service class). All child instances
 * mount under the manager's fiber, so disposing the manager unwinds every
 * instance and its registered tools.
 *
 * @module @deepseek-ai/dsh-mcp-manager
 */
import { Context, Service } from '@deepseek-ai/cordis';
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import type { Volatile } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import type { McpProbeOptions, McpProbeResult } from '@deepseek-ai/dsh-mcp-client';
import type { McpOAuthAttemptId, McpOAuthAttemptView } from '@deepseek-ai/dsh-mcp-client';
import type { McpManagedServerEntry, McpServerRegistration } from './entry.ts';
import type { McpManagedServerView } from './types.ts';
export type { McpManagedServerEntry, McpServerRegistration } from './entry.ts';
export type { McpManagedServerStatus, McpManagedServerView } from './types.ts';
/** Manager configuration with live server entries. */
export interface Config {
    /** Managed servers keyed by `serverName`. */
    servers: Volatile<Record<string, McpManagedServerEntry>>;
}
interface ConfigInput {
    servers?: Record<string, McpServerRegistration & Partial<Pick<McpManagedServerEntry, 'enabled'>>>;
}
declare module '@deepseek-ai/cordis' {
    interface Context {
        /** The MCP server manager. */
        mcpManager: McpServerManager;
    }
}
/**
 * The manager service. Reconciliation and `restart` serialize instance
 * replacement. Probes run independently and are cancelled before replacement
 * or disposal waits for their cleanup.
 */
export default class McpServerManager extends TypertRemoteService {
    config: Config;
    /** Schema for {@link Config}; Settings exposes its volatile fields. */
    static Config: z<ConfigInput, Config>;
    static inject: string[];
    private readonly ownerContext;
    /** Validates, mounts, probes, and authorizes the servers below the manager's fiber. */
    private readonly host;
    private readonly instances;
    private readonly statuses;
    /** Plugin-contributed entries, each owned by its registering plugin's effect. */
    private readonly registrations;
    /** Wake callbacks of active `watch` streams. */
    private readonly watchers;
    /** Aborted at service dispose so `watch` streams end. */
    private readonly lifetime;
    /** Settled operation tail serializing every lifecycle operation. */
    private tail;
    /** Set at service dispose: refuse new operations while queued ones drain. */
    private stopped;
    /**
     * Validate the resolved server configuration.
     * @param ctx - the manager's plugin context; children mount under its fiber.
     * @param config - resolved manager configuration with live references.
     */
    constructor(ctx: Context, config: Config);
    /**
     * Validate Config updates and reconcile the initial server set. Teardown
     * cancels probes and unmounts every instance, retaining cleanup failures in
     * the readable status registry.
     */
    [Service.init](): Generator<() => Promise<void> | void, void, void>;
    /**
     * Read configured and registered servers and retained runtime records without mounting or probing.
     * @returns configured entries in document order, then registered entries, then retained records for removed entries.
     */
    list(): McpManagedServerView[];
    /**
     * Contribute one server for the calling plugin's lifetime. A registered
     * entry is enabled while registered; its removal awaits the instance's
     * unmount, so plugin disposal withdraws the server's tools before settling.
     * @param name - server key and tool namespace, unique across configured and registered servers.
     * @param entry - transport, endpoint, and budgets, validated like a configured entry.
     * @returns an idempotent disposer that removes the registration.
     * @throws when the name is taken, the entry is invalid, or the manager is disposed.
     */
    register(name: string, entry: McpServerRegistration): () => void;
    /**
     * Stream server views for a management surface: the current list on
     * subscription, then the complete list again after each status or entry change.
     * @param signal - subscription lifetime; aborting ends only this stream.
     * @returns coalesced server lists until the subscriber or the manager stops.
     */
    watch(signal: AbortSignal): AsyncIterable<McpManagedServerView[]>;
    /**
     * Wait until no listed server is in the first attempt of a connection: `list()` reports none as `connecting` with
     * `attempt: 0`. Every later state counts, including failures, reconnect attempts, and waiting for credentials or
     * authorization. Servers that join while the wait runs are included. Host callers only; this is not a Remote method.
     * @param signal - ends the wait before every server leaves its first attempt.
     * @returns the names still in their first attempt when the signal or manager disposal ended the wait; empty once settled.
     */
    whenSettled(signal: AbortSignal): Promise<string[]>;
    /**
     * Rebuild one server from its current entry: dispose the live instance (if
     * any) and mount a fresh one with a fresh reconnect budget. Incomplete
     * cleanup blocks replacement until the Host restarts.
     * @param name - the configured or registered server key.
     * @throws when the manager is disposed, no such entry exists, or cleanup is incomplete.
     */
    restart(name: string): Promise<void>;
    /**
     * Probe one server for a management surface; see {@link McpServerManager.probe}.
     * @param name - the configured or registered server key.
     * @param signal - caller cancellation.
     * @returns the stage-classified probe outcome and independent cleanup result.
     */
    probeFromClient(name: string, signal: AbortSignal): Promise<McpProbeResult>;
    /**
     * Probe one configured server without touching its live instance: resolve
     * the entry's templates, connect, list tools, close. A disabled entry can be
     * probed — that is how a management surface tests it before enabling.
     * Configuration changes and manager disposal cancel the probe.
     * @param name - the configured or registered server key.
     * @param options - probe budget, listing caps, and abort signal.
     * @returns the stage-classified probe outcome and independent cleanup result.
     * @throws when the manager is disposed, the entry is absent or changing, cleanup is
     * incomplete, options are invalid, or a required credentials provider is missing.
     */
    probe(name: string, options?: McpProbeOptions): Promise<McpProbeResult>;
    /**
     * Start explicit OAuth authorization, retaining the active grant until a successful commit.
     * @param name - configured or registered OAuth entry, including disabled entries.
     * @returns current attempt progress; absent services, changing entries, or failed cleanup reject.
     */
    startAuthorization(name: string): Promise<McpOAuthAttemptView>;
    /**
     * Cancel the selected attempt and drain its work; an admitted credential commit completes.
     * @param name - managed entry.
     * @param id - selected attempt; stale or absent attempts are ignored.
     */
    cancelAuthorization(name: string, id: McpOAuthAttemptId): Promise<void>;
    /**
     * Drain authorization, probes, and connections before deleting the local grant; retain client registration.
     * A configuration change before deletion preserves the grant and rejects.
     * @param name - configured or registered OAuth entry; cleanup failure preserves the grant and blocks replacement.
     */
    signOut(name: string): Promise<void>;
    private authorizationFor;
    private recordFor;
    private retire;
    private stop;
    /** Configured entries in document order, followed by registered entries. */
    private entries;
    /** Retire records whose entry changed or disappeared, then queue reconciliation. */
    private entriesChanged;
    /** Wake every `watch` stream. */
    private changed;
    /** Queue one lifecycle operation on the serialized tail and contain its failure. */
    private schedule;
    /** Serialize one operation behind every queued predecessor. */
    private enqueue;
    /** Reconcile the live instance set against the current entries. */
    private reconcileOnce;
    private remount;
    private mount;
    private unmount;
    private closeRecord;
    /** Retain the first cleanup diagnostic and every unconfirmed transport closure. */
    private retainCleanupFailure;
    /**
     * Publish changed statuses for configured or registered entries and retained runtime records.
     * Removed entries with incomplete cleanup remain observable; disposed managers
     * retain the final status without emitting events.
     */
    private setStatus;
    private currentStatus;
    /** Wake `watch` streams and emit `mcp-manager/status` while the manager is live. */
    private notifyStatus;
    /**
     * Reject entries the manager could not act on: an OAuth credential key that is
     * malformed or that another entry already owns, OAuth on stdio, a missing or
     * cross-transport field, and whatever the MCP client host refuses in the
     * entry's client configuration, such as an invalid entry key, a malformed
     * template token, or an invalid reconnect policy. Runs at composition load, at
     * every settings write, and at registration, so a broken entry is refused where
     * it is written instead of silently disabling its server.
     * @param entries - resolved entries keyed by server name.
     */
    private validateEntries;
    /**
     * Resolve an entry's client configuration through the MCP client host while
     * retaining template strings for runtime expansion. Non-strict startup exposes
     * connection failures through status; the manager schema supplies its startup budget.
     */
    private clientConfig;
}
//# sourceMappingURL=index.d.ts.map