import type { ReactElement } from 'react';
import type { DirectoryListing } from '@deepseek-ai/dsh-api-remotes/client';
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { DirectoryFlowOwnerProps } from '@deepseek-ai/dsh-client-ui-workspace/client';
import { type DirectoryBrowserCreate, type DirectoryBrowserProps } from './DirectoryBrowser.tsx';
import type { NS } from './locales.ts';
/** Injected face: the browse wire calls and copy the dialog drives (bound in apply's closure). */
export interface BrowseFlowInjected {
    /** List one directory level through the Host; absent path means the Host home. */
    listDirectory: (path?: string, signal?: AbortSignal) => Promise<DirectoryListing>;
    /** Create one child directory under an existing parent. */
    createDirectory: (path: string, name: string) => Promise<string>;
    /** Localized dialog copy (this package's namespace). */
    t: TranslateNS<typeof NS>;
}
/** The definition reads only its input props (owner conversation) and injected face. */
export type BrowseDirectoryFlowProps = DirectoryFlowOwnerProps & BrowseFlowInjected;
/**
 * Adapts a workspace directory-flow owner onto the dialog — a confirmed
 * directory is the picked path, dismissal is the cancellation. Browse failures
 * (unreadable targets, create conflicts) stay inside the dialog's own alert
 * surfaces, so the owner's `onError` arm is never driven here.
 * @param props - Factory input props (the owner conversation) plus the injected browse face.
 * @returns the dialog element (renders nothing while closed).
 */
export declare function BrowseDirectoryFlow(props: BrowseDirectoryFlowProps): ReactElement;
/**
 * Input props of the reusable `directory.browser.dialog` Factory: an owner with
 * its own directory source supplies the listing call, dialog state, and pick
 * callbacks. Copy is injected by the Factory; creation is offered only when
 * `createDirectory` is present.
 */
export interface DirectoryBrowserDialogProps {
    /** Dialog visibility. */
    readonly open: boolean;
    /** The owner's confirm is in flight: Open disables, the view freezes. */
    readonly busy: boolean;
    /** List one level of the owner's directory source; absent path means that source's home. */
    readonly listDirectory: DirectoryBrowserProps['listDirectory'];
    /** Optional child-directory creation in the owner's source. */
    readonly createDirectory?: DirectoryBrowserCreate['directory'];
    /** The operator confirmed a directory. */
    readonly onOpen: DirectoryBrowserProps['onOpen'];
    /** Close without picking. */
    readonly onClose: DirectoryBrowserProps['onClose'];
}
/** Definition props: the owner's input plus the labels this package injects. */
export type DirectoryBrowserDialogDefinitionProps = DirectoryBrowserDialogProps & {
    readonly t: TranslateNS<typeof NS>;
};
/**
 * Definition of the reusable `directory.browser.dialog` Component Factory. It
 * renders the package-local DirectoryBrowser over any owner-provided listing
 * source; owners reach it through the slot renderer, never by importing the
 * component.
 * @param props - owner input props plus the injected namespace translator.
 * @returns the dialog element (renders nothing while closed).
 */
export declare function DirectoryBrowserDialog(props: DirectoryBrowserDialogDefinitionProps): ReactElement;
//# sourceMappingURL=flow.d.ts.map