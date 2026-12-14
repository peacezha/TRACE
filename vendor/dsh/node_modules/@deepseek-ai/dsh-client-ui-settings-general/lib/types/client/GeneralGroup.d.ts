/** Group bodies render their declared preferences without duplicating card chrome. */
import type { PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { SettingsGeneralGroupItemSlot } from '@deepseek-ai/dsh-client-ui-settings/client';
type GroupProps<K extends 'settings.general.item' | SettingsGeneralGroupItemSlot> = PropsRuntime<'settings.general.group'> & PropsRenderSlots<K>;
/** @param props - authorized legacy item renderer. @returns the default preferences. */
export declare function GeneralGroup({ renderSlot }: GroupProps<'settings.general.item'>): import("react").ReactNode;
/** @param props - authorized display renderer. @returns the session display preferences. */
export declare function DisplayGroup({ renderSlot }: GroupProps<'settings.general.group.display.item'>): import("react").ReactNode;
/** @param props - authorized interaction renderer. @returns the interaction preferences. */
export declare function InteractionGroup({ renderSlot }: GroupProps<'settings.general.group.interaction.item'>): import("react").ReactNode;
/** @param props - authorized notifications renderer. @returns the available notification preferences. */
export declare function NotificationsGroup({ renderSlot }: GroupProps<'settings.general.group.notifications.item'>): import("react").ReactNode;
/** @param props - authorized data renderer. @returns the data preferences. */
export declare function DataGroup({ renderSlot }: GroupProps<'settings.general.group.data.item'>): import("react").ReactNode;
/** @param props - authorized updates renderer. @returns release and update preferences. */
export declare function UpdatesGroup({ renderSlot }: GroupProps<'settings.general.group.updates.item'>): import("react").ReactNode;
export {};
//# sourceMappingURL=GeneralGroup.d.ts.map