/**
 * Where a comment saved in this browser shows after the code it was written on changed: under its own lines while they
 * still read the same, wherever they moved, and otherwise at the place those lines had in the code around them.
 */
import type { ForgeDiffFile } from '../types.ts';
import type { FileSides } from './highlight-context.ts';
import type { ReviewThread } from './review-queue.ts';
import { type ReviewComment } from './review.ts';
/** Where a saved comment shows in the current diff of its file. */
export interface ReviewPlacement {
    /** Line of the comment's side whose row the comment follows; the diff may no longer draw it. */
    readonly line: number;
    /** Whether a commented line no longer reads as it did when the comment was written. */
    readonly outdated: boolean;
}
/** One saved comment with its place. */
export interface PlacedReview {
    readonly thread: ReviewThread;
    readonly place: ReviewPlacement;
}
/**
 * Find where a saved comment shows in the current diff of its file. A comment whose lines all read as written follows
 * them to their current numbers. Otherwise it is outdated and takes the place its lines had: the last current line
 * before the next line of its saved hunk that is still there, else the nearest such line before it, else its own
 * earlier number.
 * @param comment - the saved comment with the hunk it was written on.
 * @param file - the file's current diff.
 * @param sides - every line of both sides once the file's text was read; without it only the hunks' lines are known,
 * so a commented line that is now unchanged and outside every hunk counts as outdated.
 * @returns the line to show the comment under and whether it is outdated.
 */
export declare function placeReview(comment: ReviewComment, file: ForgeDiffFile, sides: FileSides | undefined): ReviewPlacement;
/**
 * Place the saved comments of one file.
 * @param threads - the file's saved comments in stored order.
 * @param file - the file's current diff.
 * @param sides - every line of both sides once the file's text was read.
 * @returns each comment with its place, by the line it follows, then by the line it was written on, then in stored order.
 */
export declare function placeReviews(threads: readonly ReviewThread[], file: ForgeDiffFile, sides: FileSides | undefined): PlacedReview[];
//# sourceMappingURL=review-place.d.ts.map