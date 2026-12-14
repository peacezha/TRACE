import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { ApprovalCardInput } from './contract/slots.ts';
/**
 * Present caller-owned risks on hover, keyboard focus, or touch activation.
 * @param props Localized warning content and the portal that places the hover card in the application document.
 * @returns The warning tag and its readable, nonmodal hover card.
 */
export declare function ApprovalWarning({ warning, Portal }: {
    warning: NonNullable<ApprovalCardInput['warning']>;
    Portal: ReturnType<GlobalStandardProps['useDocumentPortal']>;
}): import("react").JSX.Element;
//# sourceMappingURL=ApprovalWarning.d.ts.map