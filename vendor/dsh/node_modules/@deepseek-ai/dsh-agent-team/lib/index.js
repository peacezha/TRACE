import { Service } from "@deepseek-ai/cordis";
import z from "@deepseek-ai/schemastery";
import { Remote, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import { HarnessError } from "@deepseek-ai/dsh-llm";
import { brandString } from "@deepseek-ai/dsh-brand";
import { z as z$1 } from "zod";
//#region lib/types/error.js
/** Typed Agent Teams failures. */
/** Stable failure raised by the Team domain. */
var TeamError = class extends HarnessError {
	constructor(message, code, options) {
		super(message, code, options);
		this.name = "TeamError";
	}
};
//#endregion
//#region lib/types/journal.js
/** Serialized Team transactions over the exact live Lead Session log. */
/** Owns per-Lead transaction order and committed Team event publication. */
var TeamJournal = class {
	ctx;
	teamProjectionHandle;
	tails = /* @__PURE__ */ new Map();
	/**
	* @param ctx - Team service context with the injected Session service.
	* @param teamProjectionHandle - Team state registration owned by the Team service.
	*/
	constructor(ctx, teamProjectionHandle) {
		this.ctx = ctx;
		this.teamProjectionHandle = teamProjectionHandle;
	}
	/**
	* Read authoritative Team state for one exact live Lead.
	* @param root - exact live Team Lead.
	* @returns current projected state selected by the Lead Team id.
	* @throws {TeamError} `TEAM_STATE_CORRUPT` when the durable Team projection has failed.
	*/
	state(root) {
		const projection = this.teamProjectionHandle.stateOf(root.session);
		if (projection.failure !== void 0) throw new TeamError(projection.failure, "TEAM_STATE_CORRUPT");
		return projection;
	}
	/**
	* Serialize one Lead's asynchronous mutation operation.
	* @param rootId - Lead Session identity selecting the transaction queue.
	* @param operation - complete read-check-append operation.
	* @returns the operation result.
	*/
	async transact(rootId, operation) {
		const run = (this.tails.get(rootId) ?? Promise.resolve()).then(operation, operation);
		const tail = run.then(() => void 0, () => void 0);
		this.tails.set(rootId, tail);
		try {
			return await run;
		} finally {
			if (this.tails.get(rootId) === tail) this.tails.delete(rootId);
		}
	}
	/**
	* Append and flush one task revision.
	* @param root - live tree root whose Session stores the task.
	* @param task - complete committed task revision.
	* @throws TEAM_TASK_PERSISTENCE_UNCONFIRMED after append when flush fails or has no listener; read the task before retrying.
	*/
	async appendAndFlush(root, task) {
		root.session.append("team/task", {
			version: 2,
			teamId: brandString(root.id),
			task
		});
		try {
			if (!await this.ctx.sessions.flush(root.session)) throw new Error("No session durability listener participated");
		} catch (error) {
			throw new TeamError(`task "${task.id}" revision ${task.revision} is visible, but persistence was not confirmed; read the task before retrying`, "TEAM_TASK_PERSISTENCE_UNCONFIRMED", { cause: error });
		}
	}
};
//#endregion
//#region lib/types/task-graph.js
/** Complete dependency validation for current Team task snapshots. */
/** Package-private task dependency failure retained for command error mapping. */
var TeamTaskGraphError = class extends Error {
	violation;
	/**
	* @param message - concrete invalid dependency relation.
	* @param violation - stable relation category used by Team commands.
	*/
	constructor(message, violation) {
		super(message);
		this.violation = violation;
		this.name = "TeamTaskGraphError";
	}
};
/**
* Validate the complete active task graph after replacing one candidate snapshot.
* @param current - current task snapshots before the candidate event.
* @param candidate - new or next-revision task snapshot.
* @throws {TeamTaskGraphError} when an active dependency is missing, duplicated, self-referential, or cyclic.
*/
function assertTaskGraphCandidate(current, candidate) {
	const tasks = new Map(current.map((task) => [task.id, task]));
	tasks.set(candidate.id, candidate);
	for (const task of tasks.values()) {
		if (task.status === "deleted") continue;
		const seen = /* @__PURE__ */ new Set();
		for (const blockerId of task.blockedBy) {
			if (blockerId === task.id) throw new TeamTaskGraphError(`team task "${task.id}" cannot block itself`, "cycle");
			if (seen.has(blockerId)) throw new TeamTaskGraphError(`team task "${task.id}" repeats blocker "${blockerId}"`, "duplicate");
			const blocker = tasks.get(blockerId);
			if (blocker === void 0 || blocker.status === "deleted") throw new TeamTaskGraphError(`blocker task "${blockerId}" for "${task.id}" is missing or deleted`, "missing");
			seen.add(blockerId);
		}
	}
	const visiting = /* @__PURE__ */ new Set();
	const visited = /* @__PURE__ */ new Set();
	const visit = (id) => {
		if (visiting.has(id)) throw new TeamTaskGraphError(`task dependency cycle includes "${id}"`, "cycle");
		if (visited.has(id)) return;
		const task = tasks.get(id);
		if (task === void 0 || task.status === "deleted") return;
		visiting.add(id);
		for (const blockerId of task.blockedBy) visit(blockerId);
		visiting.delete(id);
		visited.add(id);
	};
	for (const task of tasks.values()) visit(task.id);
}
//#endregion
//#region lib/types/task-view.js
/** Pure task-view derivation shared by the task board and the client projection. */
/**
* Whether two normalized file or directory prefixes overlap on path components.
* @param left - normalized write scope.
* @param right - normalized write scope.
* @returns whether either scope contains the other.
*/
function scopesOverlap(left, right) {
	return left === right || left.startsWith(`${right}/`) || right.startsWith(`${left}/`);
}
/**
* Whether every current blocker of one task completed.
* @param state - Team state supplying sibling tasks.
* @param task - durable task snapshot to test.
* @returns whether the task has no incomplete blockers.
*/
function taskReady(state, task) {
	return task.blockedBy.every((id) => state.tasks.find((candidate) => candidate.id === id)?.status === "completed");
}
/**
* Derive one task view with saved owner identity, readiness, and advisory write overlaps.
* Only pending and in-progress tasks warn about other in-progress tasks.
* A committing caller may pass its pre-append state because `task` supplies the
* new value explicitly; blocker readiness, and other task scopes
* do not change when that snapshot is appended.
* @param state - Team state supplying sibling tasks for readiness and overlap checks.
* @param task - durable task snapshot to view.
* @returns a detached task view.
*/
function projectTaskView(state, task) {
	const warnings = /* @__PURE__ */ new Set();
	if (task.status === "pending" || task.status === "in_progress") for (const other of state.tasks) {
		if (other.id === task.id || other.status !== "in_progress") continue;
		if (task.writeScopes.some((left) => other.writeScopes.some((right) => scopesOverlap(left, right)))) warnings.add(`write scopes overlap with ${other.id}`);
	}
	return {
		id: task.id,
		revision: task.revision,
		subject: task.subject,
		description: task.description,
		status: task.status,
		blockedBy: [...task.blockedBy],
		writeScopes: [...task.writeScopes],
		...task.ownerId === void 0 ? {} : { ownerId: task.ownerId },
		...task.ownerName === void 0 ? {} : { ownerName: task.ownerName },
		ready: task.status === "pending" && taskReady(state, task),
		writeScopeWarnings: [...warnings]
	};
}
//#endregion
//#region lib/types/projection.js
/** Team state projected incrementally from committed Session events, with a durable-only client view. */
const nonNegativeSafeInteger = z$1.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const positiveSafeInteger = nonNegativeSafeInteger.min(1);
const sessionIdSchema = z$1.string().min(1).transform((value) => brandString(value));
const teamIdSchema = z$1.string().min(1).transform((value) => brandString(value));
const numericTaskIdPattern = /^task-(\d+)$/u;
const teamTaskIdSchema = z$1.string().min(1).refine((value) => {
	const match = numericTaskIdPattern.exec(value);
	return match === null || Number.isSafeInteger(Number(match[1]));
}, { message: "numeric task id suffix must be a safe integer" }).transform((value) => brandString(value));
const teamTaskSnapshotSchema = z$1.object({
	id: teamTaskIdSchema,
	revision: positiveSafeInteger,
	subject: z$1.string(),
	description: z$1.string(),
	status: z$1.enum([
		"pending",
		"in_progress",
		"completed",
		"deleted"
	]),
	ownerId: sessionIdSchema.optional(),
	ownerName: z$1.string().min(1).optional(),
	blockedBy: z$1.array(teamTaskIdSchema),
	writeScopes: z$1.array(z$1.string())
}).strict().refine((task) => task.ownerName === void 0 || task.ownerId !== void 0, { message: "task ownerName requires ownerId" });
const teamEventSelectorSchema = z$1.object({
	version: nonNegativeSafeInteger,
	teamId: teamIdSchema
}).loose();
const teamTaskEventSchema = z$1.object({
	version: z$1.literal(2),
	teamId: teamIdSchema,
	task: teamTaskSnapshotSchema
}).strict();
/**
* Construct empty state for one Team identity.
* @param rootId - root Session identity.
* @param inheritedEventCount - inherited prefix excluded from the new root's Team mode; defaults to zero.
* @returns empty Team state.
*/
function emptyTeamState(rootId, inheritedEventCount = 0) {
	return {
		inheritedEventCount,
		id: brandString(rootId),
		tasks: [],
		nextTaskNumber: 1
	};
}
const teamModeSchema = z$1.object({ enabled: z$1.boolean() }).strict();
const teamProjectionEntrySchema = z$1.object({
	inheritedEventCount: nonNegativeSafeInteger,
	enabled: z$1.boolean().optional(),
	id: teamIdSchema,
	tasks: z$1.array(teamTaskSnapshotSchema),
	nextTaskNumber: positiveSafeInteger,
	failure: z$1.string().optional()
}).strict();
/** Decode one persisted Team value and retain the schema failure as its cause. */
function parsePersisted(type, schema, value) {
	try {
		return schema.parse(value);
	} catch (error) {
		throw new Error(`persisted Agent Teams ${type} payload is invalid`, { cause: error });
	}
}
function applyProjectionEvent(state, event) {
	try {
		if (event.type === "team/mode") {
			if (event.seq < state.inheritedEventCount) return state;
			return {
				...state,
				...parsePersisted(event.type, teamModeSchema, event.data)
			};
		}
		if (state.failure !== void 0 || event.type !== "team/task") return state;
		const selector = parsePersisted(event.type, teamEventSelectorSchema, event.data);
		if (selector.teamId !== state.id) return state;
		if (selector.version !== 2) throw new Error(`unsupported Agent Teams event version ${String(selector.version)}`);
		return applyTask(state, parsePersisted(event.type, teamTaskEventSchema, event.data).task);
	} catch (error) {
		/* v8 ignore next -- the owned Team transition throws Error instances. */
		return {
			...state,
			failure: state.failure ?? (error instanceof Error ? error.message : String(error))
		};
	}
}
function replaceAt(items, index, item) {
	const next = [...items];
	if (index < 0) next.push(item);
	else next[index] = item;
	return next;
}
function applyTask(state, task) {
	const index = state.tasks.findIndex((candidate) => candidate.id === task.id);
	const prior = state.tasks[index];
	if (prior === void 0 && task.revision !== 1) throw new Error(`team task "${task.id}" must begin at revision 1`);
	if (prior !== void 0 && task.revision !== prior.revision + 1) throw new Error(`team task "${task.id}" revision is not contiguous`);
	assertTaskGraphCandidate(state.tasks, task);
	let nextTaskNumber = state.nextTaskNumber;
	const match = numericTaskIdPattern.exec(task.id);
	if (match !== null) {
		const number = Number(match[1]);
		nextTaskNumber = Math.max(nextTaskNumber, number === Number.MAX_SAFE_INTEGER ? number : number + 1);
	}
	return {
		...state,
		enabled: state.enabled ?? true,
		tasks: replaceAt(state.tasks, index, task),
		nextTaskNumber
	};
}
const teamTaskViewSchema = z$1.object({
	id: teamTaskIdSchema,
	revision: positiveSafeInteger,
	subject: z$1.string(),
	description: z$1.string(),
	status: z$1.enum([
		"pending",
		"in_progress",
		"completed",
		"deleted"
	]),
	blockedBy: z$1.array(teamTaskIdSchema),
	writeScopes: z$1.array(z$1.string()),
	ownerId: sessionIdSchema.optional(),
	ownerName: z$1.string().min(1).optional(),
	ready: z$1.boolean(),
	writeScopeWarnings: z$1.array(z$1.string())
}).strict();
const teamProjectionSchema = z$1.object({
	enabled: z$1.boolean(),
	tasks: z$1.array(teamTaskViewSchema),
	failure: z$1.string().optional()
}).strict();
/** Client views keyed by their task collection and checked against the saved mode. */
const teamProjectionViews = /* @__PURE__ */ new WeakMap();
function buildTeamProjection(state) {
	return {
		enabled: state.enabled === true,
		tasks: state.tasks.filter((task) => task.status !== "deleted").map((task) => projectTaskView(state, task)),
		...state.failure === void 0 ? {} : { failure: state.failure }
	};
}
/**
* Durable client view of one Team state, reused while tasks and mode remain unchanged.
* A task-board failure retains the last valid tasks; mode selections still apply.
* @param state - current Team state.
* @returns the saved selection and non-deleted task board, plus any projection failure.
*/
function teamProjectionView(state) {
	if (state.failure !== void 0) return buildTeamProjection(state);
	let view = teamProjectionViews.get(state.tasks);
	if (view === void 0 || view.enabled !== (state.enabled === true)) {
		view = buildTeamProjection(state);
		teamProjectionViews.set(state.tasks, view);
	}
	return view;
}
/**
* Team projection selected by the projected Session identity; the wire view
* carries the selection and task board. Current subagents are
* supplied separately by the existing `subagentCatalog` projection.
* Version-7 checkpoints without owner names remain usable without backfilling.
*/
const teamProjectionDefinition = {
	key: "agentTeam",
	stateVersion: 7,
	stateSchema: teamProjectionEntrySchema,
	init: (header, inheritedEventCount) => emptyTeamState(header.id, inheritedEventCount),
	apply: applyProjectionEvent,
	wire: {
		viewSchema: teamProjectionSchema,
		view: teamProjectionView
	}
};
//#endregion
//#region lib/types/validation.js
/** Input normalization shared by Team roster and task commands. */
/**
* Normalize one required human-authored string.
* @param value - raw input value.
* @param field - diagnostic field name.
* @param maxLength - maximum normalized character count.
* @returns trimmed non-empty text.
*/
function requiredText(value, field, maxLength) {
	const text = value.trim();
	if (text.length === 0) throw new TeamError(`${field} must be non-empty`, "TEAM_INVALID_ARGUMENT");
	if (text.length > maxLength) throw new TeamError(`${field} exceeds ${maxLength} characters`, "TEAM_INVALID_ARGUMENT");
	return text;
}
/**
* Normalize one workspace-relative path prefix without treating it as a lock.
* @param value - user-authored path prefix.
* @returns normalized slash-separated prefix.
*/
function writeScope(value) {
	const normalized = value.replaceAll("\\", "/").replace(/^\.\//u, "").replace(/\/+$/u, "");
	const segments = normalized.split("/");
	if (normalized.length === 0 || normalized.startsWith("/") || /^[a-z]:/iu.test(normalized) || segments.some((segment) => segment.length === 0 || segment === "." || segment === "..")) throw new TeamError(`invalid workspace-relative write scope ${JSON.stringify(value)}`, "TEAM_INVALID_WRITE_SCOPE");
	return normalized;
}
//#endregion
//#region lib/types/task-board.js
/** Shared Team task DAG commands and runtime-enriched views. */
const TASK_GRAPH_ERROR_CODES = {
	missing: "TEAM_TASK_NOT_FOUND",
	duplicate: "TEAM_INVALID_ARGUMENT",
	cycle: "TEAM_TASK_DEPENDENCY_CYCLE"
};
/** Owns Team task limits, authorization, transitions, and derived views. */
var TeamTaskBoard = class {
	ctx;
	journal;
	maxTasks;
	/**
	* @param ctx - subagent discovery for task assignees.
	* @param journal - authoritative Lead-log transaction owner.
	* @param maxTasks - maximum non-deleted tasks retained by one Team.
	*/
	constructor(ctx, journal, maxTasks) {
		this.ctx = ctx;
		this.journal = journal;
		this.maxTasks = maxTasks;
	}
	state(root) {
		const state = this.journal.state(root);
		if (state.enabled !== true) throw new TeamError("enable Agent Teams for this Session before using the task board", "TEAM_DISABLED");
		return state;
	}
	/**
	* Create one unowned pending task in the Team Lead log.
	* @param caller - exact live Agent creating the task.
	* @param root - live subagent tree root owning the board.
	* @param request - task text, blockers, and advisory write scopes.
	* @param signal - cancellation before append; omitted means no cancellation.
	* @returns the revision-one task view.
	*/
	async create(caller, root, request, signal) {
		return this.journal.transact(root.id, async () => {
			signal?.throwIfAborted();
			const state = this.state(root);
			if (state.tasks.filter((task) => task.status !== "deleted").length >= this.maxTasks) throw new TeamError(`Team task limit ${this.maxTasks} reached`, "TEAM_TASK_LIMIT");
			const id = brandString(`task-${state.nextTaskNumber}`);
			if (state.tasks.some((task) => task.id === id)) throw new TeamError("Team task id space exhausted", "TEAM_TASK_LIMIT");
			const task = {
				id,
				revision: 1,
				subject: requiredText(request.subject, "subject", 200),
				description: requiredText(request.description, "description", 16384),
				status: "pending",
				blockedBy: this.dependencies(request.blockedBy ?? [], state),
				writeScopes: this.writeScopes(request.writeScopes ?? [])
			};
			this.assertTaskGraph(state, task);
			this.ctx.subagents.rootOf(caller);
			await this.journal.appendAndFlush(root, task);
			return projectTaskView(state, task);
		});
	}
	/**
	* Return one task, including a deleted tombstone.
	* @param root - live subagent tree root owning the board.
	* @param id - Team-local task identity.
	* @returns the latest task value and derived readiness diagnostics.
	*/
	get(root, id) {
		const state = this.state(root);
		const task = state.tasks.find((candidate) => candidate.id === id);
		if (task === void 0) throw new TeamError(`team task "${id}" not found`, "TEAM_TASK_NOT_FOUND");
		return projectTaskView(state, task);
	}
	/**
	* List current non-deleted tasks in numeric creation order.
	* @param root - live subagent tree root owning the board.
	* @returns detached current task views.
	*/
	list(root) {
		const state = this.state(root);
		return state.tasks.filter((task) => task.status !== "deleted").map((task) => projectTaskView(state, task));
	}
	/**
	* Compare-and-set one authorized task transition.
	* @param caller - exact live Team member authorizing the mutation.
	* @param root - live subagent tree root owning the board.
	* @param request - task identity, expected revision, action, and action fields.
	* @param signal - cancellation before append; omitted means no cancellation.
	* @returns the committed next task revision.
	*/
	async update(caller, root, request, signal) {
		return this.journal.transact(root.id, async () => {
			signal?.throwIfAborted();
			const state = this.state(root);
			const current = state.tasks.find((task) => task.id === request.taskId);
			if (current === void 0) throw new TeamError(`team task "${request.taskId}" not found`, "TEAM_TASK_NOT_FOUND");
			if (current.revision !== request.expectedRevision) throw new TeamError(`stale team task "${current.id}" revision ${request.expectedRevision}; current revision is ${current.revision}`, "TEAM_TASK_STALE_REVISION");
			if (current.status === "deleted") throw new TeamError(`team task "${current.id}" is deleted`, "TEAM_TASK_DELETED");
			const lead = caller === root;
			const owner = current.ownerId === caller.id;
			const authorizeOwner = () => {
				if (!lead && !owner) throw new TeamError("task mutation requires its owner or Team Lead", "TEAM_TASK_UNAUTHORIZED");
			};
			let next;
			switch (request.action) {
				case "claim": {
					if (current.ownerId !== void 0 && current.ownerId !== caller.id) throw new TeamError(`team task "${current.id}" is owned by another member`, "TEAM_TASK_ALREADY_CLAIMED");
					if (current.status !== "pending") throw new TeamError(`team task "${current.id}" is ${current.status}; claim requires pending`, "TEAM_TASK_BLOCKED");
					if (!taskReady(state, current)) throw new TeamError(`team task "${current.id}" has unfinished dependencies; complete them before claiming`, "TEAM_TASK_BLOCKED");
					const name = this.ctx.subagents.namesOf(caller).self;
					next = {
						...this.withoutOwner(current),
						status: "in_progress",
						ownerId: caller.id,
						...name === caller.id ? {} : { ownerName: name }
					};
					break;
				}
				case "release":
					authorizeOwner();
					if (current.status !== "in_progress") throw new TeamError("only an in-progress task can be released", "TEAM_TASK_INVALID_TRANSITION");
					next = this.withoutOwner({
						...current,
						status: "pending"
					});
					break;
				case "edit":
					authorizeOwner();
					if (request.subject === void 0 && request.description === void 0 && request.writeScopes === void 0) throw new TeamError("task edit requires subject, description, or write_scopes", "TEAM_INVALID_ARGUMENT");
					next = {
						...current,
						...request.subject === void 0 ? {} : { subject: requiredText(request.subject, "subject", 200) },
						...request.description === void 0 ? {} : { description: requiredText(request.description, "description", 16384) },
						...request.writeScopes === void 0 ? {} : { writeScopes: this.writeScopes(request.writeScopes) }
					};
					break;
				case "set_dependencies":
					authorizeOwner();
					if (request.blockedBy === void 0) throw new TeamError("set_dependencies requires blocked_by", "TEAM_INVALID_ARGUMENT");
					next = {
						...current,
						blockedBy: this.dependencies(request.blockedBy, state, current.id)
					};
					break;
				case "complete":
					authorizeOwner();
					if (current.status !== "in_progress") throw new TeamError("only an in-progress task can complete", "TEAM_TASK_INVALID_TRANSITION");
					next = {
						...current,
						status: "completed"
					};
					break;
				case "reopen":
					authorizeOwner();
					if (current.status !== "completed") throw new TeamError("only a completed task can reopen", "TEAM_TASK_INVALID_TRANSITION");
					next = this.withoutOwner({
						...current,
						status: "pending"
					});
					break;
				case "reassign":
					if (!lead) throw new TeamError("only the Team Lead can reassign tasks", "TEAM_LEAD_REQUIRED");
					if (current.status !== "pending" && current.status !== "in_progress") throw new TeamError("only a pending or in-progress task can be reassigned", "TEAM_TASK_INVALID_TRANSITION");
					if (request.owner === void 0) {
						next = this.withoutOwner({
							...current,
							status: "pending"
						});
						break;
					}
					if (!taskReady(state, current)) throw new TeamError(`team task "${current.id}" is blocked`, "TEAM_TASK_BLOCKED");
					next = {
						...this.withoutOwner(current),
						status: "in_progress",
						...await this.resolveAssignee(root, request.owner, signal)
					};
					break;
				case "delete": {
					authorizeOwner();
					const dependent = state.tasks.find((task) => task.status !== "deleted" && task.id !== current.id && task.blockedBy.includes(current.id));
					if (dependent !== void 0) throw new TeamError(`team task "${current.id}" still blocks "${dependent.id}"`, "TEAM_TASK_HAS_DEPENDENTS");
					next = {
						...current,
						status: "deleted"
					};
					break;
				}
				/* v8 ignore next 2 -- TeamTaskAction is closed and every member is handled above. */
				default: throw new TeamError(`unsupported task action ${String(request.action)}`, "TEAM_INVALID_ARGUMENT");
			}
			const task = {
				...next,
				revision: current.revision + 1
			};
			this.assertTaskGraph(state, task);
			signal?.throwIfAborted();
			this.ctx.subagents.rootOf(caller);
			await this.journal.appendAndFlush(root, task);
			return projectTaskView(state, task);
		});
	}
	/** Resolve a task owner through the same durable tree used by Agent discovery. */
	async resolveAssignee(root, target, signal) {
		if (target === root.id) return {
			ownerId: target,
			ownerName: this.ctx.subagents.namesOf(root).self
		};
		const member = (await this.ctx.subagents.listDescendants(root.id, signal)).find((entry) => entry.kind !== "diagnostic" && entry.mode === "continuable" && entry.id === target);
		if (member !== void 0) return {
			ownerId: target,
			...member.path === void 0 ? {} : { ownerName: member.path }
		};
		throw new TeamError(`agent "${target}" is not a continuable descendant of this task board's root`, "TEAM_MEMBER_NOT_FOUND");
	}
	/** Validate and de-duplicate dependency ids against the current task graph. */
	dependencies(values, state, self) {
		const seen = /* @__PURE__ */ new Set();
		const result = [];
		for (const id of values) {
			if (id === self) throw new TeamError("a team task cannot block itself", "TEAM_TASK_DEPENDENCY_CYCLE");
			if (seen.has(id)) throw new TeamError(`duplicate blocker "${id}"`, "TEAM_INVALID_ARGUMENT");
			const task = state.tasks.find((candidate) => candidate.id === id);
			if (task === void 0 || task.status === "deleted") throw new TeamError(`blocker task "${id}" not found`, "TEAM_TASK_NOT_FOUND");
			seen.add(id);
			result.push(id);
		}
		return result;
	}
	/** Normalize and de-duplicate task write scopes. */
	writeScopes(values) {
		return [...new Set(values.map(writeScope))];
	}
	/** Map shared task-graph validation onto stable command error codes. */
	assertTaskGraph(state, candidate) {
		try {
			assertTaskGraphCandidate(state.tasks, candidate);
		} catch (error) {
			/* v8 ignore next -- the shared validator is the only statement in the try and throws this exact error. */
			if (!(error instanceof TeamTaskGraphError)) throw error;
			throw new TeamError(error.message, TASK_GRAPH_ERROR_CODES[error.violation], { cause: error });
		}
	}
	/** Remove both optional owner fields under exactOptionalPropertyTypes. */
	withoutOwner(task) {
		const { ownerId: _ownerId, ownerName: _ownerName, ...without } = task;
		return without;
	}
};
//#endregion
//#region lib/types/types.js
/** Public Agent Teams identities, durable records, and service request values. */
/**
* Brand one root Session identity as its implicit Team identity.
* @param id - Root Session identity.
* @returns the same string branded as a Team identity.
*/
function TeamId(id) {
	return id;
}
/**
* Brand a validated task id.
* @param id - Team-local task identity.
* @returns the same string branded as a Team task identity.
*/
function TeamTaskId(id) {
	return id;
}
/**
* Brand a generated peer-message id.
* @param id - Durable mailbox message identity.
* @returns the same string branded as a Team message identity.
*/
function TeamMessageId(id) {
	return id;
}
//#endregion
//#region lib/types/index.js
/** Shared task boards owned by subagent tree roots. */
var __runInitializers = function(thisArg, initializers, value) {
	var useValue = arguments.length > 2;
	for (var i = 0; i < initializers.length; i++) value = useValue ? initializers[i].call(thisArg, value) : initializers[i].call(thisArg);
	return useValue ? value : void 0;
};
var __esDecorate = function(ctor, descriptorIn, decorators, contextIn, initializers, extraInitializers) {
	function accept(f) {
		if (f !== void 0 && typeof f !== "function") throw new TypeError("Function expected");
		return f;
	}
	var kind = contextIn.kind, key = kind === "getter" ? "get" : kind === "setter" ? "set" : "value";
	var target = !descriptorIn && ctor ? contextIn["static"] ? ctor : ctor.prototype : null;
	var descriptor = descriptorIn || (target ? Object.getOwnPropertyDescriptor(target, contextIn.name) : {});
	var _, done = false;
	for (var i = decorators.length - 1; i >= 0; i--) {
		var context = {};
		for (var p in contextIn) context[p] = p === "access" ? {} : contextIn[p];
		for (var p in contextIn.access) context.access[p] = contextIn.access[p];
		context.addInitializer = function(f) {
			if (done) throw new TypeError("Cannot add initializers after decoration has completed");
			extraInitializers.push(accept(f || null));
		};
		var result = (0, decorators[i])(kind === "accessor" ? {
			get: descriptor.get,
			set: descriptor.set
		} : descriptor[key], context);
		if (kind === "accessor") {
			if (result === void 0) continue;
			if (result === null || typeof result !== "object") throw new TypeError("Object expected");
			if (_ = accept(result.get)) descriptor.get = _;
			if (_ = accept(result.set)) descriptor.set = _;
			if (_ = accept(result.init)) initializers.unshift(_);
		} else if (_ = accept(result)) if (kind === "field") initializers.unshift(_);
		else descriptor[key] = _;
	}
	if (target) Object.defineProperty(target, contextIn.name, descriptor);
	done = true;
};
const DEFAULT_MAX_TASKS = 256;
/** Configuration keys removed when Team reused subagent creation and messaging. */
const REMOVED_CONFIG_KEYS = [
	"maxMembers",
	"maxMessageBytes",
	"disposalTimeoutMs"
];
/** Validate one positive safe-integer deployment limit. */
function positiveLimit(name, value) {
	if (!Number.isSafeInteger(value) || value < 1) throw new TeamError(`${name} must be a positive safe integer`, "TEAM_INVALID_CONFIG");
	return value;
}
/** Agent Teams service backed by the exact live Lead Session log. */
let TeamService = (() => {
	let _classSuper = TypertRemoteService;
	let _instanceExtraInitializers = [];
	let _setEnabled_decorators;
	return class TeamService extends _classSuper {
		static {
			const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
			_setEnabled_decorators = [Remote];
			__esDecorate(this, null, _setEnabled_decorators, {
				kind: "method",
				name: "setEnabled",
				static: false,
				private: false,
				access: {
					has: (obj) => "setEnabled" in obj,
					get: (obj) => obj.setEnabled
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			if (_metadata) Object.defineProperty(this, Symbol.metadata, {
				enumerable: true,
				configurable: true,
				writable: true,
				value: _metadata
			});
		}
		static inject = [
			"agents",
			"sessions",
			"sessionPersistence",
			"sessionProjections",
			"subagents"
		];
		static Config = z.object({
			maxTasks: z.number().step(1).min(1).default(DEFAULT_MAX_TASKS),
			defaultEnabled: z.boolean().default(false)
		});
		projection = __runInitializers(this, _instanceExtraInitializers);
		maxTasks;
		defaultEnabled;
		journal;
		tasks;
		constructor(ctx, config = {}) {
			super(ctx, "agentTeams");
			for (const key of REMOVED_CONFIG_KEYS) if (Object.hasOwn(config, key)) throw new TeamError(`agent-team: ${key} is no longer supported; teammates are subagents, so subagent limits and inbox delivery apply`, "TEAM_INVALID_CONFIG");
			this.maxTasks = positiveLimit("maxTasks", config.maxTasks ?? DEFAULT_MAX_TASKS);
			this.defaultEnabled = config.defaultEnabled ?? false;
		}
		async [Service.init]() {
			const ctx = this.ctx;
			this.projection = await ctx.sessionProjections.register(teamProjectionDefinition);
			this.journal = new TeamJournal(ctx, this.projection);
			this.tasks = new TeamTaskBoard(ctx, this.journal, this.maxTasks);
			if (this.defaultEnabled) ctx.on("agent/created", async ({ agent, source, signal }) => {
				if (source !== "startup" || agent.session.header.origin === "subagent") return;
				if (this.projection.stateOf(agent.session).enabled !== void 0) return;
				await this.setEnabled(agent, true, signal);
			});
		}
		/**
		* Read the Team selection shared by the caller's subagent tree.
		* @param caller - exact live root or descendant.
		* @returns whether Team tools and guidance are enabled.
		*/
		isEnabled(caller) {
			const root = this.ctx.subagents.rootOf(caller);
			return this.projection.stateOf(root.session).enabled === true;
		}
		/**
		* Save a root Session's Team selection without stopping children or deleting tasks.
		* The selection takes effect before awaiting persistence. The Team tool provider updates the
		* tree's tools from the logged selection; prompt providers read the selection when evaluated. Task mutations
		* check the current mode when their queued operation starts; admitted operations finish.
		* @param agent - exact live root whose tree receives the selection.
		* @param enabled - selected Team mode.
		* @param signal - cancellation checked before changing the selection.
		* @returns fulfillment after the selection flushes.
		* @throws when called by a descendant or persistence fails. An appended selection remains active;
		* retrying the same selection flushes without a duplicate event.
		*/
		async setEnabled(agent, enabled, signal) {
			const root = this.ctx.subagents.rootOf(agent);
			if (root !== agent) throw new TeamError("change Team mode from the root Session", "TEAM_LEAD_REQUIRED");
			signal?.throwIfAborted();
			if (this.isEnabled(root) !== enabled) root.session.append("team/mode", { enabled });
			await this.ctx.sessions.flush(root.session);
		}
		/**
		* Create one unowned pending task in the Team Lead log.
		* @param caller - exact live Team member creating the task.
		* @param request - task text, blockers, and advisory write scopes.
		* @param signal - cancellation before the task event is appended; omitted means no cancellation.
		* @returns the revision-one task view.
		* @throws TEAM_TASK_PERSISTENCE_UNCONFIRMED when the task is visible but durability is unknown; read it before retrying.
		*/
		async createTask(caller, request, signal) {
			return await this.tasks.create(caller, this.ctx.subagents.rootOf(caller), request, signal);
		}
		/**
		* Return one task, including a deleted tombstone.
		* @param caller - exact live Team member reading the task.
		* @param id - Team-local task identity.
		* @returns the latest task value and derived readiness diagnostics.
		*/
		getTask(caller, id) {
			return this.tasks.get(this.ctx.subagents.rootOf(caller), id);
		}
		/**
		* List current non-deleted tasks in numeric creation order.
		* @param caller - exact live Team member reading the board.
		* @returns detached current task views.
		*/
		listTasks(caller) {
			return this.tasks.list(this.ctx.subagents.rootOf(caller));
		}
		/**
		* Compare-and-set one authorized task transition.
		* @param caller - exact live Team member authorizing the mutation.
		* @param request - task identity, expected revision, action, and action fields.
		* @param signal - cancellation before the task event is appended; omitted means no cancellation.
		* @returns the committed next task revision.
		* @throws TEAM_TASK_PERSISTENCE_UNCONFIRMED when the task is visible but durability is unknown; read it before retrying.
		*/
		async updateTask(caller, request, signal) {
			return await this.tasks.update(caller, this.ctx.subagents.rootOf(caller), request, signal);
		}
	};
})();
//#endregion
export { TeamError, TeamId, TeamMessageId, TeamService, TeamService as default, TeamTaskId };
