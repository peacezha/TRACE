import { EditorView } from '@codemirror/view';
/** Selected matches beyond this count would make selection drawing and later transactions unresponsive. */
export declare const SELECTED_MATCH_LIMIT = 100000;
/** Initial source, localized chrome, and the optional grammar's failure reporter. */
interface PreviewEditorOptions {
    readonly text: string;
    readonly wrap: boolean;
    readonly phrases: Record<string, string>;
    readonly label: string;
    readonly path: string;
    readonly onHighlightFailure: () => void;
    /** Report whether the current selection is a select-all that stopped at the selected-match limit. */
    readonly onSelectAll: (limited: boolean) => void;
}
/** One mounted source document, including its selection, search query, and virtualized viewport. */
export declare class PreviewEditor {
    /** CodeMirror view used for source focus, search, and scroll ownership. */
    readonly view: EditorView;
    private readonly wrapping;
    private readonly locale;
    private readonly language;
    private destroyed;
    private text;
    private wrap;
    private phrases;
    private markTimer;
    private readonly onSelectAll;
    private cancelScrollRestore;
    private readonly cancelOnInput;
    private readonly inputEvents;
    /** @param parent - mounted container. @param options - initial source and localized controls. */
    constructor(parent: HTMLElement, options: PreviewEditorOptions);
    /** The panel's own command selects nothing past 1,000 matches; the preview selects loaded matches up to its own limit. */
    private readonly selectAllMatches;
    private localized;
    /**
     * Append loaded pages without replacing the editor or its query; any other text change replaces the document.
     * @param options - current accumulated source, wrap preference, and localized labels.
     */
    update(options: Pick<PreviewEditorOptions, 'text' | 'wrap' | 'phrases' | 'label'>): void;
    /** Reveal and mark a loaded line without moving keyboard focus; the mark clears after its CSS fade.
     * @param line - 1-based loaded source line.
     */
    revealLine: (line: number) => void;
    /** Restore a saved vertical offset after viewport measurement.
     * @param top - saved vertical offset in pixels.
     */
    restoreScroll: (top: number) => void;
    /** Release DOM observers and ignore a grammar that finishes after unmount. */
    destroy(): void;
}
export {};
//# sourceMappingURL=editor.d.ts.map