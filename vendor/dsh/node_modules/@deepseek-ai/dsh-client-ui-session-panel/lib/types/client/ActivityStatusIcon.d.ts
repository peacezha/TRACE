/**
 * Standard 7-state activity status glyph. `running` reuses `StateDot`'s
 * compositor-driven ongoing loader so every running indicator stays in phase
 * with minimal CPU; the other six states draw 14px circle-framed glyphs with
 * the exact same outer ring diameter (12.25px) and stroke weight (1.17px).
 */
import type { ReactNode } from 'react';
import type { SessionPanelActivityItemStatus } from './activities.ts';
/** Props of {@link ActivityStatusIcon}. */
export interface ActivityStatusIconProps {
    /** Activity item lifecycle status to render. */
    readonly status: SessionPanelActivityItemStatus;
    /** Outer icon size in px; defaults to 14 to match `StateDot`'s ongoing loader. */
    readonly size?: number | undefined;
}
/**
 * Render the default status indicator for one `SessionPanelActivityItemStatus`.
 * @param props - status and optional pixel size.
 * @returns the aria-hidden status indicator.
 */
export declare function ActivityStatusIcon({ status, size }: ActivityStatusIconProps): ReactNode;
//# sourceMappingURL=ActivityStatusIcon.d.ts.map