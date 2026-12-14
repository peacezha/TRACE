/**
 * Browser half of the browse directory-picker backend. Registers two Component
 * Factories backed by the package-local in-app directory dialog (figma
 * `Harness` 813-23126 family): `directory.browser.web` adapts it to the Host's
 * `directoryPicker/list`/`directoryPicker/createDirectory` primitives for
 * workspace directory flows, and `directory.browser.dialog` offers the same
 * dialog to an owner with its own listing source. This package occupies no
 * slot by itself: the definitions are registered unconditionally, and
 * `dsh-host-directory-picker-auto`'s browser half selects the browse provider
 * at boot. The dialog's copy is locale-registered here — the flow package
 * owns its own strings.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis';
import type { DirectoryFlowOwnerProps } from '@deepseek-ai/dsh-client-ui-workspace/client';
import type { BrowseFlowInjected, DirectoryBrowserDialogProps } from './flow.ts';
import { NS } from './locales.ts';
export type { DirectoryBrowserDialogProps } from './flow.ts';
export type { DirectoryBrowserListing } from './DirectoryBrowser.tsx';
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
    interface SlotFactoryMap {
        /**
         * In-app browse picking interaction, from an owner's `open` request to its
         * one outcome. Input props are the owner conversation of a directory-flow
         * hole; the Factory injects the Host listing/creation primitives and its
         * own copy. A confirmed directory reaches `onPicked`, dismissal reaches
         * `onCancel`, and browse failures stay inside the dialog's alert surfaces
         * rather than driving `onError`.
         */
        'directory.browser.web': {
            scope: 'root';
            props: DirectoryFlowOwnerProps;
            inject: BrowseFlowInjected;
        };
        /**
         * Reusable in-app directory dialog for an owner with its own directory
         * source. Input props carry the listing call, optional child creation,
         * dialog state, and pick callbacks; the Factory injects its localized copy.
         * Nothing renders where the provider is not composed.
         */
        'directory.browser.dialog': {
            scope: 'root';
            props: DirectoryBrowserDialogProps;
            inject: {
                t: TranslateNS<typeof NS>;
            };
        };
    }
}
/** Required services (cordis fiber inject): the slot registry, workspace UI service, and locale. */
export declare const inject: string[];
/**
 * Client plugin body: register the dialog's dictionaries and both Factory
 * definitions, all owned by this plugin's fiber.
 * @param ctx - client root context.
 */
export declare function apply(ctx: ClientContext): void;
//# sourceMappingURL=index.d.ts.map