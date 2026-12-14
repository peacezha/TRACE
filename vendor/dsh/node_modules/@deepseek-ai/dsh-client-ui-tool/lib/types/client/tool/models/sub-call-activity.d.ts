/**
 * Hard-coded grouping of the built-in tools into activities, and the activity a program call's
 * sub-calls share. The program call's header row names that activity.
 */
import type { ToolCallBlock } from '@deepseek-ai/dsh-client-ui-chat/client';
/**
 * What a group of related tools does; each has a `tool.activity.*` title and a header-row icon.
 * Every built-in tool that has no activity here leaves the program call untitled, which shows the
 * generic "Tool call" row instead.
 */
export type SubCallActivity = 'read' | 'search' | 'edit' | 'commands' | 'web' | 'agents' | 'plan' | 'questions' | 'tasks' | 'sessions' | 'computer' | 'browser' | 'messages' | 'skills' | 'deliverables' | 'plugins' | 'workflows';
/**
 * Name the one activity every sub-call of a program call belongs to.
 * @param subCalls - The program call's direct sub-calls, in any stage.
 * @returns That activity; undefined when the sub-calls belong to different activities, when one
 * of them is a tool without an activity, or when there are none.
 */
export declare function sharedSubCallActivity(subCalls: readonly ToolCallBlock[]): SubCallActivity | undefined;
//# sourceMappingURL=sub-call-activity.d.ts.map