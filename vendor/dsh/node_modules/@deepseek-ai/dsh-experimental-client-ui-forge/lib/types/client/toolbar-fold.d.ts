/**
 * Width-driven folding of the two rows above the changed files: the toolbar's controls into its More menu, and the
 * header's controls into their compact forms.
 */
/** Fold levels, from none to the deepest. In the toolbar, level 1 folds the line totals, expansion, side by side, and
 * wrapping; level 2 the test switch, with the progress label shortened to the bare count beside its ring; level 3
 * refresh. In the header, level 1 draws the labelled buttons as icons; level 2 hides the arrow between the branches;
 * level 3 hides the commit picker while it shows every commit. */
export declare const DEEPEST_FOLD = 3;
/**
 * Read the fold level a toolbar shows.
 * @param inside - an element inside the toolbar, such as its More button.
 * @returns the level, or the deepest level outside a measured toolbar.
 */
export declare function foldOf(inside: Element): number;
/**
 * Keep the toolbar row on one line by its `data-fold`: its styles hide each level's items and show the More button.
 * @param row - the toolbar row; its children are the items, and the one with `data-fold-spacer` takes the slack.
 * @returns Disconnect the observers and the font listener.
 */
export declare function observeToolbarFold(row: HTMLElement): () => void;
/**
 * Keep the header row on one line by its `data-header-fold`: the names in it shorten first, down to the floor, and
 * then its styles draw each level's compact forms.
 * @param row - the header row; the texts with `data-fold-floor` are the names that shorten.
 * @returns Disconnect the observers and the font listener.
 */
export declare function observeHeaderFold(row: HTMLElement): () => void;
//# sourceMappingURL=toolbar-fold.d.ts.map