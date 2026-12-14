import type { ReactElement } from 'react';
import type { DirectoryFlowOwnerProps } from '@deepseek-ai/dsh-client-ui-workspace/client';
/** Injected face: the native chooser call the flow drives (bound in apply's closure). */
export interface NativeFlowInjected {
    /** Open the local desktop or Host single-directory chooser. */
    pick: () => Promise<string | null>;
}
/** The definition reads only its input props (owner conversation) and injected face. */
export type NativeDirectoryFlowProps = DirectoryFlowOwnerProps & NativeFlowInjected;
/**
 * Renderless definition component: each rising `open` edge runs exactly one pick and
 * reports exactly one outcome; the ref arms once per open so re-renders (and
 * an adoption keeping `open` true while `busy`) never launch a second
 * chooser. The owner withdrawing `open` re-arms the next request.
 * @param props - owner conversation plus the injected pick call.
 * @returns nothing — the native chooser renders on the host display.
 */
export declare function NativeDirectoryFlow(props: NativeDirectoryFlowProps): ReactElement | null;
//# sourceMappingURL=flow.d.ts.map