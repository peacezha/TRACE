/**
 * Lifecycle glyphs of change requests, outcome glyphs of their checks, the marks of their code hosts, the marks of file
 * headers, and the mark of the review page's list column.
 */
import type { ReactNode } from 'react';
import type { CheckState, ChecksRollup } from '@deepseek-ai/dsh-experimental-forge/types';
import type { ChangeRequestTone } from './status.ts';
/**
 * Draw a change request in its lifecycle shape: open, open with a cross for
 * one that needs its author, draft, merged, closed, or the open shape for an
 * unknown state.
 * @param props.tone - lifecycle state that picks the shape and, when tinted, the color.
 * @param props.tinted - whether the state picks the color; otherwise the glyph uses the current text color.
 * @param props.size - width and height in pixels, 15 by default.
 * @param props.label - accessible name; omit it for a decorative glyph.
 * @param props.checks - checks outcome drawn as a filled head branch end in its state color; omit it for the plain end.
 * @returns the SVG glyph.
 */
export declare function ChangeRequestGlyph({ tone, tinted, size, label, checks }: {
    readonly tone: ChangeRequestTone;
    readonly tinted?: boolean | undefined;
    readonly size?: number | undefined;
    readonly label?: string | undefined;
    readonly checks?: Exclude<ChecksRollup, 'none'> | undefined;
}): ReactNode;
/**
 * Draw the decorative outcome of one check beside its text, each inside the same ring: a check for success, a cross
 * for failure, a half fill while it runs, and a dash for neutral, skipped, and cancelled checks. The ring has the
 * radius and width of the success icon's, so mixed outcomes read as one set.
 * @param props.state - check outcome.
 * @param props.size - width and height in pixels, 16 by default.
 * @returns the glyph.
 */
export declare function CheckGlyph({ state, size }: {
    readonly state: CheckState;
    readonly size?: number | undefined;
}): ReactNode;
/**
 * Draw the mark of a code host on an action that opens it: the site mark of the provider's forge family, whatever the
 * host name, or the leaving arrow for a family without a mark and for no provider.
 * @param props.forge - forge family of the change request's provider, such as `github`, or null without one.
 * @param props.size - width and height in pixels, 14 by default.
 * @returns the decorative glyph.
 */
export declare function ForgeGlyph({ forge, size }: {
    readonly forge: string | null;
    readonly size?: number | undefined;
}): ReactNode;
/** A file header mark the shared icons have no drawing of. */
export type FileMark = 'unstage' | 'restore' | 'unviewed';
/**
 * Draw a decorative mark of a file header at the weight of the shared Regular icons: a minus for unstaging, an arrow
 * turning back for restoring, and the empty ring of a file that is not viewed.
 * @param props.mark - which mark to draw.
 * @returns the glyph, 16 pixels wide unless its control sizes it.
 */
export declare function FileMarkGlyph({ mark }: {
    readonly mark: FileMark;
}): ReactNode;
/**
 * Draw the decorative mark of the review page's list column, for the control that hides and shows it: the outline of
 * the shared panel icon with three rows in its leading half, at the weight of the shared Regular icons. The rows tell
 * it from the plain panel icon of the application sidebar's toggle, which can sit beside it.
 * @param props.size - width and height in pixels, 16 by default.
 * @returns the glyph.
 */
export declare function ListPanelGlyph({ size }: {
    readonly size?: number | undefined;
}): ReactNode;
//# sourceMappingURL=glyphs.d.ts.map