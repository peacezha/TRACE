/**
 * Project the English catalog entry used by on-demand recommendation skills.
 * @param bundle - A bundle reported by the plugin manager.
 * @returns Its name, English display text or manifest fallbacks, and current selection.
 */
export function bundleCatalogEntry(bundle) {
    const title = bundle.meta?.title ?? bundle.name;
    const description = bundle.meta?.description ?? bundle.description ?? '';
    return {
        name: bundle.name,
        title: typeof title === 'string' ? title : title.en,
        description: typeof description === 'string' ? description : description.en,
        enabled: bundle.enabled,
    };
}
//# sourceMappingURL=catalog.js.map