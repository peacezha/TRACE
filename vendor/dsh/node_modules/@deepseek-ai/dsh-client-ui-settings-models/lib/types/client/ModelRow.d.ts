/**
 * One model of either adapter catalog editor. A folded row is a line of text
 * that names the model and is the drag source for reordering, marked by six
 * dots at its start while the pointer is on it; unfolding it replaces the
 * text with the fields, and an unfolded row is not dragged. A field the card's
 * last save refused is marked invalid with the reason under it.
 */
import type { ReactNode } from 'react';
import type { DeepSeekModelDraft, ModelFailureField } from './DeepSeekModelsEditor.tsx';
import type { ModelsKey } from './locales.ts';
import type { ModelRowOrder } from './useModelRows.ts';
/** A capacity's editable text and adapter-specific inherited hint. */
interface CapacityInput {
    value: string;
    placeholder: string;
    onChange: (value: string) => void;
    onBlur?: () => void;
}
/** Adapter-owned data and actions for one model row. */
interface ModelRowProps {
    model: DeepSeekModelDraft;
    rowKey: number;
    position: number;
    order: ModelRowOrder;
    inputField: 'inputModalities' | 'input';
    inputFallback?: readonly string[] | undefined;
    inputLoading?: boolean;
    /** Levels the row's `reasoningEfforts` may declare; absent or empty shows no reasoning control. */
    reasoningLevels?: readonly string[] | undefined;
    /** Whether the route's protocol accepts only {@link reasoningLevels}, each sent under its own name. */
    reasoningLevelsOnly?: boolean | undefined;
    expanded: boolean;
    /** The fields the card's last save refused that still fail, each with its message key. */
    failures: ReadonlyMap<ModelFailureField, ModelsKey>;
    disabled: boolean;
    t: (key: ModelsKey) => string;
    contextWindow: CapacityInput;
    maxTokens: CapacityInput;
    onFieldChange: (field: 'id' | 'name', value: string | undefined) => void;
    onIdBlur?: (value: string) => void;
    onChange: (model: DeepSeekModelDraft) => void;
    onToggle: () => void;
    onRemove: () => void;
}
/**
 * Render one model row, folded or unfolded.
 * @param props - drafted fields and their owning editor's actions.
 * @returns one expandable model entry.
 */
export declare function ModelRow(props: ModelRowProps): ReactNode;
export {};
//# sourceMappingURL=ModelRow.d.ts.map