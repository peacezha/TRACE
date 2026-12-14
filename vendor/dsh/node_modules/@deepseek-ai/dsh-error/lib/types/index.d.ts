/**
 * Harness error base with a stable machine-routable code and chained cause.
 * Package errors extend it so tool results and replay can retain failure class.
 * @module @deepseek-ai/dsh-error
 */
/**
 * Base class for all harness errors. Carries a `code` (stable, programmatic —
 * e.g. `NO_ADAPTER`, `INVALID_ARGS`) distinct from the
 * human-readable `message`, and supports `cause` chaining via the standard
 * `ErrorOptions`. `name` defaults to the subclass constructor name.
 */
export declare class HarnessError extends Error {
    /** Stable machine-routable failure class (e.g. `RATE_LIMIT`); route on this, never by parsing `message`. */
    readonly code: string;
    constructor(message: string, code: string, options?: ErrorOptions);
}
/**
 * Render one thrown value as readable text for a log line, tool result, or UI
 * message. An `Error` contributes its `message`, and another object with a
 * string `message` contributes that message; every other value is rendered as
 * JSON when it survives `JSON.stringify`, so a cancelled operation's reason
 * object reads as its fields instead of `[object Object]`.
 * @param error - thrown value, `AbortSignal.reason`, or rejected promise value.
 * @returns readable text, total even for hostile values that trap property reads or coercion.
 */
export declare function errorMessage(error: unknown): string;
//# sourceMappingURL=index.d.ts.map