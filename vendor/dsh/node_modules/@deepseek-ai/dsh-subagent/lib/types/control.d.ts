/**
 * Browser-facing subagent request validation and stable control failures.
 *
 * @module @deepseek-ai/dsh-subagent
 */
import type { SessionId } from '@deepseek-ai/dsh-session';
import { z } from 'zod';
declare const CONTROL_ID_SCHEMAS: {
    readonly 'subagent.prompt': z.ZodObject<{
        childSessionId: z.ZodString;
        delivery: z.ZodEnum<{
            queue: "queue";
            steer: "steer";
        }>;
    }, z.core.$strip>;
    readonly 'subagent.interrupt': z.ZodObject<{
        childSessionId: z.ZodString;
    }, z.core.$strip>;
    readonly 'subagent.selectModel': z.ZodObject<{
        childSessionId: z.ZodString;
        provider: z.ZodString;
        model: z.ZodString;
        reasoningEffort: z.ZodOptional<z.ZodString>;
    }, z.core.$strip>;
};
/**
 * Apply the subagent payload checks that are stricter than generated
 * branded-string codecs.
 * @param method - method name carried in the failure message.
 * @param payload - decoded control fields to validate.
 * @throws {RemoteError} `gateway/bad-request` with the original Zod issues.
 */
export declare function validateControlRequest(method: keyof typeof CONTROL_ID_SCHEMAS, payload: unknown): void;
/**
 * Refuse one continuation prompt without exposing provider detail: admission
 * failures the caller can act on keep their own code, everything else is
 * internal.
 * @param error - the thrown value.
 * @param childSessionId - the addressed child.
 * @param signal - the caller's cancellation.
 * @returns Never — the refusal is thrown.
 * @throws {RemoteError} always.
 */
export declare function rejectPrompt(error: unknown, childSessionId: SessionId, signal: AbortSignal): never;
/**
 * Report selection failures while preserving an uncertain persistence outcome.
 * @param error - failure from model selection or its durability barrier.
 * @param childSessionId - addressed child.
 * @param signal - caller cancellation before recording.
 * @returns Never — the refusal is thrown.
 * @throws {RemoteError} always; persistence uncertainty takes precedence over cancellation.
 */
export declare function rejectModelSelection(error: unknown, childSessionId: SessionId, signal: AbortSignal): never;
export {};
//# sourceMappingURL=control.d.ts.map