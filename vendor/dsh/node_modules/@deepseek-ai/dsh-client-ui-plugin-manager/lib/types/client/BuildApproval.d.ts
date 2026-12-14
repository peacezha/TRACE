/** The request to allow the build scripts pnpm blocked, shown by a failed installation or update. */
import { type ReactNode } from 'react';
import type { Translate } from './presentation.ts';
/** Lists the pending build scripts with the consequence of allowing them, and retries with them allowed. */
export declare function BuildApproval({ names, t, onApprove }: {
    /** The pending `allowBuilds` keys the Host reported. */
    readonly names: readonly string[];
    readonly t: Translate;
    readonly onApprove: () => void;
}): ReactNode;
//# sourceMappingURL=BuildApproval.d.ts.map