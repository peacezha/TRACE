import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
//#region lib/types/linked-worktree.js
/**
* The Git directory a linked worktree shares with its repository, read through the execution-world
* filesystem. The module holds no state.
* @module
*/
/** The `gitdir:` line of a linked worktree's `.git` file. */
const GITDIR_POINTER = /^gitdir:[ \t]*(.+?)[ \t\r]*$/m;
/** Byte cap of one pointer file, which holds one path line; `PATH_MAX` is 4096 on Linux and 1024 on macOS. */
const POINTER_BYTES = 8192;
/**
* Whether canonical `path` is canonical `root` or lies below it; the test is lexical.
* @param root - canonical absolute directory.
* @param path - canonical absolute path.
* @returns whether `root` contains `path`.
*/
function within(root, path) {
	const rest = relative(root, path);
	return rest === "" || rest !== ".." && !rest.startsWith(`..${sep}`) && !isAbsolute(rest);
}
/**
* The trimmed text of the regular file `name` in `directory`; undefined when it is not a regular file or is
* blank. A file above {@link POINTER_BYTES} rejects with the filesystem's `FS_TOO_LARGE`.
*/
async function pointer(fs, name, directory, signal) {
	if ((await fs.lstat(name, { cwd: directory }, signal))?.type !== "file") return void 0;
	const bytes = await fs.readBytes(await fs.resolve(name, {
		cwd: directory,
		signal
	}), signal, POINTER_BYTES);
	const text = new TextDecoder().decode(bytes).trim();
	return text.length === 0 ? void 0 : text;
}
/**
* Resolve a path to the existing directory it names.
* @param fs - execution-world filesystem.
* @param path - directory, absolute or relative to `cwd`.
* @param cwd - directory a relative `path` resolves from.
* @param signal - cancellation of the reads.
* @returns the canonical directory, or undefined when the path names no existing directory.
*/
async function directoryAt(fs, path, cwd, signal) {
	const target = await fs.resolve(path, {
		cwd,
		signal
	});
	return (await fs.stat(target, signal))?.type === "directory" ? fs.processPath(target) : void 0;
}
/** Whether `common` holds the entries Git requires of a repository's Git directory: `HEAD`, `objects`, and `refs`. */
async function gitDirectory(fs, common, signal) {
	const [head, objects, refs] = await Promise.all([
		fs.lstat("HEAD", { cwd: common }, signal),
		fs.lstat("objects", { cwd: common }, signal),
		fs.lstat("refs", { cwd: common }, signal)
	]);
	return head?.type === "file" && objects?.type === "directory" && refs?.type === "directory";
}
/**
* Find the Git directory that the linked worktree at `root` shares with its repository.
*
* The files below `root` are writable by whoever works in it, so its `.git` file alone names nothing. The
* result is a Git directory whose own files name `root` as one of its worktrees, in the layout
* `git worktree add` writes: `<root>/.git` points at `<common>/worktrees/<name>`, whose `commondir`
* resolves to `<common>` and whose `gitdir` resolves to `<root>/.git`, and `<common>` holds `HEAD`,
* `objects`, and `refs`. A `<common>` that contains `root` or lies inside it yields nothing. The main
* checkout, a subdirectory of a checkout, and a submodule checkout yield nothing. The caller decides whether
* the files in `administration` are trustworthy.
* @param fs - execution-world filesystem.
* @param root - absolute directory a Session works in.
* @param signal - cancellation of the reads.
* @returns the canonical directories, or undefined when `root` is not such a worktree.
* @throws the filesystem's `FS_TOO_LARGE` error when a pointer file exceeds the byte cap.
*/
async function linkedWorktree(fs, root, signal) {
	const checkout = await directoryAt(fs, root, root, signal);
	if (checkout === void 0) return void 0;
	const target = GITDIR_POINTER.exec(await pointer(fs, ".git", checkout, signal) ?? "")?.[1];
	if (target === void 0) return void 0;
	const administration = await directoryAt(fs, target, checkout, signal);
	if (administration === void 0 || basename(dirname(administration)) !== "worktrees") return void 0;
	const common = dirname(dirname(administration));
	const commonPointer = await pointer(fs, "commondir", administration, signal);
	if (commonPointer === void 0 || await directoryAt(fs, commonPointer, administration, signal) !== common) return void 0;
	const back = await pointer(fs, "gitdir", administration, signal);
	if (back === void 0) return void 0;
	if (fs.processPath(await fs.resolve(back, {
		cwd: administration,
		signal
	})) !== join(checkout, ".git")) return void 0;
	if (within(common, checkout) || within(checkout, common)) return void 0;
	return await gitDirectory(fs, common, signal) ? {
		common,
		administration
	} : void 0;
}
//#endregion
//#region lib/types/index.js
/**
* Grants each Session that works in a linked Git worktree write access to the Git directory the worktree
* shares with its repository, through `ctx.sandboxPolicy.registerWritableRoot`. The grant follows the
* Session's directory and is never stored; the [README](../README.md) states when the layout is read.
* @module @deepseek-ai/dsh-sandbox-policy-git
*/
/** Cordis plugin name. */
const name = "sandbox-policy-git";
/** Services that read the Git layout, hold the grant, and report the Session's directory. */
const inject = [
	"fs",
	"sandboxPolicy",
	"workingDirectory"
];
/**
* Keep one grant per live Session in step with the directory it works in. Windows process confinement
* ignores additional writable directories, so the plugin registers nothing there.
* @param ctx - plugin context that owns every registration.
*/
function apply(ctx) {
	if (process.platform === "win32") return;
	const grants = /* @__PURE__ */ new WeakMap();
	const warned = /* @__PURE__ */ new WeakMap();
	const disposed = /* @__PURE__ */ new WeakSet();
	const reads = /* @__PURE__ */ new Set();
	const lifetime = new AbortController();
	ctx.effect(() => async () => {
		lifetime.abort(/* @__PURE__ */ new Error("sandbox-policy-git disposed"));
		await Promise.allSettled(reads);
	});
	const release = (session) => {
		grants.get(session)?.dispose();
		grants.delete(session);
	};
	/**
	* Whether the Session can already write the pointer files that name `found.common`, through a directory
	* another party granted it. Such files prove nothing about a directory the Session does not hold yet. The
	* layout itself excludes an administration directory inside the Session's workspace root.
	*/
	const forgeable = async (session, found, signal) => {
		if (grants.get(session)?.directory === found.common) return false;
		for (const granted of ctx.sandboxPolicy.resolve({ session }).additionalWritableRoots ?? []) {
			const directory = await directoryAt(ctx.fs, granted, granted, signal);
			if (directory !== void 0 && within(directory, found.administration)) return true;
		}
		return false;
	};
	/** Read the layout of `root` and replace the Session's grant with its result; never rejects. */
	const read = async (agent, root, caller) => {
		const session = agent.session;
		if (grants.get(session)?.root !== root) release(session);
		const signal = caller === void 0 ? lifetime.signal : AbortSignal.any([lifetime.signal, caller]);
		let directory;
		try {
			const found = await linkedWorktree(ctx.fs, root, signal);
			directory = found === void 0 || await forgeable(session, found, signal) ? void 0 : found.common;
		} catch (error) {
			if (signal.aborted) return;
			if (warned.get(session) !== root) {
				warned.set(session, root);
				ctx.logger.warn(`sandbox-policy-git: could not read the Git layout of ${JSON.stringify(root)}; its Git directory is not writable: ${String(error)}`);
			}
		}
		if (signal.aborted || disposed.has(agent) || ctx.workingDirectory.get(session) !== root) return;
		if (grants.get(session)?.directory === directory) return;
		release(session);
		if (directory === void 0) return;
		try {
			grants.set(session, {
				root,
				directory,
				dispose: ctx.sandboxPolicy.registerWritableRoot(session, directory)
			});
		} catch (error) {
			ctx.logger.debug(`sandbox-policy-git: could not register ${JSON.stringify(directory)}: ${String(error)}`);
		}
	};
	/** Start one read that the plugin's unload waits for. */
	const sync = (agent, root, caller) => {
		const pending = read(agent, root, caller).finally(() => reads.delete(pending));
		reads.add(pending);
		return pending;
	};
	ctx.on("agent/created", async ({ agent, signal }) => {
		await sync(agent, ctx.workingDirectory.get(agent.session), signal);
	});
	ctx.on("working-directory/access", async ({ agent, signal }, next) => {
		const directory = await next();
		await sync(agent, directory, signal);
		return directory;
	});
	ctx.on("session/event", (session, event) => {
		if (event.type === "workspace-root/change" && grants.get(session)?.root !== event.data.cwd) release(session);
	}, { prepend: true });
	ctx.on("agent/disposed", ({ agent }) => {
		disposed.add(agent);
		release(agent.session);
	});
}
//#endregion
export { apply, inject, name };
