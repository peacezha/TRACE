import { ClientEntries } from './entries.ts';
import { PackageRealms } from './isolated-realms.ts';
import { MainScriptRealm } from './main-realm.ts';
import type { BootManifest, ClientModuleLoader, ClientModuleRecord, ClientModuleSystemOptions } from './manifest.ts';
/**
 * The client module system: state tables plus the arrival/materialization
 * machinery implementing {@link ClientModuleLoader} (whose members carry the
 * contract documentation). Construction indexes the boot rows, retains the
 * already-materialized bootstrap module, and switches the HTML-installed
 * loader facade from its pending queue to live registration.
 */
export declare class ClientModuleSystem implements ClientModuleLoader {
    readonly version = "client";
    manifest: BootManifest;
    readonly entries: ClientEntries;
    readonly loadCache: Map<string, ClientModuleRecord>;
    readonly mainRealm: MainScriptRealm;
    private readonly packageRealms;
    readonly installRealmRegistry: PackageRealms['installRealmRegistry'];
    /** Previous records of packages under replacement, by package id, until their old runtime is released. */
    private readonly replaced;
    private readonly moduleListeners;
    private readonly factories;
    /**
     * Functions of the `provides` field of entry registrations, by provided module id. Each `manifest` names the
     * providing package, so a provided module materializes with that package's `require` and as its record.
     */
    private readonly provided;
    private readonly bootstrapIds;
    private readonly staticIds;
    /** In-flight script transport per URL. */
    private readonly pendingArrival;
    /** Owner generation captured by in-flight chunk requests and advanced on invalidation. */
    private readonly generations;
    /** Single-resource combo URL selected by HMR after invalidating one row. */
    private readonly reloadTargets;
    /** Materialization re-entrancy guard: factory-form CJS cannot deliver partial exports, so a cycle is fatal. */
    private readonly materializing;
    private readonly graphRows;
    readonly resolveAsset: (reference: string) => string;
    /** Last import or prefetch failure per graph row, cleared by a later success or invalidation. */
    private readonly importErrors;
    /** Batch URLs whose transport or execution already failed; rows still missing from them go straight to their one-resource URL. */
    private readonly failedBundleUrls;
    /** Every URL whose script has executed once; a batch among them is never requested again. */
    private readonly executedBundleUrls;
    /**
     * Build the module system over the parsed boot rows.
     * @param options - Parsed graph, delivered manifests, bootstrap module, registration facade, and transport.
     */
    constructor(options: ClientModuleSystemOptions);
    subscribeModules(listener: () => void): () => void;
    activeRecords(): Iterable<ClientModuleRecord>;
    private publishModules;
    /** Close the script environments and wait for any script already in flight. */
    dispose(): Promise<void>;
    /**
     * Module-table id of a specifier. A specifier that is registered or provided keeps its exact text; otherwise
     * `<package>/client` names the entry of `<package>`. A provided id names one module and has no `/client` form.
     */
    private resolveModuleId;
    /**
     * Register one bundle factory and the module ids its registration provides, rejecting a script that executes
     * twice without invalidation. A rejected registration registers nothing.
     */
    private register;
    /**
     * Check the `provides` field of one registration. Providing is a restricted mechanism of the module system: a
     * consumer requires a provided id synchronously and names no supplier, so only a package of the stage-one
     * (`immediately`) tier, whose script runs before any other bundle is imported, may provide.
     * @param registration - Registration that carries the field.
     * @param ids - Provided module ids.
     * @throws {Error} when the registration is a chunk, its package is not an `immediately` row of the current boot
     * graph, or an id already names a module, a boot graph row, or an id that another package provides.
     */
    private assertMayProvide;
    /** Run one shared script transport per URL. */
    private loadShared;
    /** Dependencies and transport retries can outlast the graph row that requested them. */
    private arrivalRow;
    /**
     * Register one graph row's entry and every package-local chunk its
     * registration requires. A batch script can register the entry without this
     * row's own download, so the chunk step runs for an entry that was already
     * registered as well. An owner invalidation while the chunks download drops
     * the entry and the chunks registered so far, so the arrival restarts from
     * the entry under the new revision.
     */
    private arrive;
    /**
     * Load one graph row's entry script so its factory is registered (idempotent
     * per in-flight arrival). A batch script is one classic script that registers every
     * package in sequence, and {@link register} rejects a second registration,
     * so the two failure kinds differ: a transport failure (`error` event, nothing
     * executed) is retried once on the same URL; a script that loaded without
     * registering this row (a parse error registered nothing, or a runtime throw
     * stopped it after registering others) is never re-executed, because a replay
     * would stop again at the first duplicate registration; that holds even when
     * the row that first imports from the batch is one it did register, because
     * every executed batch URL is remembered. Either way the row then falls back
     * to its own one-resource URL, which the Host serves for every package, so one
     * failed batch costs at most three requests per missing row and never fails
     * the rows that were registered.
     */
    private arriveScript;
    /** Register each injected package and unresolved dynamic request before its consumer. */
    private arriveGraphRow;
    /** Arrive one dependency, naming the consumer it failed for so a cascade reads as a chain, not as 44 unrelated failures. */
    private arriveDependency;
    /** Materialize a registered factory or a provided module (synchronous; memoized in loadCache). */
    private materialize;
    /**
     * Build the synchronous module-table require, its asynchronous chunk operation, and its asset resolver. A
     * synchronous `./client.<name>.js` request resolves only a chunk of the same package that is already registered.
     */
    private makeRequire;
    /**
     * Load, register, and materialize one package-local dynamic chunk. The prefetch hint downloads in parallel with the
     * requested chunk, and the request waits for those downloads to end; the requested chunk's registration `deps`
     * decide what the chunk needs, and their arrival reports a failure with its dependency chain, so a failed hinted
     * download that no registration requires does not fail the request.
     */
    private importChunk;
    /**
     * Register one package-local chunk, downloading it unless a script already registered it, then the chunks its
     * registration requires. A script requested before an owner invalidation can register a factory of the dropped
     * generation; that factory is discarded, and the caller restarts the arrival under the new generation.
     * @throws {Error} naming the dependency chain when a required chunk fails to arrive, once every dependency arrival
     * it started has ended.
     */
    private arriveChunk;
    /**
     * Register package-local chunks and, transitively, every chunk their registrations require, in parallel, and fail
     * only after all of them have ended. One call requests each chunk at most once, so a shared or cyclic dependency
     * does not repeat or stall it.
     * @param ownerId - Package that owns the chunks.
     * @param fileNames - Chunk file names.
     * @param generation - Owner generation the arrival belongs to.
     */
    private arriveChunks;
    /**
     * Resolve a synchronous package-local chunk request from the registered chunks.
     * @param ownerId - Package whose factory requests the chunk.
     * @param spec - `./client.<name>.js` specifier.
     * @returns The chunk's exports, materializing it on first request.
     * @throws {Error} when the specifier names no chunk, or no script has registered the chunk yet.
     */
    private requireChunk;
    import(specifier: string): Promise<unknown>;
    prefetch(id: string): Promise<void>;
    importError(id: string): Error | undefined;
    /**
     * Run one graph-row operation, recording its failure for the boot audit and
     * clearing the record on success. Arrival and materialization both run in
     * here, so a factory that throws is recorded as well as a bundle that never
     * arrived; the Loader only sees a missing fiber either way.
     */
    private recordingImportError;
    /** Refresh descriptors and unowned factory revisions before any entry imports its dependencies. */
    private updateManifest;
    /** Retain live Loader modules and their transitive requests before evicting unreferenced graph records. */
    private prune;
    invalidate(id: string, rev?: string): void;
    /**
     * Reset one package's code. With `retain`, its materialized records stay in {@link activeRecords}
     * until `releaseReplaced`, because the runtime created from them is still running.
     */
    private drop;
}
//# sourceMappingURL=system.d.ts.map