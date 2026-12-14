import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store';
import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client';
/** Winning group identities and resolved labels, in display order. */
export interface GeneralSectionInjected {
    hooks: {
        groups: ObservableSnapshot<readonly {
            id: string;
            label: string;
        }[]>;
    };
}
/** Page owner, localized title, group ledger snapshot, and group renderer. */
export type GeneralSectionComponentProps = PropsRuntime<'settings.section'> & PropsRenderSlots<'settings.general.group'> & PropsLocale<'settings'> & InjectFace<GeneralSectionInjected>;
/**
 * Render the registered groups with uniform title, card, and spacing treatments.
 * @param props - page title, ordered group identities, and authorized group renderer.
 * @returns the General Settings page.
 */
export declare function GeneralSection({ renderSlot, useGroups, t }: GeneralSectionComponentProps): import("react").JSX.Element;
//# sourceMappingURL=GeneralSection.d.ts.map