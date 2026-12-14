/** The right-Sidebar resource tab that shows one change request's review detail without a Session binding. */
import type { ReactNode } from 'react';
import type { PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { NS } from './locales.ts';
/** Props of the review tab body. */
export type ReviewTabBodyProps = PropsRuntime<'sidebar.right.pane.tab'> & PropsRenderFactories;
/** Props of the review tab title. */
export type ReviewTabTitleProps = Pick<PropsRuntime<'sidebar.right.pane.tab.title'>, 'useTabInfo'> & PropsLocale<typeof NS>;
/**
 * Render the detail of the change request the tab's address names.
 * @param props - the tab facts and the Factory renderer.
 * @returns the review detail Factory occurrence.
 */
export declare function ReviewTabBody({ useTabInfo, renderFactorySlot }: ReviewTabBodyProps): ReactNode;
/**
 * Render the chip title of a review tab.
 * @param props - tab information and forge panel copy.
 * @returns the icon followed by the title.
 */
export declare function ReviewTabTitle({ useTabInfo, t }: ReviewTabTitleProps): ReactNode;
//# sourceMappingURL=ReviewTab.d.ts.map