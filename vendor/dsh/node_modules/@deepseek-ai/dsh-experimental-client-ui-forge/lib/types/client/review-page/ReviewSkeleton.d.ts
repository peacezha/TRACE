/**
 * Skeletons of the review page's detail, drawn while a change request, its description, or its activity is read.
 * Each row is as tall as the content it stands for, so the content replaces it without moving what follows.
 */
import type { ReactNode } from 'react';
/**
 * Draw the title, the line under it, and the tabs of a change request that is not read yet.
 * @returns the three rows, hidden from assistive technology.
 */
export declare function HeaderSkeleton(): ReactNode;
/**
 * Draw the lines of a description that is not read yet.
 * @returns the lines, hidden from assistive technology.
 */
export declare function DescriptionSkeleton(): ReactNode;
/**
 * Draw the rows of an activity that is not read yet: two lines, a comment card, and one more line.
 * @returns the rows, hidden from assistive technology.
 */
export declare function ActivitySkeleton(): ReactNode;
/**
 * Draw the blocks of a status column that is not read yet.
 * @returns the blocks, hidden from assistive technology.
 */
export declare function StatusSkeleton(): ReactNode;
//# sourceMappingURL=ReviewSkeleton.d.ts.map