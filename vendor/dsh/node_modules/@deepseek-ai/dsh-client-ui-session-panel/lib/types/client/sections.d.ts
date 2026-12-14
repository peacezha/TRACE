/** Projection of custom section slot registrations and registered activities into the unified panel roster, in the reader's order. */
import type { Context as ClientContext } from '@deepseek-ai/cordis';
import { type ObservableSnapshot } from '@deepseek-ai/dsh-client-store';
import { type StoredEntry } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { SessionPanelActivity } from './activities.ts';
import type { SessionPanelSection } from './slots.ts';
/** Id of the built-in Environment section, which always shows first and cannot be moved. */
export declare const ENVIRONMENT_SECTION_ID = "environment";
/** localStorage key of the section order the reader chose: section ids, first to last. */
export declare const SECTION_ORDER_STORAGE_KEY = "dsh.sessionPanel.sectionOrder";
/**
 * Project live custom section registrations and registered activities in
 * display order. An unlabeled entry cannot be titled; it is reported and left
 * out. When both a custom section slot and an activity declare the same id,
 * the custom section slot wins so every rendered section key stays unique.
 * @param entries - shadowing winners of the section list in ledger order.
 * @param report - receives one message per unlabeled registration.
 * @param activities - registered activities in registration order.
 * @returns sections ordered by ascending `order`, then registration order.
 */
export declare function projectSections(entries: readonly StoredEntry[], report: (message: string) => void, activities?: readonly SessionPanelActivity[]): readonly SessionPanelSection[];
/**
 * Put sections in the order the reader chose, after the Environment section,
 * which always comes first. The other sections the choice names come in its
 * order; one it does not name, such as one registered since, follows the
 * section it follows among them in the registered order, or leads them when
 * nothing precedes it there. Ids the choice names that no section has are
 * ignored, as is the place the choice gives Environment.
 * @param sections - sections in registered order.
 * @param preferred - section ids in the reader's order.
 * @returns the sections in display order; the same array when that is the registered order's.
 */
export declare function orderSections(sections: readonly SessionPanelSection[], preferred: readonly string[]): readonly SessionPanelSection[];
/** The section roster the panel draws, and the reader's reordering of it. */
export interface SectionSource extends ObservableSnapshot<readonly SessionPanelSection[]> {
    /**
     * Move a section beside another and persist the resulting order of every
     * live section. No effect when either id is not a live section, both are
     * the same one, or the section to move is Environment.
     * @param id - section to move.
     * @param target - section it lands beside.
     * @param placement - the side of the target it lands on; a section always lands after Environment.
     */
    readonly move: (id: string, target: string, placement: 'before' | 'after') => void;
}
/**
 * Observable section roster in the reader's order: recomputed when the
 * section list's ledger, the registered activities, the active locale,
 * or the stored order changes, and identity-stable between changes. A stored
 * value that is not a list of strings counts as no choice.
 * @param ctx - client context whose slot registry and locale the roster follows.
 * @param registeredActivities - optional observable list of registered activities.
 * @returns the section source.
 */
export declare function sectionSource(ctx: ClientContext, registeredActivities?: ObservableSnapshot<readonly SessionPanelActivity[]>): SectionSource;
//# sourceMappingURL=sections.d.ts.map