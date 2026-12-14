import type { ReactNode } from 'react';
import type { SourceBodyProps } from './SourceBody.tsx';
/** Render loaded source with file-local search and copy controls.
 * @param props - source, path, locale, and document owner callbacks.
 * @returns the source editor and its controls.
 */
export declare function SourcePreview({ content, wrap, scrollportRef, path, t, useFindShortcut }: SourceBodyProps & {
    content: Extract<SourceBodyProps['content'], {
        kind: 'text';
    }>;
    path: string;
}): ReactNode;
//# sourceMappingURL=source-preview.d.ts.map