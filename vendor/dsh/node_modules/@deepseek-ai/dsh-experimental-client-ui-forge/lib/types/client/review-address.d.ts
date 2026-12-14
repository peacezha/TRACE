/**
 * The single change request review resource: its right-Sidebar tab type and
 * `dsh-resource://forge-review/<url>` address, which names only the change
 * request URL and no Session.
 */
import type { SidebarRightTabDefinition } from '@deepseek-ai/dsh-client-ui-sidebar-right/client';
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { NS } from './locales.ts';
/** Kind of the single change request review tab. */
export declare const REVIEW_KIND = "forge-review";
/** Registry id of the review tab type, also the key its body and title register under. */
export declare const REVIEW_ID = "@deepseek-ai/dsh-experimental-client-ui-forge/review";
/**
 * Mint the address of one change request's review detail.
 * @param url - web URL of the change request.
 * @returns the `dsh-resource://forge-review/…` address.
 */
export declare function reviewAddress(url: string): string;
/**
 * Read the change request URL back out of a review address.
 * @param address - a resource address.
 * @returns the URL, or undefined for an address this package did not mint.
 */
export declare function parseReviewAddress(address: string): string | undefined;
/**
 * Name a review tab after the change request's number, or after the page when its URL names no number.
 * @param url - web URL of the change request.
 * @param t - forge panel copy.
 * @returns the title in the current language.
 */
export declare function reviewTitle(url: string, t: TranslateNS<typeof NS>): string;
/**
 * The review type's registry definition.
 * @param t - forge panel copy, read on every title call.
 * @returns the definition to register.
 */
export declare function reviewDefinition(t: TranslateNS<typeof NS>): SidebarRightTabDefinition;
//# sourceMappingURL=review-address.d.ts.map