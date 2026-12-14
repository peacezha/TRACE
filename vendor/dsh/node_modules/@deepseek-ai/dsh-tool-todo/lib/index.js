import z from "@deepseek-ai/schemastery";
import { z as z$1 } from "zod";
import { ToolArgsError, ToolContextUnavailableError, defineTool } from "@deepseek-ai/dsh-tools";
import { createUserMessage } from "@deepseek-ai/dsh-llm";
//#region lib/types/reminder.js
/**
* Advisory reminders for unfinished session todo lists that remain unchanged across model steps.
* Activated by `dsh-tool-todo` when `config.reminder.enabled` is true.
*/
/** Model-facing name of the Todo replacement tool. */
const TODO_WRITE_TOOL_NAME = "todo_write";
/** Default maximum character length for one complete model-visible reminder. */
const DEFAULT_MAX_REMINDER_CHARS = 16 * 1024;
const REMINDER_SOURCE_NAME = "todo-reminder";
const REMINDER_PREFIX = [
	"<system-reminder>",
	"An open task list has remained unchanged while the work continued. Reconcile it with actual progress before proceeding when the list is still useful. Invoke `todo_write` with `todos` set to the entire replacement array: move finished work to `completed` as soon as it finishes, mark work currently underway `in_progress`, and leave later work `pending`. Rebuild the array when its items no longer match the task. If tracking adds no value, clear the recorded list with `todos: []`. Keep this maintenance note out of the response to the user.",
	"",
	"Current todo list:"
].join("\n");
const REMINDER_SUFFIX = "</system-reminder>";
const TRUNCATION_NOTICE = "[todo items outside this excerpt omitted; rebuild or clear the list instead of guessing their contents]";
/** Minimum character cap required to retain fixed guidance and truncation marker. */
const MIN_REMINDER_CHARS = [
	REMINDER_PREFIX,
	TRUNCATION_NOTICE,
	REMINDER_SUFFIX
].join("\n").length;
/** Runtime zod schema for one {@link TodoItem} projection entry. */
const todoItemSchema = z$1.object({
	content: z$1.string(),
	status: z$1.union([
		z$1.literal("pending"),
		z$1.literal("in_progress"),
		z$1.literal("completed")
	])
});
const todoReminderStateSchema = z$1.object({
	unfinishedTodos: z$1.array(todoItemSchema).nullable(),
	assistantMessagesSinceAnchor: z$1.number()
});
function renderReminder(todos, maxChars) {
	const lines = todos.map((todo, index) => `${index + 1}. [${todo.status}] ${JSON.stringify(todo.content)}`);
	const complete = [
		REMINDER_PREFIX,
		...lines,
		REMINDER_SUFFIX
	].join("\n");
	if (complete.length <= maxChars) return complete;
	const firstUnfinished = todos.findIndex((todo) => todo.status !== "completed");
	const before = lines.slice(0, firstUnfinished);
	const [anchor, ...after] = lines.slice(firstUnfinished);
	const kept = [];
	let chars = MIN_REMINDER_CHARS;
	const take = (line, prepend = false) => {
		const lineChars = `\n${line}`.length;
		if (chars + lineChars > maxChars) return false;
		if (prepend) kept.unshift(line);
		else kept.push(line);
		chars += lineChars;
		return true;
	};
	if (take(anchor)) {
		const adjacent = before.at(-1);
		if (adjacent !== void 0) if (take(adjacent, true)) before.pop();
		else before.length = 0;
		for (const line of after) if (!take(line)) break;
		for (const line of before.reverse()) if (!take(line, true)) break;
	}
	return [
		REMINDER_PREFIX,
		...kept,
		TRUNCATION_NOTICE,
		REMINDER_SUFFIX
	].join("\n");
}
/**
* Register the host-only `todoReminder` projection unit and pre-step reminder injection.
* @param ctx - plugin context carrying the tool registry, session projections, and agent events.
* @param config - resolved interval and character-limit settings.
* @returns when the projection registration is ready.
*/
async function installTodoReminder(ctx, config) {
	const { intervalSteps: interval, maxReminderChars } = config;
	const projectionReady = ctx.sessionProjections.register({
		key: "todoReminder",
		stateVersion: 1,
		stateSchema: todoReminderStateSchema,
		init: () => ({
			unfinishedTodos: null,
			assistantMessagesSinceAnchor: 0
		}),
		apply: (state, event) => {
			if (event.type === "todo/write") {
				const todos = event.data.todos;
				return {
					unfinishedTodos: todos.some((todo) => todo.status !== "completed") ? todos : null,
					assistantMessagesSinceAnchor: 0
				};
			}
			if (event.type === "user/message" && event.data.source.kind === REMINDER_SOURCE_NAME) return state.assistantMessagesSinceAnchor === 0 ? state : {
				...state,
				assistantMessagesSinceAnchor: 0
			};
			if (event.type === "assistant/message" && state.unfinishedTodos !== null) return {
				...state,
				assistantMessagesSinceAnchor: state.assistantMessagesSinceAnchor + 1
			};
			return state;
		}
	});
	ctx.on("agent/pre-step", async ({ agent, signal }, next) => {
		const projectionHandle = await projectionReady;
		ctx.fiber.assertActive();
		const decision = await next();
		if (decision.kind === "reject" || signal.aborted || ctx.tools.get("todo_write", agent) === void 0) return decision;
		const schedule = projectionHandle.stateOf(agent.session);
		const todos = schedule.unfinishedTodos;
		if (todos === null || schedule.assistantMessagesSinceAnchor < interval) return decision;
		const text = renderReminder(todos, maxReminderChars);
		return {
			...decision,
			messages: [...decision.messages, createUserMessage({
				content: [{
					type: "text",
					text
				}],
				source: {
					kind: REMINDER_SOURCE_NAME,
					form: "snapshot",
					sections: [{
						name: REMINDER_SOURCE_NAME,
						text
					}]
				}
			})]
		};
	}, { prepend: true });
	await projectionReady;
}
//#endregion
//#region lib/types/index.js
/**
* Model-facing whole-list replacement. Each call appends a `todo/write` snapshot to the calling
* agent's session; replay is last-write-wins, and UIs render from session events. A non-agent
* caller has no owning list and is rejected. Named exports preserve loader injection metadata.
* @module @deepseek-ai/dsh-tool-todo
*/
const name = "tool-todo";
const inject = ["tools", "sessionProjections"];
/** The valid {@link TodoItem} statuses, as a runtime set for input narrowing. */
const STATUSES = [
	"pending",
	"in_progress",
	"completed"
];
/** Schemastery configuration for the todo tool consumer. */
const Config = z.object({
	allowParallelInProgress: z.boolean().required(),
	reminder: z.object({
		enabled: z.boolean().default(false),
		intervalSteps: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(64),
		maxReminderChars: z.number().step(1).min(MIN_REMINDER_CHARS).max(Number.MAX_SAFE_INTEGER).default(DEFAULT_MAX_REMINDER_CHARS)
	}).default({})
});
const DESCRIPTION_HEAD = "Record and update a task list to plan multi-step work and show progress; skip it for trivial single-step tasks. Add one todo per concrete step before you start. ";
const DESCRIPTION_PARALLEL = "While work remains, keep the todos being worked on `in_progress`, several only when work runs in parallel. ";
const DESCRIPTION_SINGLE = "While work remains, keep exactly one todo `in_progress`. ";
const DESCRIPTION_TAIL = "Mark each todo `completed` as soon as it is done.";
/**
* The model-facing description for one activation. The active-status clause is the only part that
* varies, because it is the only instruction the parallel policy changes.
* @param allowParallel - whether several todos may be `in_progress` at once.
* @returns the composed tool description.
*/
function describe(allowParallel) {
	return DESCRIPTION_HEAD + (allowParallel ? DESCRIPTION_PARALLEL : DESCRIPTION_SINGLE) + DESCRIPTION_TAIL;
}
/**
* Validate the value constraints the ParameterSchemaSpec can't express and build the canonical {@link
* TodoItem}[]: trimmed non-empty unique content, and at most one `in_progress` item unless the
* deployment allows parallel work. The registry has already enforced the status enum and rejected
* unknown item keys (`additionalProperties: false` — the logged snapshot must equal what the model
* believes it wrote, so a nested/extended item shape fails loud at the schema boundary instead of
* silently flattening); the cast below records that guarantee.
* @param raw - the model-supplied list, already schema-checked.
* @param allowParallel - whether several items may be `in_progress` at once.
* @returns the canonical list.
*/
function toTodoList(raw, allowParallel) {
	const todos = [];
	const seen = /* @__PURE__ */ new Set();
	let active = 0;
	for (const [index, item] of raw.entries()) {
		const content = item.content.trim();
		if (content.length === 0) throw new ToolArgsError([`todos[${index}].content must be a non-empty string`]);
		if (seen.has(content)) throw new ToolArgsError([`todos[${index}].content duplicates ${JSON.stringify(content)}`]);
		seen.add(content);
		if (item.status === "in_progress") active++;
		todos.push({
			content,
			status: item.status
		});
	}
	if (!allowParallel && active > 1) throw new ToolArgsError([`at most one task may be in_progress (got ${active})`]);
	return todos;
}
/** Wire payload schema of the `todos` projection (whole list or pre-first-write null). */
const todosProjectionSchema = z$1.union([z$1.array(todoItemSchema), z$1.null()]);
/**
* Register the `todo_write` tool on `ctx.tools` and the `todos` unit on
* `ctx.sessionProjections`.
* @param ctx - registrant context carrying the tool and session-projection registries.
* @param config - deployment's explicit todo policy.
* @returns when the plugin is ready.
*/
async function apply(ctx, config) {
	const allowParallel = config.allowParallelInProgress;
	await ctx.sessionProjections.register({
		key: "todos",
		stateSchema: todosProjectionSchema,
		init: () => null,
		apply: (state, event) => {
			if (event.type === "todo/write") return event.data.todos;
			if (event.type === "turn/start") return null;
			return state;
		},
		wire: {
			viewSchema: todosProjectionSchema,
			view: (state) => state,
			summary: false
		},
		stateVersion: 2
	});
	ctx.tools.register(defineTool({
		name: TODO_WRITE_TOOL_NAME,
		host: "independent",
		description: describe(allowParallel),
		parameters: { todos: {
			type: "array",
			required: true,
			description: "The COMPLETE task list, replacing any previous list.",
			items: {
				type: "object",
				additionalProperties: false,
				properties: {
					content: {
						type: "string",
						required: true,
						description: "What the task is — a short imperative line."
					},
					status: {
						type: "string",
						required: true,
						enum: [...STATUSES],
						description: "pending (not started) | in_progress (now) | completed (done)."
					}
				}
			}
		} },
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					todos: {
						type: "array",
						required: true,
						items: {
							type: "object",
							additionalProperties: false,
							properties: {
								content: {
									type: "string",
									required: true
								},
								status: {
									type: "string",
									required: true,
									enum: [...STATUSES]
								}
							}
						}
					},
					counts: {
						type: "object",
						additionalProperties: false,
						required: true,
						properties: {
							pending: {
								type: "integer",
								required: true
							},
							inProgress: {
								type: "integer",
								required: true
							},
							completed: {
								type: "integer",
								required: true
							}
						}
					}
				}
			},
			render: (_args, value) => [{
				type: "text",
				text: `Updated todo list: ${value.counts.pending} pending, ${value.counts.inProgress} in progress, ${value.counts.completed} completed.`
			}]
		},
		execute(args, exec) {
			const todos = toTodoList(args.todos, allowParallel);
			if (!exec.agent) throw new ToolContextUnavailableError("todo_write requires an owning agent session");
			exec.agent.session.append("todo/write", { todos });
			const count = (status) => todos.filter((t) => t.status === status).length;
			return Promise.resolve({
				todos: todos.map((todo) => ({
					content: todo.content,
					status: todo.status
				})),
				counts: {
					pending: count("pending"),
					inProgress: count("in_progress"),
					completed: count("completed")
				}
			});
		},
		presentCall: (args) => ({
			card: "generic",
			title: "Update todo list",
			kind: "other",
			rawInput: args.todos
		})
	}));
	const reminder = config.reminder;
	if (reminder.enabled) await installTodoReminder(ctx, reminder);
}
//#endregion
export { Config, apply, inject, name };
