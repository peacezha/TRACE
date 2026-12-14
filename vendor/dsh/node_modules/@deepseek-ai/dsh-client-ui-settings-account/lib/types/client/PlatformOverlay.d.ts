import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { PlatformPage } from './platform-pages.ts';
/** Non-secret commands supplied by the desktop application preload. */
export interface PlatformBridge {
    /** @param page - supported Platform destination. @param bounds - viewport rectangle. @returns after document load. */
    open(this: void, page: PlatformPage, bounds: {
        x: number;
        y: number;
        width: number;
        height: number;
    }): Promise<void>;
    /** @param bounds - viewport rectangle. @returns after native bounds update. */
    setBounds(this: void, bounds: {
        x: number;
        y: number;
        width: number;
        height: number;
    }): Promise<void>;
    /** @returns after the native document is destroyed. */
    close(this: void): Promise<void>;
}
/** Native commands, localized copy, and return action of the Platform container. */
interface PlatformLayerProps {
    bridge: PlatformBridge;
    page: PlatformPage;
    backLabel: string;
    loadingLabel: string;
    failureLabel: string;
    retryLabel: string;
    onClose: () => void;
}
/**
 * @param props - native commands, localized copy, return action, and the owner's application document portal.
 * @returns full-window Platform container in the application document's body.
 */
export declare function PlatformOverlay({ Portal, ...props }: PlatformLayerProps & {
    Portal: ReturnType<GlobalStandardProps['useDocumentPortal']>;
}): import("react").JSX.Element;
export {};
//# sourceMappingURL=PlatformOverlay.d.ts.map