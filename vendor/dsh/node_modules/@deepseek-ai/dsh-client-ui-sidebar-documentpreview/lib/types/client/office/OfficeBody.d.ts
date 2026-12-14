/** Office presents retained conversion results and font notices around the shared PDF view. */
import { type ReactNode } from 'react';
import type { PropsLocale, PropsRenderSlots, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { TabId } from '@deepseek-ai/dsh-client-ui-dockkit/client';
import type { UseSidebarRightTabInfo } from '@deepseek-ai/dsh-client-ui-sidebar-right/client';
import type { DocumentBodyOwner, DocumentPreviewProps, DocumentContent } from '../document/contract.ts';
import type { OfficeLoadInjected } from './face.ts';
import type { OfficeStore } from './store.ts';
/** Inputs of the optional native Office renderer; the document preview keeps the format-specific fallback. */
export interface OfficeNativeOwner extends Pick<DocumentBodyOwner, 'resourceAddress' | 'content'> {
    /**
     * Report that native rendering of this owner's content revision cannot open or stopped rendering after opening; call
     * it from an event or failure callback, never during render. The owner replaces this slot with the format-specific
     * fallback until the content revision changes, including through reload. Calls for a superseded revision or a closed
     * tab are ignored. The reference stays stable for one tab occurrence and revision.
     */
    readonly onNativeUnavailable: () => void;
}
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
    interface SlotMap {
        /** Native controls alongside the shared document reload action. */
        'sidebar.right.tab.document.office.native.action': {
            kind: 'single';
            scope: 'session';
            owner: {
                readonly content: DocumentContent;
            };
            hookContext: UseSidebarRightTabInfo;
            inject: {
                hooks: {
                    tabInfo: SlotHookFactory<'sidebar.right.tab.document', UseSidebarRightTabInfo>;
                };
            };
        };
        /**
         * Optional Desktop renderer for DOCX, XLSX, and PPTX sources. The owner renders the format-specific fallback itself:
         * without a registration, for other formats, and after the renderer reports that native rendering cannot open
         * or stopped rendering after opening.
         */
        'sidebar.right.tab.document.office.native': {
            kind: 'single';
            scope: 'session';
            owner: OfficeNativeOwner;
            hookContext: UseSidebarRightTabInfo;
            inject: {
                hooks: {
                    tabInfo: SlotHookFactory<'sidebar.right.tab.document', UseSidebarRightTabInfo>;
                };
            };
        };
        /** Browser workbook presentation used after native rendering fails. */
        'sidebar.right.tab.document.office.spreadsheet': {
            kind: 'keyed';
            scope: 'session';
            owner: DocumentBodyOwner;
            hookContext: UseSidebarRightTabInfo;
            inject: {
                hooks: {
                    tabInfo: SlotHookFactory<'sidebar.right.tab.document', UseSidebarRightTabInfo>;
                };
            };
        };
        /** PDF presentation supplied with Office-owned converted bytes. */
        'sidebar.right.tab.document.office.pdf': {
            kind: 'keyed';
            scope: 'session';
            owner: DocumentBodyOwner;
            hookContext: UseSidebarRightTabInfo;
            inject: {
                hooks: {
                    tabInfo: SlotHookFactory<'sidebar.right.tab.document', UseSidebarRightTabInfo>;
                };
            };
        };
    }
}
/** Office loading callbacks supplied by the registration's services. */
export interface OfficeBodyInjected extends OfficeLoadInjected {
    /** @param tab - owning tab. @param signal - tab lifetime, including hidden bodies. */
    readonly retainTab: (tab: TabId, signal: AbortSignal) => void;
}
/** Office body inputs and its private fallback views. */
export type OfficeBodyProps = DocumentPreviewProps & PropsStore<OfficeStore> & OfficeBodyInjected & PropsLocale<'sidebarOffice'> & PropsRenderSlots<'sidebar.right.tab.document.office.pdf' | 'sidebar.right.tab.document.office.native' | 'sidebar.right.tab.document.office.spreadsheet'>;
/** Offer Desktop native rendering while retaining the existing PDF and spreadsheet implementations.
 * @param props - Versioned document request and renderer-owned fallback state.
 * @returns Native body when registered and available for this revision, otherwise the format-specific fallback.
 */
export declare function OfficeBody(props: OfficeBodyProps): ReactNode;
//# sourceMappingURL=OfficeBody.d.ts.map