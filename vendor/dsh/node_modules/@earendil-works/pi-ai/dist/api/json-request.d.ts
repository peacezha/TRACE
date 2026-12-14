import type { AnyModel, ProviderRequestOptions, Usage } from "../types.ts";
/** An HTTP failure in the shape `retryProviderRequest` and `normalizeProviderError` understand. */
export interface JsonHttpError extends Error {
    status: number | undefined;
    headers: Headers | undefined;
    body: string;
}
export declare function isRecord(value: unknown): value is Record<string, unknown>;
/**
 * Posts one JSON provider request with bearer auth, `onPayload`/`onResponse` hooks, a fresh
 * timeout per attempt, and provider retries. Returns the parsed response body; throws on failure.
 * `noRetryStatuses` lists HTTP statuses that fail at once although they are normally retried.
 */
export declare function postJsonRequest<TModel extends AnyModel>(label: string, url: URL, model: TModel, body: unknown, options: ProviderRequestOptions<TModel> | undefined, noRetryStatuses?: readonly number[]): Promise<unknown>;
/**
 * Parses a canonical pi `Usage` object returned by `pi-decision` / `pi-image` backends.
 * Trusts a provider-reported `cost.total` when present; otherwise computes cost from the model catalog.
 */
export declare function parsePiUsage(value: unknown, model: AnyModel): Usage | undefined;
//# sourceMappingURL=json-request.d.ts.map