import type { AssistantMessage } from "../types.ts";
/** Returns OpenRouter's `native_finish_reason` from a streamed chat completion choice, when present. */
export declare function readOpenRouterNativeFinishReason(choice: object): string | undefined;
/**
 * Records a native finish reason that differs from `finishReason` on a message whose stop reason was
 * already mapped from `finishReason`: `rawStopReason` becomes e.g. "stop.MALFORMED_RESPONSE" (the
 * format of openai-responses' "incomplete.max_output_tokens"), and an error message gets the native
 * reason appended. The stop reason itself is unchanged.
 */
export declare function applyOpenRouterNativeFinishReason(message: AssistantMessage, finishReason: string, nativeReason: string): void;
/**
 * Turns an OpenRouter `stop` with `native_finish_reason: "MALFORMED_RESPONSE"` and no visible output
 * into a retryable error.
 *
 * OpenRouter reports Gemini's transient `MALFORMED_RESPONSE` as `finish_reason: "stop"` when
 * reasoning has already streamed, which would otherwise end the turn silently with only a thinking
 * block. Matching `malformed_response` directly avoids maintaining OpenRouter's unpublished
 * clean-stop mapping; other empty stops keep `stop` with `rawStopReason` recorded for diagnostics.
 * The message matches the retry pattern for OpenRouter's own "Provider returned an empty response".
 */
export declare function flagOpenRouterEmptyStop(message: AssistantMessage, nativeReason: string): void;
//# sourceMappingURL=openrouter-finish-reason.d.ts.map