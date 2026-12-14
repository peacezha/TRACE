/** User controls for the default subagent route and model-selectable delegation in every session. */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { SubagentModelSelectionCardFace, SubagentModelSelectionCardState } from './subagent-model-selection-card-controller.ts';
/** Plain model state and callbacks supplied by the owning Subagent card. */
export type SubagentModelSelectionFieldsProps = PropsLocale<'settings.subagent'> & Pick<SubagentModelSelectionCardFace, 'toggleEnabled' | 'toggleModel' | 'retryCatalog' | 'selectDefault'> & {
    state: SubagentModelSelectionCardState;
};
/**
 * Render the default route, the default-off preference, and its exact adapter-route choices.
 * @param props - locale copy, the card snapshot, and its actions.
 * @returns the default model, model permission, and route choices inside the shared card.
 */
export declare function SubagentModelSelectionFields(props: SubagentModelSelectionFieldsProps): import("react").JSX.Element;
//# sourceMappingURL=SubagentModelSelectionFields.d.ts.map