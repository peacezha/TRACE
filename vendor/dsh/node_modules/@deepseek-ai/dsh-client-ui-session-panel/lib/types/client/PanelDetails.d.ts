/**
 * The details of one Session panel row, shown in the row's HoverCard. The
 * plugin offers it as the `conversation.session.panel.details` Component
 * Factory, so the rows of every section describe themselves alike.
 */
import type { ReactNode } from 'react';
import type { PanelDetailsProps } from './slots.ts';
/**
 * Internal props allowing `ActivitySection` to pass its rendered status glyph
 * and optional custom body without widening the public Factory contract.
 */
export interface PanelDetailsRenderProps extends PanelDetailsProps {
    readonly statusIcon?: ReactNode | undefined;
    readonly body?: ReactNode | undefined;
}
/**
 * Render a row's details on the theme-following HoverCard surface:
 * title, state (icon, label, and optional time), description lines, optional
 * custom body, and optional usage measures. Absent or empty parts render nothing.
 * @param props - title, state, description lines, usage measures, and optional internal status glyph and body.
 * @returns the card body.
 */
export declare function PanelDetails({ title, status, lines, facts, statusIcon, body, }: PanelDetailsRenderProps): ReactNode;
//# sourceMappingURL=PanelDetails.d.ts.map