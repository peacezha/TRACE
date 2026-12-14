import type { Context } from '@deepseek-ai/cordis';
import type { ProfileContext } from '@deepseek-ai/dsh-app-boot';
import type { PluginInventorySnapshot } from '@deepseek-ai/dsh-host-plugin-inventory/types';
import type { PluginLocalizedMeta } from '@deepseek-ai/dsh-package-manifest';
import { type UserMessage } from '@deepseek-ai/dsh-llm';
import { type PluginReferenceInput } from './grammar.ts';
import type { BundleInfo } from './types.ts';
/** Context injected for one plugin reference. */
export interface PluginReferenceSource {
    readonly kind: 'plugin-reference';
    readonly form: 'recall';
    readonly version: 1;
    readonly packages: readonly {
        readonly packageName: string;
        readonly label: string;
    }[];
}
declare module '@deepseek-ai/dsh-llm' {
    interface MessageSourceMap {
        'plugin-reference': PluginReferenceSource;
    }
}
/**
 * What the resolver reads at each cited step; every read reflects the profile at that moment.
 * A rejected read never fails the step: a failed bundle list becomes a per-reference `error`,
 * and a failed inventory read omits live row state.
 */
export interface PluginReferenceReader {
    /** The manager's records for the named bundles, as the `@` menu lists them; names the profile does not list are omitted. */
    readonly listBundles: (names: readonly string[]) => Promise<readonly BundleInfo[]>;
    /** Live Loader entries, joined to bundle rows by entry id. */
    readonly readInventory: () => Promise<PluginInventorySnapshot>;
    /** Installed package directory of a bundle; throws when it cannot be resolved. */
    readonly bundleDir: (name: string) => string;
    /** The managed profile's directory and patch file. */
    readonly profile: Pick<ProfileContext, 'dir' | 'patchPath'>;
}
/** One cited bundle's model-visible description. */
export interface PluginReferenceInfo {
    readonly packageName: string;
    readonly label: string;
    readonly title?: PluginLocalizedMeta['title'];
    readonly version?: string;
    readonly availability?: BundleInfo['availability'];
    readonly installed?: boolean;
    readonly selected?: boolean;
    /** Real path of the package files; a linked dependency resolves to its checkout. */
    readonly packageDir?: string;
    readonly manifestPath?: string;
    readonly readmePath?: string;
    readonly insideWorkspace?: true;
    readonly rowCount: number;
    readonly rows: readonly {
        readonly rowId: string;
        readonly moduleName: string;
        /** Live state, present only for a row the Loader currently carries. */
        readonly enabled?: boolean;
        readonly fiberPhase?: string | null;
    }[];
    readonly rowsTruncated?: true;
    readonly error?: string;
}
/**
 * Describe the cited bundles for one pre-step.
 * @param references - deduplicated references in citation order.
 * @param bundles - the manager's bundle list read at this step, or undefined when that read failed.
 * @param inventory - Loader entries read at this step.
 * @param reader - bundle location and profile paths.
 * @param cwd - requesting agent's working directory.
 * @returns the untrusted JSON prompt.
 */
export declare function renderPluginReferenceContext(references: readonly PluginReferenceInput[], bundles: readonly BundleInfo[] | undefined, inventory: PluginInventorySnapshot, reader: Pick<PluginReferenceReader, 'bundleDir' | 'profile'>, cwd: string | undefined): string;
/**
 * Append one untrusted plugin-context message after messages that cite plugins; cited messages keep their canonical
 * mentions, so the logged text still names each package.
 * @param cwd - requesting agent's working directory.
 * @param messages - direct messages claimed by the step.
 * @param signal - turn cancellation.
 * @param reader - bundle, inventory, and profile reads.
 * @returns the messages, followed by the context when one cites a plugin.
 */
export declare function expandPluginReferenceMessages(cwd: string | undefined, messages: readonly UserMessage[], signal: AbortSignal, reader: PluginReferenceReader): Promise<UserMessage[]>;
/**
 * Register the pre-step listener that expands plugin references.
 * @param ctx - the plugin manager's context, which owns the listener.
 * @param reader - bundle, inventory, and profile reads.
 * @returns the listener disposer.
 */
export declare function installPluginReference(ctx: Context, reader: PluginReferenceReader): () => void;
//# sourceMappingURL=plugin-reference.d.ts.map