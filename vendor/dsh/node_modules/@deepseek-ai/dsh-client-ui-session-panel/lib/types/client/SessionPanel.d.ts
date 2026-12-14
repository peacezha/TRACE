/** Floating Session panel in the Chat View's aside: unified roster of custom environment/context sections and live activity sections. */
import { type ReactNode } from 'react';
import type { SessionPanelProps } from './slots.ts';
/**
 * Render the panel while it docks or shows as an overlay, and always its
 * dock probe. Custom slot sections keep their title row and body (CSS hides
 * one whose body rendered nothing); activity-backed sections omit themselves
 * while their activity list is empty and render through {@link ActivitySection}
 * with a total count badge beside their section title.
 * @param props - Session values, shared visibility, sections, live activities, dock probes, and copy.
 * @returns the dock probe and, unless hidden, the panel.
 */
export declare function SessionPanel({ sessionId, useVisibility, useSections, useProbes, useActivityItems, watchActivityItems, createProbeRef, closeOverlay, moveSection, renderSlot, useContextMenu, useMediaQuery, t, }: SessionPanelProps): ReactNode;
//# sourceMappingURL=SessionPanel.d.ts.map