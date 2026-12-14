/** The button the forge surfaces use to copy a host's sign-in command. */
import type { ButtonVariant } from '@deepseek-ai/dsh-client-ui-primitives/client';
/**
 * Copy one host command through the caller's clipboard channel.
 * @param props.command - the command text to copy.
 * @param props.copyText - the surface's clipboard writer.
 * @param props.label - the button text.
 * @param props.ariaLabel - accessible name when the button text alone is not the action's name.
 * @param props.variant - visual family; outlined unless the surface places it in a command row.
 * @returns the copy button.
 */
export declare function CopyCommandButton({ command, copyText, label, ariaLabel, variant }: {
    readonly command: string;
    readonly copyText: (text: string) => void;
    readonly label: string;
    readonly ariaLabel?: string | undefined;
    readonly variant?: ButtonVariant | undefined;
}): import("react").JSX.Element;
//# sourceMappingURL=CopyCommandButton.d.ts.map