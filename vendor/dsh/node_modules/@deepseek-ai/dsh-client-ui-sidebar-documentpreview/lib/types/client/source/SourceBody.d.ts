import type { ReactNode } from 'react';
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store';
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { DocumentPreviewProps } from '../document/contract.ts';
/** Platform keycaps and modifier of the registered Find in file shortcut. */
export interface FindShortcut {
    readonly keys: readonly string[];
    readonly modifier: 'meta' | 'control';
}
/** Registered find shortcut; undefined while the keyboard registry is not mounted. */
export interface SourceInjected {
    hooks: {
        findShortcut: ObservableSnapshot<FindShortcut | undefined>;
    };
}
/** Document owner props, this renderer's localized controls, and its find shortcut. */
export type SourceBodyProps = DocumentPreviewProps & PropsLocale<'sidebarSourcePreview'> & InjectFace<SourceInjected>;
/** @param props - accumulated file contents and framework props. @returns source preview, or nothing for non-text contents. */
export declare function SourceBody(props: SourceBodyProps): ReactNode;
//# sourceMappingURL=SourceBody.d.ts.map