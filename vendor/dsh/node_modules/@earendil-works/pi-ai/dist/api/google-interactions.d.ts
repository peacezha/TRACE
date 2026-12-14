/**
 * Google Interactions API on the Google AI Ultra plan: `POST <baseUrl>/interactions:createPerUserQuota`, with
 * the OAuth access token in the `Authorization` header (set by the provider's auth).
 *
 * Stateless use only: every request sends `store: false` and the full conversation as typed steps
 * (`user_input`, `thought`, `function_call`, `function_result`, `model_output`). The response is an SSE
 * stream of step events (`step.start`, `step.delta`, `step.stop`) closed by `interaction.completed`.
 */
import type { SimpleStreamOptions, StreamFunction, StreamOptions } from "../types.ts";
import { type ResolvedGoogleThinkingLevel } from "./google-shared.ts";
export interface GoogleInteractionsOptions extends StreamOptions {
    toolChoice?: "auto" | "none" | "any";
    /** Sent as `generation_config.thinking_level`; omitted means the model default. */
    thinkingLevel?: ResolvedGoogleThinkingLevel;
}
export declare const stream: StreamFunction<"google-interactions", GoogleInteractionsOptions>;
export declare const streamSimple: StreamFunction<"google-interactions", SimpleStreamOptions>;
//# sourceMappingURL=google-interactions.d.ts.map