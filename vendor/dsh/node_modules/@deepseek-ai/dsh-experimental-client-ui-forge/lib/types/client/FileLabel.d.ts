/**
 * The label of a changed file in a file's header and the thread list: its name, then its directory in smaller subdued
 * type, each on one line that ends in an ellipsis when space runs out, with the complete path in a tooltip.
 */
import type { ReactNode } from 'react';
/**
 * Render a changed file's name and directory. The directory takes only the space the name leaves and shortens at its
 * end; it shows nothing once fewer than {@link DIRECTORY_FLOOR} of its characters fit. The name then shortens at its
 * end. Assistive technology reads the complete path.
 * @param props.path - the file's path in the repository.
 * @param props.tooltip - the hover text, such as both paths of a renamed file; defaults to the path.
 * @param props.className - class of the outer element, which callers size within their row.
 * @returns the label.
 */
export declare function FileLabel({ path, tooltip, className }: {
    readonly path: string;
    readonly tooltip?: string | undefined;
    readonly className?: string | undefined;
}): ReactNode;
//# sourceMappingURL=FileLabel.d.ts.map