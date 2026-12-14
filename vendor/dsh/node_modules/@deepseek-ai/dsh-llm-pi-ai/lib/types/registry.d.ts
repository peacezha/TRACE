/**
 * The provider routes that plugin rows add to one pi-ai adapter, beside the routes of the adapter row's own
 * `providers` dict.
 *
 * Several rows may name one route, and the dict may name it too, which is how a later composition layer
 * replaces a provider that an earlier layer configures. The declaration that comes last in the composed entry
 * list is in effect, and the dict takes the position of the adapter's row; the other declarations stay
 * registered and take over when that one is withdrawn.
 *
 * @module dsh-llm-pi-ai/registry
 */
import { Service } from '@deepseek-ai/cordis';
import type { Context } from '@deepseek-ai/cordis';
import type { PiAiProviderProfile, ResolvedPiAiProviderProfile } from './config.ts';
declare module '@deepseek-ai/cordis' {
    interface Context {
        /** Provider routes of the pi-ai adapter that plugin rows add; each provider row registers its route here. */
        piAiProviders: PiAiProviders;
    }
}
/** One registered provider route. Calling it withdraws the registration. */
export interface PiAiProviderRegistration {
    (): void;
    /**
     * Replace the profile of this registration, keeping its route and its place among the declarations of the
     * same route. A profile that cannot be applied throws and leaves the previous profile registered.
     * @param profile - the complete next profile.
     */
    replace(profile: PiAiProviderProfile): void;
}
/** Service through which provider rows add their routes to the pi-ai adapter. */
export interface PiAiProviders {
    /**
     * Register one provider route for the calling plugin; the registration is withdrawn with that plugin.
     * @param provider - route key.
     * @param profile - the route's profile. Catalog defects are kept as diagnostics on the route; any other
     * invalid field throws.
     * @returns the registration handle.
     */
    register(provider: string, profile: PiAiProviderProfile): PiAiProviderRegistration;
}
/** One route as the row in effect for it configures it. */
export interface PiAiRowRoute {
    /** The row's resolved profile. */
    profile: ResolvedPiAiProviderProfile;
    /** Entry id of the row, which is the settings namespace of its form. Absent for a plugin mounted outside a Loader entry. */
    row?: string;
}
/** The routes of the registered rows, on either side of the adapter's own row in the composed entry list. */
export interface PiAiRowRoutes {
    /** Routes of the rows that precede the adapter's row; an entry of its dict for the same route replaces them. */
    before: ReadonlyMap<string, PiAiRowRoute>;
    /** Routes of the other rows, which replace an entry of the adapter row's dict for the same route. */
    after: ReadonlyMap<string, PiAiRowRoute>;
}
/**
 * Lay an adapter row's own dict between the rows that precede that row and the rows that follow it.
 * @param own - resolved profiles of the adapter row's dict.
 * @param rows - routes of the registered rows.
 * @returns the profile in effect for each route, and the entry id of the row that serves a route; a route that
 * the dict serves, or a plugin mounted outside a Loader entry, has no row.
 */
export declare function routesInEffect(own: ReadonlyMap<string, ResolvedPiAiProviderProfile>, rows: PiAiRowRoutes): {
    profiles: ReadonlyMap<string, ResolvedPiAiProviderProfile>;
    rows: ReadonlyMap<string, string>;
};
/** Keeps every provider registration and publishes, per route, the row in effect on each side of its owner's row. */
export declare class PiAiProviderRegistry extends Service implements PiAiProviders {
    private readonly owner;
    private readonly publish;
    private readonly registrations;
    private sequence;
    private published;
    /**
     * @param owner - the adapter plugin's context, which owns the service.
     * @param publish - applies the routes of the rows in effect to the adapter's routes and directory; called
     * only when they changed. A throw rejects the change that produced them and must leave the previously
     * published routes applied.
     */
    constructor(owner: Context, publish: (routes: PiAiRowRoutes) => void);
    register(provider: string, profile: PiAiProviderProfile): PiAiProviderRegistration;
    /**
     * Publish the routes of the rows in effect when a change to the registrations, or to the places of their rows,
     * changed them; the caller undoes a registration change whose publication throws.
     */
    private commit;
}
//# sourceMappingURL=registry.d.ts.map