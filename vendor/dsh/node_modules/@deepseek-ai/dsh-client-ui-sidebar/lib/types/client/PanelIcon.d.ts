/** Shared rendering of plugin-owned panel icons in navigation rows and menus. */
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client';
/**
 * Render the icon registered for one panel at the caller's size and selection state.
 * @param props - Panel identity, icon presentation, and the authorized child renderer.
 * @returns The matching panel icon.
 */
export declare function PanelIcon({ id, size, active, renderSlot }: FactoryComponentPropsOf<'sidebar.panel.icon'>): import("react").ReactNode;
/**
 * Render the trailing content registered for one panel in its navigation row.
 * @param props - Panel identity, row state, and the authorized child renderer.
 * @returns The matching trailing content, or nothing without a registration.
 */
export declare function PanelTrailing({ id, wide, active, renderSlot }: FactoryComponentPropsOf<'sidebar.panel.trailing'>): import("react").ReactNode;
//# sourceMappingURL=PanelIcon.d.ts.map