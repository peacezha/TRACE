import * as nodeFs from "node:fs/promises";
import { lstat, readFile, realpath, stat } from "node:fs/promises";
import { unwatchFile, watchFile } from "node:fs";
import * as nodePath from "node:path";
import { dirname, isAbsolute, join, posix, relative, resolve, sep, win32 } from "node:path";
import { ExecHostFiles } from "@deepseek-ai/dsh-fs-exec-host";
import { fileOperation, fileOperationError, fileOperations } from "@deepseek-ai/dsh-util-file-operations";
import chokidar from "chokidar";
import z from "@deepseek-ai/schemastery";
import { parse } from "yaml";
import { errorMessage } from "@deepseek-ai/dsh-error";
import { AGENTS_HOME_DIR_NAME, DSH_HOME_DIR_NAME, canonicalizeWatchPath, resolveAgentsHome, resolveDshHome } from "@deepseek-ai/dsh-home-paths";
import { BUNDLED_SKILL_RANK, SkillError, isSkillName } from "@deepseek-ai/dsh-skill";
import { z as z$1 } from "zod";
//#region lib/types/discover.js
/**
* Unified skill root discovery for both the local host and non-local execution hosts.
*
* {@link scanSkillRoots} is self-contained so it runs directly on the local host (over
* `ctx.fs` or a local `fileOperations` adapter) and inside an execution host daemon
* through `ctx.execHosts.define()`, collapsing `.git` root discovery, scanning
* `.dsh/skills` and `.agents/skills`, and bounded skill file reading into one RPC.
*
* @module @deepseek-ai/dsh-skill-filesystem/discover
*/
const skillDiscoveryEntrySchema = z$1.discriminatedUnion("kind", [z$1.object({
	kind: z$1.literal("file"),
	locatorPath: z$1.string(),
	directory: z$1.string(),
	resolvedPath: z$1.string(),
	content: z$1.string()
}), z$1.object({
	kind: z$1.literal("warning"),
	locatorPath: z$1.string(),
	message: z$1.string()
})]);
const skillDiscoveryRootResultSchema = z$1.object({
	source: z$1.enum([
		"project-dsh",
		"project-agents",
		"custom",
		"user-dsh",
		"user-agents",
		"bundled"
	]),
	path: z$1.string(),
	error: z$1.string().optional(),
	entries: z$1.array(skillDiscoveryEntrySchema)
});
/** Validation schema for {@link SkillDiscoveryResult}. */
const skillDiscoveryResultSchema = z$1.object({ roots: z$1.array(skillDiscoveryRootResultSchema) });
/**
* Resolve optional project roots from `.git` and scan skill roots in one pass.
*
* Sent as source text via `ctx.execHosts.define()`, so this function references only its parameters and
* JavaScript globals.
*
* @param request - project working directory and/or explicit skill roots to scan.
* @param host - execution host providing `files`, `path`, `cwd`, optional `signal`, and optional `limits`.
* @returns per-root file contents, warnings, or errors.
*/
async function scanSkillRoots(request, host) {
	const ENTRY_OVERHEAD_UNITS = 128;
	const maxUnits = host.limits === void 0 ? void 0 : Math.max(0, Math.floor((host.limits.maxMessageBytes - 4096) / 2));
	const resolveOptions = host.signal === void 0 ? void 0 : { signal: host.signal };
	let usedUnits = 0;
	const codeOf = (error) => typeof error === "object" && error !== null && "code" in error ? error.code : void 0;
	const isAbsent = (error) => {
		const code = codeOf(error);
		return code === "ENOENT" || code === "ENOTDIR" || code === "FS_NOT_FOUND" || code === "FS_NOT_DIRECTORY";
	};
	const messageOf = (error) => {
		if (typeof error === "object" && error !== null && "message" in error && typeof error.message === "string") return error.message;
		return String(error);
	};
	const hasGitMarker = async (dir) => {
		const marker = host.path.join(dir, ".git");
		let target;
		try {
			target = await host.files.resolve(marker, resolveOptions);
		} catch (_unresolvable) {
			return false;
		}
		try {
			return await host.files.stat(target, host.signal) !== void 0;
		} catch (_unstatable) {
			return false;
		}
	};
	const specs = [];
	if (request.projectCwd !== void 0) {
		const start = host.path.resolve(host.cwd, request.projectCwd);
		let projectRoot = start;
		let current = start;
		while (true) {
			host.signal?.throwIfAborted();
			if (await hasGitMarker(current)) {
				projectRoot = current;
				break;
			}
			const parent = host.path.dirname(current);
			if (parent === current) break;
			current = parent;
		}
		host.signal?.throwIfAborted();
		specs.push({
			source: "project-dsh",
			path: host.path.join(projectRoot, ".dsh", "skills")
		}, {
			source: "project-agents",
			path: host.path.join(projectRoot, ".agents", "skills")
		});
	}
	if (request.roots !== void 0) specs.push(...request.roots);
	if (request.resolveOnly === true) return { roots: specs.map((spec) => ({
		source: spec.source,
		path: spec.path,
		entries: []
	})) };
	const roots = [];
	for (const spec of specs) {
		host.signal?.throwIfAborted();
		const entries = [];
		const rootStartUnits = usedUnits;
		let rootError;
		const admitEntry = (entry, entryUnits) => {
			if (maxUnits !== void 0) {
				if (usedUnits + entryUnits > maxUnits) {
					rootError = `cannot read "${entry.locatorPath}": skill discovery response exceeds the ${maxUnits}-unit limit`;
					return false;
				}
				usedUnits += entryUnits;
			}
			entries.push(entry);
			return true;
		};
		try {
			let listed;
			try {
				const rootTarget = await host.files.resolve(spec.path, resolveOptions);
				listed = await host.files.listDir(rootTarget, host.signal);
			} catch (error) {
				if (isAbsent(error)) {
					roots.push({
						source: spec.source,
						path: spec.path,
						entries
					});
					continue;
				}
				throw error;
			}
			const sorted = [...listed].sort((a, b) => a.name.localeCompare(b.name));
			for (const entry of sorted) {
				host.signal?.throwIfAborted();
				if (spec.skipSystem === true && entry.name === ".system") continue;
				let locator;
				if (entry.type === "directory") locator = {
					path: host.path.join(entry.target.displayPath, "SKILL.md"),
					directory: entry.target.displayPath
				};
				else if (entry.type === "file" && entry.name.endsWith(".md")) locator = {
					path: entry.target.displayPath,
					directory: spec.path
				};
				if (locator === void 0) continue;
				const { path: locatorPath, directory } = locator;
				let target;
				try {
					target = await host.files.resolve(locatorPath, resolveOptions);
				} catch (error) {
					host.signal?.throwIfAborted();
					if (isAbsent(error)) continue;
					throw error;
				}
				host.signal?.throwIfAborted();
				let info;
				try {
					info = await host.files.stat(target, host.signal);
				} catch (error) {
					host.signal?.throwIfAborted();
					if (isAbsent(error)) continue;
					throw error;
				}
				if (info === void 0 || info.type !== "file") continue;
				if (maxUnits !== void 0 && info.size !== void 0) {
					const remainingUnits = Math.max(0, maxUnits - usedUnits);
					if (info.size > remainingUnits) {
						rootError = `cannot read "${locatorPath}": ${info.size} bytes exceeds the ${remainingUnits}-byte limit`;
						break;
					}
				}
				const resolvedPath = host.files.processPath(target);
				let content;
				try {
					content = await host.files.readText(target, host.signal);
				} catch (error) {
					host.signal?.throwIfAborted();
					if (isAbsent(error)) continue;
					if (codeOf(error) === "FS_NOT_TEXT") {
						const warningMessage = `failed to read text file at ${target.displayPath}: ${messageOf(error)}`;
						const warningUnits = locatorPath.length + warningMessage.length + ENTRY_OVERHEAD_UNITS;
						if (!admitEntry({
							kind: "warning",
							locatorPath,
							message: warningMessage
						}, warningUnits)) break;
						continue;
					}
					throw error;
				}
				host.signal?.throwIfAborted();
				const fileUnits = locatorPath.length + directory.length + resolvedPath.length + content.length + ENTRY_OVERHEAD_UNITS;
				if (!admitEntry({
					kind: "file",
					locatorPath,
					directory,
					resolvedPath,
					content
				}, fileUnits)) break;
			}
			if (rootError !== void 0) {
				usedUnits = rootStartUnits;
				roots.push({
					source: spec.source,
					path: spec.path,
					error: rootError,
					entries: []
				});
			} else roots.push({
				source: spec.source,
				path: spec.path,
				entries
			});
		} catch (error) {
			host.signal?.throwIfAborted();
			usedUnits = rootStartUnits;
			roots.push({
				source: spec.source,
				path: spec.path,
				error: messageOf(error),
				entries: []
			});
		}
	}
	return { roots };
}
//#endregion
//#region lib/types/index.js
/**
* Local filesystem skill provider.
*
* This package is one implementation of the `ctx.skills` provider registry. It
* discovers directory-bundle and flat Markdown skills from project, custom, and
* user roots, parses YAML frontmatter, and loads bodies through `ctx.fs` when a
* filesystem service is present. A lookup that names a non-local execution host
* reads the project roots in that execution host through the optional
* `ctx.execHosts` service; the other roots stay on the local host, unless the
* optional `ctx.toolExecHosts` service reports that the model cannot switch
* hosts: that execution host is then the agent's only machine, and its home
* roots replace every root of the local host.
*
* @module @deepseek-ai/dsh-skill-filesystem
*/
const PROJECT_DSH_RANK = 100;
const PROJECT_AGENTS_RANK = 200;
const CUSTOM_RANK = 300;
const USER_DSH_RANK = 400;
const USER_AGENTS_RANK = 500;
const SOURCE_RANKS = {
	"project-dsh": PROJECT_DSH_RANK,
	"project-agents": PROJECT_AGENTS_RANK,
	"custom": CUSTOM_RANK,
	"user-dsh": USER_DSH_RANK,
	"user-agents": USER_AGENTS_RANK,
	"bundled": BUNDLED_SKILL_RANK
};
const DEFAULT_WATCH_STABILITY_THRESHOLD_MS = 200;
const DEFAULT_WATCH_POLL_INTERVAL_MS = 100;
const DEFAULT_WATCH_MAX_PROJECTS = 128;
const name = "skill-filesystem";
const inject = ["skills"];
const Config = z.object({
	providerName: z.string().min(1).default("filesystem"),
	includeDefaultRoots: z.boolean().default(true),
	dshHome: z.string(),
	agentsHome: z.string(),
	customSkillDirs: z.array(z.string()).default([]),
	watch: z.boolean().default(true),
	watchUsePolling: z.boolean().default(false),
	watchStabilityThresholdMs: z.number().default(DEFAULT_WATCH_STABILITY_THRESHOLD_MS),
	watchPollIntervalMs: z.number().default(DEFAULT_WATCH_POLL_INTERVAL_MS),
	watchMaxProjects: z.number().default(DEFAULT_WATCH_MAX_PROJECTS),
	watchFollowSymlinks: z.boolean().default(true),
	bundledSkillDir: z.string()
});
/** Register the local filesystem skill provider on `ctx.skills`. */
function apply(ctx, config = {}) {
	let provider;
	ctx.skills.registerProvider((control) => {
		provider = new FileSystemSkillProvider(ctx, control, config);
		return provider;
	});
	ctx.effect(function* () {
		yield async () => {
			await provider.dispose();
		};
	}, "skill-filesystem watcher");
	ctx.on("fs/observed", (target, _observation, actor) => {
		if (mutationToolName(actor) === void 0) return;
		provider.observeHostMutation(target.displayPath);
	});
}
/** Provider that maps local project/user skill roots into `ctx.skills`. */
var FileSystemSkillProvider = class {
	ctx;
	name;
	includeDefaultRoots;
	dshHome;
	agentsHome;
	customSkillDirs;
	watchManager;
	bundledSkillDir;
	localFiles = createLocalDiscoveryFiles();
	disposal;
	execHostFiles;
	constructor(ctx, control, config = {}) {
		this.ctx = ctx;
		this.name = config.providerName ?? "filesystem";
		this.includeDefaultRoots = config.includeDefaultRoots ?? true;
		this.dshHome = resolveDshHome(config.dshHome);
		this.agentsHome = resolveAgentsHome(config.agentsHome);
		this.customSkillDirs = (config.customSkillDirs ?? []).map((root) => resolve(root));
		this.watchManager = new SkillWatchManager(ctx, control.invalidate, resolveWatchConfig(config));
		control.signal.addEventListener("abort", () => {
			this.dispose();
		}, { once: true });
		const bundledSkillDir = config.bundledSkillDir ?? (this.includeDefaultRoots ? process.env.DSH_BUNDLED_SKILL_DIR : void 0);
		this.bundledSkillDir = bundledSkillDir === void 0 ? void 0 : resolve(bundledSkillDir);
		ctx.inject(["execHosts"], (scope) => {
			this.execHostFiles = {
				execHosts: scope.execHosts,
				files: new ExecHostFiles(scope.execHosts),
				discoverProjectSkills: scope.execHosts.define(scanSkillRoots, { result: skillDiscoveryResultSchema })
			};
			scope.effect(() => () => {
				this.execHostFiles = void 0;
			}, "skill-filesystem exec-host files");
		});
	}
	/**
	* Discover local skill summaries for a cwd-sensitive workspace.
	* @param options - lookup options; `cwd` selects the project roots to scan, in `host` when it names one.
	* @returns candidates from readable roots with stable ranks. Failed roots are
	*   logged and omitted; root or watcher failures make the observation incomplete.
	*   Roots in a non-local execution host are not watched, and an execution host without a
	*   loaded `execHosts` service fails its roots. While the model cannot switch hosts, `host` is the
	*   agent's only machine: its home roots replace the custom, user, and bundled roots of the local host.
	*/
	async list(options) {
		const host = options.host;
		const execHostProject = host !== void 0 && this.includeDefaultRoots && options.cwd !== void 0;
		const onlyMachine = host !== void 0 && this.ctx.get("toolExecHosts")?.allowHostSwitch === false;
		let hostRoots = [];
		if (!onlyMachine) hostRoots = await this.roots(execHostProject ? void 0 : options.cwd, options.signal);
		let complete = true;
		try {
			await this.watchManager.observeRoots(hostRoots);
		} catch (error) {
			if (this.disposal !== void 0) throw error;
			complete = false;
		}
		const candidates = [];
		if (execHostProject) {
			const discovered = await this.discoverExecHostRoots(options.cwd, host, onlyMachine, options.signal);
			if (!discovered.complete) complete = false;
			candidates.push(...discovered.candidates);
		}
		const hostStandard = hostRoots.filter((root) => root.trustedHost !== true);
		const hostTrusted = hostRoots.filter((root) => root.trustedHost === true);
		for (const [group, trustedHost] of [[hostStandard, false], [hostTrusted, true]]) {
			if (group.length === 0) continue;
			options.signal?.throwIfAborted();
			const scanned = await scanSkillRoots({ roots: group }, this.hostDiscoveryHost(trustedHost, options.signal));
			options.signal?.throwIfAborted();
			const collected = collectDiscoveredCandidates(scanned.roots, void 0, this.ctx, this.name);
			if (!collected.complete) complete = false;
			candidates.push(...collected.candidates);
		}
		return complete ? candidates : {
			candidates,
			complete
		};
	}
	/**
	* Load a complete local skill body from the candidate's file locator.
	* @param candidate - the winning candidate returned by this provider.
	* @param options - lookup options whose signal cancels filesystem reads.
	* @returns the full local skill, or `undefined` if the file disappeared.
	*/
	async get(candidate, options) {
		const locator = candidate.locator;
		const files = this.files(candidate.source === "bundled", locator.host);
		const parsed = await parseSkillFile(locator.path, this.ctx, files, options.signal);
		if (parsed === void 0) return void 0;
		return {
			name: parsed.name,
			description: parsed.description,
			...parsed.whenToUse !== void 0 ? { whenToUse: parsed.whenToUse } : {},
			invocation: parsed.invocation,
			source: candidate.source,
			provider: this.name,
			resourceBase: directoryBase(locator),
			path: parsed.path,
			...parsed.metadata !== void 0 ? { metadata: parsed.metadata } : {},
			content: parsed.content
		};
	}
	/**
	* Invalidate this provider synchronously after a first-party filesystem mutation.
	* @param path - host display path observed after a model-facing write or edit.
	*/
	observeHostMutation(path) {
		this.watchManager.observeHostMutation(path);
	}
	/**
	* Close every host watcher and contain late filesystem callbacks.
	* @returns a shared promise that settles when every watcher reaches quiescence.
	*/
	dispose() {
		this.disposal ??= this.watchManager.dispose();
		return this.disposal;
	}
	/**
	* Operations that read one root or file: the host filesystem directly for trusted host roots, else `ctx.fs` or,
	* in a non-local execution host, that execution host's files.
	*/
	files(trustedHost, host) {
		if (trustedHost) return void 0;
		if (host === void 0) return optionalFileSystem(this.ctx);
		const execHostFiles = this.execHostFiles;
		return execHostFiles === void 0 ? unavailableFiles(host) : execHostFiles.files.files(execHostFiles.execHosts.handle(host));
	}
	hostDiscoveryHost(trustedHost, signal) {
		return {
			files: this.files(trustedHost, void 0) ?? this.localFiles,
			path: nodePath,
			cwd: process.cwd(),
			...signal === void 0 ? {} : { signal }
		};
	}
	async discoverExecHostRoots(cwd, host, includeHomeRoots, signal) {
		signal?.throwIfAborted();
		const execHostFiles = this.execHostFiles;
		if (execHostFiles === void 0) {
			this.logSkippedExecHostFallbackRoots(cwd, host, unavailableExecHostMessage(host));
			return {
				candidates: [],
				complete: false
			};
		}
		let result;
		try {
			const handle = execHostFiles.execHosts.handle(host);
			const control = { signal: signal ?? new AbortController().signal };
			let roots;
			if (includeHomeRoots) roots = execHostHomeRoots(await execHostFiles.execHosts.capabilities(handle, control));
			result = await execHostFiles.discoverProjectSkills(handle, {
				projectCwd: cwd,
				roots
			}, control);
		} catch (error) {
			signal?.throwIfAborted();
			this.logSkippedExecHostFallbackRoots(cwd, host, errorMessage(error));
			return {
				candidates: [],
				complete: false
			};
		}
		signal?.throwIfAborted();
		return collectDiscoveredCandidates(result.roots, host, this.ctx, this.name);
	}
	logSkippedExecHostFallbackRoots(cwd, host, message) {
		const fallbackRoot = resolve(cwd);
		logSkippedRoot(this.ctx, join(fallbackRoot, ".dsh/skills"), host, message);
		logSkippedRoot(this.ctx, join(fallbackRoot, ".agents/skills"), host, message);
	}
	async roots(cwd, signal) {
		const roots = [];
		if (this.includeDefaultRoots && cwd !== void 0) {
			const resolved = await scanSkillRoots({
				projectCwd: resolve(cwd),
				resolveOnly: true
			}, this.hostDiscoveryHost(false, signal));
			for (const root of resolved.roots) roots.push({
				path: root.path,
				source: root.source,
				rank: SOURCE_RANKS[root.source],
				projectRoot: dirname(dirname(root.path))
			});
		}
		roots.push(...this.customSkillDirs.map((path) => ({
			path,
			source: "custom",
			rank: CUSTOM_RANK
		})));
		if (this.includeDefaultRoots) roots.push({
			path: join(this.dshHome, "skills"),
			source: "user-dsh",
			rank: USER_DSH_RANK,
			skipSystem: true
		}, {
			path: join(this.agentsHome, "skills"),
			source: "user-agents",
			rank: USER_AGENTS_RANK
		});
		if (this.bundledSkillDir !== void 0) roots.push({
			path: this.bundledSkillDir,
			source: "bundled",
			rank: BUNDLED_SKILL_RANK,
			trustedHost: true
		});
		return roots;
	}
};
/** Owns bounded host watchers while discovery and reads remain on the filesystem service. */
var SkillWatchManager = class {
	ctx;
	invalidate;
	config;
	roots = /* @__PURE__ */ new Map();
	projects = /* @__PURE__ */ new Map();
	lifecycle = new AbortController();
	closing = false;
	invalidationQueued = false;
	constructor(ctx, invalidate, config) {
		this.ctx = ctx;
		this.invalidate = invalidate;
		this.config = config;
	}
	async observeRoots(roots) {
		if (this.closing) return;
		const projectRoots = /* @__PURE__ */ new Map();
		const pending = [];
		for (const root of roots) {
			if (root.projectRoot === void 0) {
				pending.push(this.retainRoot(root, `shared:${root.path}`));
				continue;
			}
			const grouped = projectRoots.get(root.projectRoot) ?? [];
			grouped.push(root);
			projectRoots.set(root.projectRoot, grouped);
		}
		for (const [projectRoot, grouped] of projectRoots) {
			const owner = `project:${projectRoot}`;
			this.projects.delete(projectRoot);
			const paths = new Set(grouped.map((root) => root.path));
			this.projects.set(projectRoot, paths);
			for (const root of grouped) pending.push(this.retainRoot(root, owner));
		}
		let evictedProject = false;
		while (this.projects.size > this.config.maxProjects) {
			const oldest = this.projects.entries().next();
			/* v8 ignore next -- the loop condition proves one project exists. */
			if (oldest.done) break;
			const [projectRoot, paths] = oldest.value;
			this.projects.delete(projectRoot);
			const owner = `project:${projectRoot}`;
			for (const path of paths) pending.push(this.releaseRoot(path, owner));
			evictedProject = true;
		}
		await Promise.all(pending);
		if (evictedProject) this.invalidate();
	}
	observeHostMutation(path) {
		if (this.closing) return;
		const normalized = resolve(path);
		if (![...this.roots.values()].some((state) => isPotentialSkillPath(state.root, normalized))) return;
		this.invalidate();
	}
	async dispose() {
		this.closing = true;
		this.lifecycle.abort(/* @__PURE__ */ new Error("skill-filesystem watcher disposed"));
		const states = [...this.roots.values()];
		this.roots.clear();
		this.projects.clear();
		await Promise.all(states.map(async (state) => {
			await settleWatcherOpening(state.opening);
			const watcher = state.watcher;
			state.watcher = void 0;
			if (watcher !== void 0) await this.closeWatcher(watcher);
		}));
	}
	async retainRoot(root, owner) {
		let state = this.roots.get(root.path);
		if (state === void 0) {
			state = {
				root,
				owners: /* @__PURE__ */ new Set(),
				watcher: void 0,
				opening: void 0,
				unhealthy: true
			};
			this.roots.set(root.path, state);
		}
		state.owners.add(owner);
		if (this.config.enabled) await this.ensureWatcher(state);
	}
	async releaseRoot(path, owner) {
		const state = this.roots.get(path);
		/* v8 ignore next -- Concurrent cwd observations can evict the same shared root before this release settles. */
		if (state === void 0) return;
		state.owners.delete(owner);
		if (state.owners.size > 0) return;
		this.roots.delete(path);
		await settleWatcherOpening(state.opening);
		const watcher = state.watcher;
		state.watcher = void 0;
		if (watcher !== void 0) await this.closeWatcher(watcher);
	}
	ensureWatcher(state) {
		/* v8 ignore next -- A scheduled rewatch can reach this guard only when teardown wins its await. */
		if (this.closing || !this.config.enabled) return Promise.resolve();
		if (state.opening !== void 0) return state.opening;
		const opening = this.ensureCurrentWatcher(state);
		state.opening = opening;
		opening.then(() => {
			state.opening = void 0;
		}, () => {
			state.opening = void 0;
		});
		return opening;
	}
	async ensureCurrentWatcher(state) {
		const watcher = state.watcher;
		if (watcher !== void 0 && !state.unhealthy) {
			const current = await resolveRootWatchMode(state.root.path, this.config.followSymlinks);
			if (!state.unhealthy && sameWatchMode(watcher.mode, current)) return;
		}
		await this.replaceWatcher(state);
	}
	async replaceWatcher(state) {
		const previous = state.watcher;
		state.watcher = void 0;
		if (previous !== void 0) await this.closeWatcher(previous);
		/* v8 ignore next -- Teardown can win while an unhealthy watcher is still closing. */
		if (this.closing || state.owners.size === 0) return;
		try {
			const watcher = await this.openStableWatcher(state);
			/* v8 ignore next -- The loop returns no handle only when teardown wins between awaited probes. */
			if (watcher === void 0) return;
			/* v8 ignore start -- Post-open teardown is timing-dependent; the disposal race has an explicit integration test. */
			if (this.closing || state.owners.size === 0) {
				await this.closeWatcher(watcher);
				return;
			}
			/* v8 ignore stop */
			state.watcher = watcher;
			state.unhealthy = false;
		} catch (error) {
			if (!this.closing) {
				state.unhealthy = true;
				this.ctx.logger.warn(`skill-filesystem: failed to watch ${state.root.path}: ${errorMessage(error)}`);
			}
			throw error;
		}
	}
	async openStableWatcher(state) {
		while (!this.closing && state.owners.size > 0) {
			const mode = await resolveRootWatchMode(state.root.path, this.config.followSymlinks);
			const watcher = mode.kind === "ancestor" ? this.openAncestorWatcher(state, mode) : await this.openRootWatcher(state, mode);
			/* v8 ignore else -- A host path transition between the two probes is timing-dependent. */
			if (sameWatchMode(mode, await resolveRootWatchMode(state.root.path, this.config.followSymlinks))) return watcher;
			/* v8 ignore next -- Covered by the same host path transition guard. */
			await this.closeWatcher(watcher);
		}
	}
	openAncestorWatcher(state, mode) {
		const listener = (_current, _previous) => {
			this.handleAncestorWatchEvent(state, mode);
		};
		watchFile(mode.nextPath, {
			persistent: false,
			interval: this.config.pollIntervalMs
		}, listener);
		return {
			mode,
			close() {
				unwatchFile(mode.nextPath, listener);
			}
		};
	}
	async handleAncestorWatchEvent(state, mode) {
		let current;
		try {
			current = await resolveRootWatchMode(state.root.path, this.config.followSymlinks);
		} catch (error) {
			/* v8 ignore start -- Non-absence stat failures need a platform permission or I/O fault. */
			if (!this.closing && state.owners.size > 0) this.handleWatcherError(state, error);
			return;
		}
		if (this.closing || state.owners.size === 0 || sameWatchMode(mode, current)) return;
		this.queueInvalidation();
		state.unhealthy = true;
		this.scheduleRewatch(state);
	}
	async openRootWatcher(state, mode) {
		const watcher = chokidar.watch(mode.anchor, {
			persistent: true,
			ignoreInitial: true,
			depth: 1,
			followSymlinks: this.config.followSymlinks,
			atomic: true,
			awaitWriteFinish: {
				stabilityThreshold: this.config.stabilityThresholdMs,
				pollInterval: this.config.pollIntervalMs
			},
			usePolling: this.config.usePolling,
			interval: this.config.pollIntervalMs
		});
		let ready = false;
		const readiness = Promise.withResolvers();
		const signal = this.lifecycle.signal;
		const onError = (error) => {
			if (!ready) {
				readiness.reject(error);
				return;
			}
			this.handleWatcherError(state, error);
		};
		const handle = {
			mode,
			close: () => {
				const closing = watcher.close();
				watcher.on("error", onError);
				return closing;
			}
		};
		if (signal.aborted) {
			await this.closeWatcher(handle);
			signal.throwIfAborted();
		}
		const onAbort = () => {
			readiness.reject(signal.reason);
		};
		signal.addEventListener("abort", onAbort, { once: true });
		watcher.on("error", onError);
		watcher.once("ready", () => {
			ready = true;
			readiness.resolve(void 0);
		});
		for (const event of [
			"add",
			"addDir",
			"change",
			"unlink",
			"unlinkDir"
		]) watcher.on(event, (path) => {
			this.handleWatchEvent(state, mode, event, path);
		});
		try {
			await readiness.promise;
		} catch (error) {
			await this.closeWatcher(handle);
			throw error;
		} finally {
			signal.removeEventListener("abort", onAbort);
		}
		return handle;
	}
	handleWatchEvent(state, mode, event, path) {
		const target = resolve(path);
		if (this.closing || !isRelevantWatchEvent({
			...state.root,
			path: mode.anchor
		}, event, target)) return;
		this.queueInvalidation();
		if (target === mode.anchor && event === "unlinkDir") {
			state.unhealthy = true;
			this.scheduleRewatch(state);
		}
	}
	handleWatcherError(state, error) {
		if (this.closing) return;
		this.ctx.logger.warn(`skill-filesystem: watcher for ${state.root.path} failed: ${errorMessage(error)}`);
		state.unhealthy = true;
		this.queueInvalidation();
		this.scheduleRewatch(state);
	}
	scheduleRewatch(state) {
		const currentOpening = state.opening ?? Promise.resolve();
		(async () => {
			await settleWatcherOpening(currentOpening);
			try {
				await this.ensureWatcher(state);
			} catch {
				return;
			}
			this.queueInvalidation();
		})();
	}
	queueInvalidation() {
		if (this.closing || this.invalidationQueued) return;
		this.invalidationQueued = true;
		queueMicrotask(() => {
			this.invalidationQueued = false;
			/* v8 ignore next -- Effect teardown can win this queued microtask before provider disposal emits. */
			if (this.closing) return;
			this.invalidate();
		});
	}
	async closeWatcher(watcher) {
		try {
			await watcher.close();
		} catch (error) {
			this.ctx.logger.warn(`skill-filesystem: failed to close watcher: ${errorMessage(error)}`);
		}
	}
};
async function settleWatcherOpening(opening) {
	if (opening === void 0) return;
	try {
		await opening;
	} catch (_watchStartupFailed) {}
}
function resolveWatchConfig(config) {
	const stabilityThresholdMs = config.watchStabilityThresholdMs ?? DEFAULT_WATCH_STABILITY_THRESHOLD_MS;
	const pollIntervalMs = config.watchPollIntervalMs ?? DEFAULT_WATCH_POLL_INTERVAL_MS;
	const maxProjects = config.watchMaxProjects ?? DEFAULT_WATCH_MAX_PROJECTS;
	assertPositiveInteger("watchStabilityThresholdMs", stabilityThresholdMs);
	assertPositiveInteger("watchPollIntervalMs", pollIntervalMs);
	assertPositiveInteger("watchMaxProjects", maxProjects);
	return {
		enabled: config.watch ?? true,
		usePolling: config.watchUsePolling ?? false,
		stabilityThresholdMs,
		pollIntervalMs,
		maxProjects,
		followSymlinks: config.watchFollowSymlinks ?? true
	};
}
async function resolveRootWatchMode(root, followSymlinks) {
	let candidate = root;
	while (true) {
		try {
			if ((await stat(candidate)).isDirectory()) {
				const anchor = candidate === root && !followSymlinks && (await lstat(candidate)).isSymbolicLink() ? resolve(candidate) : await canonicalizeWatchPath(candidate);
				if (candidate === root) return {
					kind: "root",
					anchor
				};
				const firstSegment = relative(candidate, root).split(sep)[0];
				/* v8 ignore next -- candidate is a strict ancestor of root. */
				if (firstSegment === void 0 || firstSegment.length === 0) return {
					kind: "root",
					anchor
				};
				return {
					kind: "ancestor",
					anchor,
					nextPath: join(anchor, firstSegment)
				};
			}
		} catch (error) {
			/* v8 ignore next -- Non-absence stat failures are platform/permission-specific and propagate as incomplete discovery. */
			if (!isAbsentPathError(error)) throw error;
		}
		const parent = dirname(candidate);
		/* v8 ignore next -- Traversal reaches the existing filesystem root before this fallback. */
		if (parent === candidate) return {
			kind: "ancestor",
			anchor: candidate,
			nextPath: root
		};
		candidate = parent;
	}
}
function sameWatchMode(left, right) {
	return left.kind === right.kind && left.anchor === right.anchor && (left.kind === "root" || right.kind === "ancestor" && left.nextPath === right.nextPath);
}
function isRelevantWatchEvent(root, event, path) {
	const segments = containedSegments(root.path, path);
	if (segments === void 0) return false;
	if (segments.length === 0) return event === "addDir" || event === "unlinkDir";
	if (root.skipSystem === true && segments[0] === ".system") return false;
	if (segments.length === 1) {
		if (event === "addDir" || event === "unlinkDir") return true;
		return segments[0]?.endsWith(".md") === true;
	}
	return segments.length === 2 && segments[1] === "SKILL.md" && event !== "addDir" && event !== "unlinkDir";
}
function isPotentialSkillPath(root, path) {
	const segments = containedSegments(root.path, path);
	if (segments === void 0 || segments.length === 0 || segments.length > 2) return false;
	if (root.skipSystem === true && segments[0] === ".system") return false;
	return segments.length === 1 ? segments[0]?.endsWith(".md") === true : segments[1] === "SKILL.md";
}
function containedSegments(root, path) {
	const child = relative(root, path);
	if (child.length === 0) return [];
	if (child === ".." || child.startsWith(`..${sep}`) || isAbsolute(child)) return void 0;
	return child.split(sep);
}
/** The local file tool behind an observation; a call bound to a non-local execution host observed that execution host's files. */
function mutationToolName(actor) {
	if (actor === void 0 || !("name" in actor)) return void 0;
	if ("host" in actor && actor.host !== void 0) return void 0;
	const value = actor.name;
	return value === "edit" || value === "write" ? value : void 0;
}
function assertPositiveInteger(field, value) {
	if (!Number.isInteger(value) || value < 1) throw new TypeError(`skill-filesystem: ${field} must be a positive integer`);
}
function isAbsentPathError(error) {
	return hasErrorCode(error, "ENOENT") || hasErrorCode(error, "ENOTDIR");
}
function isAbsentSkillPathError(error) {
	return isAbsentPathError(error) || hasErrorCode(error, "FS_NOT_FOUND") || hasErrorCode(error, "FS_NOT_DIRECTORY");
}
function hasErrorCode(error, code) {
	return typeof error === "object" && error !== null && "code" in error && error.code === code;
}
function createLocalDiscoveryFiles() {
	return fileOperations(async (request, signal) => {
		try {
			return await fileOperation(request, {
				fs: nodeFs,
				path: nodePath,
				platform: process.platform,
				cwd: process.cwd(),
				...signal === void 0 ? {} : { signal }
			});
		} catch (error) {
			throw fileOperationError(error);
		}
	}, {
		keyOf: (real) => real,
		pathOf: (target) => target.targetKey,
		cwd: void 0,
		basisMaxBytes: 0
	});
}
function unavailableExecHostMessage(host) {
	return `execution host "${host}" is unavailable: no execution host registry is loaded`;
}
function logSkippedRoot(ctx, path, host, message) {
	const where = host === void 0 ? "" : ` in execution host "${host}"`;
	ctx.logger.warn(`skill root "${path}"${where} skipped: ${message}. Other roots remain available; check this directory's permissions and symlinks. Discovery retries on the next lookup.`);
}
/**
* Unavailable operations of an execution host no `execHosts` service serves; every read fails, so the roots there are
* skipped and reported.
*/
function unavailableFiles(host) {
	const fail = () => {
		throw new SkillError(unavailableExecHostMessage(host), "SKILL_READ_FAILED");
	};
	return {
		resolve: fail,
		stat: fail,
		listDir: fail,
		readText: fail,
		processPath: fail
	};
}
function collectDiscoveredCandidates(roots, host, ctx, provider) {
	let complete = true;
	const candidates = [];
	const place = host === void 0 ? {} : { host };
	for (const root of roots) {
		if (root.error !== void 0) {
			complete = false;
			logSkippedRoot(ctx, root.path, host, root.error);
			continue;
		}
		const rank = SOURCE_RANKS[root.source];
		for (const entry of root.entries) {
			if (entry.kind === "warning") {
				ctx.logger.warn(`skill file ${entry.locatorPath} ignored: ${entry.message}`);
				continue;
			}
			const parsed = parseSkillContent({
				path: entry.resolvedPath,
				content: entry.content
			}, entry.locatorPath, ctx);
			if (parsed === void 0) continue;
			candidates.push(buildSkillCandidate(parsed, {
				path: entry.locatorPath,
				directory: entry.directory,
				...place
			}, {
				source: root.source,
				rank
			}, provider));
		}
	}
	return {
		candidates,
		complete
	};
}
function buildSkillCandidate(parsed, locator, root, provider) {
	return {
		name: parsed.name,
		description: parsed.description,
		...parsed.whenToUse !== void 0 ? { whenToUse: parsed.whenToUse } : {},
		invocation: parsed.invocation,
		provider,
		source: root.source,
		rank: root.rank,
		locator,
		resourceBase: directoryBase(locator),
		path: parsed.path,
		...parsed.metadata !== void 0 ? { metadata: parsed.metadata } : {}
	};
}
/** The skill's directory as its resource base, naming the execution host that holds it. */
function directoryBase(locator) {
	if (locator.host === void 0) return {
		kind: "directory",
		path: locator.directory
	};
	return {
		kind: "directory",
		path: locator.directory,
		host: locator.host
	};
}
/**
* The user roots in an execution host's home: `.dsh/skills`, without its `.system` child, and `.agents/skills`.
* @param capabilities - the daemon's home directory and platform.
* @returns the two root specs, joined in the daemon platform's path flavor.
*/
function execHostHomeRoots(capabilities) {
	const path = capabilities.platform === "win32" ? win32 : posix;
	return [{
		source: "user-dsh",
		path: path.join(capabilities.home, DSH_HOME_DIR_NAME, "skills"),
		skipSystem: true
	}, {
		source: "user-agents",
		path: path.join(capabilities.home, AGENTS_HOME_DIR_NAME, "skills")
	}];
}
async function parseSkillFile(path, ctx, files, signal) {
	const raw = await readSkillText(ctx, path, files, signal);
	signal?.throwIfAborted();
	if (raw === void 0) return;
	return parseSkillContent(raw, path, ctx);
}
function parseSkillContent(raw, path, ctx) {
	let parsed;
	try {
		parsed = parseFrontmatter(raw.content);
	} catch (error) {
		ctx.logger.warn(`skill file ${path} ignored: invalid YAML frontmatter: ${errorMessage(error)}`);
		return;
	}
	if (!parsed) {
		ctx.logger.warn(`skill file ${path} ignored: missing YAML frontmatter`);
		return;
	}
	const name = stringField(parsed.data, "name");
	const description = stringField(parsed.data, "description");
	if (name === void 0 || description === void 0) {
		ctx.logger.warn(`skill file ${path} ignored: frontmatter requires name and description`);
		return;
	}
	if (!isSkillName(name)) {
		ctx.logger.warn(`skill file ${path} ignored: invalid skill name "${name}"`);
		return;
	}
	let invocation;
	try {
		invocation = parseInvocationPolicy(parsed.data);
	} catch (error) {
		ctx.logger.warn(`skill file ${path} ignored: invalid invocation frontmatter: ${errorMessage(error)}`);
		return;
	}
	return {
		name,
		description,
		...optionalString(parsed.data, "whenToUse"),
		invocation,
		...optionalMetadata(parsed.data),
		path: raw.path,
		content: parsed.body.trim()
	};
}
function optionalFileSystem(ctx) {
	return ctx.get("fs");
}
async function readSkillText(ctx, path, files, signal) {
	signal?.throwIfAborted();
	if (files !== void 0) return await readSkillTextFromFileSystem(ctx, files, path, signal);
	try {
		const resolvedPath = await realpath(path);
		return {
			path: resolvedPath,
			content: await readFile(resolvedPath, {
				encoding: "utf8",
				signal
			})
		};
	} catch (error) {
		signal?.throwIfAborted();
		if (isAbsentSkillPathError(error)) return void 0;
		throw new SkillError(`failed to read skill file ${path}: ${errorMessage(error)}`, "SKILL_READ_FAILED", { cause: error });
	}
}
async function readSkillTextFromFileSystem(ctx, fs, path, signal) {
	signal?.throwIfAborted();
	let target;
	try {
		target = await fs.resolve(path, signal === void 0 ? void 0 : { signal });
	} catch (error) {
		if (isAbsentSkillPathError(error)) return void 0;
		throw error;
	}
	signal?.throwIfAborted();
	let info;
	try {
		info = await fs.stat(target, signal);
	} catch (error) {
		signal?.throwIfAborted();
		if (isAbsentSkillPathError(error)) return void 0;
		throw error;
	}
	if (info === void 0 || info.type !== "file") return void 0;
	try {
		return {
			path: fs.processPath(target),
			content: await fs.readText(target, signal)
		};
	} catch (error) {
		signal?.throwIfAborted();
		if (isAbsentSkillPathError(error)) return void 0;
		if (!hasErrorCode(error, "FS_NOT_TEXT")) throw error;
		ctx.logger.warn(`skill file ${path} ignored: ${fsReadErrorMessage(target, error)}`);
		return;
	}
}
function fsReadErrorMessage(target, error) {
	return `failed to read text file at ${target.displayPath}: ${errorMessage(error)}`;
}
function parseFrontmatter(raw) {
	const firstLineEnd = raw.indexOf("\n");
	if (firstLineEnd < 0) return void 0;
	if (raw.slice(0, firstLineEnd).replace(/\r$/, "") !== "---") return void 0;
	const start = firstLineEnd + 1;
	const closing = findClosingFrontmatter(raw, start);
	if (closing === void 0) return void 0;
	const parsed = parse(raw.slice(start, closing.start));
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return void 0;
	return {
		data: parsed,
		body: raw.slice(closing.bodyStart)
	};
}
function findClosingFrontmatter(raw, start) {
	let lineStart = start;
	while (lineStart <= raw.length) {
		const nextNewline = raw.indexOf("\n", lineStart);
		const lineEnd = nextNewline < 0 ? raw.length : nextNewline;
		if (raw.slice(lineStart, lineEnd).replace(/\r$/, "") === "---") return {
			start: lineStart,
			bodyStart: nextNewline < 0 ? raw.length : nextNewline + 1
		};
		if (nextNewline < 0) return void 0;
		lineStart = nextNewline + 1;
	}
}
function stringField(data, key) {
	const value = data[key];
	return typeof value === "string" && value.length > 0 ? value : void 0;
}
function optionalString(data, key) {
	const value = data[key];
	return typeof value === "string" && value.length > 0 ? { [key]: value } : {};
}
function parseInvocationPolicy(data) {
	rejectLegacyInvocationKey(data, "disableModelInvocation", "disable-model-invocation");
	rejectLegacyInvocationKey(data, "modelInvocable", "disable-model-invocation");
	rejectLegacyInvocationKey(data, "userInvocable", "user-invocable");
	const disableModelInvocation = frontmatterBoolean(data, "disable-model-invocation");
	const userInvocable = frontmatterBoolean(data, "user-invocable");
	return {
		modelInvocable: disableModelInvocation !== true,
		userInvocable: userInvocable !== false
	};
}
function rejectLegacyInvocationKey(data, legacy, canonical) {
	if (Object.hasOwn(data, legacy)) throw new Error(`frontmatter field "${legacy}" is unsupported; use "${canonical}"`);
}
function frontmatterBoolean(data, key) {
	if (!Object.hasOwn(data, key)) return void 0;
	const value = data[key];
	if (typeof value === "boolean") return value;
	if (value === 1 || value === "1") return true;
	if (value === 0 || value === "0") return false;
	if (typeof value === "string") switch (value.toLowerCase()) {
		case "true":
		case "yes":
		case "on": return true;
		case "false":
		case "no":
		case "off": return false;
	}
	throw new TypeError(`frontmatter field "${key}" must be a boolean`);
}
function optionalMetadata(data) {
	const value = data.metadata;
	if (typeof value === "object" && value !== null && !Array.isArray(value)) return { metadata: value };
	return {};
}
//#endregion
export { Config, FileSystemSkillProvider, apply, inject, name };
