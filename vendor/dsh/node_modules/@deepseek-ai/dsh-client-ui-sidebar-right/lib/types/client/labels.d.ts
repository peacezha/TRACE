/**
 * The docking kit's vocabulary, in the product's language.
 *
 * The kit renders no string of its own, so every word a user reads inside it is
 * handed over from here. This is a projection of the dictionary, not a second
 * home for copy: the strings live in `locales.ts`.
 */
import type { ShortcutCatalogEntry } from '@deepseek-ai/dsh-client-shortcuts/client';
import type { DockLabels } from '@deepseek-ai/dsh-client-ui-dockkit/client';
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client';
/**
 * Project the dictionary into the kit's label contract.
 *
 * Called during render, so a language change reaches the kit with the next one —
 * the kit caches no copy to invalidate.
 * @param t - namespace-bound translate.
 * @param split - effective split binding, when available.
 * @param close - effective page-close binding, when available.
 * @returns every string the kit renders.
 */
export declare function dockLabels(t: TranslateNS<'sidebarRight'>, split?: ShortcutCatalogEntry, close?: ShortcutCatalogEntry): DockLabels;
//# sourceMappingURL=labels.d.ts.map