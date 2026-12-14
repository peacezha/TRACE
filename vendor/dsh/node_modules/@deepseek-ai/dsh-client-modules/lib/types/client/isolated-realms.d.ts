/** Script execution in the Main Realm or a package's resident iframe. */
import type { ScriptRealm, ScriptRealmRegistry, ScriptRealmRegistryHost } from '@deepseek-ai/dsh-client-script-realm/client';
import type { BootModuleRow } from './manifest.ts';
/** Ordinary Loader rows whose activation supplies the iframe provider at cold boot. */
export declare const ISOLATED_REALM_PROVIDER_ROWS: readonly string[];
/** Script placement lasts until the package and its dependents no longer need its code. */
export declare class PackageRealms implements ScriptRealmRegistryHost {
    private readonly main;
    private readonly bindings;
    private readonly places;
    private readonly disposals;
    private registry;
    private closed;
    /**
     * @param main - Page carrier for ordinary bundles.
     * @param bindings - Globals exposed before the first iframe script.
     */
    constructor(main: Pick<ScriptRealm, 'execute'>, bindings: Readonly<Record<string, unknown>>);
    installRealmRegistry: (registry: ScriptRealmRegistry) => (() => void);
    /**
     * Keep a factory that arrived in another package's Main batch in the Main Realm.
     * @param id - Owning package.
     */
    registered(id: string): void;
    /**
     * Execute the entry, a chunk, or rebuilt code in the same package environment.
     * @param row - Descriptor of the package whose script is loading.
     * @param url - Revisioned script URL.
     * @returns After execution; an unavailable iframe provider never falls back to Main.
     */
    execute(row: Pick<BootModuleRow, 'id' | 'isolation'>, url: string): Promise<void>;
    private open;
    private create;
    /**
     * Release a package's placement and close its iframe, if any.
     * @param id - Package evicted by the module table.
     */
    evict(id: string): void;
    /**
     * Stop accepting scripts and release every package.
     * @returns After all iframe disposals settle; failures reject together.
     */
    dispose(): Promise<void>;
}
//# sourceMappingURL=isolated-realms.d.ts.map