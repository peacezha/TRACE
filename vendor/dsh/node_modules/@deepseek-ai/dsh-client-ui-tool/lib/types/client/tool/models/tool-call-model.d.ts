/**
 * Pure row-model derivation for tool summary rows: variant classification,
 * one-line summary, expansion-time body input, and flattened result output
 * from the frozen call slice. Labels keep the call arguments; navigation,
 * output, and errors use the settled result. A supported terminal
 * call gets its expanded body from `terminalCardModel` instead.
 */
import type { ToolCallBlock, ToolResultNode } from '@deepseek-ai/dsh-client-ui-chat/client';
import type { LocaleKeysOf, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client';
export type { ToolCallBlock } from '@deepseek-ai/dsh-client-ui-chat/client';
/** Tool-call row variants selected by the generic atomic renderer. */
export type ToolRowVariant = 'search' | 'read' | 'bash' | 'write' | 'edit' | 'code' | 'others';
/** Row lifecycle state used by summary styling and accessible status text. */
export type ToolRowState = 'preparing' | 'running' | 'ok' | 'error' | 'stopped';
/** Locale-neutral structured fact consumed only by the user-facing Tool row. */
export interface AutoReviewDenial {
    /** Raw persisted reviewer reason; display normalization happens at render time. */
    reason: string | null;
}
type ToolTitleKey = Extract<LocaleKeysOf<'conversation'>, `tool.title.${string}` | 'ask.rowTitle' | 'todo.rowTitle'>;
/** Locale key per generic row variant. */
export declare const VARIANT_TITLE_KEYS: {
    readonly search: "tool.title.search";
    readonly read: "tool.title.read";
    readonly bash: "tool.title.bash";
    readonly write: "tool.title.write";
    readonly edit: "tool.title.edit";
    readonly code: "tool.title.code";
    readonly others: "tool.title.generic";
};
/**
 * Classify a tool name into its row variant.
 * @param toolName - wire tool name.
 * @returns matching variant, others when unknown.
 */
export declare function classifyTool(toolName: string): ToolRowVariant;
/**
 * Select a tool-owned or generic title without reading arguments.
 * @param toolName - wire tool name.
 * @returns the localized title key.
 */
export declare function toolTitleKey(toolName: string): ToolTitleKey;
/** Text between two files a patch row names. */
export declare const FILE_TARGET_SEPARATOR = ", ";
/** Text between a moved file's source and destination. */
export declare const FILE_TARGET_MOVE = " \u2192 ";
/** One file a patch row names, rendered as its own link when `filePath` is set. */
export interface ToolRowFileTarget {
    /** One-based patch line of the file header; identifies the file operation within its call. */
    readonly id: number;
    /** Display path of a moved file's source; the source no longer exists once the move completes. */
    readonly from?: string | undefined;
    /** Display path of the file, or of a move's destination. */
    readonly label: string;
    /** Path to open; absent for a deletion or while the row cannot open argument paths. */
    readonly filePath: string | undefined;
}
/** Everything ToolRow needs, derived once from the frozen slice. */
export interface ToolRowModel {
    variant: ToolRowVariant;
    titleKey: ToolTitleKey;
    /** Generic rows retain the wire tool name; available arguments append their summary. */
    summary: string;
    /**
     * Operation-time absolute result path for file rows. Old results without
     * location metadata retain their argument fallback; running relative paths
     * stay unavailable until their result identifies the target.
     */
    filePath: string | undefined;
    /**
     * Per-file links for a patch naming several files or a move; undefined for
     * every other row, which uses `filePath` for the whole summary.
     */
    fileTargets: readonly ToolRowFileTarget[] | undefined;
    /** Original argument JSON retained for expansion-time body formatting. */
    bodyRaw: string | null;
    /** Flattened result text ({@link resultText}); null while running or when the result carries no text. */
    output: string | null;
    /** First line of the result text on an error row; null for every other state. */
    errorSummary: string | null;
    /** Structured Auto-review denial identity; null for every ordinary result. */
    autoReviewDenial: AutoReviewDenial | null;
    state: ToolRowState;
}
/**
 * Flatten a settled result's content blocks to display text: text blocks
 * verbatim, images through the supplied formatter, and other blocks
 * as pretty JSON. Empty failure content falls back to the structured error's
 * `name: code` line.
 * @param node - the settled result node.
 * @param formatImage - Optional formatter for unvalidated image attachments; omission or undefined preserves image JSON.
 * @returns the flattened result text (may be empty).
 */
export declare function resultText(node: ToolResultNode, formatImage?: (image: unknown) => string | undefined): string;
/**
 * Label one image attachment of a result's flattened text as its name, or its id, and size.
 * @param image - Unvalidated attachment of a recorded image block.
 * @param t - Conversation locale.
 * @returns The label; undefined for a malformed attachment, whose block {@link resultText} keeps as JSON.
 */
export declare function formatResultImage(image: unknown, t: TranslateNS<'conversation'>): string | undefined;
/**
 * Format one argument payload when its generic input body becomes visible.
 * @param variant - row presentation selected for the Tool name.
 * @param argsRaw - original argument JSON or incomplete raw text.
 * @returns display body, or null for empty input.
 */
export declare function formatToolBody(variant: ToolRowVariant, argsRaw: string): string | null;
/**
 * Derive the full row model from a frozen call slice.
 * @param toolName - wire tool name (dispatch-supplied; survives windowless results).
 * @param block - preparing call, dispatched call, or result from the snapshot.
 * @param cwd - session workspace root; workspace-rooted path summaries display relative to it.
 * @param home - host account home; a leftover POSIX home path displays as `~`.
 * @param formatImage - Optional image formatter; omission preserves image JSON.
 * @returns the row model.
 */
export declare function toolRowModel(toolName: string, block: ToolCallBlock, cwd?: string, home?: string, formatImage?: (image: unknown) => string | undefined): ToolRowModel;
//# sourceMappingURL=tool-call-model.d.ts.map