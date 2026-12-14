import z from "@deepseek-ai/schemastery";
import { HarnessError } from "@deepseek-ai/dsh-llm";
import { brandString } from "@deepseek-ai/dsh-brand";
import { RUN_CODE_NAME, ToolArgsError, ToolCompositionError, ToolContextUnavailableError, defineTool } from "@deepseek-ai/dsh-tools";
import { z as z$1 } from "zod";
import { pluginRecordOf } from "@deepseek-ai/dsh-session-store";
import { isAbsolute } from "node:path";
import { Service } from "@deepseek-ai/cordis";
//#region lib/types/aliases.js
/** Display name of the local machine. */
const LOCAL_DISPLAY_NAME = "Local machine";
/** A registered execution host handle equals the configured local alias. */
var ExecHostAliasConflictError = class extends HarnessError {
	/** @param alias - the conflicting name. */
	constructor(alias) {
		super(`execution host "${alias}" has the name of the local host; change the tool-exec-host localAlias or the execution host's handle`, "EXEC_HOST_ALIAS_CONFLICT");
		this.name = "ExecHostAliasConflictError";
	}
};
/** Names of the local machine and of every currently registered execution host, read at each call. */
var ExecHostAliases = class {
	execHosts;
	localAlias;
	/**
	* @param execHosts - registry of the non-local execution hosts.
	* @param localAlias - name of the local host.
	*/
	constructor(execHosts, localAlias) {
		this.execHosts = execHosts;
		this.localAlias = localAlias;
	}
	/**
	* List the selectable execution hosts. A registered execution host whose handle equals the local alias is
	* left out; {@link resolve} reports the conflict.
	* @returns the local host, then the registered execution hosts in registration order.
	*/
	list() {
		const registered = this.execHosts.list().flatMap(({ handle, displayName }) => handle === this.localAlias ? [] : [{
			alias: handle,
			host: brandString(handle),
			displayName
		}]);
		return [{
			alias: this.localAlias,
			host: void 0,
			displayName: LOCAL_DISPLAY_NAME
		}, ...registered];
	}
	/**
	* Find the execution host the model named.
	* @param alias - name the model passed.
	* @returns the named execution host.
	* @throws ToolArgsError when no execution host has the name, listing the available names.
	* @throws ExecHostAliasConflictError when a registered handle equals the local alias.
	*/
	resolve(alias) {
		const found = this.find(alias);
		if (found !== void 0) return found;
		throw new ToolArgsError([`unknown host ${JSON.stringify(alias)}; available hosts: ${this.names()}`]);
	}
	/**
	* Find the execution host one name selects.
	* @param alias - name the caller passed.
	* @returns the named execution host, or undefined when no execution host has the name.
	* @throws ExecHostAliasConflictError when a registered handle equals the local alias.
	*/
	find(alias) {
		if (this.execHosts.list().some(({ handle }) => handle === this.localAlias)) throw new ExecHostAliasConflictError(this.localAlias);
		return this.list().find((entry) => entry.alias === alias);
	}
	/**
	* List the selectable names for a diagnostic.
	* @returns the quoted names, in list order.
	*/
	names() {
		return this.list().map((entry) => JSON.stringify(entry.alias)).join(", ");
	}
	/**
	* Name a non-local execution host for the model.
	* @param host - a non-local execution host.
	* @returns its model-visible name and display name; a registered execution host that has been removed keeps its handle as both.
	*/
	describe(host) {
		return {
			alias: host,
			host,
			displayName: this.execHosts.list().find((entry) => entry.handle === host)?.displayName ?? host
		};
	}
};
//#endregion
//#region lib/types/change-host.js
/** Model-facing tool name. */
const CHANGE_HOST_NAME = "change_host";
/** Result of resolving a directory on an execution host: its canonical path, and whether it is a directory. */
const directorySchema = z$1.discriminatedUnion("kind", [
	z$1.object({
		kind: z$1.literal("directory"),
		path: z$1.string()
	}),
	z$1.object({
		kind: z$1.literal("missing"),
		path: z$1.string()
	}),
	z$1.object({
		kind: z$1.literal("not-directory"),
		path: z$1.string()
	})
]);
/**
* Resolve the directory `change_host` selects. Runs on the execution host, so it references only its parameters.
* @param args - the host's last directory, or null for the daemon's directory, and the requested path, absolute or relative to it.
* @param env - the execution host's filesystem and paths.
* @returns the canonical directory, or why the path is not one.
* @internal
*/
async function resolveDirectory(args, env) {
	const { base, path } = args;
	const from = base ?? env.cwd;
	const target = path === null ? from : env.path.resolve(from, path);
	let stats;
	try {
		stats = await env.fs.stat(target);
	} catch (error) {
		if (error.code === "ENOENT") return {
			kind: "missing",
			path: target
		};
		throw error;
	}
	if (!stats.isDirectory()) return {
		kind: "not-directory",
		path: target
	};
	return {
		kind: "directory",
		path: await env.fs.realpath(target)
	};
}
/**
* Create the `change_host` tool, which selects the execution host of the calling Agent's following tool calls.
* @param execHosts - registry that runs the directory check on the selected execution host.
* @param aliases - names of the selectable execution hosts.
* @param selection - per-Session selection the tool records.
* @param workingDirectory - the Session's local directory, which each selection keeps.
* @returns the definition; it declares `host: 'explicit'` and no concurrency safety, so it orders the calls around it.
*/
function changeHostTool(execHosts, aliases, selection, workingDirectory) {
	const resolve = execHosts.define(resolveDirectory, { result: directorySchema });
	return defineTool({
		name: CHANGE_HOST_NAME,
		host: "explicit",
		description: [
			"Select the host that your following tool calls run on; tool names and parameters stay the same.",
			"Tools that do not support the selected host fail; select the local host to use them again.",
			`Called from a ${RUN_CODE_NAME} program, the selection applies from the next ${RUN_CODE_NAME} call, and the program keeps running on its current host.`
		].join(" "),
		parameters: {
			host: {
				type: "string",
				required: true,
				description: "Host to run the following tool calls on. Use list_host to find host names."
			},
			cwd: {
				type: "string",
				description: "Directory on the host that relative paths resolve against; relative to the host's last directory. Defaults to the last directory used on that host, else the host's default directory. Not accepted for the local host."
			}
		},
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					host: {
						type: "string",
						required: true
					},
					displayName: {
						type: "string",
						required: true
					},
					cwd: {
						oneOf: [{ type: "string" }, { type: "null" }],
						required: true
					},
					deferred: {
						type: "boolean",
						required: true
					}
				}
			},
			render: (_args, value) => {
				const where = `${JSON.stringify(value.host)} (${value.displayName}) in ${value.cwd === null ? "the working directory" : JSON.stringify(value.cwd)}`;
				return [{
					type: "text",
					text: value.deferred ? `Tool calls run on ${where} from the next ${RUN_CODE_NAME} call; this program keeps running on its current host.` : `Tool calls now run on ${where}.`
				}];
			}
		},
		async execute(args, exec) {
			const agent = exec.agent;
			if (agent === void 0) throw new ToolContextUnavailableError("change_host requires an owning agent session");
			const { session } = agent;
			selection.assertSelectable(session);
			const target = aliases.resolve(args.host);
			const deferred = exec.parent !== void 0;
			if (target.host === void 0) {
				if (args.cwd !== void 0) throw new ToolArgsError(["cwd is not accepted for the local host; it keeps the working directory"]);
				if (selection.current(session) !== void 0) selection.select(session, workingDirectory.get(session), void 0);
				return {
					host: target.alias,
					displayName: target.displayName,
					cwd: null,
					deferred
				};
			}
			const handle = execHosts.handle(target.host);
			const directory = await resolve(handle, {
				base: selection.cwd(session, handle) ?? null,
				path: args.cwd ?? null
			}, { signal: exec.signal });
			if (directory.kind !== "directory") throw new ToolArgsError([`${JSON.stringify(directory.path)} ${directory.kind === "missing" ? "does not exist" : "is not a directory"} on host ${JSON.stringify(target.alias)}`]);
			exec.signal.throwIfAborted();
			if (selection.current(session) !== target.host || selection.cwd(session, handle) !== directory.path) selection.select(session, workingDirectory.get(session), {
				host: handle,
				cwd: directory.path
			});
			return {
				host: target.alias,
				displayName: target.displayName,
				cwd: directory.path,
				deferred
			};
		},
		presentCall: (args) => ({
			card: "generic",
			title: `Change host to ${args.host}`,
			kind: "other",
			rawInput: args
		})
	});
}
//#endregion
//#region lib/types/list-host.js
/** Read-only discovery of the local and registered hosts. @module */
/**
* Create `list_host`, which reads the current host names without connecting to them or changing the selection.
* @param aliases - names of the local and registered hosts.
* @returns the tool definition.
*/
function listHostTool(aliases) {
	return defineTool({
		name: "list_host",
		description: "List the configured hosts and their display names.",
		host: "independent",
		isConcurrencySafe: () => true,
		parameters: {},
		output: {
			schema: {
				type: "array",
				items: {
					type: "object",
					additionalProperties: false,
					properties: {
						host: {
							type: "string",
							required: true
						},
						displayName: {
							type: "string",
							required: true
						}
					}
				}
			},
			render: (_args, hosts) => [{
				type: "text",
				text: ["Available hosts:", ...hosts.map(({ host, displayName }) => `${JSON.stringify(host)} (${JSON.stringify(displayName)})`)].join("\n")
			}]
		},
		execute: () => Promise.resolve(aliases.list().map(({ alias, displayName }) => ({
			host: alias,
			displayName
		})))
	});
}
//#endregion
//#region lib/types/style.js
/**
* The execution-host registry `ctx.tools.setHosts()` selects: it has no tools of its own and offers the
* entries of the root view `ctx.tools` includes, as its style rewrites them.
*/
var ExecHostToolRegistry = class {
	style;
	view;
	/** @param style - the rewriting of the root's entries. */
	constructor(style) {
		this.style = style;
	}
	/**
	* @throws Error always: the registry offers only the entries of the roots it includes.
	*/
	register() {
		throw new Error("an execution-host registry has no tools of its own");
	}
	/**
	* Include the roots view; `ctx.tools` includes it once.
	* @param roots - the root each viewing scope selects, resolved at every query.
	* @returns the disposer that removes the inclusion.
	* @throws Error when a view is already included.
	*/
	include(roots) {
		if (this.view !== void 0) throw new Error("an execution-host registry includes one roots view");
		const view = this.style.rewrite(roots);
		this.view = view;
		return () => {
			if (this.view === view) this.view = void 0;
		};
	}
	get(name, scope) {
		return this.view?.get(name, scope);
	}
	getAll(scope) {
		return this.view?.getAll(scope) ?? [];
	}
};
/**
* A style that offers each root entry at most once, rewritten by `derive()`. `'explicit'` and `'independent'`
* entries stay unchanged, and each derived copy is created once per root definition.
*/
var EntryStyle = class {
	/** The entry offered for each inner definition. */
	offered = /* @__PURE__ */ new WeakMap();
	rewrite(root) {
		return {
			get: (name, scope) => {
				const definition = root.get(name, scope);
				return definition === void 0 ? void 0 : this.offer(definition);
			},
			getAll: (scope) => root.getAll(scope).map((definition) => this.offer(definition))
		};
	}
	offer(definition) {
		if (definition.host === "explicit" || definition.host === "independent") return definition;
		let offered = this.offered.get(definition);
		if (offered === void 0) {
			offered = this.derive(definition);
			this.offered.set(definition, offered);
		}
		return offered;
	}
};
/**
* Copy a definition with its prototype and own property descriptors, then override some properties.
* Getters, such as a description that follows current state, keep working on the copy, and `origin`
* names the copied definition.
* @param definition - definition to copy; it stays unchanged.
* @param overrides - properties that replace or add to the copy's own properties.
* @returns the copy.
*/
function copyDefinition(definition, overrides) {
	const descriptors = Object.getOwnPropertyDescriptors(definition);
	for (const [key, value] of Object.entries({
		...overrides,
		origin: definition
	})) descriptors[key] = {
		value,
		enumerable: true,
		configurable: true,
		writable: false
	};
	return Object.create(Object.getPrototypeOf(definition), descriptors);
}
//#endregion
//#region lib/types/selection.js
/** A Session whose log records worktree use may not select a host. */
var WorktreeSessionError = class extends HarnessError {
	constructor() {
		super("This Session has used the worktree plugin and cannot switch hosts. Start a new Session to use `change_host`.", "HOST_SWITCH_AFTER_WORKTREE");
		this.name = "WorktreeSessionError";
	}
};
/**
* Plugin record types the worktree plugin writes when a Session creates or enters a checkout. They are matched by
* their persisted names, so this package does not depend on the worktree plugin.
*/
const WORKTREE_RECORDS = new Set(["plugin:worktree/created", "plugin:worktree/entered"]);
const stateSchema = z$1.object({
	cwds: z$1.record(z$1.string(), z$1.string()),
	worktreeUsed: z$1.boolean()
});
const INITIAL = {
	cwds: {},
	worktreeUsed: false
};
/** The directory each Session last used on each host, whether it used the worktree plugin, and its selection. */
var ExecHostSelection = class ExecHostSelection {
	handle;
	workingDirectory;
	constructor(handle, workingDirectory) {
		this.handle = handle;
		this.workingDirectory = workingDirectory;
	}
	/**
	* Register the host-only `toolExecHost` projection in the calling fiber.
	* @param ctx - context owning the projection registration.
	* @returns the selection, once the projection is registered.
	*/
	static async register(ctx) {
		return new ExecHostSelection(await ctx.sessionProjections.register({
			key: "toolExecHost",
			stateVersion: 1,
			stateSchema,
			init: () => INITIAL,
			apply: (state, event) => {
				if (event.type !== "workspace-root/change") {
					const record = pluginRecordOf(event);
					return record === void 0 || state.worktreeUsed || !WORKTREE_RECORDS.has(record.type) ? state : {
						...state,
						worktreeUsed: true
					};
				}
				const { host } = event.data;
				if (host === void 0 || state.cwds[host.id] === host.cwd) return state;
				return {
					...state,
					cwds: {
						...state.cwds,
						[host.id]: host.cwd
					}
				};
			}
		}), ctx.workingDirectory);
	}
	/**
	* Read the execution host a Session selected.
	* @param session - Session whose selection is read.
	* @returns the selected execution host, or undefined for the local machine.
	*/
	current(session) {
		return this.selected(session)?.id;
	}
	/**
	* Read the execution host a Session selected with its directory there.
	* @param session - Session whose selection is read.
	* @returns the selected execution host and directory, or undefined for the local machine.
	*/
	selected(session) {
		const selected = this.workingDirectory.host(session);
		return selected === void 0 ? void 0 : {
			id: brandString(selected.id),
			cwd: selected.cwd
		};
	}
	/**
	* Read whether a Session has used the worktree plugin: its log holds a record of creating or entering a checkout,
	* even when the Session has left the checkout since.
	* @param session - Session whose history is read.
	* @returns whether the worktree plugin created or entered a checkout for the Session.
	*/
	worktreeUsed(session) {
		return this.handle.stateOf(session).worktreeUsed;
	}
	/**
	* Read the directory a Session last selected on an execution host. The selected host's directory comes from
	* the working-directory projection, which owns the selection; the map covers the other execution hosts.
	* @param session - Session whose selection is read.
	* @param host - execution host handle.
	* @returns the directory last selected on the execution host, or undefined when it was never selected.
	*/
	cwd(session, host) {
		const selected = this.selected(session);
		if (selected?.id === host) return selected.cwd;
		const { cwds } = this.handle.stateOf(session);
		return Object.hasOwn(cwds, host) ? cwds[host] : void 0;
	}
	/**
	* Refuse a selection when the Session has used the worktree plugin, whose checkouts are local directories. Every
	* writer of the event refuses through this check; a caller that would contact a host reads it first.
	* @param session - Session whose selection would change.
	* @throws WorktreeSessionError when the Session's log records worktree use.
	*/
	assertSelectable(session) {
		if (this.worktreeUsed(session)) throw new WorktreeSessionError();
	}
	/**
	* Record a selection in a `workspace-root/change` that keeps the Session's local directory; calls prepared
	* afterwards use it. The working-directory service has no operation for it: its moves change the local
	* directory and select the local host. Read `localCwd` from the service in the same synchronous
	* step as this call, so a directory move it commits meanwhile is never undone.
	* @param session - Session whose selection changes.
	* @param localCwd - the Session's current local directory, which the event keeps.
	* @param target - execution host handle and absolute directory on it, or undefined for the local machine.
	* @throws WorktreeSessionError when the Session's log records worktree use.
	*/
	select(session, localCwd, target) {
		this.assertSelectable(session);
		session.append("workspace-root/change", target === void 0 ? { cwd: localCwd } : {
			cwd: localCwd,
			host: {
				id: target.host,
				cwd: target.cwd
			}
		});
	}
};
//#endregion
//#region lib/types/service.js
/**
* The selection of the host a Session's tool calls run on, exposed to other Host plugins. The switch style
* reads the same selection, whether the model recorded it with `change_host` or a Host plugin recorded it here.
* @module
*/
/** A caller named a host or directory a Session's tool calls cannot use. */
var ToolExecHostSelectionError = class extends HarnessError {
	/** @param message - the refused host or directory and how to correct it. */
	constructor(message) {
		super(message, "TOOL_EXEC_HOST_SELECTION_INVALID");
		this.name = "ToolExecHostSelectionError";
	}
};
/** Reads and records the host a Session's tool calls run on, and reports whether the model can switch hosts. */
var ToolExecHostService = class extends Service {
	execHosts;
	aliases;
	store;
	workingDirectory;
	resolve;
	allowHostSwitch;
	lifetime = new AbortController();
	/**
	* @param ctx - context owning the service registration.
	* @param execHosts - registry of the non-local hosts.
	* @param aliases - names of the hosts.
	* @param store - the per-Session selection every switch-style call reads.
	* @param workingDirectory - the Session's local directory, which a selection keeps.
	* @param resolve - remote directory check of the host a selection names.
	* @param allowHostSwitch - whether the model can switch hosts with `change_host`.
	*/
	constructor(ctx, execHosts, aliases, store, workingDirectory, resolve, allowHostSwitch) {
		super(ctx, "toolExecHosts");
		this.execHosts = execHosts;
		this.aliases = aliases;
		this.store = store;
		this.workingDirectory = workingDirectory;
		this.resolve = resolve;
		this.allowHostSwitch = allowHostSwitch;
		ctx.effect(() => () => {
			this.lifetime.abort(/* @__PURE__ */ new Error("tool exec host service disposed"));
		});
	}
	/** Name the model uses for the local host. */
	get localAlias() {
		return this.aliases.localAlias;
	}
	/**
	* List the hosts a Session's tool calls can run on, as configured right now.
	* @returns the local host first, then the registered execution hosts in registration order.
	* @throws ExecHostAliasConflictError when a registered execution host handle equals the local alias.
	*/
	hosts() {
		return this.aliases.list().map(({ alias, displayName, host }) => host === void 0 ? {
			handle: alias,
			displayName,
			local: true,
			platform: process.platform
		} : {
			handle: alias,
			displayName,
			local: false
		});
	}
	/**
	* Read the host one Session's following tool calls run on.
	* @param session - Session whose selection is read.
	* @returns the selected host and directory, or undefined while the local host is selected.
	*/
	selectionOf(session) {
		const selected = this.store.selected(session);
		return selected === void 0 ? void 0 : {
			host: selected.id,
			cwd: selected.cwd
		};
	}
	/**
	* Record the host one Session's following tool calls run on. The switch style reads it for every call prepared
	* afterwards, so a Host plugin can select a host for a new Session; the Session's local working directory is kept.
	* @param session - Session whose selection changes.
	* @param target - host and absolute directory in it, or undefined to select the local host.
	* @returns the committed selection, or undefined for the local host.
	* @throws WorktreeSessionError when the Session has used the worktree plugin, whose checkouts are local directories.
	* @throws ToolExecHostSelectionError when the host is the local one, the directory is not absolute, or the
	*   host reports no such directory.
	* @throws ExecHostAliasConflictError when a registered execution host handle equals the local alias.
	* @throws the caller's abort reason.
	*/
	async set(session, target) {
		this.store.assertSelectable(session);
		if (target === void 0) {
			if (this.store.selected(session) !== void 0) this.store.select(session, this.workingDirectory.get(session), void 0);
			return;
		}
		if (!isAbsolute(target.cwd)) throw new ToolExecHostSelectionError(`directory ${JSON.stringify(target.cwd)} of host ${JSON.stringify(target.host)} must be absolute`);
		const found = this.aliases.find(target.host);
		if (found === void 0) throw new ToolExecHostSelectionError(`unknown host ${JSON.stringify(target.host)}; available hosts: ${this.aliases.names()}`);
		if (found.host === void 0) throw new ToolExecHostSelectionError(`host ${JSON.stringify(target.host)} is the local machine, which keeps the Session working directory; select undefined instead`);
		const directory = await this.resolve(this.execHosts.handle(found.host), {
			base: null,
			path: target.cwd
		}, { signal: this.lifetime.signal });
		if (directory.kind !== "directory") throw new ToolExecHostSelectionError(`${JSON.stringify(directory.path)} ${directory.kind === "missing" ? "does not exist" : "is not a directory"} on host ${JSON.stringify(target.host)}`);
		this.store.select(session, this.workingDirectory.get(session), {
			host: found.alias,
			cwd: directory.path
		});
		return {
			host: found.alias,
			cwd: directory.path
		};
	}
};
//#endregion
//#region lib/types/parameter-style.js
/** Parameter style: each call names its execution host in an optional argument. @module */
/**
* Adds an optional string argument, named by `parameter`, to entries that declare `host: 'bound'`;
* the argument names the execution host of the call, and an omitted argument runs locally. Entries that do
* not declare host support keep their schema but read the same argument, so a call that names a
* non-local host fails as `HOST_UNSUPPORTED`. Every rewritten entry removes the argument
* before its tool sees the arguments. `'explicit'` and `'independent'` entries, and entries without
* host support whose own schema declares the argument, stay unchanged.
*/
var ParameterStyle = class extends EntryStyle {
	aliases;
	options;
	target;
	/**
	* @param aliases - names of the execution hosts the argument accepts.
	* @param options - name of the argument.
	* @param target - the target of a call to a named execution host.
	*/
	constructor(aliases, options, target) {
		super();
		this.aliases = aliases;
		this.options = options;
		this.target = target;
	}
	/**
	* @throws ToolCompositionError when a bound entry's schema already declares the argument.
	*/
	derive(definition) {
		const { parameter } = this.options;
		const properties = isRecord(definition.parameters.properties) ? definition.parameters.properties : {};
		const declared = Object.hasOwn(properties, parameter);
		if (declared && definition.host !== "bound") return definition;
		if (declared) throw new ToolCompositionError(`tool "${definition.name}" already declares the parameter "${parameter}" that names its execution host; change the tool-exec-host parameter`);
		const added = {
			type: "string",
			description: `Host to run this call on. Omit it, or pass ${JSON.stringify(this.aliases.localAlias)}, to run on the local machine.`
		};
		return copyDefinition(definition, {
			...definition.host === "bound" ? { parameters: {
				...definition.parameters,
				properties: {
					...properties,
					[parameter]: added
				}
			} } : {},
			...wrapCallbacks(definition, (args) => strip(args, parameter)),
			resolveHost: (args, exec) => this.bind(args, exec)
		});
	}
	/**
	* @throws ToolArgsError when the argument is not a string or names no execution host.
	*/
	bind(args, exec) {
		const { parameter } = this.options;
		const value = isRecord(args) ? args[parameter] : void 0;
		if (value === void 0) return void 0;
		if (typeof value !== "string") throw new ToolArgsError([`${parameter}: expected a string`]);
		const { host } = this.aliases.resolve(value);
		return host === void 0 ? void 0 : this.target(exec, host);
	}
};
/**
* The callbacks of a definition that receive call arguments, each calling the original with converted arguments.
* @param definition - definition whose callbacks are wrapped; each runs with it as `this`.
* @param convert - conversion applied to the arguments before each callback.
* @returns the wrapped callbacks, for the callbacks the definition declares.
*/
function wrapCallbacks(definition, convert) {
	const { output } = definition;
	const presentationMeta = output.presentationMeta?.bind(output);
	const isConcurrencySafe = definition.isConcurrencySafe?.bind(definition);
	const presentCall = definition.presentCall?.bind(definition);
	const presentResult = definition.presentResult?.bind(definition);
	const projectContent = definition.projectContent?.bind(definition);
	const finalizeContent = definition.finalizeContent?.bind(definition);
	return {
		execute: (args, exec) => definition.execute(convert(args), exec),
		output: {
			...output,
			render: (args, value) => output.render(convert(args), value),
			...presentationMeta === void 0 ? {} : { presentationMeta: (args, value) => presentationMeta(convert(args), value) }
		},
		...isConcurrencySafe === void 0 ? {} : { isConcurrencySafe: (args) => isConcurrencySafe(convert(args)) },
		...presentCall === void 0 ? {} : { presentCall: (args) => presentCall(convert(args)) },
		...presentResult === void 0 ? {} : { presentResult: (args, result) => presentResult(convert(args), result) },
		...projectContent === void 0 ? {} : { projectContent },
		...finalizeContent === void 0 ? {} : { finalizeContent }
	};
}
/** Arguments without the execution-host argument; other values are returned unchanged. */
function strip(args, parameter) {
	if (!isRecord(args) || !Object.hasOwn(args, parameter)) return args;
	const { [parameter]: _removed, ...rest } = args;
	return Object.freeze(rest);
}
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
//#endregion
//#region lib/types/prefix-style.js
/** Longest tool name that model APIs accept. */
const MAX_TOOL_NAME_LENGTH = 64;
/**
* Keeps every entry under its own name on the local host, and adds, for each registered execution host
* and each entry that declares `host: 'bound'`, an entry named `<host><separator><tool>`
* that runs on that host. The host name is its handle with every character outside
* `[a-zA-Z0-9_-]` replaced by `_`. Queries throw `ToolCompositionError` when two execution hosts receive
* the same name, when a prefixed name exceeds 64 characters, when a prefixed name equals another entry's name,
* or when the root includes a PTC program entry, whose role a prefixed name would lose.
*/
var PrefixStyle = class {
	aliases;
	options;
	target;
	/** One prefixed copy per inner definition and execution host, so repeated queries return the same entry object. */
	prefixed = /* @__PURE__ */ new WeakMap();
	/**
	* @param aliases - the registered execution hosts.
	* @param options - separator of the prefixed names.
	* @param target - the target of a call to a named execution host.
	*/
	constructor(aliases, options, target) {
		this.aliases = aliases;
		this.options = options;
		this.target = target;
	}
	rewrite(root) {
		return {
			get: (name, scope) => this.get(root, name, scope),
			getAll: (scope) => {
				const entries = root.getAll(scope);
				if (entries.some((definition) => definition.name === RUN_CODE_NAME)) throw programEntry();
				const names = new Set(entries.map((definition) => definition.name));
				const bound = entries.filter((definition) => definition.host === "bound");
				const offered = this.hosts().flatMap((target) => bound.map((definition) => this.offer(definition, target)));
				for (const definition of offered) {
					if (names.has(definition.name)) throw collision(definition.name);
					names.add(definition.name);
				}
				return [...entries, ...offered];
			}
		};
	}
	get(root, name, scope) {
		const matches = this.hosts().flatMap((target) => {
			if (!name.startsWith(target.prefix)) return [];
			const definition = root.get(name.slice(target.prefix.length), scope);
			return definition?.host === "bound" ? [this.offer(definition, target)] : [];
		});
		const unprefixed = root.get(name, scope);
		if (matches.length + (unprefixed === void 0 ? 0 : 1) > 1) throw collision(name);
		return unprefixed ?? matches[0];
	}
	/**
	* @returns the registered execution hosts with their prefixes.
	* @throws ToolCompositionError when two execution hosts receive the same name.
	*/
	hosts() {
		const seen = /* @__PURE__ */ new Map();
		return this.aliases.list().flatMap(({ host }) => {
			if (host === void 0) return [];
			const alias = host.replaceAll(/[^a-zA-Z0-9_-]/gu, "_");
			const other = seen.get(alias);
			if (other !== void 0) throw new ToolCompositionError(`execution hosts "${other}" and "${host}" both name their tools "${alias}${this.options.separator}<tool>"; change one execution host's handle`);
			seen.set(alias, host);
			return [{
				host,
				prefix: `${alias}${this.options.separator}`
			}];
		});
	}
	/**
	* @throws ToolCompositionError when the prefixed name exceeds the length model APIs accept.
	*/
	offer(definition, { host, prefix }) {
		let copies = this.prefixed.get(definition);
		if (copies === void 0) {
			copies = /* @__PURE__ */ new Map();
			this.prefixed.set(definition, copies);
		}
		let copy = copies.get(host);
		if (copy === void 0) {
			if (definition.name === RUN_CODE_NAME) throw programEntry();
			const name = `${prefix}${definition.name}`;
			if (name.length > MAX_TOOL_NAME_LENGTH) throw new ToolCompositionError(`tool name "${name}" for execution host "${host}" exceeds ${MAX_TOOL_NAME_LENGTH} characters; shorten the execution host's handle or the tool-exec-host separator`);
			copy = copyDefinition(definition, {
				name,
				resolveHost: (_args, exec) => this.target(exec, host)
			});
			Object.defineProperty(copy, "description", {
				get: () => `Runs on host ${JSON.stringify(host)}. ${definition.description}`,
				enumerable: true,
				configurable: true
			});
			copies.set(host, copy);
		}
		return copy;
	}
};
/** A PTC root's program entry would lose its role under a prefixed name. */
function programEntry() {
	return new ToolCompositionError(`the prefix style cannot offer the PTC program entry "${RUN_CODE_NAME}" under prefixed names; use the switch or parameter style with a PTC root`);
}
/** Two entries have one name. */
function collision(name) {
	return new ToolCompositionError(`tool name "${name}" names more than one tool once execution host names prefix tool names; change an execution host's handle or the tool-exec-host separator`);
}
//#endregion
//#region lib/types/switch-style.js
/**
* Keeps entry names and parameters, and binds each call of an entry that is neither `'explicit'` nor
* `'independent'` to the execution host its Agent's Session selected. A call without an Agent runs locally. A
* model step that selects another host, such as through `change_host`, affects the calls prepared
* after it.
*/
var SwitchStyle = class extends EntryStyle {
	bind;
	/** @param bind - the target its Session selected for one root call; undefined for the local machine. */
	constructor(bind) {
		super();
		this.bind = bind;
	}
	derive(definition) {
		const bind = this.bind;
		return copyDefinition(definition, { resolveHost: (_args, exec) => bind(exec) });
	}
};
//#endregion
//#region lib/types/index.js
/**
* Tool execution hosts: selects an execution-host registry that offers the entries of the root a scope selects, native
* tools or the PTC program entry, on the execution hosts of `ctx.execHosts`. In the switch style, the
* Session's recorded selection names the host and directory of its following calls, which `change_host` offers to
* the model only when configured and a Host plugin may record through `ctx.toolExecHosts`; in the parameter
* style, each call names its host in an optional argument; in the prefix style, each host receives prefixed
* copies of the tools. Tools declaring `host: 'bound'` run on the chosen host, and other tools fail there,
* except `'explicit'` and `'independent'` tools. The registry offers whichever root the scope selects,
* including one that loads or reloads later.
* @module @deepseek-ai/dsh-tool-exec-host
*/
/** Cordis plugin name. */
const name = "tool-exec-host";
/** Tool registration, execution hosts, the selection projection, the prompt context, and the local directory each selection keeps. */
const inject = [
	"tools",
	"execHosts",
	"sessionProjections",
	"systemPrompt",
	"workingDirectory"
];
/** Loader configuration and defaults. */
const Config = z.object({
	style: z.union([
		"switch",
		"parameter",
		"prefix"
	]).default("switch"),
	parameter: z.string().min(1).default("host"),
	separator: z.string().min(1).default("_"),
	localAlias: z.string().min(1).default("local"),
	allowHostSwitch: z.boolean().default(false)
});
/** Runtime-context placement: directly after the working directory it qualifies. */
const CONTEXT_ORDER_OFFSET = 1;
/**
* Select the execution-host registry of the mounting scope, with the selection projection. In the switch style,
* `allowHostSwitch` enables the host tools and the selected-host prompt context.
* @param ctx - context owning the root selection, registrations, and their lifetime.
* @param config - style, host names, and whether the model can switch hosts.
* @returns once the execution-host registry is selected.
* @throws ToolCompositionError when the style cannot offer the selected root's entries.
*/
async function apply(ctx, config) {
	const aliases = new ExecHostAliases(ctx.execHosts, config.localAlias);
	const selection = await ExecHostSelection.register(ctx);
	const target = (exec, id) => {
		const cwd = exec.agent === void 0 ? void 0 : selection.cwd(exec.agent.session, id);
		return cwd === void 0 ? { id } : {
			id,
			cwd
		};
	};
	let style;
	switch (config.style) {
		case "switch":
			style = new SwitchStyle((exec) => exec.agent === void 0 ? void 0 : selection.selected(exec.agent.session));
			if (config.allowHostSwitch) ctx.tools.register(listHostTool(aliases));
			const resolve = ctx.execHosts.define(resolveDirectory, { result: directorySchema });
			new ToolExecHostService(ctx, ctx.execHosts, aliases, selection, ctx.workingDirectory, resolve, config.allowHostSwitch);
			if (!config.allowHostSwitch) break;
			ctx.tools.register(changeHostTool(ctx.execHosts, aliases, selection, ctx.workingDirectory));
			ctx.systemPrompt.context({
				name: "tool-exec-host:current",
				order: ctx.systemPrompt.getContextOrder("WORKING_DIRECTORY") + CONTEXT_ORDER_OFFSET,
				required: true,
				interpolate: false,
				text: ({ agent }) => {
					if (agent === void 0) return "";
					const selected = selection.selected(agent.session);
					if (selected === void 0) return `Tool calls run on the local machine, host ${JSON.stringify(aliases.localAlias)}.`;
					const { alias, displayName } = aliases.describe(selected.id);
					return [
						`Tool calls run on host ${JSON.stringify(alias)} (${displayName}) in directory ${JSON.stringify(selected.cwd)}; relative paths resolve against that directory.`,
						`The working directory applies to host ${JSON.stringify(aliases.localAlias)}.`,
						"Tools that do not support this host fail."
					].join(" ");
				}
			});
			break;
		case "parameter":
			style = new ParameterStyle(aliases, { parameter: config.parameter }, target);
			break;
		case "prefix":
			style = new PrefixStyle(aliases, { separator: config.separator }, target);
			break;
	}
	ctx.tools.setHosts(new ExecHostToolRegistry(style));
	if (config.style === "prefix") ctx.on("exec-hosts/change", () => {
		ctx.emit("tools/change");
	});
}
//#endregion
export { Config, ExecHostAliasConflictError, ToolExecHostSelectionError, ToolExecHostService, WorktreeSessionError, apply, inject, name };
