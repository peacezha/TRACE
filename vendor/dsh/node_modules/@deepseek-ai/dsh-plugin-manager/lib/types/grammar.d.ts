/**
 * Browser-safe `@[label](dsh-plugin:<package>)` mention grammar shared by the Host resolver and the Web client.
 *
 * @module @deepseek-ai/dsh-plugin-manager/grammar
 */
/** One plugin package to mention; the label defaults to the package name. */
export interface PluginReferenceInput {
    readonly packageName: string;
    readonly label?: string;
}
/** One matched canonical mention with its UTF-16 source range. */
export interface PluginMentionMatch {
    readonly start: number;
    readonly end: number;
    readonly packageName: string;
    readonly label: string;
}
/** One cited plugin package with the label its mention displays. */
export interface PluginMentionReference {
    readonly packageName: string;
    readonly label: string;
}
/**
 * Whether a string is a bare npm package name.
 * @param value - candidate package name.
 * @returns whether the value names one package without a subpath.
 */
export declare function isPluginPackageName(value: string): boolean;
/**
 * Render one canonical Markdown mention.
 * @param reference - package name and optional display label.
 * @returns the canonical mention.
 * @throws Error when the package name is not a bare npm package name.
 */
export declare function formatPluginMention(reference: PluginReferenceInput): string;
/**
 * Find the nearest canonical mention at or after `from`; a mention whose URI does not name a bare package is ordinary text.
 * @param text - text that may contain mentions.
 * @param from - inclusive UTF-16 start offset.
 * @returns the matched mention and its range, or undefined when none follows.
 */
export declare function nextPluginMention(text: string, from?: number): PluginMentionMatch | undefined;
/**
 * The package named by a mention that occupies the whole string.
 * @param mention - one canonical mention.
 * @returns the package name, or undefined when the string is not exactly one mention.
 */
export declare function packageNameOfPluginMention(mention: string): string | undefined;
/**
 * Collect the plugins that canonical mentions cite; the text itself is left unchanged.
 * @param text - user text that may cite plugins.
 * @returns references in appearance order.
 */
export declare function parsePluginMentions(text: string): PluginMentionReference[];
//# sourceMappingURL=grammar.d.ts.map