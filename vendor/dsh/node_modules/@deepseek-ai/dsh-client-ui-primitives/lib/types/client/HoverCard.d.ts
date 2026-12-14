import type { ReactNode, RefObject } from 'react';
/**
 * Render an anchor with a hover-triggered preview card independently of nested tooltips.
 * Touch entry does not open a preview or intercept the anchor's action.
 * @param props.anchor - the hover target (rendered in place inside a wrapper span).
 * @param props.content - card content; the pointer may rest on it, so it is
 * readable and selectable, but it carries no dismissal affordance of its own.
 * @param props.openDelayMs - hover dwell before the card shows (default 500).
 * @param props.variant - compact card beside the anchor's end edge, or its start edge when only that side fits, or
 * below the anchor, else above it, when neither side fits, or in the viewport's bottom end corner when it is too
 * tall for those, which the stylesheet decides by CSS anchor positioning; or a preview above/below it with 24px
 * side insets, a 420px height cap, the frame-top clearance (capped below an anchor inside the top strip), and 100ms
 * opacity transitions.
 * @param props.widthAnchorRef - optional element whose width and horizontal position size the preview.
 * @param props.inline - keep the anchor in prose; show a contained preview on hover or keyboard focus.
 * Its hover region connects the anchor and preview across the visual gap.
 * @param props.fitContent - size an inline card to its content within the usual width cap.
 * @param props.disabled - suppress opening; turning true dismisses an open card,
 * and turning false while a hover-capable pointer remains inside the anchor without an intervening anchor press restarts the dwell delay.
 * @param props.grouped - share first-display dwell across the surrounding list and active portal.
 * Group replacement removes the previous card immediately, including a fading preview.
 * @param props.copyText - optional primary value copied by activation and
 * included in the card's accessible name.
 * @param props.copyLabel - localized accessible activation-label prefix.
 * @param props.copiedLabel - localized visible success label.
 * @param props.side - preferred horizontal side for compact cards (`end` defaults to right in LTR; `start` prefers left).
 * @param props.gap - horizontal gap in pixels between anchor and compact card (defaults to 8).
 * @param props.surface - compact card surface palette (`dark` stays dark in both themes; `theme` follows app light/dark surface).
 * @returns anchor wrapper with the conditional portaled card.
 */
export declare function HoverCard({ anchor, content, openDelayMs, disabled, grouped, copyText, copyLabel, copiedLabel, variant, widthAnchorRef, inline, fitContent, side, gap, surface, }: {
    anchor: ReactNode;
    /** Inline media preview using the shared menu material and keyboard focus. */
    inline?: boolean;
    fitContent?: boolean;
    content: ReactNode;
    openDelayMs?: number;
    disabled?: boolean;
    grouped?: boolean;
    variant?: 'compact' | 'preview';
    widthAnchorRef?: RefObject<HTMLElement | null>;
    /** Preferred horizontal side for compact cards (`end` defaults to right in LTR; `start` prefers left). */
    side?: 'end' | 'start';
    /** Horizontal gap in pixels between anchor and compact card (defaults to 8). */
    gap?: number;
    /** Compact card surface palette (`dark` stays dark in both themes; `theme` follows app light/dark surface). */
    surface?: 'dark' | 'theme';
} & ({
    copyText?: string | undefined;
    copyLabel: string;
    copiedLabel: string;
} | {
    copyText?: undefined;
    copyLabel?: string;
    copiedLabel?: string;
})): import("react").JSX.Element;
//# sourceMappingURL=HoverCard.d.ts.map