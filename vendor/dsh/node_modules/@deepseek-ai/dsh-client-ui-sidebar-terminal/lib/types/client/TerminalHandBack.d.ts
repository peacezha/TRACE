/** Hand-back of a taken-over Agent terminal: the floating action, its foreground confirmation and its failure notice. */
import { type ReactNode } from 'react';
import type { TerminalView } from '@deepseek-ai/dsh-api-terminal-controller/client';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
/** The model's hand-back request and localized copy. */
export interface TerminalHandBackProps extends PropsLocale<'sidebarTerminal'> {
    readonly model: Pick<TerminalView, 'handBack'>;
}
/**
 * Offer to return a taken-over Agent terminal to its Agent. The Host asks for confirmation when the shell does not
 * own the foreground; the changed control arrives through the view state, whose owner then stops rendering this.
 * @param props - the terminal model and translated copy.
 * @returns the action over the top-right corner of the screen, with its confirmation dialog and failure notice.
 */
export declare function TerminalHandBack({ model, t }: TerminalHandBackProps): ReactNode;
//# sourceMappingURL=TerminalHandBack.d.ts.map