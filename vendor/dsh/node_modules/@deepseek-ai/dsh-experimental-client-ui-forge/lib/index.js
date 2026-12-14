import { Service } from "@deepseek-ai/cordis";
import z from "@deepseek-ai/schemastery";
import { changeRequestKey } from "@deepseek-ai/dsh-experimental-forge";
import { appendPluginRecord, pluginRecordOf } from "@deepseek-ai/dsh-session-store";
import { MAX_TIMER_DELAY_MS, deadline, timeoutOf } from "@deepseek-ai/dsh-timeout";
import { Remote, RemoteError, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import { assertNever } from "@deepseek-ai/dsh-util-values";
import { createHash } from "node:crypto";
import { parsePatch } from "diff";
import { FsError } from "@deepseek-ai/dsh-fs";
import picomatch from "picomatch";
import { isDeepStrictEqual } from "node:util";
import { isAbsolute, relative, sep } from "node:path";
import { CREATED_RECORD, createdWorktreeSchema, generatedWorktreeName } from "@deepseek-ai/dsh-experimental-worktree";
import { z as z$1 } from "zod";
import { Buffer as Buffer$1 } from "node:buffer";
import { defineDomain } from "@deepseek-ai/dsh-storage-domain";
//#region lib/types/branch-name.js
/** Branch-name rules and branch labels shared by the Host and the Client; free of Node imports. */
/** Prefix of the full names of local branches. */
const LOCAL_REF_PREFIX = "refs/heads/";
/** Prefix of the full names of remote-tracking branches. */
const REMOTE_REF_PREFIX = "refs/remotes/";
/** Characters Git refuses anywhere in a ref name: ASCII controls, `~ ^ : ? * [`, and the backslash. */
const FORBIDDEN = /[\u0000-\u001f\u007f~^:?*[\\]/;
/**
* Find the first rule a new branch name breaks. `git check-ref-format` stays the final check on the Host.
* @param name - candidate branch name.
* @returns the broken rule, or null when the name passes every rule.
*/
function branchNameProblem(name) {
	if (name.length === 0) return "empty";
	if (/\s/.test(name)) return "space";
	if (FORBIDDEN.test(name)) return "character";
	if (name.startsWith("-")) return "leading-dash";
	if (name.startsWith("/")) return "leading-slash";
	if (name.endsWith("/")) return "trailing-slash";
	if (name.includes("//")) return "double-slash";
	if (name.includes("..")) return "double-dot";
	if (name.endsWith(".")) return "trailing-dot";
	if (name === "@") return "at";
	if (name.includes("@{")) return "at-brace";
	const segments = name.split("/");
	if (segments.some((segment) => segment.startsWith("."))) return "dot-segment";
	if (segments.some((segment) => segment.endsWith(".lock"))) return "lock-segment";
	return null;
}
/**
* The name a branch shows: a full local or remote-tracking branch name without its `refs/heads/` or
* `refs/remotes/` prefix; any other revision, such as a short name an earlier panel recorded, as it is.
* @param ref - branch or revision.
* @returns the shown name.
*/
function branchLabel(ref) {
	for (const prefix of [LOCAL_REF_PREFIX, REMOTE_REF_PREFIX]) if (ref.startsWith(prefix) && ref.length > prefix.length) return ref.slice(prefix.length);
	return ref;
}
/**
* Whether a revision is the full name of a remote-tracking branch, which a worktree creation fetches first.
* @param ref - branch or revision, or null for HEAD.
* @returns whether `ref` lies under `refs/remotes/`.
*/
function isRemoteRef(ref) {
	return ref !== null && ref.startsWith("refs/remotes/") && ref.length > 13;
}
//#endregion
//#region lib/types/parse.js
/** Parsers for the porcelain output of the read-only Git commands the panel runs. */
/**
* Read the first line that `git rev-parse` prints for a directory query such as `--show-toplevel`.
* @param output - stdout of the command.
* @returns the directory.
* @throws when the output is empty.
*/
function parseTopLevel(output) {
	const [root = ""] = output.split(/\r?\n/);
	if (root.length === 0) throw new Error("git rev-parse printed no directory");
	return root;
}
/**
* Read the first line of a one-name output such as `git symbolic-ref --quiet HEAD`.
* @param output - stdout of the command.
* @returns the name, or null when the command printed none.
*/
function parseName(output) {
	const [name = ""] = output.split(/\r?\n/);
	return name.length === 0 ? null : name;
}
/** Ref prefixes of the branches the `branch` scope can compare with: local branches, then remote-tracking branches. */
const BASE_REF_PREFIXES = ["refs/heads/", "refs/remotes/"];
/**
* Select the branches the `branch` scope can compare with from `git for-each-ref`
* output, keeping its order and leaving out symbolic refs and the hidden branches.
* @param output - stdout of `git for-each-ref --format=%(refname)%00%(symref)` over {@link BASE_REF_PREFIXES}.
* @param hidden - full refs the listing leaves out: the branch the scope shows, and the branch the automatic base stands for.
* @param query - text the names must contain, ignoring case; empty or blank for every branch.
* @param limit - most branches in each group.
* @returns remote-tracking and local branches, at most `limit` of each.
*/
function parseBaseBranches(output, hidden, query, limit) {
	const [heads, remotes] = BASE_REF_PREFIXES;
	const needle = query.trim().toLowerCase();
	const remote = [];
	const local = [];
	for (const line of output.split(/\r?\n/)) {
		const [ref = "", symref = ""] = line.split("\0");
		if (symref.length > 0) continue;
		const group = ref.startsWith(heads) ? local : ref.startsWith(remotes) ? remote : void 0;
		if (group === void 0 || group.length >= limit) continue;
		const name = ref.slice(group === local ? heads.length : remotes.length);
		if (name.length === 0 || hidden.includes(ref) || !name.toLowerCase().includes(needle)) continue;
		group.push({
			ref,
			name
		});
	}
	return {
		remote,
		local
	};
}
/**
* Read which worktree has each branch checked out from `git worktree list --porcelain` output: one block of lines for
* each worktree, ended by an empty line. The NUL-separated form of the listing needs Git 2.36, so the lines are read
* instead; a directory whose name holds a line break is cut at the break, and Git before 2.31 does not mark a worktree
* whose directory is gone, so a caller confirms the directory before it reads there.
* @param output - stdout of the listing.
* @returns the directory of each worktree by the full ref of its branch, without detached, bare, and prunable entries.
*/
function parseWorktrees(output) {
	const found = /* @__PURE__ */ new Map();
	for (const entry of output.split("\n\n")) {
		const fields = entry.split("\n");
		const value = (name) => fields.find((field) => field.startsWith(`${name} `))?.slice(name.length + 1);
		const path = value("worktree");
		const branch = value("branch");
		if (path === void 0 || branch === void 0 || fields.some((field) => field === "prunable" || field.startsWith("prunable "))) continue;
		found.set(branch, path);
	}
	return found;
}
/**
* Select the branches a new worktree can start from out of `git for-each-ref` output, keeping its order within
* each group: the checked-out branch, each remote's default branch, the other local branches, and the other
* remote-tracking branches of each remote. A remote's default branch is the branch its `refs/remotes/<remote>/HEAD`
* names; remote-tracking branches of unconfigured remotes and other symbolic refs are left out.
* @param output - stdout of `git for-each-ref --format=%(refname)%00%(symref)` over {@link BASE_REF_PREFIXES}.
* @param current - checked-out branch, or null when HEAD is detached.
* @param remotes - configured remotes in the order their groups take.
* @param query - text the names must contain, ignoring case; empty or blank for every branch.
* @param limit - most branches in the local group and in each remote's group.
* @param repositoryOf - the repository a remote's group names.
* @returns the branches, with remotes that have no listed branch left out.
*/
function parseWorktreeBases(output, current, remotes, query, limit, repositoryOf) {
	const [heads, tracking] = BASE_REF_PREFIXES;
	const needle = query.trim().toLowerCase();
	const matches = (name) => name.toLowerCase().includes(needle);
	const listed = [];
	const remoteHeads = /* @__PURE__ */ new Map();
	for (const line of output.split(/\r?\n/)) {
		const [ref = "", symref = ""] = line.split("\0");
		if (ref.length === 0) continue;
		if (symref.length === 0) {
			listed.push(ref);
			continue;
		}
		const owner = ref.startsWith(tracking) ? upstreamBranch(ref.slice(tracking.length), remotes) : void 0;
		if (owner?.branch === "HEAD") remoteHeads.set(owner.remote.name, symref);
	}
	const present = new Set(listed);
	const defaultRefs = /* @__PURE__ */ new Set();
	const defaults = [];
	for (const remote of remotes) {
		const target = remoteHeads.get(remote.name);
		if (target === void 0 || !present.has(target) || !target.startsWith(`${tracking}${remote.name}/`)) continue;
		defaultRefs.add(target);
		const name = target.slice(tracking.length);
		if (matches(name)) defaults.push({
			ref: target,
			name,
			remote: remote.name
		});
	}
	const local = [];
	const groups = remotes.map((remote) => ({
		remote,
		branches: []
	}));
	for (const ref of listed) {
		if (ref.startsWith(heads)) {
			const name = ref.slice(heads.length);
			if (name !== current && local.length < limit && matches(name)) local.push({
				ref,
				name
			});
			continue;
		}
		if (!ref.startsWith(tracking) || defaultRefs.has(ref)) continue;
		const name = ref.slice(tracking.length);
		const owner = upstreamBranch(name, remotes)?.remote;
		const group = groups.find((candidate) => candidate.remote === owner);
		if (group !== void 0 && group.branches.length < limit && matches(name)) group.branches.push({
			ref,
			name
		});
	}
	const currentRef = `${heads}${current ?? ""}`;
	return {
		current: current !== null && present.has(currentRef) && matches(current) ? {
			ref: currentRef,
			name: current
		} : null,
		defaults,
		local,
		remotes: groups.filter((group) => group.branches.length > 0).map(({ remote, branches }) => ({
			name: remote.name,
			repository: repositoryOf(remote),
			branches
		}))
	};
}
/**
* Group the lines of `git remote -v` by remote.
* @param output - stdout of the command.
* @returns remotes in first-listed order.
*/
function parseRemotes(output) {
	const remotes = /* @__PURE__ */ new Map();
	for (const line of output.split(/\r?\n/)) {
		const [, name = "", url = "", direction = ""] = /^(\S+)\t(.+) \((fetch|push)\)$/.exec(line) ?? [];
		if (name.length === 0) continue;
		let urls = remotes.get(name);
		if (urls === void 0) {
			urls = [];
			remotes.set(name, urls);
		}
		if (urls.includes(url)) continue;
		if (direction === "fetch") urls.unshift(url);
		else urls.push(url);
	}
	return [...remotes].map(([name, urls]) => ({
		name,
		urls
	}));
}
/**
* Split an upstream branch such as `origin/feature/x` into its remote and the
* branch on that remote. The remote is the longest remote name followed by `/`
* at the start of the upstream branch.
* @param upstream - upstream branch such as `origin/main`, or null.
* @param remotes - remotes in listed order.
* @returns the remote and branch, or undefined without an upstream or a remote it starts with.
*/
function upstreamBranch(upstream, remotes) {
	if (upstream === null) return void 0;
	const remote = remotes.filter((candidate) => upstream.startsWith(`${candidate.name}/`)).reduce((longest, candidate) => longest === void 0 || candidate.name.length > longest.name.length ? candidate : longest, void 0);
	return remote === void 0 ? void 0 : {
		remote,
		branch: upstream.slice(remote.name.length + 1)
	};
}
/**
* Name the repository a remote's group shows: `owner/name` of the first URL a provider recognizes, else the first URL
* without the user name and password a URL can carry as a token, since the name reaches the browser.
* @param remote - remote with its URLs, fetch URL first.
* @param recognize - the repository a provider recognizes from a URL, or undefined.
* @returns the name, or null for a remote without a URL.
*/
function remoteRepository(remote, recognize) {
	for (const url of remote.urls) {
		const repository = recognize(url);
		if (repository !== void 0) return `${repository.owner}/${repository.name}`;
	}
	return remote.urls[0]?.replace(/^([A-Za-z][A-Za-z0-9+.-]*:\/\/)[^/?#]*@/, "$1") ?? null;
}
/**
* Order remotes for code host recognition: the upstream's remote first, then
* `origin`, then the rest in listed order.
* @param upstream - upstream branch such as `origin/main`, or null.
* @param remotes - remotes in listed order.
* @returns the same remotes in recognition order.
*/
function remoteOrder(upstream, remotes) {
	const tracked = upstreamBranch(upstream, remotes)?.remote;
	const rank = (remote) => remote === tracked ? 0 : remote.name === "origin" ? 1 : 2;
	return [...remotes].sort((left, right) => rank(left) - rank(right));
}
//#endregion
//#region lib/types/git.js
/** Git queries in a Session's current directory, using its permissions and execution world. */
var __addDisposableResource$3 = function(env, value, async) {
	if (value !== null && value !== void 0) {
		if (typeof value !== "object" && typeof value !== "function") throw new TypeError("Object expected.");
		var dispose, inner;
		if (async) {
			if (!Symbol.asyncDispose) throw new TypeError("Symbol.asyncDispose is not defined.");
			dispose = value[Symbol.asyncDispose];
		}
		if (dispose === void 0) {
			if (!Symbol.dispose) throw new TypeError("Symbol.dispose is not defined.");
			dispose = value[Symbol.dispose];
			if (async) inner = dispose;
		}
		if (typeof dispose !== "function") throw new TypeError("Object not disposable.");
		if (inner) dispose = function() {
			try {
				inner.call(this);
			} catch (e) {
				return Promise.reject(e);
			}
		};
		env.stack.push({
			value,
			dispose,
			async
		});
	} else if (async) env.stack.push({ async: true });
	return value;
};
var __disposeResources$3 = (function(SuppressedError) {
	return function(env) {
		function fail(e) {
			env.error = env.hasError ? new SuppressedError(e, env.error, "An error was suppressed during disposal.") : e;
			env.hasError = true;
		}
		var r, s = 0;
		function next() {
			while (r = env.stack.pop()) try {
				if (!r.async && s === 1) return s = 0, env.stack.push(r), Promise.resolve().then(next);
				if (r.dispose) {
					var result = r.dispose.call(r.value);
					if (r.async) return s |= 2, Promise.resolve(result).then(next, function(e) {
						fail(e);
						return next();
					});
				} else s |= 1;
			} catch (e) {
				fail(e);
			}
			if (s === 1) return env.hasError ? Promise.reject(env.error) : Promise.resolve();
			if (env.hasError) throw env.error;
		}
		return next();
	};
})(typeof SuppressedError === "function" ? SuppressedError : function(error, suppressed, message) {
	var e = new Error(message);
	return e.name = "SuppressedError", e.error = error, e.suppressed = suppressed, e;
});
/** Thrown when a Git command prints more than `maxOutputBytes` on standard output. */
var GitOutputTooLarge = class extends Error {
	name = "GitOutputTooLarge";
};
/** Thrown when a Git command ends with an exit code its caller does not allow, or by a signal. */
var GitFailed = class extends Error {
	diagnostic;
	name = "GitFailed";
	/**
	* @param command - the caller's name of the command.
	* @param outcome - the exit code, or the signal that ended the process.
	* @param diagnostic - first non-blank line Git printed on standard error, or `no diagnostic`.
	*/
	constructor(command, outcome, diagnostic) {
		super(`git ${command} failed (${String(outcome)}): ${diagnostic}`);
		this.diagnostic = diagnostic;
	}
};
/**
* Clear inherited repository, configuration, and replacement-ref selectors;
* disable prompts, optional index writes, and lazy fetches of missing objects.
* Git older than 2.45 ignores `GIT_NO_LAZY_FETCH`.
*/
const GIT_ENV = {
	...Object.fromEntries([
		"GIT_DIR",
		"GIT_WORK_TREE",
		"GIT_COMMON_DIR",
		"GIT_INDEX_FILE",
		"GIT_OBJECT_DIRECTORY",
		"GIT_ALTERNATE_OBJECT_DIRECTORIES",
		"GIT_CONFIG",
		"GIT_CONFIG_PARAMETERS",
		"GIT_CONFIG_COUNT",
		"GIT_CEILING_DIRECTORIES",
		"GIT_PREFIX",
		"GIT_SHALLOW_FILE",
		"GIT_GRAFT_FILE",
		"GIT_REPLACE_REF_BASE",
		"GIT_ATTR_SOURCE"
	].map((key) => [key, void 0])),
	GIT_TERMINAL_PROMPT: "0",
	GIT_OPTIONAL_LOCKS: "0",
	GIT_NO_LAZY_FETCH: "1",
	LC_ALL: "C"
};
/** Arguments before every subcommand: no index refresh writes, hooks, or filesystem monitor. */
const GIT_PREFIX = [
	"--no-optional-locks",
	"-c",
	"core.hooksPath=/dev/null",
	"-c",
	"core.fsmonitor=false"
];
const NOT_A_CHECKOUT = /not a git repository|must be run in a work tree/i;
/**
* Inspect the checkout containing `directory`. Every command runs through the
* mounted subprocess provider under the Session's sandbox policy and reads
* refs and configuration only, never the working tree.
* The top-level and shared Git directories Git prints are resolved
* through `ctx.fs` into canonical process paths, the form the
* working-directory service records.
* @param ctx - context that provides `fs`, `subprocess`, `sandbox`, and `sandboxPolicy`.
* @param config - executable and process limits.
* @param session - Session whose sandbox policy and execution world apply.
* @param directory - absolute directory to inspect.
* @param signal - cancellation of every command.
* @returns the checkout facts, shared Git directory, upstream, and remotes, or undefined when `directory` is not inside a checkout.
* @throws when Git cannot run, fails, times out, or prints more than `maxOutputBytes`.
*/
async function inspectCheckout(ctx, config, session, directory, signal) {
	const top = await gitIn(ctx, config, session, directory, signal)("rev-parse", ["rev-parse", "--show-toplevel"], [0, 128]);
	if (top.exitCode !== 0) {
		if (NOT_A_CHECKOUT.test(top.stderr)) return void 0;
		throw new Error(`git rev-parse failed: ${firstLine(top.stderr)}`);
	}
	const [root, commonDir, gitDir, branch, commit, upstream, remotes] = await together(signal, (signal) => {
		const git = gitIn(ctx, config, session, directory, signal);
		const canonical = async (path) => ctx.fs.processPath(await ctx.fs.resolve(path, {
			cwd: directory,
			signal
		}));
		return [
			canonical(parseTopLevel(top.stdout)),
			git("common-dir", [
				"rev-parse",
				"--path-format=absolute",
				"--git-common-dir"
			]).then((output) => canonical(parseTopLevel(output.stdout))),
			git("git-dir", [
				"rev-parse",
				"--path-format=absolute",
				"--git-dir"
			]).then((output) => canonical(parseTopLevel(output.stdout))),
			currentBranch(git),
			headCommit(git),
			git("upstream", [
				"rev-parse",
				"--abbrev-ref",
				"--symbolic-full-name",
				"@{upstream}"
			], [0, 128]),
			git("remote", ["remote", "-v"])
		];
	});
	return {
		checkout: {
			root,
			branch,
			linked: gitDir !== commonDir,
			commit
		},
		commonDir,
		upstream: upstream.exitCode === 0 ? parseName(upstream.stdout) : null,
		remotes: parseRemotes(remotes.stdout)
	};
}
/** A failed read cancels its siblings and returns only after every read has finished cleanup. */
async function together(signal, start) {
	const stop = new AbortController();
	const tasks = start(AbortSignal.any([signal, stop.signal]));
	try {
		return await Promise.all(tasks);
	} catch (error) {
		stop.abort(error);
		await Promise.allSettled(tasks);
		throw error;
	}
}
/**
* Report whether a local branch exists, using the Session's permissions as in {@link inspectCheckout}.
* @param ctx - context that provides `subprocess`, `sandbox`, and `sandboxPolicy`.
* @param config - executable and process limits.
* @param session - Session whose sandbox policy and execution world apply.
* @param repositoryRoot - absolute root of a checkout of the repository.
* @param branch - local branch name.
* @param signal - cancellation of the command.
* @returns whether `refs/heads/<branch>` exists.
* @throws when Git cannot run, fails, times out, or prints more than `maxOutputBytes`.
*/
async function hasBranch(ctx, config, session, repositoryRoot, branch, signal) {
	return (await gitIn(ctx, config, session, repositoryRoot, signal, repositoryRoot)("show-ref", [
		"show-ref",
		"--verify",
		"--quiet",
		`refs/heads/${branch}`
	], [0, 1])).exitCode === 0;
}
/**
* Bind the Git runner to one Session and directory: every command
* runs under the Session's sandbox policy with the
* scrubbed environment, the fixed command prefix, and `config`'s limits.
* @param ctx - context that provides `subprocess`, `sandbox`, and `sandboxPolicy`.
* @param config - executable and process limits.
* @param session - Session whose sandbox policy and execution world apply.
* @param directory - working directory of every command.
* @param signal - cancellation of every command.
* @param root - checkout that bounds the commands in place of the Session's workspace root: the source
* repository of the Session's worktree, which is read while the worktree directory may be gone.
* @returns the runner.
*/
function gitIn(ctx, config, session, directory, signal, root) {
	const resolved = ctx.sandboxPolicy.resolve({ session });
	const policy = root === void 0 ? resolved : {
		...resolved,
		workspaceRoot: root
	};
	return (name, args, allowedExitCodes = [0], configOverrides = {}) => runGit(ctx, config, policy, directory, name, args, signal, allowedExitCodes, configOverrides);
}
/**
* Bind a Git runner that no Session's sandbox policy confines, for a write a person asked for in the interface: the
* press is that person's authorization, as archiving is for the worktree service's removal of a checkout. Commands
* keep the mounted subprocess provider, the scrubbed environment, the fixed command prefix, and `config`'s limits.
* @param ctx - context that provides `subprocess`.
* @param config - executable and process limits.
* @param directory - working directory of every command.
* @param signal - cancellation of every command.
* @returns the runner.
*/
function gitUnconfined(ctx, config, directory, signal) {
	const policy = {
		mode: "danger-full-access",
		workspaceRoot: directory
	};
	return (name, args, allowedExitCodes = [0], configOverrides = {}) => runGit(ctx, config, policy, directory, name, args, signal, allowedExitCodes, configOverrides);
}
/**
* Read the checked-out local branch, including an unborn one; null when HEAD is detached or names a ref outside
* `refs/heads/`. The full ref is read because the short form turns `main` into `heads/main` while a tag shares the name.
*/
async function currentBranch(git) {
	const head = await git("symbolic-ref", [
		"symbolic-ref",
		"--quiet",
		"HEAD"
	], [0, 1]);
	const ref = head.exitCode === 0 ? parseName(head.stdout) : null;
	return ref !== null && ref.startsWith("refs/heads/") ? ref.slice(11) : null;
}
/** Read the abbreviated commit HEAD names; null while the checked-out branch has no commit. */
async function headCommit(git) {
	const head = await git("head", [
		"rev-parse",
		"--short",
		"HEAD"
	], [0, 128]);
	return head.exitCode === 0 ? parseName(head.stdout) : null;
}
async function runGit(ctx, config, policy, cwd, name, args, signal, allowedExitCodes, configOverrides) {
	const env_1 = {
		stack: [],
		error: void 0,
		hasError: false
	};
	try {
		const timeout = __addDisposableResource$3(env_1, deadline(signal, config.gitTimeoutMs, "FORGE_PANEL_GIT_TIMEOUT"), false);
		const command = [
			await ctx.subprocess.resolveExecutable(config.gitCommand, void 0, timeout.signal),
			...GIT_PREFIX,
			...args
		];
		const argv = policy.mode === "danger-full-access" ? command : (await ctx.sandbox.confine(command, {
			...policy,
			mode: policy.mode
		}, timeout.signal)).argv;
		timeout.signal.throwIfAborted();
		const overrides = Object.entries(configOverrides);
		const child = ctx.subprocess.spawn({
			argv,
			cwd,
			env: {
				...GIT_ENV,
				GIT_CONFIG_COUNT: String(overrides.length),
				...Object.fromEntries(overrides.flatMap(([key, value], index) => [[`GIT_CONFIG_KEY_${index}`, key], [`GIT_CONFIG_VALUE_${index}`, value]]))
			},
			signal: timeout.signal,
			graceMs: config.graceMs,
			stdio: {
				stdin: "ignore",
				stdout: { maxBytes: config.maxOutputBytes },
				stderr: { maxBytes: config.maxOutputBytes }
			}
		});
		try {
			const outcome = await child.done;
			timeout.signal.throwIfAborted();
			const captured = child.collected;
			const stdout = captured.stdout.readFrom(0);
			const stderr = captured.stderr.readFrom(0);
			if (outcome.exitCode === null || !allowedExitCodes.includes(outcome.exitCode)) throw new GitFailed(name, outcome.signal ?? outcome.exitCode, firstLine(stderr.text));
			if (stdout.lossy) throw new GitOutputTooLarge(`git ${name} output exceeds maxOutputBytes`);
			return {
				stdout: stdout.text,
				stderr: stderr.text,
				exitCode: outcome.exitCode
			};
		} finally {
			child.terminate();
			await child.waitForExit();
		}
	} catch (e_1) {
		env_1.error = e_1;
		env_1.hasError = true;
	} finally {
		__disposeResources$3(env_1);
	}
}
function firstLine(text) {
	return text.split(/\r?\n/).map((line) => line.trim()).find((line) => line.length > 0) ?? "no diagnostic";
}
//#endregion
//#region lib/types/diff.js
/** Unified patch parsing into the panel's browser-safe diff model, and the diff and size of an untracked file. */
/** Git's name for the missing side of an added or deleted file. */
const NULL_PATH = "/dev/null";
/** Bytes Git inspects for a NUL byte before it calls content binary. */
const BINARY_PROBE_BYTES = 8e3;
/** Blob names of both sides on a Git `index` header line, which identify a binary change that carries no hunks. */
const INDEX_LINE = /^index ([0-9a-f]+\.\.[0-9a-f]+)/m;
/** A header line that carries the file mode of a submodule entry: the `index` line of a change, or a creation or deletion. */
const SUBMODULE_LINE = /^(?:index [0-9a-f]+\.\.[0-9a-f]+ 160000|(?:new|deleted) file mode 160000)$/m;
/**
* Parse a Git-style unified patch, as `git diff` or a code host prints it,
* with `a/` and `b/` path prefixes. Hunk ranges follow jsdiff: a range that
* covers no line starts at the line it comes before.
* @param patch - the patch text.
* @returns one file per patch section in patch order.
*/
function parseDiff(patch) {
	const parsed = parsePatch(patch);
	const headers = patch.split(/^(?=diff --git )/m).filter((section) => section.startsWith("diff --git "));
	return parsed.flatMap((section, index) => {
		const before = pathOf(section.oldFileName, "a/");
		const after = pathOf(section.newFileName, "b/");
		const path = after ?? before;
		if (path === null) return [];
		const status = section.isCreate === true || before === null ? "added" : section.isDelete === true || after === null ? "deleted" : section.isRename === true ? "renamed" : "modified";
		let additions = 0;
		let deletions = 0;
		for (const hunk of section.hunks) for (const line of hunk.lines) if (line.startsWith("+")) additions++;
		else if (line.startsWith("-")) deletions++;
		const binary = section.isBinary === true;
		const previousPath = status === "renamed" ? before : null;
		const hunks = section.hunks.map(({ oldStart, oldLines, newStart, newLines, lines }) => ({
			oldStart,
			oldLines,
			newStart,
			newLines,
			lines
		}));
		const header = headers.length === parsed.length ? String(headers[index]) : "";
		const blobs = binary ? INDEX_LINE.exec(header)?.[1] ?? "" : "";
		const modes = `${section.oldMode ?? ""}..${section.newMode ?? ""}`;
		return [{
			path,
			previousPath,
			status,
			binary,
			oversized: false,
			untracked: false,
			submodule: SUBMODULE_LINE.test(header),
			additions,
			deletions,
			hunks,
			digest: changeDigest(path, previousPath, status, hunks, blobs, modes)
		}];
	});
}
/** Digest of one change: its paths, status, hunks, file modes, and the identity of content that hunks do not show. */
function changeDigest(path, previousPath, status, hunks, content, modes) {
	return createHash("sha256").update(JSON.stringify([
		path,
		previousPath,
		status,
		hunks,
		content,
		modes
	])).digest("hex").slice(0, 32);
}
/**
* Describe an untracked file as added in full.
* @param path - path relative to the repository root.
* @param content - the file's bytes.
* @returns the file with one hunk of added lines, none when it is empty, or none and `binary` when its content is not text.
*/
function untrackedFile(path, content) {
	const text = decodeText(content);
	if (text === void 0) return addedFile(path, [], {
		binary: true,
		oversized: false,
		content: createHash("sha256").update(content).digest("hex")
	});
	if (text.length === 0) return addedFile(path, [], {
		binary: false,
		oversized: false,
		content: ""
	});
	const lines = text.split("\n");
	const ended = lines.at(-1) === "";
	if (ended) lines.pop();
	return addedFile(path, [{
		oldStart: 1,
		oldLines: 0,
		newStart: 1,
		newLines: lines.length,
		lines: [...lines.map((line) => `+${line}`), ...ended ? [] : ["\\ No newline at end of file"]]
	}], {
		binary: false,
		oversized: false,
		content: ""
	});
}
/**
* Describe an untracked file over `maxDiffBytes`, which carries no hunks and whose content is not read.
* @param path - path relative to the repository root.
* @returns the oversized added file.
*/
function oversizedUntrackedFile(path) {
	return addedFile(path, [], {
		binary: false,
		oversized: true,
		content: "oversized"
	});
}
/** An untracked file as added, whose digest also covers `content`, the identity of content its hunks do not show. */
function addedFile(path, hunks, { binary, oversized, content }) {
	return {
		path,
		previousPath: null,
		status: "added",
		binary,
		oversized,
		untracked: true,
		submodule: false,
		additions: hunks[0]?.newLines ?? 0,
		deletions: 0,
		hunks,
		digest: changeDigest(path, null, "added", hunks, content, "")
	};
}
/**
* Decode file content as text the way Git decides it is not binary: no NUL
* byte among the first 8000 bytes, and, here, valid UTF-8 throughout.
* @param content - the bytes.
* @returns the text, or undefined for binary content.
*/
function decodeText(content) {
	if (content.subarray(0, BINARY_PROBE_BYTES).includes(0)) return void 0;
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(content);
	} catch (error) {
		return;
	}
}
/**
* Parse `git diff --numstat -z` output, in which a rename prints its counts,
* an empty path, and then the old and new paths as separate fields.
* @param output - the command's standard output.
* @returns one file per record, named by its new path; a binary file counts no lines.
*/
function parseNumstat(output) {
	const fields = output.split("\0");
	const files = [];
	let skip = 0;
	for (const [index, record] of fields.entries()) {
		if (skip > 0) {
			skip--;
			continue;
		}
		if (record.length === 0) continue;
		const [added = "", deleted = ""] = record.split("	", 2);
		let path = record.slice(added.length + deleted.length + 2);
		if (path.length === 0) {
			const renamed = fields[index + 2];
			if (renamed === void 0) break;
			path = renamed;
			skip = 2;
		}
		const binary = added === "-";
		files.push({
			path,
			additions: binary ? 0 : Number(added),
			deletions: binary ? 0 : Number(deleted),
			binary
		});
	}
	return files;
}
function pathOf(name, prefix) {
	if (name === void 0 || name === NULL_PATH) return null;
	return name.startsWith(prefix) ? name.slice(prefix.length) : name;
}
//#endregion
//#region lib/types/commit-range.js
/**
* Checks of a chosen run of commits against a commit list, shared by the Host, which reads the run's changes, and the
* commit picker, which refuses a run before asking for them.
*/
/**
* Find the first commit of a chosen run in a commit list. Two ends describe the run only when each commit after the
* first has the commit listed before it as its first parent, so the changes from the first commit's first parent to the
* last commit are exactly the run's changes.
* @param commits - listed commits, oldest first.
* @param range - the chosen run.
* @returns the first chosen commit; `missing` when an end is not listed or `to` is listed before `from`; `not-linear`
* when a commit of the run does not have the commit listed before it as its first parent.
*/
function rangeStart(commits, range) {
	const first = commits.findIndex((commit) => commit.sha === range.from);
	const last = commits.findIndex((commit) => commit.sha === range.to);
	const start = commits[first];
	if (start === void 0 || last < first) return "missing";
	for (let index = first + 1; index <= last; index++) if (commits[index]?.parent !== commits[index - 1]?.sha) return "not-linear";
	return start;
}
//#endregion
//#region lib/types/wildmatch.js
/**
* Patterns of `.gitattributes` lines, matched as Git's wildmatch matches them: `*` and `?` stay within one path
* segment, `**` between slashes or at either end crosses segments, `[...]` sets take `!` or `^` for negation, ranges,
* and POSIX classes, `\` makes the next character literal, and every other character, including `(`, `{`, and `+`,
* is literal. Matching is case-sensitive, as in Git unless `core.ignoreCase` is set, and compares characters where Git
* compares UTF-8 bytes, so `?` and ranges differ from Git only for characters outside ASCII.
*/
/** ASCII members of each POSIX class wildmatch accepts, written as regular expression class ranges. */
const CLASSES = {
	alnum: "a-zA-Z0-9",
	alpha: "a-zA-Z",
	blank: " \\t",
	cntrl: "\\x00-\\x1f\\x7f",
	digit: "0-9",
	graph: "\\x21-\\x7e",
	lower: "a-z",
	print: "\\x20-\\x7e",
	punct: "\\x21-\\x2f\\x3a-\\x40\\x5b-\\x60\\x7b-\\x7e",
	space: "\\t-\\r ",
	upper: "A-Z",
	xdigit: "0-9a-fA-F"
};
/** Write one character literally in a regular expression, inside or outside a class. */
function literal(char) {
	return /[\\^$.*+?()[\]{}|/-]/.test(char) ? `\\${char}` : char;
}
/**
* Translate a bracket expression that starts at `pattern[start]`, which is `[`.
* @returns the regular expression class and the index of the closing `]`, or undefined for an unterminated set or an
* unknown class, which wildmatch treats as matching nothing.
*/
function bracket(pattern, start) {
	let index = start + 1;
	const negated = pattern[index] === "!" || pattern[index] === "^";
	if (negated) index += 1;
	const members = [];
	for (let first = true; first || pattern[index] !== "]"; first = false, index += 1) {
		let char = pattern[index];
		if (char === void 0) return void 0;
		if (char === "[" && pattern[index + 1] === ":") {
			const close = pattern.indexOf("]", index + 2);
			if (close === -1) return void 0;
			if (close > index + 2 && pattern[close - 1] === ":") {
				const range = CLASSES[pattern.slice(index + 2, close - 1)];
				if (range === void 0) return void 0;
				members.push(range);
				index = close;
				continue;
			}
		}
		if (char === "\\") {
			index += 1;
			char = pattern[index];
			if (char === void 0) return void 0;
		}
		const to = pattern[index + 2];
		if (pattern[index + 1] === "-" && to !== void 0 && to !== "]") {
			index += 2;
			let end = to;
			if (end === "\\") {
				index += 1;
				end = pattern[index] ?? "";
				if (end === "") return void 0;
			}
			members.push(char <= end ? `${literal(char)}-${literal(end)}` : literal(char));
			continue;
		}
		members.push(literal(char));
	}
	const set = members.join("");
	return {
		source: negated ? `[^/${set}]` : `(?!/)[${set}]`,
		end: index
	};
}
/**
* Compile one `.gitattributes` pattern, without the leading `/` that anchors it, into a test of a path.
* @param pattern - the pattern as written, which the caller has checked is not quoted, negated, or a directory.
* @returns a test of the text the pattern applies to, or undefined for a pattern that can match nothing.
*/
function wildmatch(pattern) {
	let source = "";
	for (let index = 0; index < pattern.length; index += 1) {
		const char = pattern.charAt(index);
		if (char === "\\") {
			const next = pattern[index + 1];
			if (next === void 0) return void 0;
			source += literal(next);
			index += 1;
		} else if (char === "?") source += "[^/]";
		else if (char === "*") {
			let last = index;
			while (pattern[last + 1] === "*") last += 1;
			const after = pattern[last + 1];
			const crossing = last > index && (index === 0 || pattern[index - 1] === "/") && (after === void 0 || after === "/");
			if (crossing && after === "/") {
				source += "(?:.*/)?";
				index = last + 1;
			} else {
				source += crossing ? ".*" : "[^/]*";
				index = last;
			}
		} else if (char === "[") {
			const set = bracket(pattern, index);
			if (set === void 0) return void 0;
			source += set.source;
			index = set.end;
		} else source += literal(char);
	}
	const expression = new RegExp(`^${source}$`, "s");
	return (text) => expression.test(text);
}
//#endregion
//#region lib/types/layers.js
/**
* Review layers of changed files. A repository's root `.gitattributes` decides first: its `dsh-review-layer`
* attribute names a layer, and `linguist-generated` places a file in the `test` layer. The panel's `testPaths` and
* `interfacePaths` configuration comes next, then the built-in rules, which follow the default file and directory
* conventions of common languages and tools; every other file is in the `implementation` layer.
*/
/** Path of the attributes file read beside each diff, relative to the repository root. */
const ATTRIBUTES_PATH = ".gitattributes";
/** The attribute GitHub Linguist reads to treat a file as generated. */
const GENERATED = "linguist-generated";
const LAYERS = new Set([
	"interface",
	"implementation",
	"test"
]);
/** Whether an attribute value names a layer. */
function isLayer(value) {
	return LAYERS.has(value);
}
/**
* Tests, test data, snapshots, locale dictionaries, and lockfiles by the default conventions of their tools: test
* directories, Jest and Vitest `*.spec.*` and `*.test.*` files, `go test` `*_test.go` files and `testdata/`
* directories, pytest's `test_*.py`, `*_test.py`, and `conftest.py`, RSpec's `spec/` and `*_spec.rb`, SwiftPM's
* `Tests/`, .NET `*.Tests/` projects, Jest and insta snapshots, i18next and Rails `locales/`, gettext catalogs,
* Apple `.lproj` strings, Android string resources, and the lockfiles of npm, pnpm, Yarn, Bun, Cargo, Go modules,
* Poetry, uv, Pipenv, Bundler, Composer, SwiftPM, NuGet, Gradle, pub, Mix, and Nix flakes.
*/
const BUILT_IN_TEST_PATHS = [
	"**/test/**",
	"**/tests/**",
	"**/Tests/**",
	"**/__tests__/**",
	"**/spec/**",
	"**/e2e/**",
	"**/testdata/**",
	"**/__mocks__/**",
	"**/__fixtures__/**",
	"**/*.Tests/**",
	"**/*.spec.*",
	"**/*.test.*",
	"**/*.e2e.*",
	"**/*_test.go",
	"**/test_*.py",
	"**/*_test.py",
	"**/conftest.py",
	"**/*_spec.rb",
	"**/__snapshots__/**",
	"**/*.snap",
	"**/locales/**",
	"**/*.po",
	"**/*.pot",
	"**/*.lproj/*.strings",
	"**/res/values-*/strings.xml",
	"**/package-lock.json",
	"**/npm-shrinkwrap.json",
	"**/pnpm-lock.yaml",
	"**/yarn.lock",
	"**/bun.lock",
	"**/bun.lockb",
	"**/Cargo.lock",
	"**/go.sum",
	"**/poetry.lock",
	"**/uv.lock",
	"**/Pipfile.lock",
	"**/Gemfile.lock",
	"**/composer.lock",
	"**/Package.resolved",
	"**/packages.lock.json",
	"**/gradle.lockfile",
	"**/pubspec.lock",
	"**/mix.lock",
	"**/flake.lock"
];
/**
* Package manifests of npm, Go modules, Cargo, Python packaging, Bundler and RubyGems, Maven, Gradle, MSBuild,
* SwiftPM, Composer, pub, and Mix; TypeScript declarations, Python stubs, and C and C++ headers; and interface
* definitions of Protocol Buffers, GraphQL, Thrift, and OpenAPI.
*/
const BUILT_IN_INTERFACE_PATHS = [
	"**/package.json",
	"**/go.mod",
	"**/Cargo.toml",
	"**/pyproject.toml",
	"**/setup.py",
	"**/setup.cfg",
	"**/Gemfile",
	"**/*.gemspec",
	"**/pom.xml",
	"**/build.gradle",
	"**/build.gradle.kts",
	"**/*.csproj",
	"**/Package.swift",
	"**/composer.json",
	"**/pubspec.yaml",
	"**/mix.exs",
	"**/*.d.ts",
	"**/*.d.mts",
	"**/*.d.cts",
	"**/*.pyi",
	"**/*.h",
	"**/*.hpp",
	"**/*.proto",
	"**/*.graphql",
	"**/*.graphqls",
	"**/*.thrift",
	"**/openapi.{json,yaml,yml}",
	"**/swagger.{json,yaml,yml}"
];
/**
* Compile globs into one matcher; `*` matches dot files and never crosses `/`.
* @param globs - picomatch globs.
* @returns whether a repository-relative path matches any glob.
*/
function matcherOf(globs) {
	return globs.length === 0 ? () => false : picomatch([...globs], { dot: true });
}
/**
* Read the review attributes a `.gitattributes` text gives each path. Lines apply in order, so a later line overrides
* an earlier one. `dsh-review-layer=<layer>` names `test`, `interface`, or `implementation`; another value,
* `-dsh-review-layer`, and `!dsh-review-layer` leave the layer unspecified. `linguist-generated` and `=true` set
* the generated attribute, `-linguist-generated` and `=false` unset it, and `!linguist-generated` returns it to
* unspecified. Patterns follow Git's wildmatch rules, as {@link wildmatch} describes: a pattern without `/` matches a
* file name at any depth, and one with `/` matches the path from the repository root. Macro definitions, quoted
* patterns, negated patterns, which Git ignores in attributes, and patterns ending in `/`, which name directories and
* so never match a file, are skipped.
* @param attributes - the text of the root `.gitattributes`, empty without one.
* @returns the attributes of a repository-relative path.
*/
function attributesOf(attributes) {
	const rules = [];
	for (const raw of attributes.split(/\r?\n/)) {
		const [pattern, ...fields] = raw.trim().split(/\s+/);
		if (pattern === void 0 || pattern === "" || pattern.startsWith("#") || pattern.startsWith("[attr]") || pattern.startsWith("\"") || pattern.startsWith("!") || pattern.endsWith("/")) continue;
		let layer;
		let generated;
		for (const field of fields) if (field === GENERATED || field === `${GENERATED}=true`) generated = true;
		else if (field === `-${GENERATED}` || field === `${GENERATED}=false`) generated = false;
		else if (field === `!${GENERATED}`) generated = null;
		else if (field.startsWith(`dsh-review-layer=`)) {
			const value = field.slice(17);
			layer = isLayer(value) ? value : null;
		} else if (field === `-dsh-review-layer` || field === `!dsh-review-layer`) layer = null;
		const test = wildmatch(pattern.replace(/^\//, ""));
		if (test === void 0 || layer === void 0 && generated === void 0) continue;
		const match = pattern.includes("/") ? test : (path) => test(path.slice(path.lastIndexOf("/") + 1));
		rules.push({
			match,
			layer,
			generated
		});
	}
	return (path) => {
		let layer;
		let generated;
		for (const rule of rules) {
			if (!rule.match(path)) continue;
			if (rule.layer !== void 0) layer = rule.layer;
			if (rule.generated !== void 0) generated = rule.generated;
		}
		return {
			layer: layer ?? void 0,
			generated: generated === true
		};
	};
}
/** Classifies changed files into review layers by a repository's attributes, the panel's globs, and the built-in rules. */
var FileLayers = class {
	rules;
	/**
	* @param testPaths - configured globs of the `test` layer, checked before the built-in rules.
	* @param interfacePaths - configured globs of the `interface` layer, checked after `testPaths` and before the built-in rules.
	*/
	constructor(testPaths, interfacePaths) {
		this.rules = [
			{
				layer: "test",
				match: matcherOf(testPaths)
			},
			{
				layer: "interface",
				match: matcherOf(interfacePaths)
			},
			{
				layer: "test",
				match: matcherOf(BUILT_IN_TEST_PATHS)
			},
			{
				layer: "interface",
				match: matcherOf(BUILT_IN_INTERFACE_PATHS)
			}
		];
	}
	/**
	* Place each file in its layer: the layer its attributes name, else `test` for a generated file, else the first
	* configured or built-in rule its path matches, else `implementation`.
	* @param files - parsed files.
	* @param attributes - the text of the repository's root `.gitattributes`, empty without one.
	* @returns the files in the same order with their layers.
	*/
	classify(files, attributes) {
		const attributesAt = attributesOf(attributes);
		return files.map((file) => {
			const { layer, generated } = attributesAt(file.path);
			const ruled = layer ?? (generated ? "test" : this.rules.find((rule) => rule.match(file.path))?.layer) ?? "implementation";
			return {
				...file,
				layer: ruled
			};
		});
	}
};
//#endregion
//#region lib/types/local-diff.js
/**
* Local changes of a Session's checkout: where the `branch` scope forks, the
* patch of one scope with its untracked files, the new-side text of one file,
* and the size of the `branch` scope for the panel's card. Git runs through
* the Session's Git runner; untracked and working-tree files are read through
* `ctx.fs`, both within `maxDiffBytes`.
*/
/** Thrown when a patch, a file list, or a file exceeds `maxDiffBytes`. */
var DiffTooLarge = class extends Error {
	name = "DiffTooLarge";
};
/** Thrown when filter configuration cannot be read completely; no comparison has run. */
var FilterConfigError = class extends Error {
	name = "FilterConfigError";
};
/** Thrown for the `branch` scope of a checkout without a fork point. */
var NoForkPoint = class extends Error {
	name = "NoForkPoint";
};
/** Thrown when the base branch chosen for the `branch` scope does not exist. */
var BaseMissing = class extends Error {
	name = "BaseMissing";
};
/** Thrown when the branch a scope reads in place of the checked-out one does not exist. */
var HeadMissing = class extends Error {
	name = "HeadMissing";
};
/** Thrown when chosen commits are not among the commits of the `branch` scope, or are out of order. */
var CommitsMissing = class extends Error {
	name = "CommitsMissing";
};
/** Thrown when chosen commits of the `branch` scope are not a run in which each commit's first parent is the one before it. */
var CommitsNotLinear = class extends Error {
	name = "CommitsNotLinear";
};
/** A full SHA-1 or SHA-256 object name, the only form of a chosen commit Git receives. */
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** One commit per record: object name, first parent, author, author date, and subject, separated by NUL. */
const LOG_FORMAT = "--format=%H%x00%P%x00%an%x00%aI%x00%s%x1e";
/** No executable diff helpers or submodule working-tree inspection; preserve recorded submodule commit changes. */
const DIFF = [
	"-c",
	"core.quotePath=false",
	"diff",
	"--no-ext-diff",
	"--no-textconv",
	"--submodule=short",
	"--ignore-submodules=dirty",
	"--no-color",
	"-M",
	"--src-prefix=a/",
	"--dst-prefix=b/"
];
/** Disable enumerated clean/process filters for one diff without modifying Git configuration. */
async function diffFilterOverrides(git) {
	let configured;
	try {
		configured = await git("filters", [
			"config",
			"--null",
			"--name-only",
			"--get-regexp",
			"^filter\\."
		], [0, 1]);
	} catch (error) {
		throw new FilterConfigError("Cannot read complete Git filter configuration; comparison was not run", { cause: error });
	}
	const overrides = {};
	for (const key of configured.stdout.split("\0")) {
		if (!key.endsWith(".clean") && !key.endsWith(".process")) continue;
		const driver = key.slice(0, key.lastIndexOf("."));
		overrides[`${driver}.clean`] = "";
		overrides[`${driver}.process`] = "";
		overrides[`${driver}.required`] = "false";
	}
	return overrides;
}
/** Characters Git inspects for a NUL character before it calls content binary. */
const BINARY_PROBE = 8e3;
/**
* Read the Session's own HEAD.
* @param git - runner bound to the Session's checkout.
* @param checkout - that checkout.
* @returns the commit and its name, or null while the checked-out branch has no commit.
* @throws an Error when Git fails.
*/
async function sessionHead(git, checkout) {
	const head = await git("session-head", [
		"rev-parse",
		"--verify",
		"--quiet",
		"HEAD^{commit}"
	], [0, 1]);
	const commit = head.exitCode === 0 ? parseName(head.stdout) : null;
	if (commit === null) return null;
	return checkout.branch === null ? {
		commit,
		label: commit.slice(0, 7),
		ref: null
	} : {
		commit,
		label: checkout.branch,
		ref: `${BASE_REF_PREFIXES[0]}${checkout.branch}`
	};
}
/**
* Find where the `branch` scope forks while no base branch is chosen. For a branch shown in place of the Session's
* checkout: the merge base of the tip with the Session's own HEAD. For the Session's checkout: the fork point of the
* worktree the Session created while the checkout is that worktree, as {@link worktreeForkPoint} finds it, else the
* merge base of HEAD with the default branch of the first remote that names one, in the order the panel recognizes
* code hosts.
* @param git - runner bound to the checkout.
* @param inspection - the checkout and its remotes.
* @param created - worktree the checkout's Session created, or null.
* @param tip - revision the scope shows: HEAD for the checkout, or a branch ref, which no created worktree applies to.
* @param against - the Session's own HEAD while the scope shows another branch, or null for the Session's checkout.
* @returns the fork point, or null when the tip shares no history with what it is compared with, or no remote names
* a default branch for the Session's checkout.
*/
async function forkPoint(git, inspection, created, tip = "HEAD", against = null) {
	if (against !== null) return await mergeBase(git, tip, [against.commit], against.label);
	if (tip === "HEAD" && created !== null && created.path === inspection.checkout.root) return await worktreeForkPoint(git, created);
	for (const remote of remoteOrder(inspection.upstream, inspection.remotes)) {
		const head = await git("remote-head", [
			"symbolic-ref",
			"--quiet",
			"--short",
			`refs/remotes/${remote.name}/HEAD`
		], [
			0,
			1,
			128
		]);
		const base = head.exitCode === 0 ? parseName(head.stdout) : null;
		if (base === null) continue;
		return await mergeBase(git, tip, [base], base);
	}
	return null;
}
/**
* The merge base of the tip with revisions, under the name the panel shows for them; null without shared history or
* when Git cannot read a revision. For several revisions Git answers with the best common ancestor of the tip and
* their merge, which is the nearest commit the tip shares with any of them.
*/
async function mergeBase(git, tip, revisions, label) {
	const merge = await git("merge-base", [
		"merge-base",
		tip,
		...revisions
	], [
		0,
		1,
		128
	]);
	const commit = merge.exitCode === 0 ? parseName(merge.stdout) : null;
	return commit === null ? null : {
		commit,
		label,
		worktree: false
	};
}
/**
* Find where the worktree the Session created forks: the nearest commit HEAD shares with the branch the worktree
* started from, with the upstream Git has configured for that branch, or with the commit the worktree started at.
* Taking the base branch into the worktree by a merge or a rebase therefore moves the fork point to the base's
* tip, whether the worktree took the local branch or its upstream, and the starting commit keeps the fork point from
* moving back when the base branch is rewritten. A worktree that started from a detached HEAD, or whose base branch
* no longer exists, forks at its starting commit.
* @param git - runner bound to the worktree.
* @param created - the worktree.
* @returns the fork point, named by the base branch, or by the abbreviated starting commit without one.
*/
async function worktreeForkPoint(git, created) {
	const start = {
		commit: created.baseCommit,
		worktree: true
	};
	if (created.from === null) return {
		...start,
		label: created.baseCommit.slice(0, 7)
	};
	const label = branchLabel(created.from);
	for (const refs of await baseRefSets(git, created.from)) {
		const fork = await mergeBase(git, "HEAD", [...refs, created.baseCommit], label);
		if (fork !== null) return fork;
	}
	return {
		...start,
		label
	};
}
/**
* The refs to measure a created worktree's fork point against, as the sets to try in order: the base branch with
* its upstream, then the base branch alone, because Git's configuration keeps naming an upstream whose ref a pruning
* fetch removed. Empty when the base is not a branch that exists.
*/
async function baseRefSets(git, from) {
	let ref = from;
	if (!from.startsWith("refs/")) ref = `${LOCAL_REF_PREFIX}${from}`;
	if (!isBranchRef(ref)) return [];
	const [name, upstream = ""] = (parseName((await git("base-branch", [
		"for-each-ref",
		"--count=1",
		"--format=%(refname)%00%(upstream)",
		ref
	])).stdout) ?? "").split("\0");
	if (name !== ref) return [];
	if (!isBranchRef(upstream)) return [[ref]];
	return [[ref, upstream], [ref]];
}
/** Whether a name is the full name of a local or remote-tracking branch. */
function isBranchRef(ref) {
	return BASE_REF_PREFIXES.some((prefix) => ref.startsWith(prefix) && ref.length > prefix.length);
}
/**
* Find where the `branch` scope forks from a chosen base branch: the merge base of the tip with it.
* @param git - runner bound to the checkout.
* @param ref - full ref name under `refs/heads/` or `refs/remotes/`.
* @param tip - revision the scope shows: HEAD for the checkout, or a branch ref.
* @returns the fork point, or null when the tip shares no history with the branch or has no commit.
* @throws BaseMissing when the ref does not exist; an Error for another ref name or when Git fails.
*/
async function chosenForkPoint(git, ref, tip = "HEAD") {
	const { name, present } = await branchOf(git, ref);
	if (!present) throw new BaseMissing(`The base branch ${name} does not exist`);
	return await mergeBase(git, tip, [ref], name);
}
/**
* Check the branch a scope shows in place of the checkout.
* @param git - runner bound to a checkout of the repository.
* @param ref - full ref name under `refs/heads/` or `refs/remotes/`.
* @returns the ref, which Git may receive as a revision.
* @throws HeadMissing when the ref does not exist; an Error for another ref name or when Git fails.
*/
async function branchTip(git, ref) {
	const { name, present } = await branchOf(git, ref);
	if (!present) throw new HeadMissing(`The branch ${name} does not exist`);
	return ref;
}
/** The name of a branch ref and whether the ref exists; another ref name is refused before Git reads it. */
async function branchOf(git, ref) {
	const prefix = BASE_REF_PREFIXES.find((candidate) => ref.startsWith(candidate) && ref.length > candidate.length);
	if (prefix === void 0) throw new Error(`forge-panel: ${JSON.stringify(ref)} is not a branch ref`);
	const present = await git("show-ref", [
		"show-ref",
		"--verify",
		"--quiet",
		ref
	], [0, 1]);
	return {
		name: ref.slice(prefix.length),
		present: present.exitCode === 0
	};
}
/**
* List the branches the `branch` scope can compare with.
* @param git - runner bound to the checkout.
* @param inspection - the checkout and its remotes.
* @param created - worktree the checkout's Session created, or null.
* @param query - text the branch names must contain, ignoring case; empty for every branch.
* @param limit - most branches in each group.
* @param tip - revision the scope shows: HEAD for the checkout, or a branch ref, which the listing leaves out.
* @param against - the Session's own HEAD while the scope shows another branch, or null for the Session's checkout;
* the listing leaves its branch out, because the automatic fork point already compares with it.
* @returns the automatic fork point, then remote-tracking and local branches, most recently committed first; a local
* branch that a worktree has checked out names the directory Git registered for it.
* @throws an Error when Git fails or prints more than the runner's output limit.
*/
async function baseBranches(git, inspection, created, query, limit, tip = "HEAD", against = null) {
	const fork = await forkPoint(git, inspection, created, tip, against);
	const refs = await git("base-branches", [
		"for-each-ref",
		"--sort=-committerdate",
		"--format=%(refname)%00%(symref)",
		...BASE_REF_PREFIXES
	]);
	const hidden = [tip !== "HEAD" ? tip : inspection.checkout.branch === null ? null : `${BASE_REF_PREFIXES[0]}${inspection.checkout.branch}`, against === null ? null : against.ref].filter((ref) => ref !== null);
	const { remote, local } = parseBaseBranches(refs.stdout, hidden, query, limit);
	const trees = await branchWorktrees(git);
	return {
		automatic: fork === null ? null : {
			name: fork.label,
			worktree: fork.worktree
		},
		remote,
		local: local.map((branch) => {
			const worktree = trees.get(branch.ref);
			return worktree === void 0 ? branch : {
				...branch,
				worktree
			};
		})
	};
}
/**
* Find the worktree of the repository that has each branch checked out.
* @param git - runner bound to a checkout of the repository.
* @returns the directory Git registered for each checked-out branch, by full ref name, without a worktree that Git
* marks as gone and one without a branch. {@link parseWorktrees} says why a caller confirms the directory.
* @throws an Error when Git fails or prints more than the runner's output limit.
*/
async function branchWorktrees(git) {
	return parseWorktrees((await git("worktrees", [
		"worktree",
		"list",
		"--porcelain"
	])).stdout);
}
/**
* Read changes at `root` with command-local clean/process filter overrides and without
* submodule working-tree inspection. Git's built-in newline, ident, and encoding conversions still apply.
* Each file's layer follows `layers` and the root `.gitattributes` of the new side: the index for `staged`,
* else the working tree.
* @param ctx - context that provides `fs`, `subprocess`, `sandbox`, and `sandboxPolicy`.
* @param config - Git and size limits.
* @param session - Session whose sandbox policy and execution world apply.
* @param root - top-level directory of the checkout the scope reads: the Session's own, or the worktree of its `head`.
* @param fork - fork point of the `branch` scope, or null without one.
* @param scope - which changes to read; its `head` is already resolved into `root` and `tip`.
* @param layers - classifier of each file's review layer.
* @param signal - cancellation of every command and read.
* @param tip - `HEAD` to read the checkout at `root` with its working tree, or a verified branch ref that the
* `branch` scope reads from its commits alone.
* @returns tracked files in Git's order, then untracked files unless the scope is `staged` or reads a branch's commits.
* @throws NoForkPoint for the `branch` scope without `fork`; FilterConfigError when filter configuration
* cannot be read within `maxDiffBytes`; DiffTooLarge for oversized comparison output or `.gitattributes`;
* an Error when Git or the `.gitattributes` read fails.
*/
async function localDiff(ctx, config, session, root, fork, scope, layers, signal, tip = "HEAD") {
	const git = gitIn(ctx, {
		...config,
		maxOutputBytes: config.maxDiffBytes
	}, session, root, signal);
	let range;
	switch (scope.kind) {
		case "branch":
			if (fork === null) throw new NoForkPoint("The checkout has no fork point to compare its branch with");
			if (scope.commits !== null) return await commitsDiff(git, fork, scope.commits, layers, tip);
			if (tip !== "HEAD") return await treeDiff(git, fork, fork.commit, tip, layers);
			range = [fork.commit];
			break;
		case "uncommitted":
			range = [await headOrEmptyTree(git)];
			break;
		case "unstaged":
			range = [];
			break;
		case "staged":
			range = ["--cached", await headOrEmptyTree(git)];
			break;
		/* v8 ignore next -- closed ForgeLocalScope union exhaustiveness guard */
		default: return assertNever(scope, "ForgeLocalScope.kind");
	}
	const overrides = await diffFilterOverrides(git);
	const tracked = parseDiff((await bounded(git("diff", [
		...DIFF,
		...range,
		"--"
	], void 0, overrides))).stdout);
	if (scope.kind === "staged") {
		const shown = await bounded(git("attributes", ["show", `:${ATTRIBUTES_PATH}`], [0, 128]));
		return {
			base: null,
			files: layers.classify(tracked, shown.exitCode === 0 ? shown.stdout : ""),
			omitted: 0
		};
	}
	const untracked = await untrackedFiles(ctx, config, git, root, signal);
	let attributes = "";
	try {
		attributes = decodeText(await readFile(ctx, config, root, ".gitattributes", signal)) ?? "";
	} catch (error) {
		if (!(error instanceof FsError && error.code === "FS_NOT_FOUND")) throw error;
	}
	return {
		base: fork === null || scope.kind !== "branch" ? null : fork.label,
		files: layers.classify([...tracked, ...untracked.files], attributes),
		omitted: untracked.omitted
	};
}
/**
* Read the new side of one file in a scope, which supplies the unchanged
* lines between hunks: the index for `staged`, the last chosen commit for
* chosen commits of the `branch` scope, the branch for a head read from its commits, else the working tree.
* @param ctx - context that provides `fs`, `subprocess`, `sandbox`, and `sandboxPolicy`.
* @param config - Git and size limits.
* @param session - Session whose sandbox policy and execution world apply.
* @param root - top-level directory of the checkout.
* @param scope - the scope whose new side to read.
* @param path - path relative to `root`, as the diff names it.
* @param signal - cancellation.
* @param tip - `HEAD` for the checkout at `root`, or a verified branch ref whose commits the `branch` scope reads.
* @returns the text.
* @throws DiffTooLarge over `maxDiffBytes`; an Error for a path outside the checkout, binary content, or a failed read.
*/
async function localText(ctx, config, session, root, scope, path, signal, tip = "HEAD") {
	if (!insideCheckout(path)) throw new Error(`forge-panel: ${JSON.stringify(path)} is not a path inside the checkout`);
	let text;
	const chosen = scope.kind === "branch" && scope.commits !== null ? scope.commits.to : void 0;
	if (chosen !== void 0 && !COMMIT.test(chosen)) throw new CommitsMissing("The chosen commit is not a full object name");
	const commit = scope.kind === "staged" ? "" : chosen ?? (scope.kind === "branch" && tip !== "HEAD" ? tip : void 0);
	if (commit !== void 0) {
		const shown = (await bounded(gitIn(ctx, {
			...config,
			maxOutputBytes: config.maxDiffBytes
		}, session, root, signal)("show", ["show", `${commit}:${path}`]))).stdout;
		text = shown.slice(0, BINARY_PROBE).includes("\0") ? void 0 : shown;
	} else text = decodeText(await readFile(ctx, config, root, path, signal));
	if (text === void 0) throw new Error(`forge-panel: ${path} is binary`);
	return text;
}
/**
* Read the old side of one changed file in a scope: the fork point for the `branch` scope, the first parent of the
* first chosen commit for chosen commits, the index for `unstaged`, else HEAD.
* @param ctx - context that provides `subprocess`, `sandbox`, and `sandboxPolicy`.
* @param config - Git and size limits.
* @param session - Session whose sandbox policy and execution world apply.
* @param root - top-level directory of the checkout.
* @param scope - the scope whose old side to read.
* @param fork - the `branch` scope's fork point, or null for other scopes.
* @param path - path relative to `root` on the old side, as the diff names it.
* @param signal - cancellation.
* @returns the text, or null when the old side has no such file or holds binary content.
* @throws NoForkPoint for the `branch` scope without `fork`; CommitsMissing for a chosen commit that is not a full
* object name; DiffTooLarge over `maxDiffBytes`; an Error for a path outside the checkout or a failed read.
*/
async function localOldText(ctx, config, session, root, scope, fork, path, signal) {
	if (!insideCheckout(path)) throw new Error(`forge-panel: ${JSON.stringify(path)} is not a path inside the checkout`);
	let revision;
	switch (scope.kind) {
		case "branch":
			if (fork === null) throw new NoForkPoint("The checkout has no fork point to compare its branch with");
			if (scope.commits !== null && !COMMIT.test(scope.commits.from)) throw new CommitsMissing("The chosen commit is not a full object name");
			revision = scope.commits === null ? fork.commit : `${scope.commits.from}^`;
			break;
		case "unstaged":
			revision = "";
			break;
		case "uncommitted":
		case "staged":
			revision = "HEAD";
			break;
		/* v8 ignore next -- closed ForgeLocalScope union exhaustiveness guard */
		default: return assertNever(scope, "ForgeLocalScope.kind");
	}
	const shown = await bounded(gitIn(ctx, {
		...config,
		maxOutputBytes: config.maxDiffBytes
	}, session, root, signal)("show", ["show", `${revision}:${path}`], [0, 128]));
	if (shown.exitCode !== 0 || shown.stdout.slice(0, BINARY_PROBE).includes("\0")) return null;
	return shown.stdout;
}
/**
* Measure the `branch` scope for the panel's card.
* @param ctx - context that provides `fs`, `subprocess`, `sandbox`, and `sandboxPolicy`.
* @param config - Git and size limits.
* @param session - Session whose sandbox policy and execution world apply.
* @param inspection - the checkout and its remotes.
* @param created - worktree the Session created, or null.
* @param signal - cancellation of every command and read.
* @returns the base and the changed files, or null without a fork point.
* @throws FilterConfigError when filter configuration cannot be read within `maxOutputBytes`;
* DiffTooLarge when the untracked file list exceeds `maxDiffBytes`; an Error when Git fails.
*/
async function localChanges(ctx, config, session, inspection, created, signal) {
	const root = inspection.checkout.root;
	const git = gitIn(ctx, config, session, root, signal);
	const fork = await forkPoint(git, inspection, created);
	if (fork === null) return null;
	const overrides = await diffFilterOverrides(git);
	const numstat = await git("numstat", [
		...DIFF,
		"--numstat",
		"-z",
		fork.commit,
		"--"
	], void 0, overrides);
	const untracked = await untrackedFiles(ctx, config, gitIn(ctx, {
		...config,
		maxOutputBytes: config.maxDiffBytes
	}, session, root, signal), root, signal);
	return {
		base: fork.label,
		files: [...parseNumstat(numstat.stdout), ...untracked.files.map((file) => ({
			path: file.path,
			additions: file.additions,
			deletions: 0,
			binary: file.binary
		}))]
	};
}
/**
* Count the commits the checkout has beyond a change request's head, which a
* change request diff does not show yet.
* @param git - runner bound to the Session's directory.
* @param branch - the change request's head branch.
* @param commit - the change request's head commit.
* @returns the count, or null on another branch, outside a checkout, or without the commit locally.
*/
async function aheadOf(git, branch, commit) {
	const head = await git("symbolic-ref", [
		"symbolic-ref",
		"--quiet",
		"--short",
		"HEAD"
	], [
		0,
		1,
		128
	]);
	if (head.exitCode !== 0 || parseName(head.stdout) !== branch) return null;
	if ((await git("cat-file", [
		"cat-file",
		"-e",
		`${commit}^{commit}`
	], [
		0,
		1,
		128
	])).exitCode !== 0) return null;
	return Number((await git("rev-list", [
		"rev-list",
		"--count",
		`${commit}..HEAD`
	])).stdout.trim());
}
/**
* List the commits of the `branch` scope: those reachable from the tip but not from the fork point, parents before children.
* @param git - runner bound to the checkout, whose output limit bounds the listing.
* @param fork - fork point of the `branch` scope.
* @param limit - most commits listed.
* @param tip - revision the scope shows: HEAD for the checkout, or a branch ref.
* @returns the newest `limit` commits, ending with the tip's commit, and the tip's commit.
* @throws an Error when Git fails or prints more than the runner's output limit.
*/
async function localCommits(git, fork, limit, tip = "HEAD") {
	const head = (await git("head", [
		"rev-parse",
		"--verify",
		tip
	])).stdout.trim();
	const listed = await branchCommits(git, fork, tip, limit + 1);
	return {
		headSha: head,
		commits: listed.slice(-limit),
		truncated: listed.length > limit
	};
}
/**
* Commits between the fork point and the tip, parents before children.
* @param limit - when given, only the newest `limit` commits in topological order.
*/
async function branchCommits(git, fork, tip, limit) {
	return (await git("log", [
		"log",
		"--no-show-signature",
		"--topo-order",
		"--reverse",
		...limit === void 0 ? [] : [`--max-count=${String(limit)}`],
		LOG_FORMAT,
		`${fork.commit}..${tip}`,
		"--"
	])).stdout.split("").flatMap((record) => {
		const fields = record.replace(/^\n/, "").split("\0");
		if (fields.length !== 5) return [];
		const [sha, parents, author, authoredAt, title] = fields;
		return [{
			sha,
			parent: /^\S+/.exec(parents)?.[0] ?? null,
			title,
			author,
			authoredAt
		}];
	});
}
/** The committed changes of consecutive commits of the `branch` scope, from the first commit's first parent to the last. */
async function commitsDiff(git, fork, chosen, layers, tip) {
	if (!COMMIT.test(chosen.from) || !COMMIT.test(chosen.to)) throw new CommitsMissing("The chosen commits are not full object names");
	const start = rangeStart(await branchCommits(git, fork, tip), chosen);
	if (start === "missing") throw new CommitsMissing("The chosen commits are no longer on the branch");
	if (start === "not-linear") throw new CommitsNotLinear("The chosen commits are not one run of first parents");
	return await treeDiff(git, fork, start.parent ?? await emptyTree(git), chosen.to, layers);
}
/** The committed changes from one revision to another, with each file's layer read at the newer one. */
async function treeDiff(git, fork, from, to, layers) {
	const overrides = await diffFilterOverrides(git);
	const files = parseDiff((await bounded(git("diff", [
		...DIFF,
		from,
		to,
		"--"
	], void 0, overrides))).stdout);
	const shown = await bounded(git("attributes", ["show", `${to}:${ATTRIBUTES_PATH}`], [0, 128]));
	return {
		base: fork.label,
		files: layers.classify(files, shown.exitCode === 0 ? shown.stdout : ""),
		omitted: 0
	};
}
/** HEAD, or the empty tree while the checked-out branch has no commit. */
async function headOrEmptyTree(git) {
	return (await git("head", [
		"rev-parse",
		"--verify",
		"--quiet",
		"HEAD"
	], [0, 1])).exitCode === 0 ? "HEAD" : await emptyTree(git);
}
/** The object name of the empty tree. */
async function emptyTree(git) {
	return (await git("empty-tree", [
		"hash-object",
		"-t",
		"tree",
		"--stdin"
	])).stdout.trim();
}
/** Untracked files Git does not ignore, at most `maxUntrackedFiles`; a nested repository and a file gone since the listing are left out. */
async function untrackedFiles(ctx, config, git, root, signal) {
	const paths = (await bounded(git("untracked", [
		"ls-files",
		"--others",
		"--exclude-standard",
		"-z"
	]))).stdout.split("\0").filter((path) => path.length > 0 && !path.endsWith("/"));
	const files = [];
	for (const path of paths.slice(0, config.maxUntrackedFiles)) {
		let content;
		try {
			content = await readFile(ctx, config, root, path, signal);
		} catch (error) {
			if (error instanceof DiffTooLarge) {
				files.push(oversizedUntrackedFile(path));
				continue;
			}
			if (error instanceof FsError) continue;
			throw error;
		}
		files.push(untrackedFile(path, content));
	}
	return {
		files,
		omitted: Math.max(0, paths.length - config.maxUntrackedFiles)
	};
}
/** Read one file of the checkout through `ctx.fs`, at most `maxDiffBytes`. */
async function readFile(ctx, config, root, path, signal) {
	const target = await ctx.fs.resolve(path, {
		cwd: root,
		signal
	});
	try {
		return await ctx.fs.readBytes(target, signal, config.maxDiffBytes);
	} catch (error) {
		if (error instanceof FsError && error.code === "FS_TOO_LARGE") throw new DiffTooLarge(`${path} exceeds maxDiffBytes`, { cause: error });
		throw error;
	}
}
/** Translate the runner's output limit into DiffTooLarge. */
async function bounded(output) {
	try {
		return await output;
	} catch (error) {
		if (error instanceof GitOutputTooLarge) throw new DiffTooLarge(error.message, { cause: error });
		throw error;
	}
}
/**
* Whether a diff path stays inside the checkout: relative, without NUL, and without a `..` segment.
* @param path - path as a diff names it.
* @returns whether Git and the filesystem may receive it relative to the checkout root.
*/
function insideCheckout(path) {
	if (path.length === 0 || path.includes("\0") || path.startsWith("/") || /^[A-Za-z]:/.test(path)) return false;
	return path.split(/[/\\]/).every((segment) => segment !== "..");
}
//#endregion
//#region lib/types/restore.js
/** Which unstaged changes a restore of the changes view can act on. */
/**
* Whether restoring a file of the `unstaged` scope has content to return to or an untracked file to delete. A file the
* index tracks without content, as `git add --intent-to-add` leaves it, shows as added or renamed and has neither:
* Git would replace it with an empty file. A submodule is left out as well: `git restore` succeeds on it and leaves
* the commit it has checked out.
* @param file - a file as the `unstaged` scope lists it.
* @returns whether a restore of the file is offered and accepted.
*/
function restorable(file) {
	return !file.submodule && (file.untracked || file.status === "modified" || file.status === "deleted");
}
//#endregion
//#region lib/types/local-write.js
/**
* Writes a person makes from the changes view to a Session's checkout: staging, unstaging, and restoring whole files,
* and returning index entries to an earlier state. The press is that person's authorization, so Git runs through the
* mounted subprocess provider without the Session's sandbox policy, which bounds what the Agent does. Staging and
* restoring run the clean and smudge filters the repository configures.
*/
/** Thrown before anything is written when a file's unstaged change differs from the change the reader saw. */
var LocalChangesStale = class extends Error {
	name = "LocalChangesStale";
};
/**
* Thrown before anything is written when a file listed as deleted has a directory at its path. Git takes a path for
* the directory and everything in it, so staging the deletion would stage those files and restoring the file would
* delete them.
*/
var LocalPathReplaced = class extends Error {
	name = "LocalPathReplaced";
};
/** A full SHA-1 or SHA-256 object name, the only form of a tree Git receives. */
const TREE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** Characters of paths one command receives. Windows limits a command line to 32,767 characters, which Git's own arguments share. */
const PATH_CHARACTERS = 16e3;
/**
* Apply one write to the checkout at `root`. `stage` and `restore` first read the `unstaged` scope again, under the
* Session's sandbox policy as every read, and refuse the whole write when a file's change is not the one the reader
* saw or a deleted file's path holds a directory; `unstage` and `reindex` change index entries only. The writing
* commands run unconfined; paths reach Git as literal pathspecs, and a restore leaves submodules alone whatever
* `submodule.recurse` says.
* @param ctx - context that provides `fs`, `subprocess`, `sandbox`, and `sandboxPolicy`.
* @param config - Git and size limits.
* @param session - Session whose sandbox policy the reads use.
* @param root - top-level directory of the checkout.
* @param write - the write.
* @param layers - classifier the `unstaged` scope is read with.
* @param signal - cancellation of every command and read.
* @returns the index before a `stage` or `unstage` as a tree, for undoing it.
* @throws LocalChangesStale when a file changed since it was read; LocalPathReplaced when a deleted file's path holds
* a directory; an Error for a path outside the checkout, a tree that is not a full object name, or a file that
* {@link restorable} leaves out of a restore; the errors of {@link localDiff}; GitFailed when Git fails. A failure
* after the first command leaves the paths of the earlier commands written.
*/
async function localWrite(ctx, config, session, root, write, layers, signal) {
	const git = gitUnconfined(ctx, config, root, signal);
	const unstaged = (files) => listed(ctx, config, session, root, files, layers, signal);
	switch (write.kind) {
		case "stage": {
			const files = await unstaged(write.files);
			const undo = await indexTree(git);
			await run(git, "add", ["add", "--"], files.flatMap((file) => file.previousPath === null ? [file.path] : [file.previousPath, file.path]));
			return { undo };
		}
		case "unstage": {
			const paths = contained(write.paths);
			const undo = await indexTree(git);
			await run(git, "reset", [
				"reset",
				"-q",
				"--"
			], paths);
			return { undo };
		}
		case "restore": {
			const files = await unstaged(write.files);
			const refused = files.find((file) => !restorable(file));
			if (refused !== void 0) throw new Error(`forge-panel: ${refused.path} is a submodule or has no index content, so it cannot be restored`);
			await run(git, "restore", [
				"restore",
				"--worktree",
				"--no-recurse-submodules",
				"--"
			], files.filter((file) => !file.untracked).map((file) => file.path));
			await run(git, "clean", [
				"clean",
				"-f",
				"-q",
				"--"
			], files.filter((file) => file.untracked).map((file) => file.path));
			return { undo: null };
		}
		case "reindex":
			if (!TREE.test(write.tree)) throw new Error("forge-panel: the tree to return to is not a full object name");
			await run(git, "reset", [
				"reset",
				"-q",
				write.tree,
				"--"
			], contained(write.paths));
			return { undo: null };
		/* v8 ignore next -- closed ForgeLocalWrite union exhaustiveness guard */
		default: return assertNever(write, "ForgeLocalWrite.kind");
	}
}
/**
* The files as the `unstaged` scope lists them now; a file that is gone or whose change differs is stale, and a
* deleted file whose path holds a directory is refused.
*/
async function listed(ctx, config, session, root, files, layers, signal) {
	const current = new Map((await localDiff(ctx, config, session, root, null, { kind: "unstaged" }, layers, signal)).files.map((file) => [file.path, file]));
	const matched = files.map((seen) => {
		const file = current.get(seen.path);
		if (file?.digest !== seen.digest) throw new LocalChangesStale(`${seen.path} changed since it was read`);
		return file;
	});
	for (const file of matched) {
		if (file.status !== "deleted") continue;
		if ((await ctx.fs.lstat(file.path, { cwd: root }, signal))?.type === "directory") throw new LocalPathReplaced(`${file.path} is a directory now; stage or restore the files in it instead`);
	}
	return matched;
}
/** The paths, each of which stays inside the checkout. */
function contained(paths) {
	const outside = paths.find((path) => !insideCheckout(path));
	if (outside !== void 0) throw new Error(`forge-panel: ${JSON.stringify(outside)} is not a path inside the checkout`);
	return paths;
}
/** Write the index as a tree; null while it holds unmerged entries or cannot be locked, which the write that follows reports. */
async function indexTree(git) {
	const written = await git("write-tree", ["write-tree"], [0, 128]);
	return written.exitCode === 0 ? written.stdout.trim() : null;
}
/** Run one subcommand over the paths as literal pathspecs, in as many commands as the command-line limit needs. */
async function run(git, name, command, paths) {
	let batch = [];
	let characters = 0;
	const flush = async () => {
		if (batch.length === 0) return;
		const args = [
			"--literal-pathspecs",
			...command,
			...batch
		];
		batch = [];
		characters = 0;
		await git(name, args);
	};
	for (const path of paths) {
		if (characters + path.length > PATH_CHARACTERS) await flush();
		batch.push(path);
		characters += path.length + 1;
	}
	await flush();
}
//#endregion
//#region lib/types/lenses.js
/** Filter lenses registered on the forge panel host, the runs that classify one diff with one of them, and the kept results. */
var __addDisposableResource$2 = function(env, value, async) {
	if (value !== null && value !== void 0) {
		if (typeof value !== "object" && typeof value !== "function") throw new TypeError("Object expected.");
		var dispose, inner;
		if (async) {
			if (!Symbol.asyncDispose) throw new TypeError("Symbol.asyncDispose is not defined.");
			dispose = value[Symbol.asyncDispose];
		}
		if (dispose === void 0) {
			if (!Symbol.dispose) throw new TypeError("Symbol.dispose is not defined.");
			dispose = value[Symbol.dispose];
			if (async) inner = dispose;
		}
		if (typeof dispose !== "function") throw new TypeError("Object not disposable.");
		if (inner) dispose = function() {
			try {
				inner.call(this);
			} catch (e) {
				return Promise.reject(e);
			}
		};
		env.stack.push({
			value,
			dispose,
			async
		});
	} else if (async) env.stack.push({ async: true });
	return value;
};
var __disposeResources$2 = (function(SuppressedError) {
	return function(env) {
		function fail(e) {
			env.error = env.hasError ? new SuppressedError(e, env.error, "An error was suppressed during disposal.") : e;
			env.hasError = true;
		}
		var r, s = 0;
		function next() {
			while (r = env.stack.pop()) try {
				if (!r.async && s === 1) return s = 0, env.stack.push(r), Promise.resolve().then(next);
				if (r.dispose) {
					var result = r.dispose.call(r.value);
					if (r.async) return s |= 2, Promise.resolve(result).then(next, function(e) {
						fail(e);
						return next();
					});
				} else s |= 1;
			} catch (e) {
				fail(e);
			}
			if (s === 1) return env.hasError ? Promise.reject(env.error) : Promise.resolve();
			if (env.hasError) throw env.error;
		}
		return next();
	};
})(typeof SuppressedError === "function" ? SuppressedError : function(error, suppressed, message) {
	var e = new Error(message);
	return e.name = "SuppressedError", e.error = error, e.suppressed = suppressed, e;
});
/** Why a lens run produced no result; the message names the cause for the reader. */
var LensFailed = class extends Error {
	name = "LensFailed";
};
/** The reason a run stops when its lens's registration ends. */
var LensWithdrawn = class extends Error {
	name = "LensWithdrawn";
};
/**
* The lenses registered on one panel host. Identities are unique while registered; the follow streams of every reader
* receive the list after each change, and end once the registry closes.
*/
var LensRegistry = class {
	entries = /* @__PURE__ */ new Map();
	listeners = /* @__PURE__ */ new Set();
	closed = new AbortController();
	/**
	* Register a lens.
	* @param lens - the lens.
	* @returns the disposer, which aborts the lens's running classifications and waits for them.
	* @throws when another registration holds `lens.id`.
	*/
	add(lens) {
		if (this.entries.has(lens.id)) throw new Error(`forge-panel: a lens "${lens.id}" is already registered`);
		const lifetime = new AbortController();
		const runs = /* @__PURE__ */ new Set();
		const registration = {
			lens,
			lifetime: lifetime.signal,
			track: (run) => {
				const settled = run.then(() => void 0, () => void 0);
				runs.add(settled);
				settled.then(() => runs.delete(settled));
				return run;
			}
		};
		this.entries.set(lens.id, registration);
		this.changed();
		return async () => {
			this.entries.delete(lens.id);
			lifetime.abort(new LensWithdrawn(`the lens "${lens.id}" was unregistered`));
			this.changed();
			await Promise.allSettled([...runs]);
		};
	}
	/**
	* Find a registered lens.
	* @param id - its identity.
	* @returns the registration, or undefined while no lens holds the identity.
	*/
	get(id) {
		return this.entries.get(id);
	}
	/**
	* Stream the registered lenses: the current list first, then the list after each change; changes that arrive while
	* the reader is busy collapse into the next list.
	* @param signal - ends the stream.
	* @returns identities and versions in registration order.
	*/
	async *follow(signal) {
		const stop = AbortSignal.any([signal, this.closed.signal]);
		let wake = Promise.withResolvers();
		const listener = () => {
			wake.resolve();
		};
		this.listeners.add(listener);
		stop.addEventListener("abort", listener);
		try {
			while (!stop.aborted) {
				const current = wake;
				yield [...this.entries.values()].map(({ lens }) => ({
					id: lens.id,
					version: lens.version
				}));
				await current.promise;
				wake = Promise.withResolvers();
			}
		} finally {
			this.listeners.delete(listener);
			stop.removeEventListener("abort", listener);
		}
	}
	/** End every follow stream; registrations still end through their own disposers. */
	close() {
		this.closed.abort();
	}
	changed() {
		for (const listener of this.listeners) listener();
	}
};
/**
* Classify one diff with one lens. The lens's signal aborts with the caller's, when the registration ends, and after
* `timeoutMs`; the run settles then even when the lens ignores its signal, while the registration's disposer waits until
* `classify` itself settles. A run whose signal aborted before it started does not call the lens. Paths the lens names
* outside the diff are left out of the result.
* @param registration - the registered lens.
* @param subject - the diff and its reader.
* @param limits - deadline, read budget, and result bound.
* @param signal - the caller's cancellation.
* @param progress - receives the lens's progress while it runs.
* @returns the files the lens kept.
* @throws `signal.reason` once the caller aborts; a {@link LensWithdrawn} once the registration ends; a
* {@link LensFailed} when the lens rejects, runs past the deadline, reads past the budget, or answers over the bound.
*/
async function runLens(registration, subject, limits, signal, progress) {
	const env_1 = {
		stack: [],
		error: void 0,
		hasError: false
	};
	try {
		const operation = __addDisposableResource$2(env_1, deadline(AbortSignal.any([signal, registration.lifetime]), limits.timeoutMs, "FORGE_LENS_TIMEOUT"), false).signal;
		const byPath = new Map(subject.files.map((file) => [file.path, file]));
		let read = 0;
		const overBudget = () => new LensFailed(`the lens read more than maxLensReadBytes (${limits.maxReadBytes} bytes) of file text`);
		const input = {
			source: subject.source,
			files: subject.files,
			text: async (side, path, inner) => {
				const file = byPath.get(path);
				if (file === void 0) throw new Error(`forge-panel: ${JSON.stringify(path)} is not a file of this diff`);
				if (read > limits.maxReadBytes) throw overBudget();
				const text = await subject.read(side, file, AbortSignal.any([inner, operation]));
				if (text === null) return null;
				read += Buffer.byteLength(text);
				if (read > limits.maxReadBytes) throw overBudget();
				return text;
			},
			progress: (done, total) => {
				if (!operation.aborted) progress(done, total);
			}
		};
		let result;
		try {
			operation.throwIfAborted();
			const stopped = new Promise((_resolve, reject) => {
				operation.addEventListener("abort", () => {
					reject(new Error("the lens run stopped", { cause: operation.reason }));
				}, { once: true });
			});
			stopped.catch(() => void 0);
			const classified = registration.track(Promise.resolve().then(() => registration.lens.classify(input, operation)));
			result = await Promise.race([classified, stopped]);
		} catch (error) {
			if (signal.aborted) throw signal.reason;
			if (registration.lifetime.aborted) throw registration.lifetime.reason;
			if (timeoutOf(operation) !== void 0) throw new LensFailed(`the lens ran past lensTimeoutMs (${limits.timeoutMs} ms)`);
			if (error instanceof LensFailed) throw error;
			throw new LensFailed(`the lens failed: ${error instanceof Error ? error.message : String(error)}`);
		}
		if (read > limits.maxReadBytes) throw overBudget();
		const files = {};
		for (const [path, keep] of Object.entries(result.files)) if (byPath.has(path)) files[path] = keep;
		if (Buffer.byteLength(JSON.stringify(files)) > limits.maxResultBytes) throw new LensFailed(`the lens result exceeds maxCachedLensBytes (${limits.maxResultBytes} bytes)`);
		return files;
	} catch (e_1) {
		env_1.error = e_1;
		env_1.hasError = true;
	} finally {
		__disposeResources$2(env_1);
	}
}
/**
* Turn one run into frames: the latest progress whenever the lens reported some since the last frame, then the result.
* @param run - starts the run with the progress receiver.
* @returns progress frames, then one result frame.
* @throws the run's failure after its last progress frame.
*/
async function* lensFrames(run) {
	const reports = {
		latest: null,
		finished: false
	};
	const finished = () => reports.finished;
	let wake = Promise.withResolvers();
	const outcome = run((done, total) => {
		reports.latest = {
			done,
			total
		};
		wake.resolve();
	});
	const settled = outcome.then(() => {
		reports.finished = true;
	}, () => {
		reports.finished = true;
	});
	while (!finished()) {
		const current = wake;
		await Promise.race([current.promise, settled]);
		wake = Promise.withResolvers();
		const reported = reports.latest;
		reports.latest = null;
		if (reported !== null && !finished()) yield {
			kind: "progress",
			done: reported.done,
			total: reported.total
		};
	}
	yield {
		kind: "result",
		files: await outcome
	};
}
/** Lens results kept for later requests, at most `maxBytes` of them as JSON, the least recently used dropped first. */
var LensCache = class {
	maxBytes;
	entries = /* @__PURE__ */ new Map();
	bytes = 0;
	/** @param maxBytes - `maxCachedLensBytes`. */
	constructor(maxBytes) {
		this.maxBytes = maxBytes;
	}
	/**
	* Read a kept result, which becomes the most recently used.
	* @param key - the request's files, lens, and lens version.
	* @returns the result, or undefined when none is kept.
	*/
	get(key) {
		const entry = this.entries.get(key);
		if (entry === void 0) return void 0;
		this.entries.delete(key);
		this.entries.set(key, entry);
		return entry.files;
	}
	/**
	* Keep a result no larger than `maxBytes`, replacing one under the same key and dropping the least recently used
	* results until the rest fit.
	* @param key - the request's files, lens, and lens version.
	* @param files - the result.
	*/
	set(key, files) {
		const previous = this.entries.get(key);
		if (previous !== void 0) {
			this.entries.delete(key);
			this.bytes -= previous.bytes;
		}
		const bytes = Buffer.byteLength(JSON.stringify(files));
		this.entries.set(key, {
			files,
			bytes
		});
		this.bytes += bytes;
		for (const [oldest, entry] of this.entries) {
			if (this.bytes <= this.maxBytes) break;
			this.entries.delete(oldest);
			this.bytes -= entry.bytes;
		}
	}
};
//#endregion
//#region lib/types/lens-version.js
/**
* The version of a diff's files that a lens request names. The panel host and the changes view compute it alike, so a
* request refers to exactly the files its view shows.
*/
/**
* Name the files of one diff: equal versions describe the same paths with the same changes in the same order.
* @param files - the diff's files in display order.
* @returns 14 hexadecimal digits of a 53-bit hash over each path and change digest.
*/
function lensVersion(files) {
	let h1 = 3735928559;
	let h2 = 1103547991;
	for (const file of files) for (const text of [
		file.path,
		"\0",
		file.digest,
		""
	]) for (let index = 0; index < text.length; index += 1) {
		const code = text.charCodeAt(index);
		h1 = Math.imul(h1 ^ code, 2654435761);
		h2 = Math.imul(h2 ^ code, 1597334677);
	}
	h1 = Math.imul(h1 ^ h1 >>> 16, 2246822507) ^ Math.imul(h2 ^ h2 >>> 13, 3266489909);
	h2 = Math.imul(h2 ^ h2 >>> 16, 2246822507) ^ Math.imul(h1 ^ h1 >>> 13, 3266489909);
	return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
}
//#endregion
//#region lib/types/worktree.js
/** The worktree a Session requests before it starts: its record, its projection, and its creation. */
/** Plugin record type of worktree requests, withdrawals, and creations. */
const WORKTREE_RECORD = "plugin:client-ui-forge/worktree";
const EMPTY = {
	request: null,
	created: null,
	locked: false,
	stepped: false,
	restoring: false
};
const worktreeSchema = z$1.object({
	path: z$1.string().min(1),
	branch: z$1.string().min(1),
	from: z$1.string().min(1).nullable(),
	baseCommit: z$1.string().min(1),
	repositoryRoot: z$1.string().min(1)
}).strict();
const recordSchema = z$1.discriminatedUnion("action", [
	z$1.object({
		action: z$1.literal("request"),
		from: z$1.string().min(1).nullable(),
		name: z$1.string().min(1).exactOptional()
	}).strict(),
	z$1.object({ action: z$1.literal("cancel") }).strict(),
	z$1.object({
		action: z$1.literal("created"),
		worktree: worktreeSchema
	}).strict(),
	z$1.object({ action: z$1.literal("restoring") }).strict(),
	z$1.object({ action: z$1.literal("restored") }).strict()
]);
/**
* The `forgeWorktree` unit. `request` and `cancel` records change the request
* until the first `turn/start` or creation; the first creation of an open
* request applies until the first `step/start`, read from the worktree
* service's `plugin:worktree/created` record, or from the `created` record that
* earlier panels wrote. Records outside those periods leave the state
* unchanged. The unit also follows the Session's working directory, so
* clients, including the Session summary, see the created worktree only while
* that directory is the worktree or lies below it. Restoration records retain
* incomplete checkout recovery across reloads.
*/
const forgeWorktreeProjection = {
	key: "forgeWorktree",
	stateVersion: 8,
	stateSchema: z$1.object({
		request: z$1.object({
			from: z$1.string().min(1).nullable(),
			name: z$1.string().min(1).nullable()
		}).strict().nullable(),
		created: worktreeSchema.nullable(),
		locked: z$1.boolean(),
		stepped: z$1.boolean(),
		restoring: z$1.boolean(),
		cwd: z$1.string().min(1).nullable()
	}).strict(),
	init: (header) => ({
		...EMPTY,
		cwd: header.cwd ?? null
	}),
	apply,
	wire: {
		viewSchema: worktreeSchema.nullable(),
		view: (state) => state.created !== null && state.cwd !== null && within(state.created.path, state.cwd) ? state.created : null
	}
};
/**
* Whether `path` is `root` or lies below it.
* @param root - absolute directory.
* @param path - absolute path.
* @returns whether `root` contains `path`.
*/
function within(root, path) {
	const rest = relative(root, path);
	return rest === "" || rest !== ".." && !rest.startsWith(`..${sep}`) && !isAbsolute(rest);
}
/**
* The text of a failure: an Error's message, or else the thrown value as a string.
* @param error - what was thrown.
* @returns the text.
*/
function messageOf(error) {
	return error instanceof Error ? error.message : String(error);
}
function apply(state, event) {
	switch (event.type) {
		case "turn/start": return state.locked ? state : {
			...state,
			locked: true
		};
		case "step/start": return state.stepped ? state : {
			...state,
			stepped: true
		};
		case "workspace-root/change": return state.cwd === event.data.cwd ? state : {
			...state,
			cwd: event.data.cwd
		};
		default: return applyRecord(state, event);
	}
}
function applyRecord(state, event) {
	const record = pluginRecordOf(event);
	if (record?.type === CREATED_RECORD) {
		const created = createdWorktreeSchema.safeParse(record.data);
		return !created.success || state.created !== null || state.stepped || state.request === null ? state : {
			...state,
			created: {
				...created.data,
				from: state.request.from
			}
		};
	}
	if (record?.type !== "plugin:client-ui-forge/worktree") return state;
	const parsed = recordSchema.safeParse(record.data);
	if (!parsed.success) return state;
	const data = parsed.data;
	const settled = state.created !== null;
	switch (data.action) {
		case "request": return state.locked || settled ? state : {
			...state,
			request: {
				from: data.from,
				name: data.name ?? null
			}
		};
		case "cancel": return state.locked || settled || state.request === null ? state : {
			...state,
			request: null
		};
		case "created": return settled || state.stepped || state.request === null ? state : {
			...state,
			created: data.worktree
		};
		case "restoring": return !settled || state.restoring ? state : {
			...state,
			restoring: true
		};
		case "restored": return !state.restoring ? state : {
			...state,
			restoring: false
		};
		/* v8 ignore next -- closed WorktreeRecord action union exhaustiveness guard */
		default: return assertNever(data, "WorktreeRecord.action");
	}
}
/** A failed attempt to create a requested worktree; `cause` holds the worktree service's error. */
var CreationFailure = class extends Error {
	branch;
	phase;
	reason;
	/** Whether the branch or the checkout directory of that name already existed. */
	exists;
	/**
	* @param branch - branch the attempt created.
	* @param phase - step that failed.
	* @param reason - the worktree service's failure text.
	* @param cause - the worktree service's error.
	*/
	constructor(branch, phase, reason, cause) {
		super(`The requested worktree ${branch} could not be created`, { cause });
		this.branch = branch;
		this.phase = phase;
		this.reason = reason;
		this.name = "CreationFailure";
		this.exists = cause instanceof Error && cause.name === "WorktreeError" && "code" in cause && cause.code === "WORKTREE_ALREADY_EXISTS";
	}
};
/**
* The failure a waiting message shows for an attempt.
* @param error - what the attempt threw.
* @param from - base of the attempt, or null for HEAD.
* @param fetch - whether the attempt fetched its remote base branch first.
* @returns the failure.
*/
function failureOf(error, from, fetch) {
	return error instanceof CreationFailure ? {
		branch: error.branch,
		from,
		fetch,
		phase: error.phase,
		message: error.reason,
		exists: error.exists
	} : {
		branch: null,
		from,
		fetch,
		phase: fetch ? "fetch" : "prepare",
		message: messageOf(error),
		exists: false
	};
}
/**
* Creates requested worktrees, one attempt per call on the requested branch
* name or on a new generated one, fetching a remote-tracking base branch
* first unless the attempt skips it, and holds the turn of a message while
* the Session's worktree is not ready.
* A hold is maintenance of the Session's Agent that starts while the message
* enters the inbox, before the delivery wakes the Agent, so the Agent starts
* the message's turn once the hold ends. A creation hold makes an attempt
* and, after a failed or stopped one, waits for another attempt or for the
* request to be withdrawn; a restoration hold checks the worktree the Session
* works in and, when it is gone, waits until it is restored or left. The
* Agent's cancellation and the panel's stop end a hold. The first step
* proposal of a Session whose request is still open also creates the
* worktree, which covers a message no hold took. The worktree service enters
* the created checkout and queues its directory notice; at a step proposal
* the notice joins the proposed messages so the first request already names
* the new directory, a proposal without messages leaves it queued, and a
* failure ends the turn with the request still open. A failed attempt may
* leave its branch or checkout behind.
*/
var WorktreeCreations = class {
	ctx;
	states;
	prefix;
	changed;
	live = /* @__PURE__ */ new Map();
	restorations = /* @__PURE__ */ new Map();
	failures = /* @__PURE__ */ new Map();
	holds = /* @__PURE__ */ new Map();
	lifetime = new AbortController();
	pending = /* @__PURE__ */ new Set();
	/** Stop admission, cancel operations, and wait for their final callbacks. */
	dispose;
	/**
	* @param ctx - context that optionally provides `worktrees`.
	* @param states - reads the `forgeWorktree` projection of a Session.
	* @param prefix - branch name prefix that `generatedWorktreeName` combines with the Session id and random digits.
	* @param changed - called after the creation or restoration of a Session starts, changes phase, or ends, after its
	* failure changes, and after a wait starts or ends.
	*/
	constructor(ctx, states, prefix, changed) {
		this.ctx = ctx;
		this.states = states;
		this.prefix = prefix;
		this.changed = changed;
		ctx.on("agent/pre-step", async ({ agent, step, signal }, next) => await this.preStep(agent, step, signal, next));
		this.dispose = ctx.effect(() => async () => {
			this.lifetime.abort(/* @__PURE__ */ new Error("The forge panel stopped"));
			await Promise.allSettled(this.pending);
		}, "forge-panel: stop worktree operations");
	}
	/**
	* Read the running creation of a Session.
	* @param session - Session to read.
	* @returns the running creation, or null.
	*/
	of(session) {
		return this.live.get(session) ?? null;
	}
	/**
	* Read the running restoration of a Session.
	* @param session - Session to read.
	* @returns the running restoration, or null.
	*/
	restorationOf(session) {
		return this.restorations.get(session) ?? null;
	}
	/**
	* Read the failed attempt that a waiting message saw last.
	* @param session - Session to read.
	* @returns the failure, or null.
	*/
	failureOf(session) {
		return this.failures.get(session) ?? null;
	}
	/**
	* Read what a message of a Session waits for before its turn starts.
	* @param session - Session to read.
	* @returns the creation or restoration the message waits for, or null while none waits.
	*/
	waitingOf(session) {
		const hold = this.holds.get(session);
		if (hold === void 0 || hold.kind === "restoration" && !hold.waiting) return null;
		return hold.kind;
	}
	/**
	* Forget the failure of a Session whose request changes or is withdrawn; the record of that change republishes the panel.
	* @param session - Session whose failure no longer applies.
	*/
	forget(session) {
		this.failures.delete(session);
	}
	/**
	* Hold the turn of a message entering the inbox of a Session whose
	* requested worktree does not exist yet, and create the worktree. Call it
	* while the message enters, before the delivery wakes the Agent. A Session
	* already held, or an Agent with other work, gets no new hold.
	* @param agent - Agent of the Session.
	*/
	holdCreation(agent) {
		this.hold(agent, {
			kind: "creation",
			stop: void 0,
			next: void 0
		}, (hold, signal) => this.runCreation(agent, hold, signal));
	}
	/**
	* Hold the turn of a message entering the inbox of a Session that works in
	* its created worktree while `check` decides whether that worktree is gone,
	* and until it is restored or left when it is. Call it while the message
	* enters, before the delivery wakes the Agent. A Session already held, or an
	* Agent with other work, gets no new hold.
	* @param agent - Agent of the Session.
	* @param check - answers whether the worktree is gone; a rejection lets the message go on.
	*/
	holdRestoration(agent, check) {
		this.hold(agent, {
			kind: "restoration",
			waiting: false,
			next: void 0
		}, (hold, signal) => this.runRestoration(agent, hold, check, signal));
	}
	/**
	* Make another attempt for the message that waits after a failed or stopped one.
	* @param session - Session whose message waits.
	* @param fetch - false skips fetching a remote-tracking base branch for this attempt, which then starts from the
	* commit last fetched.
	* @returns whether a waiting message without a running attempt took the decision.
	*/
	retry(session, fetch) {
		const hold = this.holds.get(session);
		if (hold?.kind !== "creation" || hold.next === void 0) return false;
		hold.next.resolve({
			kind: "retry",
			fetch
		});
		return true;
	}
	/**
	* Read the request again after it changed: a request that no longer asks for a worktree lets the waiting message
	* go on, and a request that still does keeps it waiting for another attempt.
	* @param session - Session whose request changed.
	*/
	recheck(session) {
		const hold = this.holds.get(session);
		if (hold?.kind !== "creation") return;
		const state = this.states.stateOf(session);
		if (state.request === null || state.created !== null || state.locked) hold.next?.resolve({ kind: "recheck" });
	}
	/**
	* Run work on the removed worktree a message waits for, inside the wait; its success lets the message go on.
	* @param session - Session whose message waits.
	* @param work - restores or leaves the worktree.
	* @returns the work's outcome, or undefined when no message waits for the removed worktree.
	*/
	within(session, work) {
		const hold = this.holds.get(session);
		if (hold?.kind !== "restoration" || hold.next === void 0) return void 0;
		const done = Promise.withResolvers();
		hold.next.resolve({
			work,
			done
		});
		return done.promise;
	}
	/**
	* Stop the running attempt a message waits for; the message keeps waiting
	* with the request still open. Without such an attempt the Session is unchanged.
	* @param session - Session whose attempt stops.
	*/
	stop(session) {
		const hold = this.holds.get(session);
		if (hold?.kind === "creation") hold.stop?.abort(/* @__PURE__ */ new Error("The worktree creation was stopped"));
	}
	/**
	* Check the removed worktree of a Session out again through the worktree
	* service; the running restoration is readable through
	* {@link WorktreeCreations.restorationOf} until it ends.
	* @param agent - Agent of the Session.
	* @param worktrees - the worktree service.
	* @param created - the worktree the Session created.
	* @param signal - cancellation of the restoration.
	* @param restored - runs once the checkout is back, before the restoration ends, so both changes publish together.
	* @param available - checks whether the recorded checkout is already usable, within this operation's lifetime.
	* @throws the worktree service's error when the restoration fails; the cancellation reason once `signal` aborts.
	*/
	async restore(agent, worktrees, created, signal, restored, available) {
		await this.run(signal, async (operation) => {
			const usable = await available(operation);
			operation.throwIfAborted();
			if (!usable) await this.restoreCheckout(agent, worktrees, created, operation, restored);
		});
	}
	async restoreCheckout(agent, worktrees, created, signal, restored) {
		const session = agent.session;
		appendPluginRecord(session, WORKTREE_RECORD, { action: "restoring" });
		try {
			await worktrees.restore(agent, created, signal, (phase) => {
				this.restorations.set(session, { phase });
				this.changed(session);
			});
			signal.throwIfAborted();
			appendPluginRecord(session, WORKTREE_RECORD, { action: "restored" });
			restored();
		} finally {
			this.restorations.delete(session);
			this.changed(session);
		}
	}
	/**
	* Create a Session's requested worktree on the requested branch name, or on a
	* new generated one, enter it, and record it on the Session. The running
	* creation is readable through {@link WorktreeCreations.of} until the record
	* exists or the attempt fails.
	* @param agent - Agent of the Session.
	* @param request - base, or null for HEAD of the current checkout, and branch name, or null to generate one.
	* @param signal - cancellation of the attempt.
	* @param held - whether a message waits for the creation before its turn starts.
	* @param fetch - whether the attempt fetches its base first; true only for a remote-tracking base branch.
	* @returns the created worktree.
	* @throws {@link CreationFailure} when the attempt fails; the cancellation reason once `signal` aborts.
	*/
	async create(agent, request, signal, held, fetch) {
		return await this.run(signal, (operation) => this.createCheckout(agent, request, operation, held, fetch));
	}
	async createCheckout(agent, { from, name }, signal, held, fetch) {
		const worktrees = this.ctx.get("worktrees");
		if (worktrees === void 0) throw new Error("No worktree service is mounted");
		const session = agent.session;
		let status = {
			phase: fetch ? "fetch" : "prepare",
			branch: name ?? generatedWorktreeName(this.prefix, session.id),
			from,
			fetch,
			held
		};
		this.failures.delete(session);
		this.live.set(session, status);
		this.changed(session);
		try {
			let created;
			try {
				const request = {
					name: status.branch,
					...from === null ? {} : { from },
					...fetch ? { fetch } : {}
				};
				created = await worktrees.create(agent, request, signal, (phase) => {
					status = {
						...status,
						phase
					};
					this.live.set(session, status);
					this.changed(session);
				});
			} catch (error) {
				signal.throwIfAborted();
				throw new CreationFailure(status.branch, status.phase, messageOf(error), error);
			}
			signal.throwIfAborted();
			return created;
		} finally {
			this.live.delete(session);
			this.changed(session);
		}
	}
	/**
	* Run a hold as maintenance of the Agent, which latches the delivery's wake until the hold ends.
	* @param agent - Agent of the Session.
	* @param hold - the hold's state.
	* @param body - waits for the worktree; settles once the message may go on.
	*/
	hold(agent, hold, body) {
		if (this.lifetime.signal.aborted) return;
		const session = agent.session;
		if (this.holds.has(session)) return;
		let task;
		try {
			task = agent.runMaintenance(async (maintenance) => {
				await Promise.resolve();
				try {
					await body(hold, AbortSignal.any([maintenance, this.lifetime.signal]));
				} catch (error) {} finally {
					this.holds.delete(session);
					this.failures.delete(session);
					this.changed(session);
				}
			});
		} catch (error) {
			return;
		}
		this.holds.set(session, hold);
		this.join(task);
	}
	async run(signal, body) {
		const operation = AbortSignal.any([signal, this.lifetime.signal]);
		operation.throwIfAborted();
		return await this.join(body(operation));
	}
	async join(task) {
		this.pending.add(task);
		try {
			return await task;
		} finally {
			this.pending.delete(task);
		}
	}
	/**
	* Make attempts until one creates the worktree or the request no longer asks
	* for one, waiting for a decision after each failed or stopped attempt.
	*/
	async runCreation(agent, hold, signal) {
		const session = agent.session;
		let skipFetch = false;
		for (;;) {
			const state = this.states.stateOf(session);
			if (state.request === null || state.created !== null || state.locked) return;
			const stop = new AbortController();
			hold.stop = stop;
			const fetch = !skipFetch && isRemoteRef(state.request.from);
			try {
				await this.create(agent, state.request, AbortSignal.any([signal, stop.signal]), true, fetch);
				return;
			} catch (error) {
				signal.throwIfAborted();
				if (stop.signal.aborted) this.failures.delete(session);
				else this.failures.set(session, failureOf(error, state.request.from, fetch));
				this.changed(session);
			} finally {
				hold.stop = void 0;
			}
			const decision = await this.wait(hold, signal);
			if (decision.kind === "recheck") return;
			skipFetch = !decision.fetch;
		}
	}
	/** Check the worktree the Session works in and, when it is gone, run the work that restores or leaves it until one succeeds. */
	async runRestoration(agent, hold, check, signal) {
		let missing;
		try {
			missing = await check(signal);
		} catch (error) {
			signal.throwIfAborted();
			return;
		}
		if (missing === null) return;
		hold.waiting = true;
		this.changed(agent.session);
		for (;;) {
			const { work, done } = await this.wait(hold, signal);
			try {
				await work(agent, signal);
			} catch (error) {
				done.reject(error);
				signal.throwIfAborted();
				continue;
			}
			done.resolve();
			return;
		}
	}
	/** Wait for the next decision on a hold; rejects with the abort reason once `signal` aborts. */
	async wait(hold, signal) {
		signal.throwIfAborted();
		const next = Promise.withResolvers();
		hold.next = next;
		const abort = () => {
			next.reject(signal.reason);
		};
		signal.addEventListener("abort", abort, { once: true });
		try {
			return await next.promise;
		} finally {
			signal.removeEventListener("abort", abort);
			hold.next = void 0;
		}
	}
	async preStep(agent, step, signal, next) {
		const state = this.states.stateOf(agent.session);
		if (step !== 1 || state.request === null || state.created !== null || state.stepped) return await next();
		await this.create(agent, state.request, signal, false, isRemoteRef(state.request.from));
		const decision = await next();
		if (decision.kind === "reject" || decision.messages.length === 0) return decision;
		const notices = agent.inbox.nextStep.filter((message) => message.source.kind === "working-directory");
		for (const notice of notices) agent.inbox.remove(notice.id);
		return notices.length === 0 ? decision : {
			...decision,
			messages: [...decision.messages, ...notices]
		};
	}
};
//#endregion
//#region lib/types/panel.js
/** Live panel state of one followed Session, shared by all of its followers. */
var __addDisposableResource$1 = function(env, value, async) {
	if (value !== null && value !== void 0) {
		if (typeof value !== "object" && typeof value !== "function") throw new TypeError("Object expected.");
		var dispose, inner;
		if (async) {
			if (!Symbol.asyncDispose) throw new TypeError("Symbol.asyncDispose is not defined.");
			dispose = value[Symbol.asyncDispose];
		}
		if (dispose === void 0) {
			if (!Symbol.dispose) throw new TypeError("Symbol.dispose is not defined.");
			dispose = value[Symbol.dispose];
			if (async) inner = dispose;
		}
		if (typeof dispose !== "function") throw new TypeError("Object not disposable.");
		if (inner) dispose = function() {
			try {
				inner.call(this);
			} catch (e) {
				return Promise.reject(e);
			}
		};
		env.stack.push({
			value,
			dispose,
			async
		});
	} else if (async) env.stack.push({ async: true });
	return value;
};
var __disposeResources$1 = (function(SuppressedError) {
	return function(env) {
		function fail(e) {
			env.error = env.hasError ? new SuppressedError(e, env.error, "An error was suppressed during disposal.") : e;
			env.hasError = true;
		}
		var r, s = 0;
		function next() {
			while (r = env.stack.pop()) try {
				if (!r.async && s === 1) return s = 0, env.stack.push(r), Promise.resolve().then(next);
				if (r.dispose) {
					var result = r.dispose.call(r.value);
					if (r.async) return s |= 2, Promise.resolve(result).then(next, function(e) {
						fail(e);
						return next();
					});
				} else s |= 1;
			} catch (e) {
				fail(e);
			}
			if (s === 1) return env.hasError ? Promise.reject(env.error) : Promise.resolve();
			if (env.hasError) throw env.error;
		}
		return next();
	};
})(typeof SuppressedError === "function" ? SuppressedError : function(error, suppressed, message) {
	var e = new Error(message);
	return e.name = "SuppressedError", e.error = error, e.suppressed = suppressed, e;
});
/**
* Panel state of one Session. Construction starts the first checkout
* inspection and watches the Session's change requests. A panel given what the
* previous panel of the Session kept publishes that state first, with the
* current bindings and worktree facts, unless the Session has moved to another
* directory. Inspections run one at
* a time; a request that arrives during one runs once more after it, and a
* result for a directory the Session has since left is dropped. A sign-in
* probe runs when an inspection recognizes a new code host, after the first
* inspection of a panel whose kept probe did not find the host ready, on
* `refresh`, on `revisit` while the host is not ready, and once when status
* reads on a host shown as ready start to be refused as unauthenticated;
* a probe result for a host the panel no longer shows is dropped. Each change
* request keeps the latest snapshot a poll returned while later polls fail.
* When an inspection finds an upstream branch on a remote a provider
* recognizes, the open change requests of that branch are bound as discovered,
* once per remote and branch until a refresh, or until a panel starts or is
* revisited while the Session shows no change request. The
* worktree facts follow the `forgeWorktree` projection, the live creation, and the last failed one;
* each inspection also decides whether the Session's sandbox can write the
* checkout and its shared Git directory, which a new worktree needs, whether
* the worktree the Session created and works in is gone, and how many lines
* the `branch` scope changes; a measurement that fails leaves that null.
*/
var SessionPanel = class {
	ctx;
	config;
	session;
	worktreeStates;
	creations;
	reviewRevision;
	onIdle;
	current;
	followers = /* @__PURE__ */ new Set();
	lifetime = new AbortController();
	tasks = /* @__PURE__ */ new Set();
	stopWatching;
	snapshots = /* @__PURE__ */ new Map();
	blocker = null;
	missing = null;
	inspection = null;
	rerun = null;
	/** Remote URL and branch of the upstream that the last branch lookup covered, until the next lookup is due. */
	discovered = null;
	/** Whether the readiness the panel started with must be probed again after its first inspection. */
	unconfirmed = false;
	/** Whether a refused status read already started a sign-in probe, until no status read on the host is refused. */
	questioned = false;
	/**
	* @param ctx - service context that provides the forge, Session, directory, and process services.
	* @param config - Git limits, the sign-in probe deadline, and the worktree branch name prefix.
	* @param session - Session the panel describes.
	* @param worktreeStates - reads the `forgeWorktree` projection of the Session.
	* @param creations - reads the running creation and restoration, the last failed creation, and what a message of the
	* Session waits for.
	* @param reviewRevision - reads how many review changes were announced for a change request.
	* @param kept - what the previous panel of the Session kept, when there was one.
	* @param onIdle - called when the last follower leaves.
	*/
	constructor(ctx, config, session, worktreeStates, creations, reviewRevision, kept, onIdle) {
		this.ctx = ctx;
		this.config = config;
		this.session = session;
		this.worktreeStates = worktreeStates;
		this.creations = creations;
		this.reviewRevision = reviewRevision;
		this.onIdle = onIdle;
		const directory = ctx.workingDirectory.get(session);
		const start = kept?.state.directory === directory ? kept : void 0;
		if (start !== void 0) {
			for (const [url, snapshot] of start.snapshots) this.snapshots.set(url, snapshot);
			this.blocker = start.blocker;
			this.missing = start.missing;
			this.unconfirmed = start.state.readiness?.state !== "ready";
		}
		const changeRequests = this.entries(ctx.forgeSession.changeRequests(session));
		if (start !== void 0 && changeRequests.length > 0) this.discovered = start.discovered;
		this.current = start === void 0 ? {
			directory,
			checkout: { state: "pending" },
			repository: null,
			readiness: null,
			changeRequests,
			worktree: this.worktree(),
			local: null
		} : {
			...start.state,
			changeRequests,
			worktree: this.worktree()
		};
		this.stopWatching = ctx.forgeSession.watch(session, (latest) => {
			this.publish({
				...this.current,
				changeRequests: this.entries(latest)
			});
			this.confirmSignIn(latest);
		}, { maxAgeMs: config.statusMaxAgeMs });
		this.inspect();
	}
	/**
	* Name what the next panel of the Session starts from.
	* @returns the last published state and what the inspections and status polls found.
	*/
	keep() {
		return {
			state: this.current,
			snapshots: this.snapshots,
			blocker: this.blocker,
			missing: this.missing,
			discovered: this.discovered
		};
	}
	/**
	* Yield the current state, then each later state, until `signal` aborts or the panel stops.
	* @param signal - ends this follower.
	* @returns the states in publication order; intermediate states may be skipped.
	*/
	async *follow(signal) {
		let wake;
		const notify = () => {
			wake?.();
		};
		this.followers.add(notify);
		signal.addEventListener("abort", notify);
		this.lifetime.signal.addEventListener("abort", notify);
		try {
			let delivered;
			while (!signal.aborted && !this.lifetime.signal.aborted) {
				if (this.current !== delivered) {
					delivered = this.current;
					yield delivered;
					continue;
				}
				await new Promise((resolve) => {
					wake = resolve;
				});
				wake = void 0;
			}
		} finally {
			this.followers.delete(notify);
			signal.removeEventListener("abort", notify);
			this.lifetime.signal.removeEventListener("abort", notify);
			if (this.followers.size === 0) this.onIdle();
		}
	}
	/**
	* React to one committed event of the Session: a directory change moves the
	* panel and reinspects; a tool result reinspects, because the tool may have
	* changed the checkout; a sandbox mode change reinspects, because it decides
	* whether a worktree can be created; the first turn, the first step, and
	* worktree records update the worktree facts.
	* @param event - committed Session event.
	*/
	observe(event) {
		if (event.type === "workspace-root/change") {
			this.publish({
				...this.current,
				directory: event.data.cwd,
				checkout: { state: "pending" },
				local: null
			});
			this.inspect();
		} else if (event.type === "tool/result" || event.type === "sandbox/mode") this.inspect();
		else if (event.type === "turn/start" || event.type === "step/start" || pluginRecordOf(event)?.type === "plugin:client-ui-forge/worktree") this.updateWorktree();
	}
	/** Republish the worktree facts when they changed, such as after a creation moved or a worktree service appeared or left. */
	updateWorktree() {
		const worktree = this.worktree();
		if (!sameWorktree(worktree, this.current.worktree)) this.publish({
			...this.current,
			worktree
		});
	}
	/** Forget the missing worktree once it was checked out again; the next publication carries it, and a reinspection confirms it. */
	restored() {
		this.missing = null;
	}
	/** Reinspect the checkout, such as after its directory was created again. */
	reinspect() {
		this.inspect();
	}
	/**
	* Check again whether the worktree the Session works in is gone, publishing a change.
	* @param signal - cancellation of the check.
	* @returns the unavailable worktree, or null for a valid checkout or a Session working elsewhere.
	* @throws when the filesystem or Git cannot answer.
	*/
	async checkMissing(signal) {
		const directory = this.current.directory;
		const state = this.worktreeStates.stateOf(this.session);
		const missing = await missingWorktree(this.ctx, this.config, this.session, state, directory, AbortSignal.any([signal, this.lifetime.signal]));
		if (this.current.directory === directory) {
			this.missing = missing;
			this.updateWorktree();
		}
		return missing;
	}
	/**
	* Reinspect the checkout, probe sign-in again, and poll every bound change request at once.
	* @returns settles once the inspection and the sign-in probe have ended; each poll publishes its result when it finishes.
	*/
	async refresh() {
		this.discovered = null;
		const inspection = this.inspect();
		const probe = this.current.repository === null ? void 0 : this.probe(this.current.repository);
		for (const entry of this.current.changeRequests) if (entry.ref !== null) this.ctx.forge.refresh(entry.ref);
		await Promise.all([inspection, probe]);
	}
	/**
	* Bring the panel up to date after its surface showed again: reinspect the checkout, poll each bound change request
	* whose latest poll is older than `statusMaxAgeMs`, probe sign-in again unless the last probe found the host ready,
	* and let the inspection look the upstream branch up again while the Session shows no change request.
	* @returns settles once the inspection and the sign-in probe have ended; each poll publishes its result when it finishes.
	*/
	async revisit() {
		if (this.current.changeRequests.length === 0) this.discovered = null;
		const inspection = this.inspect();
		const { repository, readiness } = this.current;
		const probe = repository !== null && readiness !== null && readiness.state !== "ready" ? this.probe(repository) : void 0;
		for (const entry of this.current.changeRequests) if (entry.ref !== null) this.ctx.forge.refresh(entry.ref, { maxAgeMs: this.config.statusMaxAgeMs });
		await Promise.all([inspection, probe]);
	}
	/** Publish the review revisions of the bound change requests after a review change was announced. */
	reviewChanged() {
		this.publish({
			...this.current,
			changeRequests: this.entries(this.ctx.forgeSession.changeRequests(this.session))
		});
	}
	/**
	* Stop inspections, probes, and the change request watch, end every follower, and wait for pending work.
	* @returns settles once pending inspections and probes have ended.
	*/
	async dispose() {
		this.lifetime.abort();
		this.stopWatching();
		await Promise.allSettled(this.tasks);
	}
	entries(changeRequests) {
		return changeRequests.map((entry) => {
			if (entry.update !== null && "snapshot" in entry.update) this.snapshots.set(entry.url, entry.update.snapshot);
			const reviewRevision = entry.ref === null ? 0 : this.reviewRevision(entry.ref);
			const forge = entry.ref === null ? null : this.ctx.forge.describe(entry.ref.repository.forge) ?? null;
			return {
				...entry,
				forge,
				snapshot: this.snapshots.get(entry.url) ?? null,
				reviewRevision
			};
		});
	}
	worktree() {
		const state = this.worktreeStates.stateOf(this.session);
		return {
			editable: this.ctx.get("worktrees") !== void 0 && !state.locked && state.created === null,
			blocker: this.blocker,
			namePrefix: this.config.worktreePrefix,
			request: state.request,
			created: state.created,
			creation: this.creations.of(this.session),
			failure: this.creations.failureOf(this.session),
			missing: this.missing,
			restoration: this.creations.restorationOf(this.session),
			waiting: this.creations.waitingOf(this.session)
		};
	}
	publish(next) {
		if (isDeepStrictEqual(next, this.current)) return;
		this.current = next;
		for (const notify of [...this.followers]) notify();
	}
	/** Track `task` for disposal; the returned promise resolves once it settles, whatever the outcome. */
	run(task) {
		this.tasks.add(task);
		const settle = () => {
			this.tasks.delete(task);
		};
		return task.then(settle, settle);
	}
	/**
	* Inspect the checkout, one inspection at a time; calls during an
	* inspection share one trailing rerun.
	* @returns resolves once an inspection that started after the call has ended.
	*/
	inspect() {
		if (this.lifetime.signal.aborted) return Promise.resolve();
		if (this.inspection === null) {
			this.inspection = this.run(this.inspectOnce()).then(() => {
				this.inspection = null;
			});
			return this.inspection;
		}
		this.rerun ??= this.inspection.then(() => {
			this.rerun = null;
			return this.inspect();
		});
		return this.rerun;
	}
	async inspectOnce() {
		const directory = this.current.directory;
		let checkout;
		let repository = null;
		let blocker = null;
		let local = null;
		let upstream = null;
		try {
			const inspection = await inspectCheckout(this.ctx, this.config, this.session, directory, this.lifetime.signal);
			if (inspection === void 0) {
				checkout = { state: "none" };
				blocker = "not-git";
			} else {
				checkout = {
					state: "ready",
					checkout: inspection.checkout
				};
				repository = this.recognize(inspection);
				upstream = this.upstreamOf(inspection);
				blocker = await this.blockerOf(inspection);
				local = await this.localOf(inspection);
			}
		} catch (error) {
			checkout = {
				state: "failed",
				message: error instanceof Error ? error.message : String(error)
			};
		}
		let missing = null;
		try {
			missing = await missingWorktree(this.ctx, this.config, this.session, this.worktreeStates.stateOf(this.session), directory, this.lifetime.signal);
		} catch (_worktreeUnreadable) {}
		if (this.lifetime.signal.aborted || this.current.directory !== directory) return;
		this.blocker = blocker;
		this.missing = missing;
		const sameHost = repository !== null && this.current.repository !== null && hostOf(repository) === hostOf(this.current.repository);
		const readiness = sameHost ? this.current.readiness : null;
		this.publish({
			...this.current,
			checkout,
			repository,
			readiness,
			worktree: this.worktree(),
			local
		});
		if (repository !== null && (!sameHost || this.unconfirmed)) this.probe(repository);
		this.unconfirmed = false;
		if (upstream !== null) this.discover(upstream);
	}
	/** The upstream branch with the first URL of its remote that a provider recognizes. */
	upstreamOf(inspection) {
		const tracked = upstreamBranch(inspection.upstream, inspection.remotes);
		const remote = tracked?.remote.urls.find((url) => this.ctx.forge.repositoryFromRemote(url) !== void 0);
		return tracked === void 0 || remote === void 0 ? null : {
			remote,
			branch: tracked.branch
		};
	}
	/** Bind the open change requests of the upstream branch, once per remote and branch until a refresh. */
	discover(upstream) {
		const key = `${upstream.remote}\n${upstream.branch}`;
		if (this.discovered === key) return;
		this.discovered = key;
		this.run(this.ctx.forgeSession.discoverBranch(this.session, upstream.remote, upstream.branch));
	}
	/** Decide whether the Session's sandbox lets the worktree service write the checkout and its shared Git directory. */
	async blockerOf(inspection) {
		const policy = this.ctx.sandboxPolicy.resolve({ session: this.session });
		if (policy.mode === "danger-full-access") return null;
		if (policy.mode === "read-only") return "read-only";
		const root = this.ctx.fs.processPath(await this.ctx.fs.resolve(policy.workspaceRoot, { signal: this.lifetime.signal }));
		const granted = [root, ...policy.additionalWritableRoots ?? []].some((directory) => within(directory, inspection.commonDir));
		return within(root, inspection.checkout.root) && granted ? null : "outside-writable-root";
	}
	/** Measure the `branch` scope; a failed measurement only hides the local changes row. */
	async localOf(inspection) {
		try {
			return await localChanges(this.ctx, this.config, this.session, inspection, this.worktree().created, this.lifetime.signal);
		} catch (_error) {
			return null;
		}
	}
	recognize(inspection) {
		for (const remote of remoteOrder(inspection.upstream, inspection.remotes)) for (const url of remote.urls) {
			const repository = this.ctx.forge.repositoryFromRemote(url);
			if (repository !== void 0) return repository;
		}
		return null;
	}
	/**
	* Probe sign-in again when a status read on the host the panel shows as ready was refused as unauthenticated, once
	* until a status read on that host is no longer refused.
	*/
	confirmSignIn(changeRequests) {
		const { repository, readiness } = this.current;
		if (repository === null) return;
		if (!changeRequests.some((entry) => entry.ref !== null && hostOf(entry.ref.repository) === hostOf(repository) && entry.update !== null && "failure" in entry.update && entry.update.failure.code === "unauthenticated")) {
			this.questioned = false;
			return;
		}
		if (this.questioned || readiness?.state !== "ready") return;
		this.questioned = true;
		this.publish({
			...this.current,
			readiness: null
		});
		this.probe(repository);
	}
	/** Probe sign-in on the repository's host; resolves once the probe has ended. */
	probe(repository) {
		const host = hostOf(repository);
		return this.run((async () => {
			let readiness;
			try {
				const env_1 = {
					stack: [],
					error: void 0,
					hasError: false
				};
				try {
					const timeout = __addDisposableResource$1(env_1, deadline(this.lifetime.signal, this.config.readinessTimeoutMs, "FORGE_PANEL_READINESS_TIMEOUT"), false);
					readiness = await this.ctx.forge.readiness(repository, timeout.signal);
				} catch (e_1) {
					env_1.error = e_1;
					env_1.hasError = true;
				} finally {
					__disposeResources$1(env_1);
				}
			} catch (error) {
				readiness = {
					state: "unavailable",
					message: error instanceof Error ? error.message : String(error),
					signIn: null
				};
			}
			if (this.lifetime.signal.aborted || this.current.repository === null || hostOf(this.current.repository) !== host) return;
			this.publish({
				...this.current,
				readiness
			});
		})());
	}
};
function sameWorktree(left, right) {
	return left.editable === right.editable && left.blocker === right.blocker && left.request === right.request && left.created === right.created && left.creation === right.creation && left.failure === right.failure && left.missing?.branchExists === right.missing?.branchExists && left.restoration === right.restoration && left.waiting === right.waiting;
}
/**
* Decide whether a Session works inside the worktree it created while that
* worktree's directory is gone, and whether its branch still exists.
* @param ctx - context that provides `fs` and the process services.
* @param config - Git limits.
* @param session - Session to check.
* @param state - recorded worktree and restoration completion.
* @param directory - the Session's current directory.
* @param signal - cancellation of the check.
* @returns the unavailable worktree, or null for a valid checkout or a Session working elsewhere.
* @throws when the filesystem or Git cannot answer.
*/
async function missingWorktree(ctx, config, session, state, directory, signal) {
	const created = state.created;
	if (created === null || !within(created.path, directory)) return null;
	if (!state.restoring && await ctx.fs.lstat(created.path, void 0, signal) !== void 0) {
		const git = gitIn(ctx, config, session, created.path, signal);
		const top = await git("rev-parse", ["rev-parse", "--show-toplevel"], [0, 128]);
		if (top.exitCode === 0) {
			const target = await ctx.fs.resolve(created.path, { signal });
			if ((await ctx.fs.resolve(top.stdout.replace(/\r?\n$/, ""), {
				cwd: created.path,
				signal
			})).targetKey === target.targetKey) {
				const common = await git("common-dir", [
					"rev-parse",
					"--path-format=absolute",
					"--git-common-dir"
				]);
				const source = await gitIn(ctx, config, session, created.repositoryRoot, signal, created.repositoryRoot)("common-dir", [
					"rev-parse",
					"--path-format=absolute",
					"--git-common-dir"
				]);
				const actual = await ctx.fs.resolve(common.stdout.replace(/\r?\n$/, ""), {
					cwd: created.path,
					signal
				});
				const expected = await ctx.fs.resolve(source.stdout.replace(/\r?\n$/, ""), {
					cwd: created.repositoryRoot,
					signal
				});
				if (actual.targetKey === expected.targetKey) return null;
			}
		}
	}
	try {
		return { branchExists: await hasBranch(ctx, config, session, created.repositoryRoot, created.branch, signal) };
	} catch (error) {
		signal.throwIfAborted();
		if (!state.restoring) throw error;
		return { branchExists: null };
	}
}
function hostOf(repository) {
	return `${repository.forge}:${repository.host}`;
}
//#endregion
//#region lib/types/patch-cache.js
/**
* Change request patches kept in memory with the repository attributes read beside them, so the changes view reads
* neither from the code host again while a change request keeps its head commit and base branch.
*/
/**
* One patch per change request, bounded by the total UTF-8 size of the kept
* patches and their attributes; the least recently read patch leaves first.
*/
var PatchCache = class {
	maxBytes;
	entries = /* @__PURE__ */ new Map();
	bytes = 0;
	/** @param maxBytes - most UTF-8 bytes kept together; a larger patch is not kept. */
	constructor(maxBytes) {
		this.maxBytes = maxBytes;
	}
	/**
	* Read the patch kept for a change request at a version, marking it the most recently read.
	* @param key - the change request.
	* @param version - head commit and base branch the reader needs.
	* @returns the patch and its attributes, or undefined when none is kept at that version.
	*/
	get(key, version) {
		const entry = this.entries.get(key);
		if (entry?.version !== version) return void 0;
		this.entries.delete(key);
		this.entries.set(key, entry);
		return entry.value;
	}
	/**
	* Keep a patch in place of the change request's earlier one, then drop the
	* least recently read patches until the rest fit within `maxBytes`.
	* @param key - the change request.
	* @param version - head commit and base branch the patch was read at.
	* @param value - the patch and its attributes.
	*/
	set(key, version, value) {
		this.remove(key);
		const bytes = Buffer$1.byteLength(value.patch) + Buffer$1.byteLength(value.attributes);
		if (bytes > this.maxBytes) return;
		this.entries.set(key, {
			version,
			value,
			bytes
		});
		this.bytes += bytes;
		for (const oldest of this.entries.keys()) {
			if (this.bytes <= this.maxBytes) break;
			this.remove(oldest);
		}
	}
	remove(key) {
		const entry = this.entries.get(key);
		if (entry === void 0) return;
		this.entries.delete(key);
		this.bytes -= entry.bytes;
	}
};
//#endregion
//#region lib/types/review-cache.js
/**
* Review reads of change requests kept in memory: the review threads and the viewed marks. The changes view reads
* them from the code host again only after the version they were read at changes, the kept read reaches its age
* limit, or a write drops it.
*/
/**
* One read of one kind per change request, bounded by age and by the total UTF-8 size of the kept reads as JSON; the
* least recently read change request leaves first. A read that started before a drop or an amendment of any change
* request is not kept, so a read made before a write never replaces what the write left.
*/
var ReviewCache = class {
	maxBytes;
	maxAgeMs;
	entries = /* @__PURE__ */ new Map();
	bytes = 0;
	/** Number of drops and amendments so far. */
	writes = 0;
	/**
	* @param maxBytes - most UTF-8 bytes kept together; a larger read is not kept.
	* @param maxAgeMs - age in milliseconds at which a kept read is no longer returned.
	*/
	constructor(maxBytes, maxAgeMs) {
		this.maxBytes = maxBytes;
		this.maxAgeMs = maxAgeMs;
	}
	/**
	* Read what is kept for a change request at a version while it is younger than the age limit, marking it the most
	* recently read.
	* @param key - the change request.
	* @param version - the version the reader needs.
	* @param now - current epoch milliseconds.
	* @returns the kept read, or undefined when none is kept at that version or it reached the age limit.
	*/
	get(key, version, now) {
		const entry = this.entries.get(key);
		if (entry?.version !== version || now - entry.readAt >= this.maxAgeMs) return void 0;
		this.entries.delete(key);
		this.entries.set(key, entry);
		return entry.read;
	}
	/**
	* Name the cache's state when a read starts, for {@link ReviewCache.set}.
	* @returns the token of the read.
	*/
	token() {
		return this.writes;
	}
	/**
	* Keep a read in place of the change request's earlier one, then drop the least recently read change requests
	* until the rest fit within `maxBytes`. A read whose token a drop or an amendment outdated is not kept.
	* @param key - the change request.
	* @param version - the version the read was made at.
	* @param read - what was read.
	* @param readAt - epoch milliseconds when the read started.
	* @param token - what {@link ReviewCache.token} returned when the read started.
	*/
	set(key, version, read, readAt, token) {
		if (token !== this.writes) return;
		this.keep(key, version, read, readAt);
	}
	/**
	* Forget the read kept for a change request, and every read in flight, after a write changed it.
	* @param key - the change request.
	*/
	drop(key) {
		this.writes += 1;
		this.forget(key);
	}
	/**
	* Apply a write whose effect on the read is known: a read kept at `version` becomes `change(read)` and keeps its
	* age, and one kept at another version is forgotten. Reads in flight are not kept, as after a drop.
	* @param key - the change request.
	* @param version - the version the write was made at.
	* @param change - what the kept read is after the write.
	*/
	amend(key, version, change) {
		this.writes += 1;
		const entry = this.entries.get(key);
		if (entry === void 0) return;
		if (entry.version === version) this.keep(key, version, change(entry.read), entry.readAt);
		else this.forget(key);
	}
	keep(key, version, read, readAt) {
		this.forget(key);
		const bytes = Buffer$1.byteLength(JSON.stringify(read));
		if (bytes > this.maxBytes) return;
		this.entries.set(key, {
			version,
			read,
			readAt,
			bytes
		});
		this.bytes += bytes;
		for (const [oldest, entry] of this.entries) {
			if (this.bytes <= this.maxBytes) break;
			this.entries.delete(oldest);
			this.bytes -= entry.bytes;
		}
	}
	forget(key) {
		const previous = this.entries.get(key);
		if (previous === void 0) return;
		this.entries.delete(key);
		this.bytes -= previous.bytes;
	}
};
/** Stored states keyed by {@link storedKey}; derived data, so a record that fails its schema is set aside. */
const changeRequestStatesDomain = defineDomain({
	name: "forge_panel_change_requests",
	version: 1,
	layout: "per-record",
	invalidRecords: "backup-and-skip",
	tables: { states: { valueSchema: z$1.object({
		url: z$1.string().min(1),
		number: z$1.number().int().positive(),
		title: z$1.string(),
		state: z$1.enum([
			"open",
			"merged",
			"closed"
		]),
		draft: z$1.boolean(),
		checksRollup: z$1.enum([
			"none",
			"pending",
			"success",
			"failure"
		]),
		reviewDecision: z$1.enum([
			"none",
			"review-required",
			"approved",
			"changes-requested"
		]),
		mergeability: z$1.enum([
			"mergeable",
			"conflicting",
			"unknown"
		])
	}).strict() } }
});
/**
* The storage key of a change request's state: a path-safe digest of its URL.
* @param url - the change request's web URL.
* @returns the key.
*/
function storedKey(url) {
	return createHash("sha256").update(url).digest("hex");
}
function listStateOf(brief, url) {
	return {
		url,
		number: brief.ref.number,
		title: brief.title,
		state: brief.state,
		draft: brief.draft,
		checksRollup: brief.checksRollup,
		reviewDecision: brief.reviewDecision,
		mergeability: brief.mergeability
	};
}
function sameState(left, right) {
	return left !== void 0 && left.title === right.title && left.state === right.state && left.draft === right.draft && left.checksRollup === right.checksRollup && left.reviewDecision === right.reviewDecision && left.mergeability === right.mergeability && left.number === right.number;
}
/** One stream's pending changes, coalesced by URL until the reader takes them. */
var Reader$1 = class {
	allowed;
	signal;
	pending = /* @__PURE__ */ new Map();
	wake;
	ended = false;
	completion = Promise.withResolvers();
	closed = this.completion.promise;
	abort = () => {
		this.end();
	};
	constructor(allowed, signal) {
		this.allowed = allowed;
		this.signal = signal;
		signal.addEventListener("abort", this.abort, { once: true });
	}
	push(state) {
		if (this.ended) return;
		this.pending.set(state.url, state);
		this.wake?.();
	}
	end() {
		this.ended = true;
		this.pending.clear();
		this.completion.resolve(void 0);
		this.wake?.();
	}
	dispose() {
		this.signal.removeEventListener("abort", this.abort);
		this.end();
	}
	async *frames() {
		while (!this.ended) {
			if (this.pending.size === 0) {
				await new Promise((resolve) => {
					this.wake = resolve;
				});
				this.wake = void 0;
				continue;
			}
			const states = [...this.pending.values()];
			this.pending = /* @__PURE__ */ new Map();
			yield {
				type: "changed",
				states
			};
		}
	}
};
/** The state of one run: stored and polled states, who binds what, and the polls. */
var Run = class {
	sources;
	readers;
	storage;
	readAt;
	states = /* @__PURE__ */ new Map();
	sessionsOf = /* @__PURE__ */ new Map();
	urlsOf = /* @__PURE__ */ new Map();
	polls = /* @__PURE__ */ new Map();
	stopBindings;
	startupBindings = /* @__PURE__ */ new Map();
	starting = true;
	writes = /* @__PURE__ */ new Set();
	stopped = false;
	/**
	* @param sources - what the run reads, follows, and polls.
	* @param readers - the streams the run publishes to.
	* @param storage - the stored states, which the run owns and closes.
	* @param readAt - epoch milliseconds of the latest read of each URL in this process, kept across runs.
	*/
	constructor(sources, readers, storage, readAt) {
		this.sources = sources;
		this.readers = readers;
		this.storage = storage;
		this.readAt = readAt;
		for (const [, state] of storage.table.entries()) this.states.set(state.url, state);
		this.stopBindings = sources.onBindings((id, urls) => {
			if (this.starting) this.startupBindings.set(id, urls);
			else this.bind(id, urls);
		});
	}
	async start(signal) {
		const listed = await this.sources.sessions(signal);
		signal.throwIfAborted();
		const updates = this.startupBindings;
		for (const session of listed) {
			const urls = updates.get(session.id) ?? session.urls;
			if (urls !== void 0) this.bind(session.id, urls);
		}
		this.starting = false;
		for (const [id, urls] of updates) this.bind(id, urls);
		updates.clear();
		if (listed.some((session) => session.urls === void 0)) return;
		for (const [url] of this.states) {
			if (this.sessionsOf.has(url)) continue;
			this.states.delete(url);
			this.readAt.delete(url);
			this.write(() => this.storage.table.delete(storedKey(url)));
		}
	}
	/** The known states of every change request that some Session the reader may read binds. */
	visible(allowed) {
		const states = [];
		for (const [url, ids] of this.sessionsOf) {
			const state = this.states.get(url);
			if (state !== void 0 && [...ids].some(allowed)) states.push(state);
		}
		return states;
	}
	async stop() {
		this.stopped = true;
		this.stopBindings();
		for (const stop of this.polls.values()) stop();
		this.polls.clear();
		try {
			await Promise.all(this.writes);
		} finally {
			await this.storage.close();
		}
	}
	bind(id, urls) {
		const next = new Set(urls);
		const previous = this.urlsOf.get(id) ?? /* @__PURE__ */ new Set();
		this.urlsOf.set(id, next);
		for (const url of previous) {
			if (next.has(url)) continue;
			const ids = this.sessionsOf.get(url);
			ids?.delete(id);
			if (ids !== void 0 && ids.size === 0) {
				this.sessionsOf.delete(url);
				this.polls.get(url)?.();
				this.polls.delete(url);
			}
		}
		for (const url of next) {
			if (previous.has(url)) continue;
			const ids = this.sessionsOf.get(url) ?? /* @__PURE__ */ new Set();
			ids.add(id);
			this.sessionsOf.set(url, ids);
			const state = this.states.get(url);
			if (state !== void 0) {
				for (const reader of this.readers) if (reader.allowed(id)) reader.push(state);
			}
			this.poll(url, ids);
		}
	}
	/** Poll a bound change request; `ids` is the live set of Sessions binding it, which outlives the poll. */
	poll(url, ids) {
		if (this.polls.has(url)) return;
		const ref = this.sources.refOf(url);
		if (ref === void 0) return;
		const state = this.states.get(url);
		const known = state === void 0 ? void 0 : {
			state: state.state,
			mergeability: state.mergeability,
			checksRollup: state.checksRollup,
			fetchedAt: this.readAt.get(url) ?? 0
		};
		this.polls.set(url, this.sources.watch(ref, (update) => {
			if ("failure" in update) return;
			this.readAt.set(url, update.fetchedAt);
			this.settle(url, ids, listStateOf(update.brief, url));
		}, known));
	}
	settle(url, ids, state) {
		if (this.stopped || sameState(this.states.get(url), state)) return;
		this.states.set(url, state);
		this.write(() => this.storage.table.put(storedKey(url), state));
		for (const reader of this.readers) if ([...ids].some(reader.allowed)) reader.push(state);
	}
	write(operation) {
		const task = operation().then(() => void 0, (error) => {
			this.sources.report(error);
		});
		this.writes.add(task);
		task.then(() => {
			this.writes.delete(task);
		});
	}
};
/** Streams the states of the change requests that listed Sessions bind. */
var ChangeRequestStates = class {
	sources;
	readers = /* @__PURE__ */ new Set();
	/** Epoch milliseconds of the latest read of each change request URL, which outlives the runs. */
	readAt = /* @__PURE__ */ new Map();
	stopping = Promise.resolve();
	disposed = false;
	run;
	/** @param sources - what runs read, follow, and poll. */
	constructor(sources) {
		this.sources = sources;
	}
	/**
	* Stream the known states the reader may see first, then each state that
	* changes or becomes visible to it. The stream ends when `signal` aborts or
	* the hub is disposed.
	* @param allowed - whether the reader may read a Session.
	* @param signal - ends the stream.
	* @returns frames in publication order.
	*/
	async *stream(allowed, signal) {
		signal.throwIfAborted();
		if (this.disposed) return;
		const reader = new Reader$1(allowed, signal);
		this.readers.add(reader);
		try {
			const run = await Promise.race([this.ensureRun(), reader.closed.then(() => void 0)]);
			if (run === void 0) return;
			yield {
				type: "baseline",
				states: run.visible(allowed)
			};
			yield* reader.frames();
		} finally {
			reader.dispose();
			this.readers.delete(reader);
			if (this.readers.size === 0) await this.stopRun();
		}
	}
	/**
	* End every stream, stop polling, and wait for initialization, accepted writes, and storage closure.
	* @returns settles after all owned work stops; subsequent streams end without starting work.
	*/
	async dispose() {
		this.disposed = true;
		for (const reader of this.readers) reader.end();
		await this.stopRun();
	}
	ensureRun() {
		if (this.run !== void 0) return this.run.started;
		const aborter = new AbortController();
		const preceding = this.stopping;
		const started = (async () => {
			await preceding;
			aborter.signal.throwIfAborted();
			const storage = await this.sources.open();
			let run;
			try {
				aborter.signal.throwIfAborted();
				run = new Run(this.sources, this.readers, storage, this.readAt);
				await run.start(aborter.signal);
				return run;
			} catch (error) {
				if (run === void 0) await storage.close();
				else await run.stop();
				throw error;
			}
		})();
		this.run = {
			started,
			aborter
		};
		return started;
	}
	stopRun() {
		const current = this.run;
		if (current === void 0) return this.stopping;
		this.run = void 0;
		current.aborter.abort();
		this.stopping = current.started.then((run) => run?.stop(), (error) => {});
		return this.stopping;
	}
};
//#endregion
//#region lib/types/viewer-lists.js
/**
* The review page's lists of the signed-in user's change requests and its navigation count. Lists are read only while
* some reader streams them and the count only while some reader streams it; neither joins the forge's status polling.
* Readers of one repository scope share one poller, which reads every list of every due host each round, hosts in
* parallel and each host's lists one after another, so one host has at most one read in flight. A host whose read
* failed is read again later each time, as status polling waits after consecutive failures, while the other hosts
* keep their cadence. A scope that names a repository reads only the host the repository is on. The lists of a scope
* stay after its last reader leaves, with the time each host is due, so its next reader starts with them and reads
* only the hosts that are due by then.
*/
/** The lists in the order the page shows them. */
const FILTERS = [
	"review-requested",
	"authored",
	"involved"
];
/**
* Most scopes whose lists stay while no reader streams them; the scope left longest ago goes first. It bounds what the
* hub holds.
*/
const KEPT_SCOPES = 8;
/** The states in the order a list holds them. */
const STATES = [
	"open",
	"merged",
	"closed"
];
/** A stream's latest undelivered frame; a newer frame replaces one the reader has not taken. */
var Reader = class {
	signal;
	pending;
	wake;
	ended = false;
	abort = () => {
		this.end();
	};
	constructor(signal) {
		this.signal = signal;
		signal.addEventListener("abort", this.abort, { once: true });
	}
	/**
	* Offer a frame, replacing one the reader has not taken; ignored after the stream ended.
	* @param frame - the frame.
	*/
	push(frame) {
		if (this.ended) return;
		this.pending = frame;
		this.wake?.();
	}
	/** End the stream once the reader took the frame it waits for. */
	end() {
		this.ended = true;
		this.wake?.();
	}
	/** End the stream and stop following its abort signal. */
	dispose() {
		this.signal.removeEventListener("abort", this.abort);
		this.end();
	}
	/**
	* Yield each latest frame as the reader takes it, until the stream ends.
	* @returns the frames.
	*/
	async *frames() {
		while (!this.ended) {
			if (this.pending === void 0) {
				await new Promise((resolve) => {
					this.wake = resolve;
				});
				this.wake = void 0;
				continue;
			}
			const frame = this.pending;
			this.pending = void 0;
			yield frame;
		}
	}
};
/** A loop that runs one round, waits as long as the round asks, and repeats until stopped; a refresh ends the wait early. */
var Poller = class {
	round;
	aborter = new AbortController();
	wake;
	refreshing = false;
	done;
	/** @param round - runs one round, `forced` after a refresh, and resolves to the milliseconds to wait before the next. */
	constructor(round) {
		this.round = round;
		this.done = this.loop();
	}
	refresh() {
		this.refreshing = true;
		this.wake?.();
	}
	async stop() {
		this.aborter.abort(/* @__PURE__ */ new Error("viewer lists stopped"));
		this.wake?.();
		await this.done;
	}
	/** Whether the loop starts its next round at once: it stopped, or a refresh arrived during the round. */
	skipsWait(signal) {
		return signal.aborted || this.refreshing;
	}
	async loop() {
		const { signal } = this.aborter;
		while (!signal.aborted) {
			const forced = this.refreshing;
			this.refreshing = false;
			const wait = await this.round(signal, forced);
			if (this.skipsWait(signal)) continue;
			await new Promise((resolve) => {
				const timer = setTimeout(resolve, wait);
				this.wake = () => {
					clearTimeout(timer);
					resolve();
				};
			});
			this.wake = void 0;
		}
	}
};
/**
* When each host of one poller is read next. A host is due at once until its first read settles; after a read it is
* due one delay after the start of the round that read it, and the delay grows with its consecutive failed reads.
*/
var HostSchedule = class {
	delay;
	hosts = /* @__PURE__ */ new Map();
	/** @param delay - milliseconds between two reads of a host after the given number of consecutive failed reads. */
	constructor(delay) {
		this.delay = delay;
	}
	/** Whether a round that starts at `now` reads the host. */
	due(key, now) {
		return (this.hosts.get(key)?.dueAt ?? 0) <= now;
	}
	/** Record whether the read of the host succeeded in the round that started at `started`. */
	settle(key, started, succeeded) {
		const failures = succeeded ? 0 : (this.hosts.get(key)?.failures ?? 0) + 1;
		this.hosts.set(key, {
			failures,
			dueAt: started + this.delay(failures)
		});
	}
	/** Milliseconds from `now` until the first of `keys` is due, or the delay between two successful reads without any key. */
	wait(keys, now) {
		if (keys.length === 0) return this.delay(0);
		return Math.max(0, Math.min(...keys.map((key) => this.hosts.get(key)?.dueAt ?? 0)) - now);
	}
};
/** The readers of one query, the poller they share while there are any, when each host is read next, and what was read. */
var Scope = class {
	query;
	read;
	readers = /* @__PURE__ */ new Set();
	hosts = /* @__PURE__ */ new Map();
	schedule;
	reading = false;
	/** The poller, while some reader streams the scope. */
	poller;
	/**
	* @param query - what the scope lists, with its states each once and in list order.
	* @param read - reads the scope's due hosts once, every host when `forced`; resolves to the wait before the next round.
	* @param delay - milliseconds between two reads of a host after the given number of consecutive failed reads.
	*/
	constructor(query, read, delay) {
		this.query = query;
		this.read = read;
		this.schedule = new HostSchedule(delay);
	}
	/** Start the rounds unless they run; the first round begins before this returns. */
	start() {
		this.poller ??= new Poller((signal, forced) => this.read(this, signal, forced));
	}
	/**
	* Stop the rounds and keep what was read. A read still in flight records nothing more.
	* @returns settles once the poller stopped.
	*/
	async stop() {
		const poller = this.poller;
		this.poller = void 0;
		this.reading = false;
		await poller?.stop();
	}
	/** The hosts the scope reads, in registration and configuration order: every host, or the one its repository is on. */
	targets(order) {
		const only = this.query.repository?.host.toLowerCase();
		return order.flatMap((source) => source.hosts.filter((host) => only === void 0 || host === only).map((host) => ({
			source,
			host,
			key: hostKey(source.forge, host)
		})));
	}
	frame(order) {
		return {
			hosts: this.targets(order).map(({ source, host, key }) => this.hosts.get(key) ?? emptyHost(source, host)),
			reading: this.reading
		};
	}
};
/** Streams the review page's lists and navigation count, reading them only while streamed. */
var ViewerLists = class {
	sources;
	timing;
	scopes = /* @__PURE__ */ new Map();
	countReaders = /* @__PURE__ */ new Set();
	counts = /* @__PURE__ */ new Map();
	countSchedule = new HostSchedule((failures) => this.delay(this.timing.countIntervalMs, failures));
	countPoller;
	disposed = false;
	/**
	* @param sources - the registry reads and the report of a rejected read.
	* @param timing - cadence and size of the reads.
	*/
	constructor(sources, timing) {
		this.sources = sources;
		this.timing = timing;
	}
	/**
	* Stream the lists of one query: the lists read so far first, then a frame after each read settles. Streams of the
	* same repository, states, order, and author share their reads. The stream ends when `signal` aborts or the hub is
	* disposed; the last stream of a query stops its reads and leaves its lists for the query's next stream, which reads
	* a host again only once the host is due. The hub keeps the lists of the {@link KEPT_SCOPES} queries left last.
	* @param query - the repository, states, order, and author to list.
	* @param signal - ends the stream.
	* @returns frames, each complete.
	*/
	async *lists(query, signal) {
		signal.throwIfAborted();
		if (this.disposed) return;
		const { repository } = query;
		const states = STATES.filter((name) => query.states.includes(name));
		const place = repository === null ? "" : `${repository.host}\n${repository.owner}/${repository.name}`.toLowerCase();
		const key = JSON.stringify([
			place,
			states,
			query.order,
			query.author
		]);
		let state = this.scopes.get(key);
		if (state === void 0) {
			state = new Scope({
				...query,
				states
			}, (created, round, forced) => this.readScope(created, round, forced), (failures) => this.delay(this.timing.listIntervalMs, failures));
			this.scopes.set(key, state);
		}
		const reader = new Reader(signal);
		state.readers.add(reader);
		state.start();
		reader.push(state.frame(this.sources.sources()));
		try {
			yield* reader.frames();
		} finally {
			reader.dispose();
			state.readers.delete(reader);
			if (state.readers.size === 0) {
				if (this.scopes.get(key) === state) this.keep(key, state);
				await state.stop();
			}
		}
	}
	/** Hold a scope that lost its last reader as the one left last, and drop the scopes left before the kept ones. */
	keep(key, state) {
		this.scopes.delete(key);
		this.scopes.set(key, state);
		const left = [...this.scopes].filter(([, scope]) => scope.readers.size === 0);
		for (const [stale] of left.slice(0, Math.max(0, left.length - KEPT_SCOPES))) this.scopes.delete(stale);
	}
	/**
	* Stream the navigation count: the latest count first, then each change. The stream ends when `signal` aborts or the
	* hub is disposed; the last stream stops the count reads.
	* @param signal - ends the stream.
	* @returns frames, each complete.
	*/
	async *count(signal) {
		signal.throwIfAborted();
		if (this.disposed) return;
		const reader = new Reader(signal);
		this.countReaders.add(reader);
		reader.push(this.countFrame());
		this.countPoller ??= new Poller((round, forced) => this.readCounts(round, forced));
		try {
			yield* reader.frames();
		} finally {
			reader.dispose();
			this.countReaders.delete(reader);
			if (this.countReaders.size === 0) await this.stopCounting();
		}
	}
	/** Stop the count reads; a disposed hub already stopped them. */
	async stopCounting() {
		const poller = this.countPoller;
		this.countPoller = void 0;
		await poller?.stop();
	}
	/** Read every streamed list and the count again at once, and drop the lists no reader streams, which their next reader reads anew. */
	refresh() {
		for (const [key, scope] of this.scopes) if (scope.poller === void 0) this.scopes.delete(key);
		else scope.poller.refresh();
		this.countPoller?.refresh();
	}
	/** Forget hosts that no longer have a provider, publish that, and read the hosts that gained one. */
	sourcesChanged() {
		const current = new Set(this.sources.sources().flatMap((source) => source.hosts.map((host) => hostKey(source.forge, host))));
		for (const key of [...this.counts.keys()]) if (!current.has(key)) this.counts.delete(key);
		for (const scope of this.scopes.values()) {
			for (const key of [...scope.hosts.keys()]) if (!current.has(key)) scope.hosts.delete(key);
			this.publish(scope);
		}
		this.publishCount();
		this.refresh();
	}
	/**
	* End every stream and stop every read.
	* @returns settles once every poller stopped.
	*/
	async dispose() {
		this.disposed = true;
		const scopes = [...this.scopes.values()];
		const counting = this.countPoller;
		for (const scope of scopes) for (const reader of scope.readers) reader.end();
		for (const reader of this.countReaders) reader.end();
		this.scopes.clear();
		this.countPoller = void 0;
		await Promise.all([...scopes.map(async (scope) => {
			await scope.stop();
		}), counting?.stop()]);
	}
	/**
	* Read every list of the scope's due hosts once, of every host when `forced`.
	* @returns milliseconds until the scope's next host is due.
	*/
	async readScope(scope, signal, forced) {
		const started = Date.now();
		const targets = scope.targets(this.sources.sources());
		const { states, order, author } = scope.query;
		const repository = scope.query.repository === null ? null : {
			owner: scope.query.repository.owner,
			name: scope.query.repository.name
		};
		const counted = repository === null && author === null && states.length === 1 && states[0] === "open";
		const due = targets.filter((target) => forced || scope.schedule.due(target.key, started));
		if (due.length > 0) {
			scope.reading = true;
			this.publish(scope);
		}
		await Promise.all(due.map(async ({ source, host, key }) => {
			let succeeded = true;
			let hostFailure;
			for (const filter of FILTERS) {
				if (!source.filters.has(filter)) continue;
				const page = {
					host,
					filter,
					repository,
					limit: Math.min(source.maxItems, this.timing.pageSize),
					order,
					author
				};
				const result = hostFailure ?? await this.readStates(source.forge, page, states, signal);
				if (signal.aborted) return;
				if ("code" in result && HOST_FAILURES.has(result.code)) hostFailure = result;
				succeeded = this.settle(scope, source, host, filter, result) && succeeded;
				if (counted && !("code" in result) && filter === "review-requested") {
					this.counts.set(key, result.total);
					this.publishCount();
				}
				this.publish(scope);
			}
			const signIn = hostFailure?.code === "unauthenticated" ? await this.signInOf(scope, source, host, signal) : null;
			if (signal.aborted) return;
			const current = scope.hosts.get(key) ?? emptyHost(source, host);
			if (current.signIn !== signIn) {
				scope.hosts.set(key, {
					...current,
					signIn
				});
				this.publish(scope);
			}
			scope.schedule.settle(key, started, succeeded);
		}));
		if (!signal.aborted && scope.reading) {
			scope.reading = false;
			this.publish(scope);
		}
		return scope.schedule.wait(targets.map((target) => target.key), Date.now());
	}
	/** The sign-in command the scope already holds for the host, else the one its provider names now, else null. */
	async signInOf(scope, source, host, signal) {
		const known = scope.hosts.get(hostKey(source.forge, host))?.signIn ?? null;
		if (known !== null) return known;
		const command = await this.read(() => this.sources.signIn(source.forge, host, signal), signal);
		return typeof command === "string" ? command : null;
	}
	/**
	* Read the count of every due host once, of every host when `forced`.
	* @returns milliseconds until the next host is due.
	*/
	async readCounts(signal, forced) {
		const started = Date.now();
		const targets = this.sources.sources().filter((source) => source.filters.has("review-requested")).flatMap((source) => source.hosts.map((host) => ({
			source,
			host,
			key: hostKey(source.forge, host)
		})));
		await Promise.all(targets.filter((target) => forced || this.countSchedule.due(target.key, started)).map(async ({ source, host, key }) => {
			const result = await this.read(() => this.sources.count(source.forge, host, signal), signal);
			if (signal.aborted) return;
			if (!("code" in result)) {
				this.counts.set(key, result.get("review-requested") ?? 0);
				this.publishCount();
			}
			this.countSchedule.settle(key, started, !("code" in result));
		}));
		return this.countSchedule.wait(targets.map((target) => target.key), Date.now());
	}
	/** Run one read, turning a rejection into an `unavailable` failure and reporting it unless `signal` aborted. */
	async read(run, signal) {
		try {
			return await run();
		} catch (error) {
			if (!signal.aborted) this.sources.report(error);
			return {
				code: "unavailable",
				message: error instanceof Error ? error.message : String(error)
			};
		}
	}
	/**
	* Read one list in each of `states` at the same time and join what they hold: the change requests state after state
	* and the sum of their sizes. The first state in that order that fails fails the list.
	*/
	async readStates(forge, page, states, signal) {
		const reads = await Promise.all(states.map(async (state) => await this.read(() => this.sources.list(forge, {
			...page,
			state
		}, signal), signal)));
		let joined = {
			viewer: null,
			items: [],
			total: 0
		};
		for (const read of reads) {
			if ("code" in read) return read;
			joined = {
				viewer: read.viewer,
				items: [...joined.items, ...read.items],
				total: joined.total + read.total
			};
		}
		return joined;
	}
	/** Record one list read; resolves to whether it succeeded. */
	settle(scope, source, host, filter, result) {
		const key = hostKey(source.forge, host);
		const current = scope.hosts.get(key) ?? emptyHost(source, host);
		const previous = current.lists[filter] ?? EMPTY_LIST;
		if ("code" in result) {
			scope.hosts.set(key, {
				...current,
				lists: {
					...current.lists,
					[filter]: {
						...previous,
						failure: result
					}
				}
			});
			return false;
		}
		const list = {
			items: result.items,
			total: result.total,
			fetchedAt: Date.now(),
			failure: null
		};
		scope.hosts.set(key, {
			...current,
			viewer: result.viewer ?? current.viewer,
			lists: {
				...current.lists,
				[filter]: list
			}
		});
		return true;
	}
	publish(scope) {
		const frame = scope.frame(this.sources.sources());
		for (const reader of scope.readers) reader.push(frame);
	}
	publishCount() {
		const frame = this.countFrame();
		for (const reader of this.countReaders) reader.push(frame);
	}
	countFrame() {
		return { reviewRequested: this.counts.size === 0 ? null : [...this.counts.values()].reduce((sum, value) => sum + value, 0) };
	}
	delay(interval, failures) {
		return failures === 0 ? interval : Math.min(this.timing.maxBackoffMs, interval * 2 ** failures);
	}
};
const EMPTY_LIST = {
	items: null,
	total: 0,
	fetchedAt: null,
	failure: null
};
/** Failures that the other lists of the host would meet in the same round, so the round reads them no further. */
const HOST_FAILURES = new Set([
	"unauthenticated",
	"rate-limited",
	"tool-missing",
	"unavailable"
]);
/** The identity of one host of one provider. */
function hostKey(forge, host) {
	return JSON.stringify([forge, host]);
}
/** A host with an empty entry for each list its provider offers. */
function emptyHost(source, host) {
	const lists = {};
	for (const filter of FILTERS) if (source.filters.has(filter)) lists[filter] = EMPTY_LIST;
	return {
		forge: source.forge,
		host,
		viewer: null,
		signIn: null,
		lists
	};
}
//#endregion
//#region lib/types/index.js
/** Host Remote of the forge panel: checkout, code host, sign-in, change request, and worktree state per Session. */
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
var __addDisposableResource = function(env, value, async) {
	if (value !== null && value !== void 0) {
		if (typeof value !== "object" && typeof value !== "function") throw new TypeError("Object expected.");
		var dispose, inner;
		if (async) {
			if (!Symbol.asyncDispose) throw new TypeError("Symbol.asyncDispose is not defined.");
			dispose = value[Symbol.asyncDispose];
		}
		if (dispose === void 0) {
			if (!Symbol.dispose) throw new TypeError("Symbol.dispose is not defined.");
			dispose = value[Symbol.dispose];
			if (async) inner = dispose;
		}
		if (typeof dispose !== "function") throw new TypeError("Object not disposable.");
		if (inner) dispose = function() {
			try {
				inner.call(this);
			} catch (e) {
				return Promise.reject(e);
			}
		};
		env.stack.push({
			value,
			dispose,
			async
		});
	} else if (async) env.stack.push({ async: true });
	return value;
};
var __disposeResources = (function(SuppressedError) {
	return function(env) {
		function fail(e) {
			env.error = env.hasError ? new SuppressedError(e, env.error, "An error was suppressed during disposal.") : e;
			env.hasError = true;
		}
		var r, s = 0;
		function next() {
			while (r = env.stack.pop()) try {
				if (!r.async && s === 1) return s = 0, env.stack.push(r), Promise.resolve().then(next);
				if (r.dispose) {
					var result = r.dispose.call(r.value);
					if (r.async) return s |= 2, Promise.resolve(result).then(next, function(e) {
						fail(e);
						return next();
					});
				} else s |= 1;
			} catch (e) {
				fail(e);
			}
			if (s === 1) return env.hasError ? Promise.reject(env.error) : Promise.resolve();
			if (env.hasError) throw env.error;
		}
		return next();
	};
})(typeof SuppressedError === "function" ? SuppressedError : function(error, suppressed, message) {
	var e = new Error(message);
	return e.name = "SuppressedError", e.error = error, e.suppressed = suppressed, e;
});
/**
* Serves the forge panel. Following a Session inspects the checkout of its
* current directory using the Session's permissions and execution world, recognizes the
* code host of the upstream remote or `origin`, probes sign-in for that host,
* and polls the Session's bound change requests through `ctx.forge` until the
* last follower of that Session leaves. A worktree request makes the panel
* create a branch and checkout through an optional `ctx.worktrees` and enter
* it while the Session's first message waits in the inbox, or at the first
* step proposal of a message no wait took. After a failed or stopped attempt
* the message keeps waiting for another attempt or for the request to be
* withdrawn. A message also waits while the worktree the Session works in is
* gone, until that worktree is checked out again or left for the source
* checkout. Changes to a Session's checkout run as Agent maintenance, so a
* message that arrives meanwhile waits for them.
*/
let ForgePanelController = (() => {
	let _classSuper = TypertRemoteService;
	let _instanceExtraInitializers = [];
	let _follow_decorators;
	let _changeRequestStates_decorators;
	let _reviewLists_decorators;
	let _reviewCount_decorators;
	let _providerHosts_decorators;
	let _reviewRefresh_decorators;
	let _hostReadiness_decorators;
	let _reviewPoll_decorators;
	let _reviewChangeRequest_decorators;
	let _reviewDescription_decorators;
	let _reviewActivity_decorators;
	let _reviewComment_decorators;
	let _reviewChecks_decorators;
	let _reviewThreads_decorators;
	let _reviewThreadWrite_decorators;
	let _reviewSubmit_decorators;
	let _reviewDiff_decorators;
	let _reviewCommits_decorators;
	let _reviewText_decorators;
	let _reviewViewed_decorators;
	let _reviewSetViewed_decorators;
	let _reviewMarkReady_decorators;
	let _reviewChangeState_decorators;
	let _reviewMerge_decorators;
	let _reviewSetAutoMerge_decorators;
	let _reviewRerunChecks_decorators;
	let _reviewRequestReviews_decorators;
	let _reviewReviewerCandidates_decorators;
	let _reviewUpdateBranch_decorators;
	let _reviewStage_decorators;
	let _worktreeCleanup_decorators;
	let _worktreeBases_decorators;
	let _diffBases_decorators;
	let _track_decorators;
	let _dismiss_decorators;
	let _refresh_decorators;
	let _revisit_decorators;
	let _localDiff_decorators;
	let _localCommits_decorators;
	let _localText_decorators;
	let _localWrite_decorators;
	let _changeRequestChecks_decorators;
	let _changeRequestCommits_decorators;
	let _changeRequestDiff_decorators;
	let _changeRequestText_decorators;
	let _extensions_decorators;
	let _changesLens_decorators;
	let _changeRequestViewed_decorators;
	let _setFileViewed_decorators;
	let _changeRequestReview_decorators;
	let _submitReview_decorators;
	let _changeRequestReviewWrite_decorators;
	let _markReady_decorators;
	let _merge_decorators;
	let _setAutoMerge_decorators;
	let _rerunChecks_decorators;
	let _requestReviews_decorators;
	let _reviewerCandidates_decorators;
	let _updateBranch_decorators;
	let _requestWorktree_decorators;
	let _cancelWorktree_decorators;
	let _stopCreation_decorators;
	let _retryWorktree_decorators;
	let _restoreWorktree_decorators;
	let _continueInProject_decorators;
	return class ForgePanelController extends _classSuper {
		static {
			const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
			_follow_decorators = [Remote({ mode: "stream" })];
			_changeRequestStates_decorators = [Remote({ mode: "stream" })];
			_reviewLists_decorators = [Remote({ mode: "stream" })];
			_reviewCount_decorators = [Remote({ mode: "stream" })];
			_providerHosts_decorators = [Remote({ mode: "stream" })];
			_reviewRefresh_decorators = [Remote];
			_hostReadiness_decorators = [Remote];
			_reviewPoll_decorators = [Remote];
			_reviewChangeRequest_decorators = [Remote({ mode: "stream" })];
			_reviewDescription_decorators = [Remote];
			_reviewActivity_decorators = [Remote];
			_reviewComment_decorators = [Remote];
			_reviewChecks_decorators = [Remote];
			_reviewThreads_decorators = [Remote];
			_reviewThreadWrite_decorators = [Remote];
			_reviewSubmit_decorators = [Remote];
			_reviewDiff_decorators = [Remote];
			_reviewCommits_decorators = [Remote];
			_reviewText_decorators = [Remote];
			_reviewViewed_decorators = [Remote];
			_reviewSetViewed_decorators = [Remote];
			_reviewMarkReady_decorators = [Remote];
			_reviewChangeState_decorators = [Remote];
			_reviewMerge_decorators = [Remote];
			_reviewSetAutoMerge_decorators = [Remote];
			_reviewRerunChecks_decorators = [Remote];
			_reviewRequestReviews_decorators = [Remote];
			_reviewReviewerCandidates_decorators = [Remote];
			_reviewUpdateBranch_decorators = [Remote];
			_reviewStage_decorators = [Remote];
			_worktreeCleanup_decorators = [Remote];
			_worktreeBases_decorators = [Remote];
			_diffBases_decorators = [Remote];
			_track_decorators = [Remote];
			_dismiss_decorators = [Remote];
			_refresh_decorators = [Remote];
			_revisit_decorators = [Remote];
			_localDiff_decorators = [Remote];
			_localCommits_decorators = [Remote];
			_localText_decorators = [Remote];
			_localWrite_decorators = [Remote];
			_changeRequestChecks_decorators = [Remote];
			_changeRequestCommits_decorators = [Remote];
			_changeRequestDiff_decorators = [Remote];
			_changeRequestText_decorators = [Remote];
			_extensions_decorators = [Remote({ mode: "stream" })];
			_changesLens_decorators = [Remote({ mode: "stream" })];
			_changeRequestViewed_decorators = [Remote];
			_setFileViewed_decorators = [Remote];
			_changeRequestReview_decorators = [Remote];
			_submitReview_decorators = [Remote];
			_changeRequestReviewWrite_decorators = [Remote];
			_markReady_decorators = [Remote];
			_merge_decorators = [Remote];
			_setAutoMerge_decorators = [Remote];
			_rerunChecks_decorators = [Remote];
			_requestReviews_decorators = [Remote];
			_reviewerCandidates_decorators = [Remote];
			_updateBranch_decorators = [Remote];
			_requestWorktree_decorators = [Remote];
			_cancelWorktree_decorators = [Remote];
			_stopCreation_decorators = [Remote];
			_retryWorktree_decorators = [Remote];
			_restoreWorktree_decorators = [Remote];
			_continueInProject_decorators = [Remote];
			__esDecorate(this, null, _follow_decorators, {
				kind: "method",
				name: "follow",
				static: false,
				private: false,
				access: {
					has: (obj) => "follow" in obj,
					get: (obj) => obj.follow
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _changeRequestStates_decorators, {
				kind: "method",
				name: "changeRequestStates",
				static: false,
				private: false,
				access: {
					has: (obj) => "changeRequestStates" in obj,
					get: (obj) => obj.changeRequestStates
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewLists_decorators, {
				kind: "method",
				name: "reviewLists",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewLists" in obj,
					get: (obj) => obj.reviewLists
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewCount_decorators, {
				kind: "method",
				name: "reviewCount",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewCount" in obj,
					get: (obj) => obj.reviewCount
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _providerHosts_decorators, {
				kind: "method",
				name: "providerHosts",
				static: false,
				private: false,
				access: {
					has: (obj) => "providerHosts" in obj,
					get: (obj) => obj.providerHosts
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewRefresh_decorators, {
				kind: "method",
				name: "reviewRefresh",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewRefresh" in obj,
					get: (obj) => obj.reviewRefresh
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _hostReadiness_decorators, {
				kind: "method",
				name: "hostReadiness",
				static: false,
				private: false,
				access: {
					has: (obj) => "hostReadiness" in obj,
					get: (obj) => obj.hostReadiness
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewPoll_decorators, {
				kind: "method",
				name: "reviewPoll",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewPoll" in obj,
					get: (obj) => obj.reviewPoll
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewChangeRequest_decorators, {
				kind: "method",
				name: "reviewChangeRequest",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewChangeRequest" in obj,
					get: (obj) => obj.reviewChangeRequest
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewDescription_decorators, {
				kind: "method",
				name: "reviewDescription",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewDescription" in obj,
					get: (obj) => obj.reviewDescription
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewActivity_decorators, {
				kind: "method",
				name: "reviewActivity",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewActivity" in obj,
					get: (obj) => obj.reviewActivity
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewComment_decorators, {
				kind: "method",
				name: "reviewComment",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewComment" in obj,
					get: (obj) => obj.reviewComment
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewChecks_decorators, {
				kind: "method",
				name: "reviewChecks",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewChecks" in obj,
					get: (obj) => obj.reviewChecks
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewThreads_decorators, {
				kind: "method",
				name: "reviewThreads",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewThreads" in obj,
					get: (obj) => obj.reviewThreads
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewThreadWrite_decorators, {
				kind: "method",
				name: "reviewThreadWrite",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewThreadWrite" in obj,
					get: (obj) => obj.reviewThreadWrite
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewSubmit_decorators, {
				kind: "method",
				name: "reviewSubmit",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewSubmit" in obj,
					get: (obj) => obj.reviewSubmit
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewDiff_decorators, {
				kind: "method",
				name: "reviewDiff",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewDiff" in obj,
					get: (obj) => obj.reviewDiff
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewCommits_decorators, {
				kind: "method",
				name: "reviewCommits",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewCommits" in obj,
					get: (obj) => obj.reviewCommits
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewText_decorators, {
				kind: "method",
				name: "reviewText",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewText" in obj,
					get: (obj) => obj.reviewText
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewViewed_decorators, {
				kind: "method",
				name: "reviewViewed",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewViewed" in obj,
					get: (obj) => obj.reviewViewed
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewSetViewed_decorators, {
				kind: "method",
				name: "reviewSetViewed",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewSetViewed" in obj,
					get: (obj) => obj.reviewSetViewed
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewMarkReady_decorators, {
				kind: "method",
				name: "reviewMarkReady",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewMarkReady" in obj,
					get: (obj) => obj.reviewMarkReady
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewChangeState_decorators, {
				kind: "method",
				name: "reviewChangeState",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewChangeState" in obj,
					get: (obj) => obj.reviewChangeState
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewMerge_decorators, {
				kind: "method",
				name: "reviewMerge",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewMerge" in obj,
					get: (obj) => obj.reviewMerge
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewSetAutoMerge_decorators, {
				kind: "method",
				name: "reviewSetAutoMerge",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewSetAutoMerge" in obj,
					get: (obj) => obj.reviewSetAutoMerge
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewRerunChecks_decorators, {
				kind: "method",
				name: "reviewRerunChecks",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewRerunChecks" in obj,
					get: (obj) => obj.reviewRerunChecks
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewRequestReviews_decorators, {
				kind: "method",
				name: "reviewRequestReviews",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewRequestReviews" in obj,
					get: (obj) => obj.reviewRequestReviews
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewReviewerCandidates_decorators, {
				kind: "method",
				name: "reviewReviewerCandidates",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewReviewerCandidates" in obj,
					get: (obj) => obj.reviewReviewerCandidates
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewUpdateBranch_decorators, {
				kind: "method",
				name: "reviewUpdateBranch",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewUpdateBranch" in obj,
					get: (obj) => obj.reviewUpdateBranch
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewStage_decorators, {
				kind: "method",
				name: "reviewStage",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewStage" in obj,
					get: (obj) => obj.reviewStage
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _worktreeCleanup_decorators, {
				kind: "method",
				name: "worktreeCleanup",
				static: false,
				private: false,
				access: {
					has: (obj) => "worktreeCleanup" in obj,
					get: (obj) => obj.worktreeCleanup
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _worktreeBases_decorators, {
				kind: "method",
				name: "worktreeBases",
				static: false,
				private: false,
				access: {
					has: (obj) => "worktreeBases" in obj,
					get: (obj) => obj.worktreeBases
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _diffBases_decorators, {
				kind: "method",
				name: "diffBases",
				static: false,
				private: false,
				access: {
					has: (obj) => "diffBases" in obj,
					get: (obj) => obj.diffBases
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _track_decorators, {
				kind: "method",
				name: "track",
				static: false,
				private: false,
				access: {
					has: (obj) => "track" in obj,
					get: (obj) => obj.track
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _dismiss_decorators, {
				kind: "method",
				name: "dismiss",
				static: false,
				private: false,
				access: {
					has: (obj) => "dismiss" in obj,
					get: (obj) => obj.dismiss
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _refresh_decorators, {
				kind: "method",
				name: "refresh",
				static: false,
				private: false,
				access: {
					has: (obj) => "refresh" in obj,
					get: (obj) => obj.refresh
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _revisit_decorators, {
				kind: "method",
				name: "revisit",
				static: false,
				private: false,
				access: {
					has: (obj) => "revisit" in obj,
					get: (obj) => obj.revisit
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _localDiff_decorators, {
				kind: "method",
				name: "localDiff",
				static: false,
				private: false,
				access: {
					has: (obj) => "localDiff" in obj,
					get: (obj) => obj.localDiff
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _localCommits_decorators, {
				kind: "method",
				name: "localCommits",
				static: false,
				private: false,
				access: {
					has: (obj) => "localCommits" in obj,
					get: (obj) => obj.localCommits
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _localText_decorators, {
				kind: "method",
				name: "localText",
				static: false,
				private: false,
				access: {
					has: (obj) => "localText" in obj,
					get: (obj) => obj.localText
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _localWrite_decorators, {
				kind: "method",
				name: "localWrite",
				static: false,
				private: false,
				access: {
					has: (obj) => "localWrite" in obj,
					get: (obj) => obj.localWrite
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _changeRequestChecks_decorators, {
				kind: "method",
				name: "changeRequestChecks",
				static: false,
				private: false,
				access: {
					has: (obj) => "changeRequestChecks" in obj,
					get: (obj) => obj.changeRequestChecks
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _changeRequestCommits_decorators, {
				kind: "method",
				name: "changeRequestCommits",
				static: false,
				private: false,
				access: {
					has: (obj) => "changeRequestCommits" in obj,
					get: (obj) => obj.changeRequestCommits
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _changeRequestDiff_decorators, {
				kind: "method",
				name: "changeRequestDiff",
				static: false,
				private: false,
				access: {
					has: (obj) => "changeRequestDiff" in obj,
					get: (obj) => obj.changeRequestDiff
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _changeRequestText_decorators, {
				kind: "method",
				name: "changeRequestText",
				static: false,
				private: false,
				access: {
					has: (obj) => "changeRequestText" in obj,
					get: (obj) => obj.changeRequestText
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _extensions_decorators, {
				kind: "method",
				name: "extensions",
				static: false,
				private: false,
				access: {
					has: (obj) => "extensions" in obj,
					get: (obj) => obj.extensions
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _changesLens_decorators, {
				kind: "method",
				name: "changesLens",
				static: false,
				private: false,
				access: {
					has: (obj) => "changesLens" in obj,
					get: (obj) => obj.changesLens
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _changeRequestViewed_decorators, {
				kind: "method",
				name: "changeRequestViewed",
				static: false,
				private: false,
				access: {
					has: (obj) => "changeRequestViewed" in obj,
					get: (obj) => obj.changeRequestViewed
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _setFileViewed_decorators, {
				kind: "method",
				name: "setFileViewed",
				static: false,
				private: false,
				access: {
					has: (obj) => "setFileViewed" in obj,
					get: (obj) => obj.setFileViewed
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _changeRequestReview_decorators, {
				kind: "method",
				name: "changeRequestReview",
				static: false,
				private: false,
				access: {
					has: (obj) => "changeRequestReview" in obj,
					get: (obj) => obj.changeRequestReview
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _submitReview_decorators, {
				kind: "method",
				name: "submitReview",
				static: false,
				private: false,
				access: {
					has: (obj) => "submitReview" in obj,
					get: (obj) => obj.submitReview
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _changeRequestReviewWrite_decorators, {
				kind: "method",
				name: "changeRequestReviewWrite",
				static: false,
				private: false,
				access: {
					has: (obj) => "changeRequestReviewWrite" in obj,
					get: (obj) => obj.changeRequestReviewWrite
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _markReady_decorators, {
				kind: "method",
				name: "markReady",
				static: false,
				private: false,
				access: {
					has: (obj) => "markReady" in obj,
					get: (obj) => obj.markReady
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _merge_decorators, {
				kind: "method",
				name: "merge",
				static: false,
				private: false,
				access: {
					has: (obj) => "merge" in obj,
					get: (obj) => obj.merge
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _setAutoMerge_decorators, {
				kind: "method",
				name: "setAutoMerge",
				static: false,
				private: false,
				access: {
					has: (obj) => "setAutoMerge" in obj,
					get: (obj) => obj.setAutoMerge
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _rerunChecks_decorators, {
				kind: "method",
				name: "rerunChecks",
				static: false,
				private: false,
				access: {
					has: (obj) => "rerunChecks" in obj,
					get: (obj) => obj.rerunChecks
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _requestReviews_decorators, {
				kind: "method",
				name: "requestReviews",
				static: false,
				private: false,
				access: {
					has: (obj) => "requestReviews" in obj,
					get: (obj) => obj.requestReviews
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reviewerCandidates_decorators, {
				kind: "method",
				name: "reviewerCandidates",
				static: false,
				private: false,
				access: {
					has: (obj) => "reviewerCandidates" in obj,
					get: (obj) => obj.reviewerCandidates
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _updateBranch_decorators, {
				kind: "method",
				name: "updateBranch",
				static: false,
				private: false,
				access: {
					has: (obj) => "updateBranch" in obj,
					get: (obj) => obj.updateBranch
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _requestWorktree_decorators, {
				kind: "method",
				name: "requestWorktree",
				static: false,
				private: false,
				access: {
					has: (obj) => "requestWorktree" in obj,
					get: (obj) => obj.requestWorktree
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _cancelWorktree_decorators, {
				kind: "method",
				name: "cancelWorktree",
				static: false,
				private: false,
				access: {
					has: (obj) => "cancelWorktree" in obj,
					get: (obj) => obj.cancelWorktree
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _stopCreation_decorators, {
				kind: "method",
				name: "stopCreation",
				static: false,
				private: false,
				access: {
					has: (obj) => "stopCreation" in obj,
					get: (obj) => obj.stopCreation
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _retryWorktree_decorators, {
				kind: "method",
				name: "retryWorktree",
				static: false,
				private: false,
				access: {
					has: (obj) => "retryWorktree" in obj,
					get: (obj) => obj.retryWorktree
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _restoreWorktree_decorators, {
				kind: "method",
				name: "restoreWorktree",
				static: false,
				private: false,
				access: {
					has: (obj) => "restoreWorktree" in obj,
					get: (obj) => obj.restoreWorktree
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _continueInProject_decorators, {
				kind: "method",
				name: "continueInProject",
				static: false,
				private: false,
				access: {
					has: (obj) => "continueInProject" in obj,
					get: (obj) => obj.continueInProject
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
			"forge",
			"forgeSession",
			"sessionProjections",
			"workingDirectory",
			"fs",
			"subprocess",
			"sandbox",
			"sandboxPolicy",
			"agents"
		];
		static Config = z.object({
			gitCommand: z.string().default("git"),
			gitTimeoutMs: z.number().default(1e4),
			graceMs: z.number().default(1e3),
			maxOutputBytes: z.number().default(1048576),
			readinessTimeoutMs: z.number().default(15e3),
			maxBranches: z.number().default(50),
			worktreePrefix: z.string().default("dsh-"),
			maxDiffBytes: z.number().default(8388608),
			maxUntrackedFiles: z.number().default(100),
			maxCachedDiffBytes: z.number().default(16777216),
			maxCommits: z.number().default(250),
			testPaths: z.array(z.string()).default([]),
			interfacePaths: z.array(z.string()).default([]),
			maxCachedReviewBytes: z.number().default(16777216),
			reviewRefreshMs: z.number().default(6e4),
			statusMaxAgeMs: z.number().default(1e4),
			lensTimeoutMs: z.number().default(6e4),
			maxLensReadBytes: z.number().default(33554432),
			maxCachedLensBytes: z.number().default(4194304),
			maxAnnotationsPerFile: z.number().default(100),
			reviewListIntervalMs: z.number().default(12e4),
			reviewCountIntervalMs: z.number().default(3e5),
			reviewMaxBackoffMs: z.number().default(18e5),
			reviewPageSize: z.number().default(50)
		});
		home = __runInitializers(this, _instanceExtraInitializers);
		config;
		panels = /* @__PURE__ */ new Map();
		/** What the last panel of a Session kept when its last follower left. */
		keptPanels = /* @__PURE__ */ new WeakMap();
		worktreeStates;
		creations;
		patches;
		layers;
		reviews;
		/** The viewed marks read for each change request, by head commit. */
		viewed;
		lenses = new LensRegistry();
		lensResults;
		/** Review changes `forge/review-changed` announced per change request, which each panel entry reports. */
		reviewRevisions = /* @__PURE__ */ new Map();
		states;
		viewerLists;
		/** Readers of `providerHosts`, which take a frame after each provider change. */
		hostReaders = /* @__PURE__ */ new Set();
		/** Ends every `providerHosts` stream once the Remote stops. */
		hostStreams = new AbortController();
		/** The change request a review conversation's draft quotes, per Session, bound once its first message enters the inbox. */
		staged = /* @__PURE__ */ new Map();
		/** Review page streams of change requests shown in full, which a review change makes publish again. */
		reviewFollowers = /* @__PURE__ */ new Set();
		stopPanels;
		stopStates;
		constructor(ctx, config) {
			super(ctx, "forgePanel");
			const resolved = config;
			if (resolved.gitCommand.trim().length === 0) throw new Error("forge-panel: gitCommand must not be empty");
			for (const key of [
				"gitTimeoutMs",
				"graceMs",
				"maxOutputBytes",
				"readinessTimeoutMs",
				"reviewRefreshMs",
				"statusMaxAgeMs",
				"lensTimeoutMs",
				"reviewListIntervalMs",
				"reviewCountIntervalMs",
				"reviewMaxBackoffMs"
			]) {
				const value = resolved[key];
				if (!Number.isSafeInteger(value) || value <= 0 || value > MAX_TIMER_DELAY_MS) throw new Error(`forge-panel: ${key} must be a positive integer no greater than ${MAX_TIMER_DELAY_MS}`);
			}
			for (const key of [
				"maxBranches",
				"maxDiffBytes",
				"maxUntrackedFiles",
				"maxCachedDiffBytes",
				"maxCommits",
				"maxCachedReviewBytes",
				"maxLensReadBytes",
				"maxCachedLensBytes",
				"maxAnnotationsPerFile",
				"reviewPageSize"
			]) if (!Number.isSafeInteger(resolved[key]) || resolved[key] <= 0) throw new Error(`forge-panel: ${key} must be a positive integer`);
			if (resolved.reviewMaxBackoffMs < Math.max(resolved.reviewListIntervalMs, resolved.reviewCountIntervalMs)) throw new Error("forge-panel: reviewMaxBackoffMs must be at least reviewListIntervalMs and reviewCountIntervalMs");
			if (branchNameProblem(`${resolved.worktreePrefix}0`) !== null) throw new Error("forge-panel: worktreePrefix must start a valid Git branch name");
			for (const key of ["testPaths", "interfacePaths"]) if (resolved[key].some((glob) => glob.trim() === "")) throw new Error(`forge-panel: ${key} entries must not be empty`);
			this.layers = new FileLayers(resolved.testPaths, resolved.interfacePaths);
			this.home = ctx;
			this.config = resolved;
			this.patches = new PatchCache(resolved.maxCachedDiffBytes);
			this.reviews = new ReviewCache(resolved.maxCachedReviewBytes, resolved.reviewRefreshMs);
			this.viewed = new ReviewCache(resolved.maxCachedReviewBytes, resolved.reviewRefreshMs);
			this.lensResults = new LensCache(resolved.maxCachedLensBytes);
			ctx.effect(() => () => {
				this.lenses.close();
			}, "forge-panel: lens streams");
			ctx.effect(() => () => {
				this.hostStreams.abort();
			}, "forge-panel: provider host streams");
			this.stopPanels = ctx.effect(() => async () => {
				const panels = [...this.panels.values()];
				this.panels.clear();
				await Promise.allSettled(panels.map((panel) => panel.dispose()));
			}, "forge-panel: stop panels");
			this.stopStates = ctx.effect(() => async () => {
				await this.states?.dispose();
			}, "forge-panel: stop change request states");
			this.viewerLists = new ViewerLists({
				sources: () => ctx.forge.viewerSources(),
				list: async (forge, query, signal) => await ctx.forge.listForViewer(forge, query, signal),
				count: async (forge, host, signal) => await ctx.forge.countForViewer(forge, host, signal),
				signIn: async (forge, host, signal) => (await ctx.forge.readiness({
					forge,
					host
				}, signal)).signIn?.command ?? null,
				report: (error) => {
					ctx.logger.warn(`forge-panel: reading a review list failed: ${String(error)}`);
				}
			}, {
				listIntervalMs: resolved.reviewListIntervalMs,
				countIntervalMs: resolved.reviewCountIntervalMs,
				maxBackoffMs: resolved.reviewMaxBackoffMs,
				pageSize: resolved.reviewPageSize
			});
			const viewerLists = this.viewerLists;
			ctx.effect(() => async () => {
				await viewerLists.dispose();
			}, "forge-panel: stop review lists");
		}
		async [Service.init]() {
			const ctx = this.home;
			const stateOwner = ctx.plugin({
				name: "forge-panel-state",
				inject: ["sessionProjections"],
				apply: async (scope) => {
					this.worktreeStates = await scope.sessionProjections.register(forgeWorktreeProjection);
				}
			});
			await stateOwner;
			this.creations = new WorktreeCreations(ctx, this.worktreeStates, this.config.worktreePrefix, (session) => {
				this.panels.get(session)?.updateWorktree();
			});
			const inbox = ctx.on("agent/inbox/inserted", ({ agent, message }) => {
				this.bindStaged(agent.session);
				this.holdTurn(agent, message);
			});
			const providers = ctx.on("forge/providers-changed", () => {
				this.viewerLists.sourcesChanged();
				for (const reader of this.hostReaders) reader.push(this.providerHostsFrame());
			});
			const events = ctx.on("session/event", (session, event) => {
				this.panels.get(session)?.observe(event);
			});
			const disposed = ctx.on("session/disposed", (session) => {
				this.staged.delete(session.id);
			});
			const reviewChanges = ctx.on("forge/review-changed", (ref, change) => {
				this.reviewChanged(ref, change);
			});
			const services = ctx.on("internal/service", (name) => {
				if (name !== "worktrees") return;
				for (const panel of this.panels.values()) panel.updateWorktree();
			});
			const { creations, stopPanels, stopStates } = this;
			ctx.effect(function* () {
				yield stateOwner.dispose;
				yield inbox;
				yield events;
				yield disposed;
				yield reviewChanges;
				yield providers;
				yield services;
				yield stopPanels;
				yield stopStates;
				yield creations.dispose;
			}, "forge-panel: drain before releasing state");
		}
		/**
		* Stream the panel state of a Session: the current state first, then each
		* later state. Intermediate states may be skipped when the reader is slower
		* than the updates. The stream ends when `signal` aborts or the Remote stops.
		* @param session - Session to follow.
		* @param signal - ends the stream.
		* @returns panel states in publication order.
		*/
		async *follow(session, signal) {
			yield* this.panelOf(session).follow(signal);
		}
		/**
		* Stream the last known state of every change request that a listed
		* Session the caller may read binds: the stored states first, then each
		* state a poll changes or a new binding reveals. Listing reads no Session
		* log: loaded Sessions report their bindings, others the cached Session
		* summary, and a Session without one shows nothing until it is opened.
		* Closed requests are polled at the idle cadence so reopening is observed. The
		* stream ends when `signal` aborts or the Remote stops.
		* @param signal - ends the stream.
		* @returns frames in publication order.
		* @throws when the Host lacks the Session query, projection cache, storage, or Session store service.
		*/
		async *changeRequestStates(signal) {
			const access = this.ctx.get("remoteAccess");
			yield* this.changeRequestStatesHub().stream((id) => access === void 0 || access.allows({
				kind: "session",
				id
			}), signal);
		}
		/**
		* Stream the review page's lists of the signed-in user's change requests on every host a provider lists them on:
		* the lists read so far first, then a frame after each read settles. Streams of the same repository, states, order,
		* and author share one reader, which reads each host every `reviewListIntervalMs` while some stream lasts, one state
		* after the other, and reads a host whose read failed again later each time, up to `reviewMaxBackoffMs`, without
		* delaying the other hosts; nothing is read while no stream lasts. The lists stay for the next stream of the same
		* choice, which reads a host again only once it is due. The stream ends when `signal` aborts or the Remote stops.
		* @param query - the repository to list in, or every repository the user can read on every host; the states, whose
		* change requests each list holds up to `reviewPageSize` of; the order each host cuts a state to that size in; and
		* the one author to list, or every author.
		* @param signal - ends the stream.
		* @returns frames, each complete.
		*/
		async *reviewLists(query, signal) {
			yield* this.viewerLists.lists(query, signal);
		}
		/**
		* Stream the number of open change requests that ask the signed-in user for a review, summed over the hosts read:
		* the latest count first, then each change. It is read every `reviewCountIntervalMs` while some stream lasts, and a
		* list stream of the open change requests of every author in every repository updates it as well. The stream ends
		* when `signal` aborts or the Remote stops.
		* @param signal - ends the stream.
		* @returns frames, each complete.
		*/
		async *reviewCount(signal) {
			yield* this.viewerLists.count(signal);
		}
		/**
		* Stream the hosts on which each registered provider lists the signed-in user's change requests, for the host lists
		* on the Plugins page: the current hosts first, then the hosts after each provider change. A provider lists them on
		* the hosts of its configuration and on the hosts it adds itself, such as the ones its command-line tool is signed in
		* to. The read names no Session, so, like the review page reads, only callers that may use the Host's code host
		* credentials reach it. The stream ends when `signal` aborts or the Remote stops.
		* @param signal - ends the stream.
		* @returns frames, each complete; a provider that lists no change requests is absent.
		*/
		async *providerHosts(signal) {
			const ended = AbortSignal.any([signal, this.hostStreams.signal]);
			ended.throwIfAborted();
			const reader = new Reader(ended);
			this.hostReaders.add(reader);
			reader.push(this.providerHostsFrame());
			try {
				yield* reader.frames();
			} finally {
				reader.dispose();
				this.hostReaders.delete(reader);
			}
		}
		providerHostsFrame() {
			return { providers: this.home.forge.viewerSources().map(({ forge, hosts }) => ({
				forge,
				hosts
			})) };
		}
		/**
		* Read every streamed review page list and the count again at once.
		* @param signal - request cancellation.
		*/
		async reviewRefresh(signal) {
			signal.throwIfAborted();
			this.viewerLists.refresh();
		}
		/**
		* Report whether a provider reaches one of its hosts with the Host's current credentials, for the host list on the
		* Plugins page of that provider's row. The read names no Session, so, like the review page reads, only callers that
		* may use the Host's code host credentials reach it.
		* @param forge - forge family of a registered provider, such as `gitlab`.
		* @param host - host name as the provider's configuration lists it.
		* @param signal - request cancellation.
		* @returns the provider's readiness for the host; `unavailable` with the reason when no provider serves the family,
		* the probe fails, or it runs past `readinessTimeoutMs`.
		*/
		async hostReadiness(forge, host, signal) {
			signal.throwIfAborted();
			try {
				const env_1 = {
					stack: [],
					error: void 0,
					hasError: false
				};
				try {
					const timeout = __addDisposableResource(env_1, deadline(signal, this.config.readinessTimeoutMs, "FORGE_PANEL_READINESS_TIMEOUT"), false);
					return await this.home.forge.readiness({
						forge,
						host: host.toLowerCase()
					}, timeout.signal);
				} catch (e_1) {
					env_1.error = e_1;
					env_1.hasError = true;
				} finally {
					__disposeResources(env_1);
				}
			} catch (error) {
				signal.throwIfAborted();
				return {
					state: "unavailable",
					message: messageOf(error),
					signIn: null
				};
			}
		}
		/**
		* Poll one change request the review page shows at once; its stream reports the result.
		* @param url - web URL of the change request.
		* @param signal - request cancellation.
		* @throws `forgePanel/unrecognized-url` when no provider serves the URL.
		*/
		async reviewPoll(url, signal) {
			signal.throwIfAborted();
			this.home.forge.refresh(this.served(url).ref);
		}
		/**
		* Stream one change request the review page shows in full: its latest polling result first, then each later result
		* and each review change `forge/review-changed` announces for it. The change request is polled through `ctx.forge`
		* while the stream lasts. Review page reads and actions name a change request by URL and need no Session binding, so
		* only callers that may use the Host's code host credentials reach them.
		* @param url - web URL of the change request.
		* @param signal - ends the stream.
		* @returns frames, each complete.
		* @throws `forgePanel/unrecognized-url` when no provider serves the URL.
		*/
		async *reviewChangeRequest(url, signal) {
			signal.throwIfAborted();
			const { ref } = this.served(url);
			const key = changeRequestKey(ref);
			const reader = new Reader(signal);
			let update = this.home.forge.latest(ref) ?? null;
			let snapshot = update !== null && "snapshot" in update ? update.snapshot : null;
			const emit = () => {
				const forge = this.home.forge.describe(ref.repository.forge) ?? null;
				reader.push({
					url,
					ref,
					forge,
					update,
					snapshot,
					reviewRevision: this.reviewRevisions.get(key) ?? 0
				});
			};
			const follower = {
				key,
				emit
			};
			this.reviewFollowers.add(follower);
			const stop = this.home.forge.watch(ref, (next) => {
				update = next;
				if ("snapshot" in next) snapshot = next.snapshot;
				emit();
			}, { maxAgeMs: this.config.statusMaxAgeMs });
			emit();
			try {
				yield* reader.frames();
			} finally {
				stop();
				this.reviewFollowers.delete(follower);
				reader.dispose();
			}
		}
		/**
		* Read the description and labels of a change request for the review page.
		* @param url - web URL of the change request.
		* @param signal - request cancellation.
		* @returns the description.
		* @throws `forgePanel/unrecognized-url` when no provider serves the URL; `forgePanel/description-failed` with the
		* host's reason when the host does not provide it.
		*/
		async reviewDescription(url, signal) {
			signal.throwIfAborted();
			const result = await this.home.forge.readDescription(this.served(url).ref, signal);
			if ("code" in result) throw new RemoteError("forgePanel/description-failed", result.message, {});
			return result;
		}
		/**
		* Read the activity of a change request for the review page: its comments, submitted reviews, commits, and changes
		* of state.
		* @param url - web URL of the change request.
		* @param signal - request cancellation.
		* @returns the activity, or null when the change request's provider reads none.
		* @throws `forgePanel/unrecognized-url` when no provider serves the URL; `forgePanel/activity-failed` with the
		* host's reason when the host does not provide it.
		*/
		async reviewActivity(url, signal) {
			signal.throwIfAborted();
			const result = await this.home.forge.readActivity(this.served(url).ref, signal);
			if (!("code" in result)) return result;
			if (result.code === "unsupported") return null;
			throw new RemoteError("forgePanel/activity-failed", result.message, {});
		}
		/**
		* Add a comment to the conversation of a change request the review page shows.
		* @param url - web URL of the change request.
		* @param body - Markdown source of the comment.
		* @param signal - request cancellation.
		* @throws `forgePanel/unrecognized-url` when no provider serves the URL; `forgePanel/action-failed` when `body` is
		* blank, or with the host's reason; `forgePanel/action-unknown` when the host's answer did not confirm the comment.
		*/
		async reviewComment(url, body, signal) {
			signal.throwIfAborted();
			const { ref } = this.served(url);
			if (body.trim() === "") throw new RemoteError("forgePanel/action-failed", "The comment is empty", {});
			const failure = await this.home.forge.addComment(ref, body, signal);
			if (failure !== void 0) throw actionError(failure);
		}
		/**
		* Read every check of a change request the review page shows.
		* @param url - web URL of the change request.
		* @param headSha - head commit whose checks the page shows.
		* @param signal - request cancellation.
		* @returns the snapshot with every check.
		* @throws as {@link ForgePanelController.changeRequestChecks} does, with `forgePanel/unrecognized-url` in place of
		* `forgePanel/not-bound`.
		*/
		async reviewChecks(url, headSha, signal) {
			signal.throwIfAborted();
			return await this.readChecks(this.served(url).ref, headSha, signal, () => {});
		}
		/**
		* Read the review threads of a change request the review page shows, at the head of its latest status.
		* @param url - web URL of the change request.
		* @param headSha - head commit the page shows.
		* @param fresh - whether to read from the host even when threads at this head and update time are kept.
		* @param signal - request cancellation.
		* @returns the threads at `headSha`.
		* @throws as {@link ForgePanelController.changeRequestReview} does, with `forgePanel/unrecognized-url` in place of
		* `forgePanel/not-bound`.
		*/
		async reviewThreads(url, headSha, fresh, signal) {
			signal.throwIfAborted();
			return await this.readThreads(this.served(url), headSha, fresh, signal);
		}
		/**
		* Write to the review threads or the pending review of a change request the review page shows.
		* @param url - web URL of the change request.
		* @param write - the write and the head commit the user saw.
		* @param signal - request cancellation.
		* @returns whether the host took the write, as {@link ForgePanelController.changeRequestReviewWrite} does.
		* @throws `forgePanel/unrecognized-url` when no provider serves the URL; an error for an invalid write.
		*/
		async reviewThreadWrite(url, write, signal) {
			signal.throwIfAborted();
			return await this.writeThreads(this.served(url).ref, write, signal);
		}
		/**
		* Publish a line comment or a completed review on a change request the review page shows.
		* @param url - web URL of the change request.
		* @param request - reviewed head, ranges, plain text, and explicit review decision.
		* @param signal - request cancellation.
		* @returns confirmed publication or a typed failure, as {@link ForgePanelController.submitReview} does.
		* @throws `forgePanel/unrecognized-url` when no provider serves the URL; an error for an invalid review.
		*/
		async reviewSubmit(url, request, signal) {
			signal.throwIfAborted();
			return await this.publishReview(this.served(url).ref, request, signal);
		}
		/**
		* Read the changes of a change request the review page shows, of consecutive commits of it, or of it up to one commit.
		* @param url - web URL of the change request.
		* @param commits - consecutive commits of the change request, the commit its changes go up to, or null for all of it.
		* @param signal - request cancellation.
		* @returns the files and the commit they end at, without a local checkout count.
		* @throws as {@link ForgePanelController.changeRequestDiff} does, with `forgePanel/unrecognized-url` in place of
		* `forgePanel/not-bound`.
		*/
		async reviewDiff(url, commits, signal) {
			signal.throwIfAborted();
			return await this.readDiff(this.served(url), commits, signal, async () => await Promise.resolve(null));
		}
		/**
		* List the commits of a change request the review page shows.
		* @param url - web URL of the change request.
		* @param signal - request cancellation.
		* @returns the commits, or null when the provider does not read commits.
		* @throws `forgePanel/unrecognized-url` when no provider serves the URL; `forgePanel/diff-failed` when the host does
		* not list them.
		*/
		async reviewCommits(url, signal) {
			signal.throwIfAborted();
			const list = await this.home.forge.commits(this.served(url).ref, signal);
			if (list !== void 0 && "code" in list) throw readError(list);
			return list ?? null;
		}
		/**
		* Read one file of a change request's repository at a commit for the review page.
		* @param url - web URL of the change request.
		* @param commit - commit object name.
		* @param path - path relative to the repository root.
		* @param signal - request cancellation.
		* @returns the text.
		* @throws `forgePanel/unrecognized-url` when no provider serves the URL; `forgePanel/diff-too-large` or
		* `forgePanel/diff-failed` when the host does not provide the file.
		*/
		async reviewText(url, commit, path, signal) {
			signal.throwIfAborted();
			const text = await this.home.forge.fileText(this.served(url).ref, commit, path, signal);
			if (typeof text !== "string") throw readError(text);
			return text;
		}
		/**
		* Read the signed-in user's viewed marks on the files of a change request the review page shows, as
		* {@link ForgePanelController.changeRequestViewed} keeps them.
		* @param url - web URL of the change request.
		* @param headSha - head commit of the shown diff.
		* @param fresh - whether to read the host although kept marks could answer, as after a refresh.
		* @param signal - request cancellation.
		* @returns the marks, or null when the provider keeps no viewed marks.
		* @throws `forgePanel/unrecognized-url` when no provider serves the URL; `forgePanel/stale-head` or
		* `forgePanel/viewed-failed` as {@link ForgePanelController.changeRequestViewed} does.
		*/
		async reviewViewed(url, headSha, fresh, signal) {
			signal.throwIfAborted();
			return await this.readViewed(this.served(url).ref, headSha, fresh, signal);
		}
		/**
		* Set or clear the signed-in user's viewed mark on one file of a change request the review page shows.
		* @param url - web URL of the change request.
		* @param request - the file, its mark, and the head commit of the shown diff.
		* @param signal - request cancellation.
		* @throws `forgePanel/unrecognized-url` when no provider serves the URL; the action errors of
		* {@link ForgePanelController.setFileViewed}.
		*/
		async reviewSetViewed(url, request, signal) {
			signal.throwIfAborted();
			await this.writeViewed(this.served(url).ref, request, signal);
		}
		/**
		* Mark a draft change request the review page shows ready for review.
		* @param url - web URL of the change request.
		* @param signal - request cancellation.
		* @throws `forgePanel/unrecognized-url` when no provider serves the URL; `forgePanel/action-failed` or
		* `forgePanel/action-unknown` with the host's reason.
		*/
		async reviewMarkReady(url, signal) {
			signal.throwIfAborted();
			const failure = await this.home.forge.markReady(this.served(url).ref, signal);
			if (failure !== void 0) throw actionError(failure);
		}
		/**
		* Change the state of a change request the review page shows: mark a draft ready, turn it back into a draft, close
		* it, or reopen it.
		* @param url - web URL of the change request.
		* @param change - the change of state.
		* @param signal - request cancellation.
		* @throws `forgePanel/unrecognized-url` when no provider serves the URL; `forgePanel/action-failed` or
		* `forgePanel/action-unknown` with the host's reason.
		*/
		async reviewChangeState(url, change, signal) {
			signal.throwIfAborted();
			const failure = await this.home.forge.changeState(this.served(url).ref, change, signal);
			if (failure !== void 0) throw actionError(failure);
		}
		/**
		* Merge a change request the review page shows while its head is still `headSha`.
		* @param url - web URL of the change request.
		* @param method - how the commits enter the base branch.
		* @param headSha - head commit the user confirmed.
		* @param signal - request cancellation.
		* @throws `forgePanel/unrecognized-url` when no provider serves the URL; `forgePanel/stale-head`,
		* `forgePanel/action-failed`, or `forgePanel/action-unknown` with the host's reason.
		*/
		async reviewMerge(url, method, headSha, signal) {
			signal.throwIfAborted();
			const failure = await this.home.forge.merge(this.served(url).ref, {
				method,
				headSha
			}, signal);
			if (failure !== void 0) throw actionError(failure);
		}
		/**
		* Turn the code host's automatic merge of a change request the review page shows on, while its head is still the
		* request's `headSha`, or off.
		* @param url - web URL of the change request.
		* @param request - on with the merge method and the head commit the user confirmed, or off.
		* @param signal - request cancellation.
		* @throws `forgePanel/unrecognized-url` when no provider serves the URL; `forgePanel/stale-head`,
		* `forgePanel/action-failed`, or `forgePanel/action-unknown` with the host's reason.
		*/
		async reviewSetAutoMerge(url, request, signal) {
			signal.throwIfAborted();
			const failure = await this.home.forge.setAutoMerge(this.served(url).ref, request, signal);
			if (failure !== void 0) throw actionError(failure);
		}
		/**
		* Rerun the failed checks of a change request the review page shows.
		* @param url - web URL of the change request.
		* @param request - the head commit whose checks the user saw.
		* @param signal - request cancellation.
		* @throws `forgePanel/unrecognized-url` when no provider serves the URL; `forgePanel/stale-head`,
		* `forgePanel/action-failed`, or `forgePanel/action-unknown` with the host's reason.
		*/
		async reviewRerunChecks(url, request, signal) {
			signal.throwIfAborted();
			const failure = await this.home.forge.rerunChecks(this.served(url).ref, request, signal);
			if (failure !== void 0) throw actionError(failure);
		}
		/**
		* Request reviews of a change request the review page shows from more reviewers.
		* @param url - web URL of the change request.
		* @param reviewers - the reviewers to ask, by kind and login.
		* @param signal - request cancellation.
		* @throws `forgePanel/unrecognized-url` when no provider serves the URL; `forgePanel/action-failed` or
		* `forgePanel/action-unknown` with the host's reason; an error without reviewers.
		*/
		async reviewRequestReviews(url, reviewers, signal) {
			signal.throwIfAborted();
			await this.askReviews(this.served(url).ref, reviewers, signal);
		}
		/**
		* List accounts a review of a change request the review page shows can be requested from.
		* @param url - web URL of the change request.
		* @param query - text the login or name contains; empty for the host's suggestions.
		* @param signal - request cancellation.
		* @returns the accounts, the host's suggestions first.
		* @throws `forgePanel/unrecognized-url` when no provider serves the URL; `forgePanel/reviewers-failed` when the host
		* does not list them.
		*/
		async reviewReviewerCandidates(url, query, signal) {
			signal.throwIfAborted();
			return await this.candidatesOf(this.served(url).ref, query, signal);
		}
		/**
		* Bring the base branch's new commits into the head branch of a change request the review page shows.
		* @param url - web URL of the change request.
		* @param method - merge or rebase.
		* @param headSha - head commit the user confirmed.
		* @param signal - request cancellation.
		* @throws `forgePanel/unrecognized-url` when no provider serves the URL; `forgePanel/stale-head`,
		* `forgePanel/action-failed`, or `forgePanel/action-unknown` with the host's reason.
		*/
		async reviewUpdateBranch(url, method, headSha, signal) {
			signal.throwIfAborted();
			const failure = await this.home.forge.updateBranch(this.served(url).ref, {
				method,
				headSha
			}, signal);
			if (failure !== void 0) throw actionError(failure);
		}
		/**
		* Remember the change request a review conversation's draft quotes, or forget it with null. When the Session's next
		* message enters its inbox, the change request is bound to the Session with a `track` record before the turn starts;
		* a Session that already started is bound at its next message. The choice lives in memory until then.
		* @param sessionId - the Session whose draft quotes the change request; staging neither loads nor resumes it.
		* @param url - web URL of the change request, or null.
		* @param signal - request cancellation.
		* @throws `forgePanel/unrecognized-url` when no provider serves the URL.
		*/
		async reviewStage(sessionId, url, signal) {
			signal.throwIfAborted();
			if (url === null) {
				this.staged.delete(sessionId);
				return;
			}
			this.served(url);
			this.staged.set(sessionId, url);
		}
		/**
		* Read or await the worktree service's archive cleanup of the Session's checkout.
		* @param sessionId - Session whose cleanup is visible to the caller; reading neither loads nor resumes it.
		* @param revision - null reads now; a matching revision waits for completion.
		* @returns the cleanup state, or null without a worktree service, an attempt, or a current revision.
		*/
		async worktreeCleanup(sessionId, revision) {
			return await this.home.get("worktrees")?.cleanupOf(sessionId, revision) ?? null;
		}
		/**
		* List the branches that can start a worktree of the Session's current checkout: the checked-out branch, each
		* remote's default branch, other local branches, and each remote's other remote-tracking branches, remotes in the
		* order the panel recognizes code hosts.
		* @param session - Session whose checkout is read.
		* @param query - text the branch names must contain, ignoring case; empty for every branch.
		* @param signal - request cancellation.
		* @returns the branches, at most `maxBranches` local branches and `maxBranches` per remote, most recently committed first.
		* @throws `forgePanel/not-a-checkout` outside a checkout; the Git error when Git fails or the listed refs exceed `maxDiffBytes`.
		*/
		async worktreeBases(session, query, signal) {
			signal.throwIfAborted();
			const inspection = await this.checkoutOf(session, signal);
			return parseWorktreeBases((await gitIn(this.home, {
				...this.config,
				maxOutputBytes: this.config.maxDiffBytes
			}, session, inspection.checkout.root, signal)("worktree-bases", [
				"for-each-ref",
				"--sort=-committerdate",
				"--format=%(refname)%00%(symref)",
				...BASE_REF_PREFIXES
			])).stdout, inspection.checkout.branch, remoteOrder(inspection.upstream, inspection.remotes), query, this.config.maxBranches, (remote) => remoteRepository(remote, (url) => this.home.forge.repositoryFromRemote(url)));
		}
		/**
		* List the branches the `branch` scope can compare with, for the Session's current checkout or for a head branch
		* read in its place.
		* @param session - Session whose checkout is read.
		* @param head - full ref of the branch the scope reads in place of the checked-out one, or null for the checkout.
		* @param query - text the branch names must contain, ignoring case; empty for every branch.
		* @param signal - request cancellation.
		* @returns the automatic fork point and at most `maxBranches` remote-tracking and local branches each,
		* most recently committed first, without the branch the scope shows and, for a head, without the Session's
		* checked-out branch, which the automatic fork point compares with; a local branch that a worktree has checked
		* out names that worktree's directory.
		* @throws `forgePanel/not-a-checkout` outside a checkout; `forgePanel/head-missing` when the head does not exist; the
		* Git error when Git fails or the listed refs exceed `maxDiffBytes`.
		*/
		async diffBases(session, head, query, signal) {
			signal.throwIfAborted();
			const { inspection, created, tip, against } = await this.localTarget(session, head, false, signal);
			return await baseBranches(gitIn(this.home, {
				...this.config,
				maxOutputBytes: this.config.maxDiffBytes
			}, session, inspection.checkout.root, signal), inspection, created, query, this.config.maxBranches, tip, against);
		}
		/**
		* Bind a change request to a Session by URL, or restore a dismissed binding.
		* @param session - Session that receives the binding.
		* @param url - web URL of the change request.
		* @param signal - request cancellation.
		* @throws `forgePanel/unrecognized-url` when no registered provider serves the URL.
		*/
		async track(session, url, signal) {
			signal.throwIfAborted();
			if (this.home.forge.changeRequestFromUrl(url) === void 0) throw new RemoteError("forgePanel/unrecognized-url", "No code host provider recognizes the change request URL", {});
			this.home.forgeSession.track(session, url);
		}
		/**
		* Hide a visible binding of a Session; other URLs leave the Session unchanged.
		* @param session - Session that owns the binding.
		* @param url - web URL of the change request.
		* @param signal - request cancellation.
		*/
		async dismiss(session, url, signal) {
			signal.throwIfAborted();
			this.home.forgeSession.dismiss(session, url);
		}
		/**
		* Reinspect a followed Session's checkout, probe sign-in again, and poll its
		* change requests at once; an unfollowed Session is unchanged.
		* @param sessionId - Session whose panel refreshes; refreshing neither loads nor resumes it.
		* @param signal - request cancellation.
		* @returns settles once the inspection and the sign-in probe have ended; poll results reach the panel stream later.
		*/
		async refresh(sessionId, signal) {
			signal.throwIfAborted();
			for (const [session, panel] of this.panels) if (session.id === sessionId) await panel.refresh();
		}
		/**
		* Bring a followed Session's panel up to date after its surface showed again: reinspect the checkout, poll the
		* change requests whose latest poll is older than `statusMaxAgeMs`, probe sign-in again unless the last probe found
		* the host ready, and look the upstream branch up again while the Session shows no change request; an unfollowed
		* Session is unchanged.
		* @param sessionId - Session whose panel is revisited; revisiting neither loads nor resumes it.
		* @param signal - request cancellation.
		* @returns settles once the inspection and the sign-in probe have ended; poll results reach the panel stream later.
		*/
		async revisit(sessionId, signal) {
			signal.throwIfAborted();
			for (const [session, panel] of this.panels) if (session.id === sessionId) await panel.revisit();
		}
		/**
		* Read the changes one scope covers in the checkout of the Session's current directory, or for the head branch the
		* scope names: in the worktree that has it checked out, else from its commits. Git uses the Session's sandbox policy.
		* @param session - Session whose checkout is read.
		* @param scope - which changes to read.
		* @param signal - request cancellation.
		* @returns the files, the base of the `branch` scope, the untracked files left out, and the worktree read for a head.
		* @throws `forgePanel/not-a-checkout` outside a checkout; `forgePanel/head-missing` when the head the scope names
		* does not exist; `forgePanel/no-working-tree` for another scope than `branch` whose head no worktree has checked
		* out; `forgePanel/base-missing` when the base branch
		* chosen for the `branch` scope does not exist; `forgePanel/no-fork-point` for the `branch` scope without
		* a fork point; `forgePanel/commits-missing` when chosen commits are not between the fork point and HEAD in order;
		* `forgePanel/commits-not-linear` when a chosen commit's first parent is not the commit listed before it;
		* `forgePanel/filter-config-failed` when filter configuration cannot be read completely, before
		* any comparison; `forgePanel/diff-too-large` over `maxDiffBytes`; the Git error when Git fails.
		*/
		async localDiff(session, scope, signal) {
			signal.throwIfAborted();
			const { inspection, created, tip, worktree, against } = await this.localTarget(session, scope.head ?? null, scope.kind !== "branch", signal);
			const root = inspection.checkout.root;
			const git = gitIn(this.home, this.config, session, root, signal);
			const fork = scope.kind !== "branch" ? null : await diffing(scope.base === null ? forkPoint(git, inspection, created, tip, against) : chosenForkPoint(git, scope.base, tip));
			const diff = await diffing(localDiff(this.home, this.config, session, root, fork, scope, this.layers, signal, tip));
			return worktree === null ? diff : {
				...diff,
				worktree
			};
		}
		/**
		* List the commits of the `branch` scope of the Session's current checkout or of a head branch read in its place,
		* which the changes view can show one or several of instead of the whole scope.
		* @param session - Session whose checkout is read.
		* @param head - full ref of the branch the scope reads in place of the checked-out one, or null for the checkout.
		* @param base - the base ref of the `branch` scope, or null for its automatic fork point.
		* @param signal - request cancellation.
		* @returns the newest `maxCommits` commits between the fork point and the shown HEAD or branch, oldest first, and its commit.
		* @throws `forgePanel/not-a-checkout` outside a checkout; `forgePanel/head-missing` when the head does not exist;
		* `forgePanel/base-missing` when the base branch does not exist; `forgePanel/no-fork-point` without a fork point;
		* the Git error when Git fails or the listing exceeds `maxDiffBytes`.
		*/
		async localCommits(session, head, base, signal) {
			signal.throwIfAborted();
			const { inspection, created, tip, against } = await this.localTarget(session, head, false, signal);
			const git = gitIn(this.home, {
				...this.config,
				maxOutputBytes: this.config.maxDiffBytes
			}, session, inspection.checkout.root, signal);
			const fork = await diffing(base === null ? forkPoint(git, inspection, created, tip, against) : chosenForkPoint(git, base, tip));
			if (fork === null) throw new RemoteError("forgePanel/no-fork-point", "The checkout has no fork point to compare its branch with", {});
			return await localCommits(git, fork, this.config.maxCommits, tip);
		}
		/**
		* Read the new side of one changed file in a scope, which supplies the
		* unchanged lines between its hunks: the index for `staged`, the last chosen commit for chosen commits of
		* the `branch` scope, the branch for a head read from its commits, else the working tree of the checkout the scope reads.
		* @param session - Session whose checkout is read.
		* @param scope - the scope the diff was read in.
		* @param path - path relative to the checkout's top-level directory, as the diff names it.
		* @param signal - request cancellation.
		* @returns the text.
		* @throws `forgePanel/not-a-checkout` outside a checkout; `forgePanel/head-missing` and `forgePanel/no-working-tree`
		* as for {@link ForgePanelController.localDiff}; `forgePanel/diff-too-large` over `maxDiffBytes`;
		* `forgePanel/commits-missing` for a chosen commit that is not a full object name; an error for a path outside
		* the checkout, binary content, or a failed read.
		*/
		async localText(session, scope, path, signal) {
			signal.throwIfAborted();
			const { inspection, tip } = await this.localTarget(session, scope.head ?? null, scope.kind !== "branch", signal);
			return await diffing(localText(this.home, this.config, session, inspection.checkout.root, scope, path, signal, tip));
		}
		/**
		* Stage, unstage, or restore whole files in the checkout of the Session's current directory, or return index
		* entries to the tree an earlier write reported. The caller's press authorizes the write, so Git runs without the
		* Session's sandbox policy and under any access mode. The Session's panel inspects the checkout again afterwards,
		* whether or not the write succeeded.
		* @param session - Session whose checkout is written.
		* @param write - the write; `stage` and `restore` name each file with the digest of the change the reader saw.
		* @param signal - request cancellation.
		* @returns the index before a `stage` or `unstage` as a tree, for undoing it.
		* @throws `forgePanel/not-a-checkout` outside a checkout; `forgePanel/local-stale` before anything is written when a
		* file's unstaged change is not the one the reader saw; `forgePanel/local-path-replaced` before anything is written
		* when a deleted file's path holds a directory; the errors of {@link ForgePanelController.localDiff} for the
		* `unstaged` scope; an error for a path outside the checkout, a tree that is not a full object name, a restore of a
		* submodule or of a file without index content, or a Git failure.
		*/
		async localWrite(session, write, signal) {
			signal.throwIfAborted();
			const inspection = await this.checkoutOf(session, signal);
			try {
				return await diffing(localWrite(this.home, this.config, session, inspection.checkout.root, write, this.layers, signal));
			} catch (error) {
				if (error instanceof LocalChangesStale) throw new RemoteError("forgePanel/local-stale", error.message, {}, { cause: error });
				if (error instanceof LocalPathReplaced) throw new RemoteError("forgePanel/local-path-replaced", error.message, {}, { cause: error });
				throw error;
			} finally {
				this.panels.get(session)?.reinspect();
			}
		}
		/**
		* Load complete checks for the change request whose list the user opened.
		* @param session - Session retaining the visible binding.
		* @param url - binding URL.
		* @param headSha - commit displayed by the card; a different head rejects the result.
		* @param signal - cancellation when the list closes.
		* @returns the complete snapshot at the displayed head.
		* @throws `forgePanel/not-bound` for an invisible binding, `forgePanel/stale-head` for a moved head,
		* or `forgePanel/checks-failed` when the provider cannot complete the read.
		*/
		async changeRequestChecks(session, url, headSha, signal) {
			signal.throwIfAborted();
			return await this.readChecks(this.bound(session, url).ref, headSha, signal, () => {
				this.bound(session, url);
			});
		}
		/**
		* List the commits of a change request of a Session at its current head, which the changes view can show one or
		* several of instead of the whole change request.
		* @param session - Session the change request is bound to.
		* @param url - binding URL of the change request.
		* @param signal - request cancellation.
		* @returns the commits oldest first with the head they were read at, or null when the provider does not read commits.
		* @throws `forgePanel/not-bound` unless the URL is a visible binding of the Session that a provider serves;
		* `forgePanel/diff-failed` when the host does not list them.
		*/
		async changeRequestCommits(session, url, signal) {
			signal.throwIfAborted();
			const list = await this.home.forge.commits(this.bound(session, url).ref, signal);
			if (list !== void 0 && "code" in list) throw readError(list);
			return list ?? null;
		}
		/**
		* Read the changes of a change request of a Session as its code host
		* computes them, with each file's layer following the root `.gitattributes`
		* of the commit the diff ends at. Without `commits` the diff covers the change
		* request at the head commit of its latest status; a patch already read at the
		* same head commit and base branch is reused from memory with its attributes, for
		* any Session, until `maxCachedDiffBytes` evicts it. With consecutive `commits`, it covers those
		* commits, from the first one's first parent to the last; with `commits` up to one commit, it covers
		* the change request as that commit ended it, from the merge base of the status's base commit with
		* that commit, which the host reads by name whether or not the change request still lists it. Either
		* is read every time.
		* @param session - Session the change request is bound to.
		* @param url - binding URL of the change request.
		* @param commits - consecutive commits of the change request, the commit its changes go up to, or null for all of it.
		* @param signal - request cancellation.
		* @returns the files, the commit they end at, each file's web page, and the commits the checkout has beyond the head.
		* @throws `forgePanel/not-bound` unless the URL is a visible binding of the Session that a provider serves;
		* `forgePanel/commits-missing` when chosen commits are not among the change request's commits in order, and for a
		* commit to go up to that is not a full object name or that the host does not have;
		* `forgePanel/commits-not-linear` when a chosen commit's first parent is not the commit listed before it;
		* `forgePanel/stale-head` without `commits` when the head moved past the latest status, which is then polled again;
		* `forgePanel/diff-too-large` when the host or its provider refuses the diff over a size limit;
		* `forgePanel/diff-failed` before its status was read, for a first chosen commit without a parent, for changes up
		* to a commit while the status names no base commit, and when the host does not provide the commits, the merge
		* base, the diff, or an existing `.gitattributes` otherwise.
		*/
		async changeRequestDiff(session, url, commits, signal) {
			signal.throwIfAborted();
			return await this.readDiff(this.bound(session, url), commits, signal, async (headBranch, headSha) => {
				try {
					return await aheadOf(gitIn(this.home, this.config, session, this.home.workingDirectory.get(session), signal), headBranch, headSha);
				} catch (_error) {
					return null;
				}
			});
		}
		/**
		* Read one file of a change request's repository at a commit, which
		* supplies the unchanged lines between the hunks of its diff.
		* @param session - Session the change request is bound to.
		* @param url - binding URL of the change request.
		* @param commit - commit object name, the head commit of the diff.
		* @param path - path relative to the repository root.
		* @param signal - request cancellation.
		* @returns the text.
		* @throws `forgePanel/not-bound` unless the URL is a visible binding of the Session that a provider serves;
		* `forgePanel/diff-too-large` when the host or its provider refuses the file over a size limit;
		* `forgePanel/diff-failed` when the host does not provide the file otherwise.
		*/
		async changeRequestText(session, url, commit, path, signal) {
			signal.throwIfAborted();
			const text = await this.home.forge.fileText(this.bound(session, url).ref, commit, path, signal);
			if (typeof text !== "string") throw readError(text);
			return text;
		}
		/**
		* Register a filter lens as an effect on the calling fiber. The changes views list it while it is registered; ending
		* the registration aborts its running classifications and waits for them.
		* @param lens - the lens.
		* @returns the disposer that unregisters the lens and waits for its classifications to stop.
		* @throws when another registration holds `lens.id`.
		*/
		registerLens(lens) {
			const dispose = this.ctx.effect(() => this.lenses.add(lens), "forge-panel: lens");
			return async () => {
				await dispose();
			};
		}
		/**
		* Stream the facts every changes view reads about the panel's extensions: the current facts first, then the facts
		* after each lens registration or withdrawal. The stream ends when `signal` aborts or the Remote stops.
		* @param signal - ends the stream.
		* @returns the registered lenses and the annotation limit, in publication order.
		*/
		async *extensions(signal) {
			for await (const lenses of this.lenses.follow(signal)) yield {
				lenses,
				maxAnnotationsPerFile: this.config.maxAnnotationsPerFile
			};
		}
		/**
		* Classify the files a changes view of a Session shows with one registered lens: progress frames while the lens
		* runs, then the files it keeps. Results for the same files, lens, and lens version are reused from memory until
		* `maxCachedLensBytes` evicts them. Local changes are read with the Session's permissions; a change request's files
		* are those `changeRequestDiff` reads.
		* @param session - Session whose checkout or binding the view shows.
		* @param request - the view's source, the version of the files it shows, and the lens.
		* @param signal - ends the classification.
		* @returns progress frames, then one result frame.
		* @throws `forgePanel/lens-missing` while no lens holds the identity or once its registration ends;
		* `forgePanel/lens-stale` before a change request's status was read, when the files differ from `request.version`, and
		* when local files changed while the lens ran;
		* `forgePanel/lens-failed` when the lens fails, runs past `lensTimeoutMs`, reads past `maxLensReadBytes`, or answers
		* over `maxCachedLensBytes`; the errors of `localDiff` and `changeRequestDiff` for the files.
		*/
		async *changesLens(session, request, signal) {
			signal.throwIfAborted();
			const registration = this.lenses.get(request.lens);
			if (registration === void 0) throw new RemoteError("forgePanel/lens-missing", `No lens "${request.lens}" is registered`, {});
			const subject = await this.lensSubject(session, request.source, signal);
			signal.throwIfAborted();
			if (registration.lifetime.aborted) throw new RemoteError("forgePanel/lens-missing", `No lens "${request.lens}" is registered`, {});
			if (lensVersion(subject.files) !== request.version) throw new RemoteError("forgePanel/lens-stale", "The changes were read again since the view showed them", {});
			const key = JSON.stringify([
				subject.key,
				request.version,
				request.lens,
				registration.lens.version
			]);
			const kept = this.lensResults.get(key);
			if (kept !== void 0) {
				yield {
					kind: "result",
					files: kept
				};
				return;
			}
			const limits = {
				timeoutMs: this.config.lensTimeoutMs,
				maxReadBytes: this.config.maxLensReadBytes,
				maxResultBytes: this.config.maxCachedLensBytes
			};
			try {
				for await (const frame of lensFrames((progress) => runLens(registration, subject, limits, signal, progress))) {
					if (frame.kind === "result") {
						if (request.source.kind === "local") {
							if (lensVersion((await this.lensSubject(session, request.source, signal)).files) !== request.version) throw new RemoteError("forgePanel/lens-stale", "The changes moved while the lens read them", {});
						}
						this.lensResults.set(key, frame.files);
					}
					yield frame;
				}
			} catch (error) {
				if (error instanceof LensWithdrawn) throw new RemoteError("forgePanel/lens-missing", error.message, {});
				if (error instanceof LensFailed) throw new RemoteError("forgePanel/lens-failed", error.message, {});
				throw error;
			}
		}
		/**
		* Read the signed-in user's viewed marks on the files of a change request of a Session, which the host keeps for the
		* whole change request. Marks read at the same head are kept in memory and returned until they are `reviewRefreshMs`
		* old or `maxCachedReviewBytes` evicts them; a mark saved through `ctx.forge` at that head replaces the kept state
		* of its file, so the read after a save costs no request.
		* @param session - Session the change request is bound to.
		* @param url - binding URL of the change request.
		* @param headSha - head commit of the shown diff; marks read at another head are refused.
		* @param fresh - whether to read the host although kept marks could answer, as after a refresh.
		* @param signal - request cancellation.
		* @returns the marks at `headSha`, or null when the provider keeps no viewed marks.
		* @throws `forgePanel/not-bound` unless the URL is a visible binding of the Session that a provider serves;
		* `forgePanel/stale-head` when the head moved past `headSha`, which is then polled again; `forgePanel/viewed-failed`
		* when the host does not provide the marks otherwise.
		*/
		async changeRequestViewed(session, url, headSha, fresh, signal) {
			signal.throwIfAborted();
			return await this.readViewed(this.bound(session, url).ref, headSha, fresh, signal);
		}
		/**
		* Set or clear the signed-in user's viewed mark on one file of a change request of a Session.
		* @param session - Session the change request is bound to.
		* @param url - binding URL of the change request.
		* @param request - the file, its mark, and the head commit of the shown diff.
		* @param signal - request cancellation.
		* @throws `forgePanel/not-bound` unless the URL is a visible binding of the Session that a provider serves;
		* `forgePanel/stale-head` when the head moved past `request.headSha`; `forgePanel/action-failed` with the host's
		* reason when the host refuses, cannot be reached, or keeps no viewed marks; `forgePanel/action-unknown` when the host
		* did not confirm whether it saved the mark.
		*/
		async setFileViewed(session, url, request, signal) {
			signal.throwIfAborted();
			await this.writeViewed(this.bound(session, url).ref, request, signal);
		}
		/**
		* Read the review threads of a change request of a Session at the head commit of its displayed diff. Threads read
		* at the same head commit and update time are reused from memory, for any Session, until they are
		* `reviewRefreshMs` old, `maxCachedReviewBytes` evicts them, or a review write through this panel drops them; a read
		* again after that age, or a `fresh` read, shows threads resolved elsewhere since, which do not change a GitHub pull
		* request's update time.
		* @param session - Session the change request is bound to.
		* @param url - binding URL of the change request.
		* @param headSha - head commit of the displayed diff.
		* @param fresh - whether to read from the host even when threads at this head and update time are kept, as after the
		* reader refreshes the view; the result replaces the kept threads.
		* @param signal - request cancellation.
		* @returns the threads at `headSha`, with `current` positions numbering the files of that diff.
		* @throws `forgePanel/not-bound` unless the URL is a visible binding of the Session that a provider serves;
		* `forgePanel/stale-head` when the latest status or the host names another head, which a host answer polls again;
		* `forgePanel/review-unsupported` when the provider cannot read reviews; `forgePanel/review-failed` before the
		* status was read and when the host does not provide the threads otherwise.
		*/
		async changeRequestReview(session, url, headSha, fresh, signal) {
			signal.throwIfAborted();
			return await this.readThreads(this.bound(session, url), headSha, fresh, signal);
		}
		/**
		* Publish a line comment or completed review for a visible Session binding. The threads kept for the change request
		* are dropped once the host answers, so the next read shows the comments.
		* @param session - Session retaining the change request.
		* @param url - visible binding URL.
		* @param request - reviewed head, ranges, plain text, and explicit review decision.
		* @param signal - request cancellation.
		* @returns confirmed publication or a typed failure; unknown outcomes require reconciliation on the host.
		*/
		async submitReview(session, url, request, signal) {
			signal.throwIfAborted();
			return await this.publishReview(this.bound(session, url).ref, request, signal);
		}
		/**
		* Write to the review threads or the pending review of a change request of a Session while its head is still the
		* head the user saw. The threads kept for the change request are dropped once the host answers, so the next read
		* shows the write, which a resolve does not show through a GitHub pull request's update time.
		* @param session - Session the change request is bound to.
		* @param url - binding URL of the change request.
		* @param write - the write and the head commit of the threads the user saw.
		* @param signal - request cancellation.
		* @returns whether the host took the write; `stale` once the head moved, which polls the change request again, and
		* `unknown` when the outcome must be checked on the host before the write is tried again.
		* @throws `forgePanel/not-bound` unless the URL is a visible binding of the Session that a provider serves; an error
		* for a write without text, a head that is not a commit object name, or an invalid line range.
		*/
		async changeRequestReviewWrite(session, url, write, signal) {
			signal.throwIfAborted();
			return await this.writeThreads(this.bound(session, url).ref, write, signal);
		}
		/**
		* Mark a draft change request of a Session ready for review; the change
		* request is polled again once the host answers.
		* @param session - Session the change request is bound to.
		* @param url - binding URL of the change request.
		* @param signal - request cancellation.
		* @throws `forgePanel/not-bound` unless the URL is a visible binding of the Session that a provider serves;
		* `forgePanel/action-failed` with the host's reason when the host refuses or cannot be reached.
		*/
		async markReady(session, url, signal) {
			signal.throwIfAborted();
			const failure = await this.home.forge.markReady(this.bound(session, url).ref, signal);
			if (failure !== void 0) throw actionError(failure);
		}
		/**
		* Merge a change request of a Session while its head is still `headSha`;
		* the change request is polled again once the host answers.
		* @param session - Session the change request is bound to.
		* @param url - binding URL of the change request.
		* @param method - how the commits enter the base branch.
		* @param headSha - head commit the user confirmed.
		* @param signal - request cancellation.
		* @throws `forgePanel/not-bound` unless the URL is a visible binding of the Session that a provider serves;
		* `forgePanel/stale-head` when the head moved past `headSha`; `forgePanel/action-failed` with the host's
		* reason when the host refuses otherwise or cannot be reached.
		*/
		async merge(session, url, method, headSha, signal) {
			signal.throwIfAborted();
			const failure = await this.home.forge.merge(this.bound(session, url).ref, {
				method,
				headSha
			}, signal);
			if (failure !== void 0) throw actionError(failure);
		}
		/**
		* Turn the code host's automatic merge of a change request of a Session on, while its head is still the request's
		* `headSha`, or off; the change request is polled again once the host answers.
		* @param session - Session the change request is bound to.
		* @param url - binding URL of the change request.
		* @param request - on with the merge method and the head commit the user confirmed, or off.
		* @param signal - request cancellation.
		* @throws `forgePanel/not-bound` unless the URL is a visible binding of the Session that a provider serves;
		* `forgePanel/stale-head` when the head moved past the request's `headSha`; `forgePanel/action-failed` with the
		* host's reason when the host refuses otherwise, cannot be reached, or sets no automatic merge;
		* `forgePanel/action-unknown` when the host's answer did not confirm the change.
		*/
		async setAutoMerge(session, url, request, signal) {
			signal.throwIfAborted();
			const failure = await this.home.forge.setAutoMerge(this.bound(session, url).ref, request, signal);
			if (failure !== void 0) throw actionError(failure);
		}
		/**
		* Rerun the failed checks of a change request of a Session while its head is still the commit whose checks the user
		* saw; the change request is polled again once the host answers.
		* @param session - Session the change request is bound to.
		* @param url - binding URL of the change request.
		* @param request - the head commit whose checks the user saw.
		* @param signal - request cancellation.
		* @throws `forgePanel/not-bound` unless the URL is a visible binding of the Session that a provider serves;
		* `forgePanel/stale-head` when the head moved past `request.headSha`; `forgePanel/action-failed` with the host's
		* reason when the host refuses, cannot be reached, or reruns no checks; `forgePanel/action-unknown` when the host did
		* not confirm whether it started the rerun.
		*/
		async rerunChecks(session, url, request, signal) {
			signal.throwIfAborted();
			const failure = await this.home.forge.rerunChecks(this.bound(session, url).ref, request, signal);
			if (failure !== void 0) throw actionError(failure);
		}
		/**
		* Request reviews of a change request of a Session from more reviewers; the change request is polled again once the
		* host answers.
		* @param session - Session the change request is bound to.
		* @param url - binding URL of the change request.
		* @param reviewers - the reviewers to ask, by kind and login.
		* @param signal - request cancellation.
		* @throws `forgePanel/not-bound` unless the URL is a visible binding of the Session that a provider serves;
		* `forgePanel/action-failed` with the host's reason when the host refuses, cannot be reached, or requests no reviews;
		* `forgePanel/action-unknown` when the host did not confirm whether it requested the reviews.
		*/
		async requestReviews(session, url, reviewers, signal) {
			signal.throwIfAborted();
			await this.askReviews(this.bound(session, url).ref, reviewers, signal);
		}
		/**
		* List accounts a review of a change request of a Session can be requested from.
		* @param session - Session the change request is bound to.
		* @param url - binding URL of the change request.
		* @param query - text the login or name contains; empty for the host's suggestions and first accounts.
		* @param signal - request cancellation.
		* @returns the accounts, the host's suggestions first.
		* @throws `forgePanel/not-bound` unless the URL is a visible binding of the Session that a provider serves;
		* `forgePanel/reviewers-failed` when the host does not list them.
		*/
		async reviewerCandidates(session, url, query, signal) {
			signal.throwIfAborted();
			return await this.candidatesOf(this.bound(session, url).ref, query, signal);
		}
		/**
		* Bring the base branch's new commits into the head branch of a change request of a Session while its head is still
		* `headSha`; the change request is polled again once the host answers.
		* @param session - Session the change request is bound to.
		* @param url - binding URL of the change request.
		* @param method - merge commit or rebase.
		* @param headSha - head commit the user confirmed.
		* @param signal - request cancellation.
		* @throws `forgePanel/not-bound` unless the URL is a visible binding of the Session that a provider serves;
		* `forgePanel/stale-head` when the head moved past `headSha`; `forgePanel/action-failed` with the host's reason when
		* the host refuses, cannot be reached, or updates no branches; `forgePanel/action-unknown` when the host did not
		* confirm whether it started the update.
		*/
		async updateBranch(session, url, method, headSha, signal) {
			signal.throwIfAborted();
			const failure = await this.home.forge.updateBranch(this.bound(session, url).ref, {
				method,
				headSha
			}, signal);
			if (failure !== void 0) throw actionError(failure);
		}
		/**
		* Ask for a new worktree before the Session's first turn, replacing an open
		* request and forgetting a failed attempt. While the next message waits in
		* the inbox, or else at the first step proposal, the panel creates the
		* branch `name`, or a generated branch per attempt when it is null, from
		* `from`, or from HEAD of the current checkout when it is null, and enters
		* its checkout; a remote-tracking `from` is fetched first. A message that
		* already waits after a failed or stopped attempt keeps waiting for
		* {@link ForgePanelController.retryWorktree}.
		* @param session - Session without a started turn.
		* @param from - full name of a local or remote-tracking base branch, or null for HEAD.
		* @param name - new branch name, or null to generate one per attempt.
		* @param signal - request cancellation.
		* @throws `forgePanel/invalid-branch` when `from` is empty; `forgePanel/invalid-name` when `name` breaks
		* a branch-name rule; `forgePanel/branch-exists` when the checkout has a local branch named `name`;
		* `forgePanel/not-a-checkout` when a name is checked outside a checkout; `forgePanel/worktrees-unavailable`
		* without a worktree service; `forgePanel/session-started` after a turn started or the worktree was
		* created; `forgePanel/session-busy` while the worktree is being created.
		*/
		async requestWorktree(session, from, name, signal) {
			signal.throwIfAborted();
			if (from?.length === 0) throw new RemoteError("forgePanel/invalid-branch", "The base branch name is empty", {});
			this.editableWorktree(session);
			if (name !== null) {
				await this.checkBranchName(session, name, signal);
				this.editableWorktree(session);
			}
			this.creations.forget(session);
			appendPluginRecord(session, WORKTREE_RECORD, {
				action: "request",
				from,
				...name === null ? {} : { name }
			});
			this.creations.recheck(session);
		}
		/**
		* Withdraw the open worktree request of a Session with its failed attempt,
		* which lets a waiting message go on in the current checkout; without a
		* request the Session is unchanged. Withdrawing needs no worktree service.
		* @param session - Session without a started turn.
		* @param signal - request cancellation.
		* @throws `forgePanel/session-started` after a turn started or the worktree was created;
		* `forgePanel/session-busy` while the worktree is being created.
		*/
		async cancelWorktree(session, signal) {
			signal.throwIfAborted();
			if (this.changeableWorktree(session).request === null) return;
			this.creations.forget(session);
			appendPluginRecord(session, WORKTREE_RECORD, { action: "cancel" });
			this.creations.recheck(session);
		}
		/**
		* Stop the creation a message of the Session waits for; the message keeps
		* waiting with the request still open. Without such a creation the Session
		* is unchanged.
		* @param session - Session whose creation stops.
		* @param signal - request cancellation.
		*/
		async stopCreation(session, signal) {
			signal.throwIfAborted();
			this.creations.stop(session);
		}
		/**
		* Make another attempt, on the requested branch name or a new generated
		* one, at the worktree a message of the Session waits for after a failed or
		* stopped attempt.
		* @param session - Session whose message waits.
		* @param fetch - false skips fetching a remote-tracking base branch for this attempt, which then starts from the
		* commit last fetched.
		* @param signal - request cancellation.
		* @throws `forgePanel/not-waiting` when no message waits or an attempt is running.
		*/
		async retryWorktree(session, fetch, signal) {
			signal.throwIfAborted();
			if (!this.creations.retry(session, fetch)) throw new RemoteError("forgePanel/not-waiting", "No message waits for another attempt at the worktree", {});
		}
		/**
		* Check out the created worktree of a Session again at its recorded
		* directory when that directory is gone: its branch when the branch still
		* exists, otherwise a new branch of the same name at the base commit. Changes
		* that were never committed are not recovered. Runs as Agent maintenance,
		* inside the wait of a message that waits for the restoration, which then
		* goes on; without a missing directory the Session is unchanged.
		* @param session - Session whose worktree directory is gone.
		* @param signal - request cancellation, which aborts the restoration.
		* @throws `forgePanel/no-worktree` without a created worktree; `forgePanel/worktrees-unavailable`
		* without a worktree service; `forgePanel/session-busy` while the Session's Agent is not loaded or
		* has other work; `forgePanel/restore-failed` when Git fails.
		*/
		async restoreWorktree(session, signal) {
			signal.throwIfAborted();
			const created = this.createdWorktree(session);
			const worktrees = this.home.get("worktrees");
			if (worktrees === void 0) throw new RemoteError("forgePanel/worktrees-unavailable", "No worktree service is mounted", {});
			await this.maintain(session, async (agent, work) => {
				const operation = AbortSignal.any([signal, work]);
				try {
					await this.creations.restore(agent, worktrees, created, operation, () => {
						this.panels.get(session)?.restored();
					}, async (check) => await missingWorktree(this.home, this.config, session, this.worktreeState(session), created.path, check) === null);
				} catch (error) {
					operation.throwIfAborted();
					throw new RemoteError("forgePanel/restore-failed", messageOf(error), {}, { cause: error });
				}
			});
			this.panels.get(session)?.reinspect();
		}
		/**
		* Move a Session from its created worktree to the source checkout the
		* worktree came from; the Session no longer works in the worktree. Runs as
		* Agent maintenance, inside the wait of a message that waits for the removed
		* worktree, which then goes on.
		* @param session - Session with a created worktree.
		* @param signal - request cancellation.
		* @throws `forgePanel/no-worktree` without a created worktree; `forgePanel/session-busy` while the
		* Session's Agent is not loaded or has other work; the working-directory service's error when the
		* source checkout no longer exists.
		*/
		async continueInProject(session, signal) {
			signal.throwIfAborted();
			const created = this.createdWorktree(session);
			await this.maintain(session, async (agent, work) => {
				await this.home.workingDirectory.set(agent, created.repositoryRoot, AbortSignal.any([signal, work]));
			});
		}
		/**
		* Hold the turn of a message entering a Session's next-turn queue while the
		* Session's requested worktree does not exist yet, or while the worktree
		* the Session works in is checked and, when gone, until it is restored or
		* left. The message is entering, so the delivery has not woken the Agent
		* yet and its wake waits for the hold. A message for the next step, such as
		* a notice another plugin queues, opens no turn and gets no hold.
		* @param agent - Agent whose inbox receives the message.
		* @param message - the entering message.
		*/
		holdTurn(agent, message) {
			if (!agent.inbox.nextTurn.some((queued) => queued.id === message.id)) return;
			const session = agent.session;
			const state = this.worktreeState(session);
			if (state.request !== null && state.created === null && !state.locked) this.creations.holdCreation(agent);
			else if (state.created !== null && within(state.created.path, this.home.workingDirectory.get(session))) this.creations.holdRestoration(agent, (signal) => this.missingFor(session, signal));
		}
		/**
		* Check whether the worktree the Session works in is gone.
		* @param session - Session to check.
		* @param signal - cancellation of the check.
		* @returns the missing worktree, or null while it exists or once the Session works elsewhere.
		* @throws when the filesystem or Git cannot answer.
		*/
		async missingFor(session, signal) {
			const directory = this.home.workingDirectory.get(session);
			const panel = this.panels.get(session);
			const missing = panel === void 0 ? await missingWorktree(this.home, this.config, session, this.worktreeState(session), directory, signal) : await panel.checkMissing(signal);
			return this.home.workingDirectory.get(session) === directory ? missing : null;
		}
		/** The files of a change request at the head a status recorded, read once per head and base branch while the cache keeps them. */
		async headFiles(ref, snapshot, signal) {
			const { headSha, baseBranch } = snapshot;
			const key = changeRequestKey(ref);
			const version = JSON.stringify([headSha, baseBranch]);
			let read = this.patches.get(key, version);
			if (read === void 0) {
				read = await this.patchAt(ref, headSha, async (operation) => await this.home.forge.diff(ref, headSha, operation), signal);
				this.patches.set(key, version, read);
			}
			return this.layers.classify(parseDiff(read.patch), read.attributes);
		}
		/** The files of consecutive commits of a change request, from the first one's first parent, which is returned too, to the last. */
		async commitFiles(ref, commits, signal) {
			const list = await this.home.forge.commits(ref, signal);
			if (list === void 0) throw new RemoteError("forgePanel/diff-failed", "The code host provider does not read commits", {});
			if ("code" in list) throw readError(list);
			const start = rangeStart(list.commits, commits);
			if (start === "missing") throw new RemoteError("forgePanel/commits-missing", "The chosen commits are no longer in the change request", {});
			if (start === "not-linear") throw new RemoteError("forgePanel/commits-not-linear", "The chosen commits are not one run of first parents", {});
			const parent = start.parent;
			if (parent === null) throw new RemoteError("forgePanel/diff-failed", "The first chosen commit has no parent to compare with", {});
			const { patch, attributes } = await this.patchAt(ref, commits.to, async (operation) => await this.home.forge.compare(ref, parent, commits.to, operation), signal);
			return {
				files: this.layers.classify(parseDiff(patch), attributes),
				parent
			};
		}
		/**
		* The files of a change request up to a commit, from the merge base of the status's base commit with it, which is
		* returned too. The provider reads that commit by name, so it may have left the change request's listed commits; a
		* commit the host does not have is refused as `forgePanel/commits-missing`.
		*/
		async filesUpTo(ref, snapshot, commit, signal) {
			if (!isCommit(commit)) throw new RemoteError("forgePanel/commits-missing", "The chosen commit is not a full object name", {});
			if (snapshot.baseSha === void 0) throw new RemoteError("forgePanel/diff-failed", "The code host provider reports no base commit to compare from", {});
			const base = await this.home.forge.mergeBase(ref, snapshot.baseSha, commit, signal);
			if (typeof base !== "string") throw upToError(base);
			const { patch, attributes } = await this.patchAt(ref, commit, async (operation) => {
				const compared = await this.home.forge.compare(ref, base, commit, operation);
				if (typeof compared !== "string") throw upToError(compared);
				return compared;
			}, signal);
			return {
				files: this.layers.classify(parseDiff(patch), attributes),
				parent: base
			};
		}
		/** The files of chosen commits of a change request with the commit their old side shows. */
		async chosenFiles(ref, snapshot, commits, signal) {
			return "upTo" in commits ? await this.filesUpTo(ref, snapshot, commits.upTo, signal) : await this.commitFiles(ref, commits, signal);
		}
		/**
		* Read a patch that ends at `commit` together with the root `.gitattributes` at that commit. A failed patch read
		* cancels the attributes read. Both reads end before the result: the patch's failure passes on first, and the
		* attributes failure only after the patch was read, so the outcome does not depend on which read ends first.
		* @param ref - change request whose repository holds the commit.
		* @param commit - commit the patch ends at.
		* @param readPatch - reads the patch under the given cancellation.
		* @param signal - request cancellation.
		* @returns the patch and the attributes text, empty when the commit has none.
		* @throws the Remote error for a refused patch or attributes read, or `signal.reason` when it aborts.
		*/
		async patchAt(ref, commit, readPatch, signal) {
			const unneeded = new AbortController();
			const patch = readPatch(signal).then((result) => {
				if (typeof result !== "string") throw readError(result);
				return result;
			});
			const attributes = this.attributesAt(ref, commit, AbortSignal.any([signal, unneeded.signal]));
			patch.then(void 0, () => {
				unneeded.abort();
			});
			const [text, rules] = await Promise.allSettled([patch, attributes]);
			if (text.status === "rejected") throw text.reason;
			if (rules.status === "rejected") throw rules.reason;
			return {
				patch: text.value,
				attributes: rules.value
			};
		}
		/** The root `.gitattributes` of a change request's repository at a commit, empty when the commit has none. */
		async attributesAt(ref, commit, signal) {
			const attributes = await this.home.forge.fileText(ref, commit, ATTRIBUTES_PATH, signal);
			if (typeof attributes === "string") return attributes;
			if (attributes.code === "not-found") return "";
			throw readError(attributes);
		}
		/**
		* Resolve what a local read targets: the Session's own checkout with the worktree it created; for a head branch,
		* the worktree of the repository that has it checked out, read as a checkout; or, when none has, the verified
		* branch itself, read from its commits. A head branch also carries the Session's own HEAD, which is what it is
		* compared with while no base branch is chosen.
		* @param working - whether the read needs a working tree, as every scope but `branch` does.
		* @throws `forgePanel/not-a-checkout` outside a checkout; `forgePanel/head-missing` when the branch does not exist;
		* `forgePanel/no-working-tree` when `working` and no worktree has the branch checked out.
		*/
		async localTarget(session, head, working, signal) {
			const own = await this.checkoutOf(session, signal);
			const ownTarget = {
				inspection: own,
				created: this.worktreeState(session).created,
				tip: "HEAD",
				worktree: null,
				against: null
			};
			if (head === null) return ownTarget;
			const git = gitIn(this.home, {
				...this.config,
				maxOutputBytes: this.config.maxDiffBytes
			}, session, own.checkout.root, signal);
			const tip = await diffing(branchTip(git, head));
			const against = await sessionHead(git, own.checkout);
			const directory = head.startsWith("refs/heads/") ? (await branchWorktrees(git)).get(head) : void 0;
			const inspection = directory === void 0 || await this.home.fs.lstat(directory, void 0, signal) === void 0 ? void 0 : await inspectCheckout(this.home, this.config, session, directory, signal);
			if (inspection?.commonDir === own.commonDir && inspection.checkout.branch === head.slice(11)) return inspection.checkout.root === own.checkout.root ? ownTarget : {
				inspection,
				created: null,
				tip: "HEAD",
				worktree: inspection.checkout.root,
				against
			};
			if (working) throw new RemoteError("forgePanel/no-working-tree", "No worktree has the branch checked out, so it has no working tree", {});
			return {
				inspection: own,
				created: null,
				tip,
				worktree: null,
				against
			};
		}
		/** Inspect the checkout of the Session's current directory, which local diffs read. */
		async checkoutOf(session, signal) {
			const inspection = await inspectCheckout(this.home, this.config, session, this.home.workingDirectory.get(session), signal);
			if (inspection === void 0) throw new RemoteError("forgePanel/not-a-checkout", "The Session's directory is not inside a Git checkout", {});
			return inspection;
		}
		/** Read every check of a change request, refusing a list read at another head; `recheck` runs once the host answers. */
		async readChecks(ref, headSha, signal, recheck) {
			const result = await this.home.forge.fetchChecks(ref, signal);
			recheck();
			if ("code" in result) throw new RemoteError("forgePanel/checks-failed", result.message, {});
			if (result.headSha !== headSha) throw new RemoteError("forgePanel/stale-head", "The change request head changed; refresh its status", {});
			return result;
		}
		/** Read the changes of a change request at the head of its latest status, or of its chosen commits; `ahead` counts local commits. */
		async readDiff(target, commits, signal, ahead) {
			const { ref, update } = target;
			if (update === null || !("snapshot" in update)) throw new RemoteError("forgePanel/diff-failed", "The change request status has not been read yet", {});
			if (commits !== null) {
				const { files } = await this.chosenFiles(ref, update.snapshot, commits, signal);
				const end = lastOf(commits);
				return {
					headSha: end,
					files,
					localAhead: null,
					fileUrls: Object.fromEntries(files.map((file) => [file.path, this.home.forge.fileUrl(ref, end, file.path)]))
				};
			}
			const { headSha, headBranch } = update.snapshot;
			const files = await this.headFiles(ref, update.snapshot, signal);
			const localAhead = await ahead(headBranch, headSha);
			signal.throwIfAborted();
			return {
				headSha,
				files,
				localAhead,
				fileUrls: Object.fromEntries(files.map((file) => [file.path, this.home.forge.fileUrl(ref, headSha, file.path)]))
			};
		}
		/** Read the viewed marks at a head commit, reusing marks kept for that head unless `fresh`. */
		async readViewed(ref, headSha, fresh, signal) {
			const key = changeRequestKey(ref);
			const readAt = Date.now();
			const kept = fresh ? void 0 : this.viewed.get(key, headSha, readAt);
			if (kept !== void 0) return kept;
			const token = this.viewed.token();
			const result = await this.home.forge.viewedFiles(ref, headSha, signal);
			if (result === void 0) return null;
			if ("code" in result) throw new RemoteError(result.code === "stale" ? "forgePanel/stale-head" : "forgePanel/viewed-failed", result.message, {});
			this.viewed.set(key, headSha, result, readAt, token);
			return result;
		}
		/** Set or clear a viewed mark. */
		async writeViewed(ref, request, signal) {
			if (request.path === "") throw new Error("Invalid viewed file");
			const failure = await this.home.forge.setViewed(ref, request, signal);
			if (failure !== void 0) throw actionError(failure);
		}
		/** Read the review threads at the head of the latest status, reusing threads kept for that head and update time. */
		async readThreads(target, headSha, fresh, signal) {
			const { ref, update } = target;
			if (update === null || !("snapshot" in update)) throw new RemoteError("forgePanel/review-failed", "The change request status has not been read yet", {});
			if (update.snapshot.headSha !== headSha) throw new RemoteError("forgePanel/stale-head", `The change request head moved from ${headSha} to ${update.snapshot.headSha}`, {});
			const key = changeRequestKey(ref);
			const version = JSON.stringify([headSha, update.snapshot.updatedAt]);
			const readAt = Date.now();
			const kept = fresh ? void 0 : this.reviews.get(key, version, readAt);
			if (kept !== void 0) return kept;
			const token = this.reviews.token();
			const review = await this.home.forge.readReview(ref, headSha, signal);
			if ("code" in review) throw reviewError(review);
			this.reviews.set(key, version, review, readAt, token);
			return review;
		}
		/** Publish a comment or a completed review, then drop the threads kept for the change request. */
		async publishReview(ref, request, signal) {
			if (!isCommit(request.headSha)) throw new Error("Invalid review commit");
			const comments = request.kind === "comment" ? [request.comment] : request.comments;
			if (!comments.every(validComment)) throw new Error("Invalid review comment");
			if (request.kind === "review" && request.event !== "approve" && request.body.trim() === "" && comments.length === 0) throw new Error("Empty review");
			try {
				return await this.home.forge.submitReview(ref, request, signal);
			} finally {
				this.reviews.drop(changeRequestKey(ref));
			}
		}
		/** Write to the review threads or the pending review, then drop the threads kept for the change request. */
		async writeThreads(ref, write, signal) {
			if (!isCommit(write.headSha)) throw new Error("Invalid review commit");
			if (!validWrite(write)) throw new Error("Invalid review write");
			try {
				return await this.home.forge.writeReview(ref, write, signal);
			} finally {
				this.reviews.drop(changeRequestKey(ref));
			}
		}
		/** The change request a review page URL names, with its latest polling result. */
		/** Request reviews of a change request from the given accounts, refusing an empty list or an empty login. */
		async askReviews(ref, reviewers, signal) {
			if (reviewers.length === 0 || reviewers.some((reviewer) => reviewer.login.trim() === "")) throw new Error("Invalid reviewers");
			const failure = await this.home.forge.requestReviews(ref, { reviewers }, signal);
			if (failure !== void 0) throw actionError(failure);
		}
		/** List accounts a review of a change request can be requested from, failing with the host's reason. */
		async candidatesOf(ref, query, signal) {
			const result = await this.home.forge.reviewerCandidates(ref, query, signal);
			if ("code" in result) throw new RemoteError("forgePanel/reviewers-failed", result.message, {});
			return result;
		}
		served(url) {
			const ref = this.home.forge.changeRequestFromUrl(url);
			if (ref === void 0) throw new RemoteError("forgePanel/unrecognized-url", "No provider serves this change request URL", {});
			return {
				ref,
				update: this.home.forge.latest(ref) ?? null
			};
		}
		/** Bind the change request a review conversation staged once the Session's message enters its inbox. */
		bindStaged(session) {
			const url = this.staged.get(session.id);
			if (url === void 0) return;
			this.staged.delete(session.id);
			if (this.home.forge.changeRequestFromUrl(url) !== void 0) this.home.forgeSession.track(session, url);
		}
		/** A visible binding of the Session that a provider serves, which actions and reads are limited to. */
		bound(session, url) {
			const entry = this.home.forgeSession.changeRequests(session).find((candidate) => candidate.url === url);
			if (entry?.ref == null) throw new RemoteError("forgePanel/not-bound", "The change request is not bound to this Session or no provider serves it", {});
			return {
				...entry,
				ref: entry.ref
			};
		}
		worktreeState(session) {
			return this.worktreeStates.stateOf(session);
		}
		/**
		* Refuse a new branch name that breaks a branch-name rule or names a local branch of the Session's checkout. The
		* rules cover every name `git check-ref-format` refuses, which the worktree service runs again at creation.
		*/
		async checkBranchName(session, name, signal) {
			if (branchNameProblem(name) !== null) throw new RemoteError("forgePanel/invalid-name", "The new branch name is invalid", {});
			const root = (await this.checkoutOf(session, signal)).checkout.root;
			if (await hasBranch(this.home, this.config, session, root, name, signal)) throw new RemoteError("forgePanel/branch-exists", `A local branch named ${name} exists`, {});
		}
		editableWorktree(session) {
			if (this.home.get("worktrees") === void 0) throw new RemoteError("forgePanel/worktrees-unavailable", "No worktree service is mounted", {});
			return this.changeableWorktree(session);
		}
		/** The worktree state of a Session whose request may still change: no turn started, nothing created, and no attempt running. */
		changeableWorktree(session) {
			const state = this.worktreeState(session);
			if (state.locked || state.created !== null) throw new RemoteError("forgePanel/session-started", "The Session has started, so its worktree can no longer change", {});
			if (this.creations.of(session) !== null) throw new RemoteError("forgePanel/session-busy", "The worktree is being created", {});
			return state;
		}
		createdWorktree(session) {
			const created = this.worktreeState(session).created;
			if (created === null) throw new RemoteError("forgePanel/no-worktree", "The Session has no created worktree", {});
			return created;
		}
		/**
		* Run work as maintenance of the Session's Agent: inside the wait of a
		* message that waits for the removed worktree, else as a task of its own,
		* which the Agent refuses while it has other work.
		*/
		async maintain(session, work) {
			const held = this.creations.within(session, work);
			if (held !== void 0) {
				await held;
				return;
			}
			const agent = this.home.agents.get(session.id);
			if (agent === void 0) throw new RemoteError("forgePanel/session-busy", "The Session is not loaded", {});
			let running;
			try {
				running = agent.runMaintenance(async (signal) => {
					await work(agent, signal);
				});
			} catch (error) {
				throw new RemoteError("forgePanel/session-busy", `The Session is busy: ${messageOf(error)}`, {}, { cause: error });
			}
			await running;
		}
		/** The shared change request states, created for the first stream from the Host's Session and storage services. */
		changeRequestStatesHub() {
			if (this.states !== void 0) return this.states;
			const ctx = this.home;
			const query = ctx.get("sessionQuery");
			const storage = ctx.get("storageDomain");
			const store = ctx.get("sessions");
			if (query === void 0 || storage === void 0 || store === void 0) throw new Error("forge-panel: change request states need the sessionQuery, storageDomain, and sessions services");
			const visibleUrls = (session) => ctx.forgeSession.changeRequests(session).map((entry) => entry.url);
			this.states = new ChangeRequestStates({
				sessions: async (signal) => (await query.listSessions(signal)).map(({ header }) => {
					const live = store.get(header.id);
					if (live !== void 0) return {
						id: header.id,
						urls: visibleUrls(live)
					};
					const bindings = ctx.sessionProjections.getProjectionsFromCache(header, ["forgeChangeRequests"])?.values.forgeChangeRequests;
					return {
						id: header.id,
						urls: bindings?.filter((binding) => !binding.dismissed).map((binding) => binding.url)
					};
				}),
				onBindings: (listener) => ctx.sessionProjections.onChanged((session, key) => {
					if (key === "forgeChangeRequests") listener(session.id, visibleUrls(session));
				}),
				refOf: (url) => ctx.forge.changeRequestFromUrl(url),
				watch: (ref, listener, known) => ctx.forge.watchBrief(ref, listener, known),
				open: async () => {
					const domain = await storage.open(changeRequestStatesDomain);
					return {
						table: domain.table("states"),
						close: () => domain.close()
					};
				},
				report: (error) => {
					ctx.logger.warn(`forge-panel: storing a change request state failed: ${String(error)}`);
				}
			});
			return this.states;
		}
		/**
		* Bring what is kept for a change request up to date after an accepted review change, and let its panel entries
		* report it: a saved viewed mark replaces the kept state of its file, which a host lists for every changed file, and
		* leaves the kept threads; any other change drops the kept threads.
		*/
		reviewChanged(ref, change) {
			const key = changeRequestKey(ref);
			switch (change.kind) {
				case "viewed": {
					const { path, viewed } = change;
					this.viewed.amend(key, change.headSha, (marks) => path in marks.files ? {
						...marks,
						files: {
							...marks.files,
							[path]: viewed ? "viewed" : "unviewed"
						}
					} : marks);
					break;
				}
				case "write":
				case "submit":
					this.reviews.drop(key);
					break;
				/* v8 ignore next -- closed ForgeReviewChange kind union exhaustiveness guard */
				default: assertNever(change, "ForgeReviewChange.kind");
			}
			this.reviewRevisions.set(key, (this.reviewRevisions.get(key) ?? 0) + 1);
			for (const panel of this.panels.values()) panel.reviewChanged();
			for (const follower of this.reviewFollowers) if (follower.key === key) follower.emit();
		}
		/** The files a lens request names with their reader and the key results for them are kept under. */
		async lensSubject(session, source, signal) {
			if (source.kind === "local") {
				const { scope } = source;
				const { inspection, created, tip, against } = await this.localTarget(session, scope.head ?? null, scope.kind !== "branch", signal);
				const root = inspection.checkout.root;
				const fork = scope.kind !== "branch" ? null : await diffing(scope.base === null ? forkPoint(gitIn(this.home, this.config, session, root, signal), inspection, created, tip, against) : chosenForkPoint(gitIn(this.home, this.config, session, root, signal), scope.base, tip));
				const { files } = await diffing(localDiff(this.home, this.config, session, root, fork, scope, this.layers, signal, tip));
				return {
					key: JSON.stringify([
						"local",
						session.id,
						scope
					]),
					source: {
						kind: "local",
						scope
					},
					files,
					read: async (side, file, inner) => {
						if (file.binary || (side === "old" ? file.status === "added" : file.status === "deleted")) return null;
						return side === "new" ? await diffing(localText(this.home, this.config, session, root, scope, file.path, inner, tip)) : await diffing(localOldText(this.home, this.config, session, root, scope, fork, file.previousPath ?? file.path, inner));
					}
				};
			}
			const { ref, update } = this.bound(session, source.url);
			if (update === null || !("snapshot" in update)) throw new RemoteError("forgePanel/lens-stale", "The change request status has not been read yet", {});
			const { snapshot } = update;
			const { commits } = source;
			let files;
			let newCommit;
			let oldCommit;
			let shownHead = snapshot.headSha;
			let shownRange = null;
			if (commits === null) {
				files = await this.headFiles(ref, snapshot, signal);
				newCommit = snapshot.headSha;
				let base;
				oldCommit = async (inner) => {
					base ??= this.mergeBaseOf(ref, snapshot, inner);
					try {
						return await base;
					} catch (error) {
						base = void 0;
						throw error;
					}
				};
			} else {
				const read = await this.chosenFiles(ref, snapshot, commits, signal);
				files = read.files;
				newCommit = lastOf(commits);
				oldCommit = () => Promise.resolve(read.parent);
				if ("upTo" in commits) shownHead = commits.upTo;
				else shownRange = commits;
			}
			return {
				key: JSON.stringify([
					"change",
					changeRequestKey(ref),
					newCommit,
					commits
				]),
				source: {
					kind: "change",
					ref,
					headSha: shownHead,
					commits: shownRange
				},
				files,
				read: async (side, file, inner) => {
					if (file.binary || (side === "old" ? file.status === "added" : file.status === "deleted")) return null;
					const commit = side === "new" ? newCommit : await oldCommit(inner);
					const text = await this.home.forge.fileText(ref, commit, side === "new" ? file.path : file.previousPath ?? file.path, inner);
					if (typeof text === "string") return text;
					if (text.code === "not-found") return null;
					throw new Error(text.message);
				}
			};
		}
		/** The merge base whose files the old side of a change request's diff at the status's head shows. */
		async mergeBaseOf(ref, snapshot, signal) {
			if (snapshot.baseSha === void 0) throw new Error("The code host provider reports no base commit to read the old side at");
			const base = await this.home.forge.mergeBase(ref, snapshot.baseSha, snapshot.headSha, signal);
			if (typeof base !== "string") throw new Error(base.message);
			return base;
		}
		panelOf(session) {
			let panel = this.panels.get(session);
			if (panel === void 0) {
				const revision = (ref) => this.reviewRevisions.get(changeRequestKey(ref)) ?? 0;
				const idle = () => {
					if (this.panels.get(session) !== created) return;
					this.panels.delete(session);
					this.keptPanels.set(session, created.keep());
					created.dispose();
				};
				const created = new SessionPanel(this.home, this.config, session, this.worktreeStates, this.creations, revision, this.keptPanels.get(session), idle);
				panel = created;
				this.panels.set(session, panel);
			}
			return panel;
		}
	};
})();
/**
* Name the commit that chosen commits of a change request end at.
* @param commits - the chosen commits.
* @returns the last commit's object name.
*/
function lastOf(commits) {
	return "upTo" in commits ? commits.upTo : commits.to;
}
/**
* Whether a value names a full commit object name.
* @param value - the value from the browser.
* @returns whether it is 40 or 64 hexadecimal digits.
*/
function isCommit(value) {
	return /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(value);
}
/**
* Whether a line comment from the browser names a path, consecutive positive lines, and text.
* @param comment - the comment.
* @returns whether a provider may write it.
*/
function validComment(comment) {
	return comment.path !== "" && comment.body.trim() !== "" && Number.isSafeInteger(comment.startLine) && comment.startLine >= 1 && Number.isSafeInteger(comment.endLine) && comment.endLine >= comment.startLine;
}
/**
* Whether a review write from the browser names its target and carries text where the write needs it.
* @param write - the write.
* @returns whether a provider may perform it.
*/
function validWrite(write) {
	switch (write.kind) {
		case "reply": return write.thread !== "" && write.body.trim() !== "";
		case "resolve": return write.thread !== "";
		case "edit-comment": return write.comment !== "" && write.body.trim() !== "";
		case "delete-comment": return write.comment !== "";
		case "add-pending": return validComment(write.comment);
		case "submit-pending": return write.review !== "" && (write.event !== "request-changes" || write.body.trim() !== "");
		case "discard-pending": return write.review !== "";
		/* v8 ignore next -- closed ForgeReviewWrite kind union exhaustiveness guard */
		default: return assertNever(write, "ForgeReviewWrite.kind");
	}
}
/**
* Report why the code host did not provide a diff or file.
* @param failure - the provider's failure.
* @returns `forgePanel/diff-too-large` for an answer over a size limit, `forgePanel/stale-head` for a head that moved,
* else `forgePanel/diff-failed`, with the provider's message.
*/
function readError(failure) {
	switch (failure.code) {
		case "too-large": return new RemoteError("forgePanel/diff-too-large", failure.message, {});
		case "stale": return new RemoteError("forgePanel/stale-head", failure.message, {});
		case "not-found":
		case "unauthenticated":
		case "rate-limited":
		case "unsupported":
		case "tool-missing":
		case "unavailable": return new RemoteError("forgePanel/diff-failed", failure.message, {});
		/* v8 ignore next -- closed ForgeFailure code union exhaustiveness guard */
		default: return assertNever(failure.code, "ForgeFailure.code");
	}
}
/**
* Report why the code host did not provide the merge base or the diff of the changes up to a commit.
* @param failure - the provider's failure.
* @returns `forgePanel/commits-missing` when the host does not have the commit, else what {@link readError} reports.
*/
function upToError(failure) {
	return failure.code === "not-found" ? new RemoteError("forgePanel/commits-missing", failure.message, {}) : readError(failure);
}
/**
* Report why the code host did not provide review threads.
* @param failure - the provider's failure.
* @returns `forgePanel/stale-head` for a head that moved, `forgePanel/review-unsupported` for a provider without
* review reads, else `forgePanel/review-failed`, with the provider's message.
*/
function reviewError(failure) {
	switch (failure.code) {
		case "stale": return new RemoteError("forgePanel/stale-head", failure.message, {});
		case "unsupported": return new RemoteError("forgePanel/review-unsupported", failure.message, {});
		case "not-found":
		case "unauthenticated":
		case "too-large":
		case "rate-limited":
		case "tool-missing":
		case "unavailable": return new RemoteError("forgePanel/review-failed", failure.message, {});
		/* v8 ignore next -- closed ForgeFailure code union exhaustiveness guard */
		default: return assertNever(failure.code, "ForgeFailure.code");
	}
}
/**
* Settle a diff read, reporting its size limit, its filter configuration, a missing fork point, a missing base branch, a missing
* head, and chosen commits that are not on the branch as Remote errors.
* @param reading - the read.
* @returns what the read returned.
*/
async function diffing(reading) {
	try {
		return await reading;
	} catch (error) {
		if (error instanceof FilterConfigError) throw new RemoteError("forgePanel/filter-config-failed", error.message, {}, { cause: error });
		if (error instanceof DiffTooLarge) throw new RemoteError("forgePanel/diff-too-large", error.message, {}, { cause: error });
		if (error instanceof NoForkPoint) throw new RemoteError("forgePanel/no-fork-point", error.message, {}, { cause: error });
		if (error instanceof BaseMissing) throw new RemoteError("forgePanel/base-missing", error.message, {}, { cause: error });
		if (error instanceof HeadMissing) throw new RemoteError("forgePanel/head-missing", error.message, {}, { cause: error });
		if (error instanceof CommitsMissing) throw new RemoteError("forgePanel/commits-missing", error.message, {}, { cause: error });
		if (error instanceof CommitsNotLinear) throw new RemoteError("forgePanel/commits-not-linear", error.message, {}, { cause: error });
		throw error;
	}
}
/**
* Report a failed change request action, separating a head that moved since the user confirmed it.
* @param failure - the provider's failure.
* @returns the Remote error to throw.
*/
function actionError(failure) {
	return new RemoteError(failure.code === "stale" ? "forgePanel/stale-head" : failure.code === "unknown" ? "forgePanel/action-unknown" : "forgePanel/action-failed", failure.message, {});
}
//#endregion
export { ForgePanelController, ForgePanelController as default };
