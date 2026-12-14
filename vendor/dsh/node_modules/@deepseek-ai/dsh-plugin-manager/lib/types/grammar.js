/**
 * Browser-safe `@[label](dsh-plugin:<package>)` mention grammar shared by the Host resolver and the Web client.
 *
 * @module @deepseek-ai/dsh-plugin-manager/grammar
 */
/** URI scheme reserved for plugin references. */
const PLUGIN_REFERENCE_SCHEME = 'dsh-plugin:';
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/u;
const MENTION_SOURCE = String.raw `@\[((?:\\.|[^\\\]])*)\]\((dsh-plugin:[^\s)]+)\)`;
/** Escape `\` and `]` in a mention label. */
function escapeLabel(label) {
    return label.replace(/[\\\]]/gu, match => `\\${match}`);
}
/** Reverse {@link escapeLabel}. */
function unescapeLabel(label) {
    return label.replace(/\\(.)/gu, '$1');
}
/**
 * Whether a string is a bare npm package name.
 * @param value - candidate package name.
 * @returns whether the value names one package without a subpath.
 */
export function isPluginPackageName(value) {
    return PACKAGE_NAME.test(value);
}
/**
 * Render one canonical Markdown mention.
 * @param reference - package name and optional display label.
 * @returns the canonical mention.
 * @throws Error when the package name is not a bare npm package name.
 */
export function formatPluginMention(reference) {
    if (!isPluginPackageName(reference.packageName)) {
        throw new Error(`invalid plugin package name ${JSON.stringify(reference.packageName)}`);
    }
    return `@[${escapeLabel(reference.label ?? reference.packageName)}](${PLUGIN_REFERENCE_SCHEME}${reference.packageName})`;
}
/**
 * Find the nearest canonical mention at or after `from`; a mention whose URI does not name a bare package is ordinary text.
 * @param text - text that may contain mentions.
 * @param from - inclusive UTF-16 start offset.
 * @returns the matched mention and its range, or undefined when none follows.
 */
export function nextPluginMention(text, from = 0) {
    const pattern = new RegExp(MENTION_SOURCE, 'gu');
    pattern.lastIndex = from;
    for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
        const packageName = match[2].slice(PLUGIN_REFERENCE_SCHEME.length);
        if (!isPluginPackageName(packageName))
            continue;
        return { start: match.index, end: match.index + match[0].length, packageName, label: unescapeLabel(match[1]) };
    }
    return undefined;
}
/**
 * The package named by a mention that occupies the whole string.
 * @param mention - one canonical mention.
 * @returns the package name, or undefined when the string is not exactly one mention.
 */
export function packageNameOfPluginMention(mention) {
    const match = nextPluginMention(mention);
    return match !== undefined && match.start === 0 && match.end === mention.length ? match.packageName : undefined;
}
/**
 * Collect the plugins that canonical mentions cite; the text itself is left unchanged.
 * @param text - user text that may cite plugins.
 * @returns references in appearance order.
 */
export function parsePluginMentions(text) {
    const references = [];
    for (let match = nextPluginMention(text); match !== undefined; match = nextPluginMention(text, match.end)) {
        references.push({ packageName: match.packageName, label: match.label });
    }
    return references;
}
//# sourceMappingURL=grammar.js.map