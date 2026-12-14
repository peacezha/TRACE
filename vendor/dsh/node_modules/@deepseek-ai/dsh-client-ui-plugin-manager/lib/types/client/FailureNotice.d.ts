/** A failure this page retries in place: the failure sentence, its retry, and any failure rows under them. */
import type { ReactNode } from 'react';
/**
 * Show a failure with the action that retries it.
 * @param props - the failure sentence, the retry's label, state and handler, and optional rows shown under
 * the sentence; `data-*` attributes go to the notice's root element.
 * @returns the notice.
 */
export declare function FailureNotice({ message, retryLabel, retryDisabled, onRetry, children, ...root }: {
    readonly message: string;
    readonly retryLabel: string;
    readonly retryDisabled?: boolean | undefined;
    readonly onRetry: () => void;
    readonly children?: ReactNode;
} & Readonly<Record<`data-${string}`, true>>): ReactNode;
//# sourceMappingURL=FailureNotice.d.ts.map