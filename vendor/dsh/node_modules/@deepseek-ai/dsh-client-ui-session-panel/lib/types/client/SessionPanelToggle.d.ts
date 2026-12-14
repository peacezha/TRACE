/** Session header entry that shows or hides the Session panel. */
import { type ReactNode } from 'react';
import type { SessionPanelToggleProps } from './slots.ts';
/**
 * Render the toggle. While work runs, a glow circles its border. While the
 * panel is available and hidden, the Session island replaces the glyph with
 * one part per activity source that has ongoing work, in the reader's section
 * order: its icon and any count, and its title when that source's work runs
 * alone. An open panel lists that work itself, so the toggle keeps its glyph.
 * Its accessible name is the panel name and any shown island work; the
 * expanded state says whether the panel shows. While no Chat View shows the
 * Session, as in the trajectory View, the panel has no place to show: the
 * toggle is unavailable, keeps its glyph (under the glow while work runs), and
 * its tooltip says so.
 * @param props - Session values, the room to dock, shared visibility, the island, the hold, the toggle action, and copy.
 * @returns the header entry.
 */
export declare function SessionPanelToggle({ sessionId, renderSlot, useDockable, useVisibility, useIsland, watchIsland, toggle, useMediaQuery, t, }: SessionPanelToggleProps): ReactNode;
//# sourceMappingURL=SessionPanelToggle.d.ts.map