/** Native controls and font warnings in the owning document toolbar. */
import type { ReactNode } from 'react';
import type { PropsLocale, PropsRuntime, PropsStore, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { OfficeStore } from './store.ts';
/** Office toolbar inputs share the body’s conversion result. */
export type OfficeFontActionProps = PropsRuntime<'sidebar.right.tab.document.action'> & PropsStore<OfficeStore> & PropsLocale<'sidebarOffice'> & PropsRenderSlots<'sidebar.right.tab.document.office.native.action'>;
/**
 * Show native actions and font details for the currently loaded Office revision.
 * @param props - toolbar revision, tab reader, Office store, document portal, and localized copy.
 * @returns native header controls and any settled conversion font warning.
 */
export declare function OfficeFontAction({ content, useTabInfo, useStore, useDocumentPortal, t, renderSlot }: OfficeFontActionProps): ReactNode;
//# sourceMappingURL=OfficeFontAction.d.ts.map