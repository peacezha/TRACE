/**
 * Standard Session panel renderer for `sessionPanelActivities` sections: displays
 * active work (`attention` → `running` → `waiting`) followed by settled work
 * (`done`, `failed`, `canceled`, `inactive`) in one unified list. When folding
 * is active and hiding rows past up to four active items hides at least two
 * rows (preserving the `> 5` active threshold while avoiding one-row folds),
 * shows up to four active rows and holds the rest behind a compact fold toggle.
 * Computes elapsed/relative times automatically from numeric `time` timestamps
 * (or renders literal string labels directly), owns
 * the hover-revealed two-press stop confirmation, and dispatches custom status
 * overrides, hover-card bodies, expanded drawers, and row-end controls through
 * keyed slots.
 */
import { type ReactNode } from 'react';
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { SessionPanelActivityItem } from './activities.ts';
import type { NS } from './locales.ts';
import type { SessionPanelProps } from './slots.ts';
/**
 * Partition activity items into active (`attention`, `running`, `waiting`) and
 * settled (`done`, `failed`, `canceled`, `inactive`) groups in standard order.
 * @param items - activity items reported by one activity.
 * @returns the ordered active and settled lists.
 */
export declare function groupActivityItems(items: readonly SessionPanelActivityItem[]): {
    readonly ongoing: readonly SessionPanelActivityItem[];
    readonly settled: readonly SessionPanelActivityItem[];
};
/**
 * Choose which activity sections auto-collapse when total activity items across
 * the budgeted panel sections exceed `maxVisible` (default `10`). A section is
 * eligible when folding past up to four active rows hides at least two items
 * (keeping the `> 5` active threshold for active-only sections while avoiding
 * one-row folds). Eligible sections collapse in ascending order of total
 * effective weight of their collapsed items — breaking ties by collapsing
 * sections lower in the panel (larger index) first — until visible items reach
 * `<= maxVisible` or no eligible sections remain.
 * @param sections - budgeted activity sections in top-to-bottom panel display order.
 * @param maxVisible - visible item budget before auto-collapsing (defaults to `10`).
 * @returns ids of the sections that should auto-collapse.
 */
export declare function selectAutoCollapsedSections(sections: readonly {
    readonly id: string;
    readonly items: readonly SessionPanelActivityItem[];
}[], maxVisible?: number): ReadonlySet<string>;
/**
 * Format an activity duration in at most two adjacent units.
 * @param ms - non-negative duration in milliseconds.
 * @param t - `sessionPanel` dictionary translator.
 * @returns the compact localized duration string.
 */
export declare function formatActivityDuration(ms: number, t: TranslateNS<typeof NS>): string;
/**
 * Format a stopped activity's compact relative time since `at`.
 * @param at - epoch ms when the activity entered its stopped state.
 * @param now - current epoch ms.
 * @param t - `sessionPanel` dictionary translator.
 * @returns compact localized relative time (such as `now`, `5m ago`, `2h ago`).
 */
export declare function formatActivityRelativeTime(at: number, now: number, t: TranslateNS<typeof NS>): string;
/**
 * Format a token count compactly for an activity hover card (such as `517 tok`,
 * `12.2K tok`, `517K tok`, `1.2M tok`).
 * @param tokens - non-negative token count.
 * @param t - `sessionPanel` dictionary translator.
 * @returns the compact localized token string.
 */
export declare function formatActivityTokens(tokens: number, t: TranslateNS<typeof NS>): string;
/** Props of one activity section in the Session panel. */
export interface ActivitySectionProps {
    /** Activity id, also keying the item status, details, content, and actions slots. */
    readonly activityId: string;
    /** Localized section title, used in accessible fold labels. */
    readonly sectionTitle: string;
    /** Non-empty activity item list reported by the activity for this Session. */
    readonly items: readonly SessionPanelActivityItem[];
    /** Close the panel overlay after an item click navigates elsewhere. */
    readonly dismissOverlay: () => void;
    /** Whether the primary pointing device supports hover; defaults to `true`. */
    readonly canHover?: boolean | undefined;
    /**
     * Whether folding past up to four active rows is enabled; defaults to `true`.
     * `SessionPanel` sets this from {@link selectAutoCollapsedSections}.
     */
    readonly fold?: boolean | undefined;
    /** Optional lifted expanded state retained across panel hide/show cycles. */
    readonly expanded?: boolean | undefined;
    /** Called with the activity id and next expanded state when the user toggles the fold control. */
    readonly onExpandedChange?: ((activityId: string, expanded: boolean) => void) | undefined;
    /** Slot renderer from `SessionPanel`. */
    readonly renderSlot: SessionPanelProps['renderSlot'];
    /** Global context-menu trigger bindings for items with a `contextMenu` target. */
    readonly useContextMenu: SessionPanelProps['useContextMenu'];
    /** `sessionPanel` dictionary translator. */
    readonly t: TranslateNS<typeof NS>;
}
/**
 * Render one activity section as a single ordered list (active items
 * `attention` → `running` → `waiting`, followed by settled items newest-first).
 * When `fold` is true and hiding rows past up to four active items hides at
 * least two items, shows up to four active items plus a clickable toggle
 * revealing the remaining active items and all settled items.
 * @param props - activity identity, items, overlay callback, fold controls, slot renderer, context-menu hook, and copy.
 * @returns the activity section list.
 */
export declare function ActivitySection({ activityId, sectionTitle, items, dismissOverlay, canHover, fold, expanded, onExpandedChange, renderSlot, useContextMenu, t, }: ActivitySectionProps): ReactNode;
//# sourceMappingURL=ActivitySection.d.ts.map