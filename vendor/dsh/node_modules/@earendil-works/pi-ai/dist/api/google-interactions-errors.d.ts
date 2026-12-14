/**
 * Error responses of the Google AI Ultra plan endpoint (`:createPerUserQuota`), turned into messages for the user.
 *
 * The message is always Google's own text, plus a hint where that text does not say what to do (sign in again,
 * upgrade, switch model). Only 429s need a retry decision: a per-minute limit is retried, while the monthly allowance
 * (one pool shared by all plan models) or a model the plan does not include must fail at once. Other statuses are not
 * retried by the shared retry rules anyway.
 *
 * Bodies come in three shapes: a JSON object, a JSON array of `google.rpc.Status` objects (401 and gateway 403s),
 * and an SSE `event: error` frame (some errors of streaming requests).
 */
/** What the user sees, and whether the request fails at once instead of going through the shared retry rules. */
export interface GoogleInteractionsError {
    message: string;
    final: boolean;
}
/** Classify a non-2xx response: Google's message plus a hint, and whether a 429 must not be retried. */
export declare function classifyGoogleInteractionsError(input: {
    status: number;
    headers: Headers;
    body: string;
    modelId: string;
}): GoogleInteractionsError;
//# sourceMappingURL=google-interactions-errors.d.ts.map