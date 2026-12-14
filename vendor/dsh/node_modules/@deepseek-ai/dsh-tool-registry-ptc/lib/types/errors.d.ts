/** Program execution failures reported by PTC. @module */
import { HarnessError } from '@deepseek-ai/dsh-llm';
/**
 * Host-only abort reason for an exhausted tool-call allowance; the excess call is never dispatched.
 * The registry recognizes this class at settlement and reports CODE_RUN_FAILED to the model.
 */
export declare class ToolCallLimitExceededError extends Error {
    /**
     * Describe the rejected call and how to correct the program.
     * @param limit - Timeout-derived maximum tool-call attempts for one program.
     * @param callNumber - One-based attempt rejected without invoking the tool.
     * @param callsPerMinute - Attempts granted per minute of program timeout.
     * @param toolName - Program tool name.
     */
    constructor(limit: number, callNumber: number, callsPerMinute: number, toolName: string);
}
/**
 * Every {@link CodeRunFailedError} code:
 * - `CODE_RUN_FAILED`: the program run failed, or the runtime rejected it without its own error code.
 * - `CODE_RUN_UNAVAILABLE`: the registry was disposed before the run started.
 */
export declare const CODE_RUN_ERROR_CODES: readonly ["CODE_RUN_FAILED", "CODE_RUN_UNAVAILABLE"];
/** One {@link CodeRunFailedError} code. */
export type CodeRunErrorCode = typeof CODE_RUN_ERROR_CODES[number];
/**
 * Thrown by `run_code` when the program run itself failed — a program
 * exception, a budget expiry, a runtime-local abort, or substrate death — or
 * could not start. Caller cancellation uses the shared `AbortError` /
 * `ABORTED` tool outcome. Extends {@link HarnessError} with a code from
 * {@link CODE_RUN_ERROR_CODES}; the registry's execution pipeline converts it
 * into a structured `isError` result with the failure kind. Captured text and
 * images accompany the original diagnostic; outer result replacements remain
 * authoritative.
 */
export declare class CodeRunFailedError extends HarnessError {
    readonly code: CodeRunErrorCode;
    constructor(message: string, code?: CodeRunErrorCode, options?: ErrorOptions);
}
/** A host reset is unsupported or failed; cleanup failures require an explicit retry. */
export declare class CodeResetFailedError extends HarnessError {
    constructor(message: string);
}
//# sourceMappingURL=errors.d.ts.map