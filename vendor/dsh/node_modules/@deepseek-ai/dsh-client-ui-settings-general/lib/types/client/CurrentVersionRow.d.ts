import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { DesktopChannelSource } from './desktop-channel-source.ts';
/** Channel observation and optional Desktop unlock action injected into CurrentVersionRow. */
export interface CurrentVersionRowInjected {
    hooks: {
        channel: DesktopChannelSource['store'];
    };
    unlock?: () => Promise<void>;
}
/** Props for CurrentVersionRow in Web (inactive channel store, no unlock) and Desktop (live channel store + unlock). */
export type CurrentVersionRowProps = PropsRuntime<'settings.general.group.updates.item'> & PropsLocale<'settings'> & InjectFace<CurrentVersionRowInjected>;
/**
 * Render the version embedded by the client build; clicking 5 times in Desktop opens the unlock confirmation.
 * @param props - runtime share, localized copy, and channel observation with optional Desktop unlock controls.
 * @returns the current release label and confirmation modal, or nothing when build metadata is absent.
 */
export declare function CurrentVersionRow({ t, useChannel, unlock }: CurrentVersionRowProps): import("react").JSX.Element | null;
//# sourceMappingURL=CurrentVersionRow.d.ts.map