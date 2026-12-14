/**
 * Advisory reminders for unfinished session todo lists that remain unchanged across model steps.
 * Activated by `dsh-tool-todo` when `config.reminder.enabled` is true.
 */
import type { Context } from '@deepseek-ai/cordis';
import { z as zod } from 'zod';
/** Model-facing name of the Todo replacement tool. */
export declare const TODO_WRITE_TOOL_NAME = "todo_write";
/** Default completed assistant messages required between Todo writes or reminders. */
export declare const DEFAULT_REMINDER_INTERVAL_STEPS = 64;
/** Default maximum character length for one complete model-visible reminder. */
export declare const DEFAULT_MAX_REMINDER_CHARS: number;
/** Minimum character cap required to retain fixed guidance and truncation marker. */
export declare const MIN_REMINDER_CHARS: number;
/** Runtime zod schema for one {@link TodoItem} projection entry. */
export declare const todoItemSchema: zod.ZodObject<{
    content: zod.ZodString;
    status: zod.ZodUnion<readonly [zod.ZodLiteral<"pending">, zod.ZodLiteral<"in_progress">, zod.ZodLiteral<"completed">]>;
}, zod.core.$strip>;
/** Resolved reminder configuration consumed when reminders are enabled. */
export interface ResolvedReminderConfig {
    intervalSteps: number;
    maxReminderChars: number;
}
/**
 * Register the host-only `todoReminder` projection unit and pre-step reminder injection.
 * @param ctx - plugin context carrying the tool registry, session projections, and agent events.
 * @param config - resolved interval and character-limit settings.
 * @returns when the projection registration is ready.
 */
export declare function installTodoReminder(ctx: Context, config: ResolvedReminderConfig): Promise<void>;
//# sourceMappingURL=reminder.d.ts.map