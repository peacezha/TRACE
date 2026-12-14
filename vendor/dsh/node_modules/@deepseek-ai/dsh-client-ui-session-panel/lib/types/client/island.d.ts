/**
 * Derived Session island snapshot for the header toggle: projects each held
 * Session's island-visible activities (`showOnIsland !== false`) into ordered
 * ongoing-work parts using the panel's section roster for display order and
 * locale refreshes.
 */
import { type ObservableSnapshot } from '@deepseek-ai/dsh-client-store';
import type { SessionPanelActivityHub } from './activities.ts';
import type { SessionIsland, SessionPanelSection } from './slots.ts';
/**
 * Derive the Session island snapshot from the activity hub and optional section
 * roster. Orders island parts by `sections` (with activities outside the roster
 * following in registration order), keeps snapshot identity stable when no
 * part's id, title, or ongoing count changed, and subscribes upstream only
 * while a listener is attached.
 * @param activities - activity hub holding registered activities and per-Session item lists.
 * @param sections - optional section roster supplying display order and locale invalidations.
 * @returns an observable Session island snapshot.
 */
export declare function islandSource(activities: Pick<SessionPanelActivityHub, 'registeredActivities' | 'items'>, sections?: ObservableSnapshot<readonly SessionPanelSection[]>): ObservableSnapshot<SessionIsland>;
//# sourceMappingURL=island.d.ts.map