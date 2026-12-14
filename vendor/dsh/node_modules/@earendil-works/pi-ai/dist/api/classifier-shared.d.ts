import type { ClassifierApi, ClassifierModel, ClassifierOptions, Usage } from "../types.ts";
import { isRecord, type JsonHttpError } from "./json-request.ts";
export { isRecord };
/** An HTTP failure in the shape `retryProviderRequest` and `normalizeProviderError` understand. */
export type ClassifierHttpError = JsonHttpError;
export declare function requiredNumber(label: string, value: unknown, field: string): number;
/**
 * Posts one JSON classifier request with bearer auth, `onPayload`/`onResponse` hooks, a fresh
 * timeout per attempt, and provider retries. Returns the parsed response body; throws on failure.
 * `noRetryStatuses` lists HTTP statuses that fail at once although they are normally retried.
 */
export declare function postClassifierRequest(label: string, url: URL, model: ClassifierModel<ClassifierApi>, body: unknown, options: ClassifierOptions | undefined, noRetryStatuses?: readonly number[]): Promise<unknown>;
/**
 * Usage from a `{ input_tokens, output_tokens }` object, priced from the model catalog like chat
 * usage. A missing or malformed usage object leaves the result without usage instead of failing it.
 * `input_tokens_details.cached_tokens` and `cache_write_tokens` are included in `input_tokens`, as
 * in the Responses API, so they are split out of `input`.
 */
export declare function parseClassifierUsage(value: unknown, model: ClassifierModel<ClassifierApi>): Usage | undefined;
//# sourceMappingURL=classifier-shared.d.ts.map