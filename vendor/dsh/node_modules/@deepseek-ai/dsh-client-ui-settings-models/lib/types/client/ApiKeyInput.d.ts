import type { InputHTMLAttributes, ReactNode } from 'react';
import type { en } from './locales.ts';
/** Input attributes and section copy for the current credential draft. */
interface ApiKeyInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'type' | 'className' | 'autoComplete' | 'onBlur' | 'onKeyDown' | 'aria-invalid'> {
    /** Unsaved input; stored credentials are never read into this field. */
    readonly value: string;
    /** The saved key this draft would replace; absent when none is saved or its removal is staged. */
    readonly saved?: {
        /** Provider-generated preview; the full stored credential stays on the Host. */
        readonly masked: string | undefined;
        /** Stage removal of the saved key; absent when the credential store refuses writes. */
        readonly clear?: () => void;
    };
    /** Whether the draft fails validation. A failing draft stays in the input when focus leaves. */
    readonly invalid?: boolean;
    /** Section copy, including the same reveal labels as SecretText. */
    readonly t: (key: keyof typeof en) => string;
}
/**
 * Show a saved key as read-only text with replace and clear actions. The replace
 * action opens the input; focus leaving the field or Enter returns a draft that
 * passes validation to read-only text. Without a saved key the input is always shown.
 * Only a nonempty draft can be revealed.
 * @param props - current draft, saved-key state, input attributes, and translated control labels.
 * @returns the read-only row, or a password input with an optional reveal button.
 */
export declare function ApiKeyInput({ value, saved, invalid, t, ...props }: ApiKeyInputProps): ReactNode;
export {};
//# sourceMappingURL=ApiKeyInput.d.ts.map