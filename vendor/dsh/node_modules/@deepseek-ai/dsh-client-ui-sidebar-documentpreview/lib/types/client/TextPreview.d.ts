import type { ReactNode } from 'react';
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store';
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRenderSlots, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { TextInjected } from './face.ts';
import type { TextStore } from './store.ts';
import type { DocumentPreviewDefinition } from './document/registry.ts';
export { linesOf, loadedPages, lastLineLoaded, scrollToLine } from './text/lines.ts';
export type { LoadedPage } from './text/lines.ts';
/** Private registration inputs; the framework binds each `hooks` source to its `use<Name>` hook. */
export interface TextPreviewInjected extends TextInjected {
    readonly hooks: {
        /** The registered document renderers, bound to `useDocumentPreviews`. */
        readonly documentPreviews: ObservableSnapshot<readonly DocumentPreviewDefinition[]>;
        /** Whether the `files` page type is registered to show a directory, bound to `useDirectoryPreviews`. */
        readonly directoryPreviews: ObservableSnapshot<boolean>;
    };
}
/** The body's composed props: the tab, its navigation, the shared store and face, and copy. */
export type TextPreviewProps = PropsRuntime<'sidebar.right.pane.tab'> & PropsRenderSlots<'sidebar.right.tab.document' | 'sidebar.right.tab.document.action' | 'sidebar.right.tab.document.actions' | 'sidebar.right.tab.document.unpreviewable'> & PropsRenderFactories & PropsStore<TextStore> & InjectFace<TextPreviewInjected> & PropsLocale<'sidebarDocumentPreview'>;
/**
 * The text type's body, registered under `sidebar.right.pane.tab` as `text`.
 * @param props - composed slot props.
 * @returns the content read so far with its controls, or a progress line.
 */
export declare function TextPreview({ useTabInfo, useResource, useStore, actions, loadPage, reloadPages, loadAll, reloadAll, prepareRenderer, useDocumentPreviews, renderSlot, renderFactorySlot, t, addResource, setResources, useContextMenu, sessionId, useDirectoryPreviews, useSessions, }: TextPreviewProps): ReactNode;
//# sourceMappingURL=TextPreview.d.ts.map