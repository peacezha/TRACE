/** Local model-row identities, disclosures, capacity text, drag ordering, and the fields a refused save marked. */
import type { DeepSeekModelDraft } from './DeepSeekModelsEditor.tsx';
/** Text fields whose unfinished spelling belongs to one draft row. */
export type CapacityField = 'contextWindow' | 'maxTokens';
/** A part of a model row that a refused save can mark. */
export type ModelRowField = 'id' | 'name' | 'contextWindow' | 'maxTokens' | 'reasoning';
/**
 * What a card's refused saves ask of the list: `attempt` counts them, and
 * `failing` names, per row as currently drafted, the parts that fail.
 */
export interface ModelRowsCheck {
    attempt: number;
    failing: readonly ReadonlySet<ModelRowField>[];
}
interface RowState {
    key: number;
    expanded: boolean;
    editing: Map<CapacityField, string>;
    /** The parts the last refused save found failing in this row. */
    marked: ReadonlySet<ModelRowField>;
}
/** Drag state and actions for one model row within its editor. */
export interface ModelRowOrder {
    dragging: boolean;
    target: 'before' | 'after' | undefined;
    canDrop: boolean;
    onStart: () => void;
    onEnd: () => void;
    onOver: (half: 'before' | 'after') => void;
    onLeave: () => void;
    onDrop: (half: 'before' | 'after') => void;
}
interface ModelRows {
    rows: (RowState & {
        model: DeepSeekModelDraft;
        order: ModelRowOrder;
    })[];
    /** Whether the list's section is unfolded. */
    listOpen: boolean;
    setListOpen: (open: boolean) => void;
    toggle: (index: number) => void;
    edit: (index: number, field: CapacityField, text: string | undefined) => void;
    forget: (removed: ReadonlySet<number>) => void;
    reset: () => void;
}
/**
 * The failures a row shows: those the last refused save marked that still fail.
 * @param marked - the parts that save found failing in the row.
 * @param failing - the row's current failures, each with its message key.
 * @returns the marked failures that still hold.
 */
export declare function shownFailures<Field extends ModelRowField, Key>(marked: ReadonlySet<ModelRowField>, failing: ReadonlyMap<Field, Key>): ReadonlyMap<Field, Key>;
/**
 * Keep row state with its model through draft moves and removals. A row that
 * joins the draft without a model ID starts unfolded; every other row starts folded.
 * Each refused save marks the parts that fail on their rows, unfolds those rows
 * and the list, and clears the marks of the rows that pass; a mark stays with
 * its row until the next refused save.
 * @param models - current draft array, owned by the provider card.
 * @param onChange - replaces only that card's draft array.
 * @param disabled - prevents reordering while the card cannot be edited.
 * @param check - the card's refused-save count and the parts that currently fail.
 * @returns row state and local editing and ordering actions.
 */
export declare function useModelRows(models: readonly DeepSeekModelDraft[], onChange: (models: DeepSeekModelDraft[]) => void, disabled: boolean, check: ModelRowsCheck): ModelRows;
export {};
//# sourceMappingURL=useModelRows.d.ts.map