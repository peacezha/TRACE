/** Home frame layer: a decorative canvas below the Conversation content, played by clicks on blank home space. */
import { type ReactNode } from 'react';
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { HeroFrameOwnerProps } from '@deepseek-ai/dsh-client-ui-conversation/client';
/** Frame owner state, the theme standard prop, and the wrapped content. */
export type PixelWhaleProps = HeroFrameOwnerProps & Pick<GlobalStandardProps, 'useTheme'> & {
    children: ReactNode;
};
/**
 * Wrap the Conversation scroll body; while the home is shown, paint the whale canvas below the Conversation content.
 * The canvas takes its ink from its computed color, so a theme switch or token override change repaints it.
 * @param props - the home state, the theme hook, and the wrapped scroll body.
 * @returns a layout-neutral frame around the children.
 */
export declare function PixelWhale({ hero, useTheme, children }: PixelWhaleProps): import("react").JSX.Element;
//# sourceMappingURL=PixelWhale.d.ts.map