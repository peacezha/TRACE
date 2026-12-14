/**
 * Link to the user guide for the Models page, shown below a provider
 * configuration failure that the guide explains how to correct.
 *
 * The locale dictionary owns both the label and the address, so each language
 * opens the guide page written in it.
 *
 * @module dsh-client-ui-settings-models/client/ModelsGuideLink
 */
import type { ReactNode } from 'react';
import type { en } from './locales.ts';
/** Props of {@link ModelsGuideLink}. */
export interface ModelsGuideLinkProps {
    /** Localizer for the label and the address. */
    t: (key: keyof typeof en) => string;
}
/**
 * Render the guide link on a line of its own.
 * @param props - the localizer.
 * @returns the link paragraph.
 */
export declare function ModelsGuideLink(props: ModelsGuideLinkProps): ReactNode;
//# sourceMappingURL=ModelsGuideLink.d.ts.map