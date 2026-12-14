/** The `settings.section.view` Factory: one settings page entry, wherever a surface shows it. */
import type { ReactNode } from 'react';
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client';
/**
 * Render the requested entry with the caller's leave action.
 * @param props - the caller's entry id and leave action, plus the declared child render share.
 * @returns the entry, or nothing when no entry has that id.
 */
export declare function SettingsSectionView({ id, close, renderSlot }: FactoryComponentPropsOf<'settings.section.view'>): ReactNode;
//# sourceMappingURL=SettingsSectionView.d.ts.map