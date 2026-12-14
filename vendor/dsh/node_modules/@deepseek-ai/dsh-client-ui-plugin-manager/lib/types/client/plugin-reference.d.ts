/** Composer `@` source and transcript rule for canonical plugin references. */
import type { Context as ClientContext } from '@deepseek-ai/cordis';
import type { BundleInfo } from '@deepseek-ai/dsh-api-remotes/client';
import type { InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client';
import type { UserTextRule } from '@deepseek-ai/dsh-client-ui-conversation/client';
import type { LocalizedText } from '@deepseek-ai/dsh-package-manifest';
import type { Translate } from './presentation.ts';
declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
    interface UserTextDataMap {
        plugin: {
            readonly packageName: string;
            readonly label: string;
        };
    }
}
/** Fold canonical mentions in sent user text into plugin chips. */
export declare const pluginReferenceRule: UserTextRule<'plugin'>;
/** Inventory and navigation capabilities the source consumes. */
export interface PluginReferenceDeps {
    readonly listBundles: () => Promise<readonly BundleInfo[]>;
    readonly resolveText: (text: LocalizedText) => string;
    readonly openBundle: (packageName: string) => boolean;
    readonly t: Translate;
}
/**
 * Build the `@` source that lists installed packages and inserts canonical mentions.
 * @param deps - inventory, locale, and navigation capabilities.
 * @returns the plugin reference source.
 */
export declare function createPluginReferenceSource(deps: PluginReferenceDeps): InputTriggerSource;
/**
 * Register the `@` source, transcript rule, and plugin chip.
 * @param ctx - client root context.
 * @param t - the plugin manager dictionary.
 */
export declare function installPluginReference(ctx: ClientContext, t: Translate): void;
//# sourceMappingURL=plugin-reference.d.ts.map