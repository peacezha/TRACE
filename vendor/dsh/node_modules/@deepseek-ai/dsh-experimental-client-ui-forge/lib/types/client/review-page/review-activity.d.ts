/**
 * The summary tab's activity helpers: its rows, with every run of commits as one, and which comment texts start cut
 * short.
 */
import type { ChangeRequestActivityItem } from '@deepseek-ai/dsh-experimental-forge/types';
/** A commit of the activity. */
export type ActivityCommit = Extract<ChangeRequestActivityItem, {
    readonly kind: 'commit';
}>;
/** An activity item other than a commit. */
export type ActivityEvent = Exclude<ChangeRequestActivityItem, ActivityCommit>;
/**
 * One row of the activity: an item other than a commit, or the commits that follow one another. `key` tells the rows of
 * one activity apart and stays the same when a later read adds or drops other rows.
 */
export type ActivityEntry = {
    readonly kind: 'commits';
    readonly key: string;
    readonly commits: readonly [ActivityCommit, ...ActivityCommit[]];
} | {
    readonly kind: 'item';
    readonly key: string;
    readonly item: ActivityEvent;
};
/**
 * Lay the activity out as rows.
 * @param items - the activity, oldest first.
 * @returns the rows in the same order, with every run of consecutive commits as one row.
 */
export declare function activityEntries(items: readonly ChangeRequestActivityItem[]): readonly ActivityEntry[];
/**
 * Whether a comment text starts cut short, with a control that shows the rest.
 * @param body - Markdown source of the comment.
 * @returns whether it is longer than the text that shows whole.
 */
export declare function longBody(body: string): boolean;
//# sourceMappingURL=review-activity.d.ts.map