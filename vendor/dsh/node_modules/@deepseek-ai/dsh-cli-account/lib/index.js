import { Service } from "@deepseek-ai/cordis";
import z from "@deepseek-ai/schemastery";
import { MAX_TIMER_DELAY_MS, deadline, timeoutOf } from "@deepseek-ai/dsh-timeout";
import { posix, win32 } from "node:path";
import { homedir } from "node:os";
import { addAbortSignal } from "node:stream";
import { randomUUID } from "node:crypto";
import { brandString } from "@deepseek-ai/dsh-brand";
//#region lib/types/context.js
/** Runtime context that tells the model the absolute path of an app plugin's CLI. */
/**
* Write the runtime-context text in the dialect of the shell that shipped compositions give the model on `platform`:
* PowerShell on Windows, where `tool-pwsh` replaces `tool-bash`, and a POSIX shell elsewhere. Paths are quoted as
* literals of that shell, so a path keeps its exact characters.
* @param cli - the CLI to describe.
* @param platform - the Host platform.
* @returns a line naming the absolute path, then, with `cli.scripts`, a line giving the PATH prefix for the commands that
*   run the skill's scripts.
*/
function cliPathContextText(cli, platform) {
	const { product, program, executable } = cli;
	if (platform === "win32") {
		const lines = [`${product} CLI: run \`${program}\` by its absolute path with the call operator, & ${pwshLiteral(executable)}; the bare name may resolve to another installation or to none.`];
		if (cli.scripts === true) lines.push(`Scripts in the ${product} skill call \`${program}\` by name; start only the commands that run them with $env:PATH = ${pwshLiteral(`${win32.dirname(executable)};`)} + $env:PATH, and never run \`${program}\` by name yourself.`);
		return lines.join("\n");
	}
	const lines = [`${product} CLI: run \`${program}\` by its absolute path ${JSON.stringify(executable)}; the bare name may resolve to another installation or to none.`];
	if (cli.scripts === true) lines.push(`Scripts in the ${product} skill call \`${program}\` by name; prefix only the commands that run them with PATH=${JSON.stringify(`${posix.dirname(executable)}:$PATH`)}, and never export PATH or run \`${program}\` by name yourself.`);
	return lines.join("\n");
}
/** A PowerShell single-quoted string, which expands nothing; an embedded quote is doubled. */
function pwshLiteral(text) {
	return `'${text.replaceAll("'", "''")}'`;
}
/**
* Register required runtime context that tells the model to run the CLI by its absolute path, not by name, and, when
* the skill has scripts, to put the executable's directory first on PATH only in the commands that run them. The text
* uses the Host platform's shell dialect ({@link cliPathContextText}) and is never interpolated. An Agent whose only
* machine is a selected execution host, because `ctx.toolExecHosts` reports that the model cannot switch hosts,
* receives nothing: the CLI is on this machine.
* @param ctx - the registering plugin's context, which reaches `systemPrompt`; disposing it removes the context.
* @param name - the runtime-context name, unique across plugins, such as `feishu:cli`.
* @param cli - the CLI to describe.
* @param ready - tells whether the CLI and what it needs are in place; the context contributes nothing while it returns
*   false. Absent means always.
* @returns the registration's effect disposer.
*/
function registerCliPathContext(ctx, name, cli, ready) {
	const text = cliPathContextText(cli, process.platform);
	return ctx.systemPrompt.context({
		name,
		order: ctx.systemPrompt.getContextOrder("PLUGIN_CLIS"),
		required: true,
		interpolate: false,
		text: ({ agent }) => {
			if (ready !== void 0 && !ready()) return "";
			if (agent === void 0 || ctx.get("toolExecHosts")?.allowHostSwitch !== false) return text;
			if (ctx.get("workingDirectory")?.host(agent.session) === void 0) return text;
			return "";
		}
	});
}
//#endregion
//#region lib/types/executor.js
/** Bounded execution of one CLI executable through a subprocess runtime, with subprocess lifetime ownership. */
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
const STDERR_TAIL_BYTES = 4096;
const MAX_OUTPUT_BYTES = 1048576;
const AUTHORIZATION_TIMEOUT_MS = 6e5;
const TERMINATE_GRACE_MS = 2e3;
const DRAIN_AFTER_EXIT_MS = 2e3;
const TIMEOUT_CODE = "CLI_ACCOUNT_TIMEOUT";
/**
* Split text into lines at `\n`, `\r\n`, or a lone `\r`, as Node's `readline` does, and skip a line longer than
* `maxBytes` UTF-8 bytes whole, so a truncated link or JSON line never reaches the observer.
*/
function splitLines(maxBytes, emit) {
	let line = "";
	let bytes = 0;
	let skipping = false;
	let afterCarriageReturn = false;
	const append = (piece) => {
		if (skipping) return;
		bytes += Buffer.byteLength(piece);
		if (bytes > maxBytes) {
			skipping = true;
			line = "";
		} else line += piece;
	};
	const finish = () => {
		if (!skipping) emit(line);
		line = "";
		bytes = 0;
		skipping = false;
	};
	return {
		push(text) {
			let start = 0;
			for (const match of text.matchAll(/\r\n|\r|\n/gu)) {
				if (afterCarriageReturn && match.index === 0 && match[0] === "\n") {
					start = 1;
					continue;
				}
				append(text.slice(start, match.index));
				finish();
				start = match.index + match[0].length;
			}
			afterCarriageReturn = text.endsWith("\r");
			append(text.slice(start));
		},
		end() {
			if (line !== "") emit(line);
		}
	};
}
/**
* The longest suffix of `text` that fits in `maxBytes` UTF-8 bytes, cut at a character boundary.
* @param text - decoded text, which holds no partial character.
* @param maxBytes - the byte limit, at least 4 so a whole character always fits.
* @returns `text` itself when it fits.
*/
function utf8Tail(text, maxBytes) {
	const bytes = Buffer.from(text, "utf8");
	if (bytes.length <= maxBytes) return text;
	let start = bytes.length - maxBytes;
	while ((bytes.readUInt8(start) & 192) === 128) start++;
	return bytes.toString("utf8", start);
}
/**
* Drain one pipe until it ends or `cut` aborts, report its lines when observed, and keep the head up to `maxBytes`
* or, for a tail, the last `maxBytes`, counted in UTF-8 bytes.
*/
async function readStream(stream, name, maxBytes, keep, onLine, cut) {
	const result = {
		text: "",
		overflowed: false
	};
	/* v8 ignore next -- pipe-mode stdio always yields both streams. */
	if (stream === void 0) return result;
	const lines = onLine === void 0 ? void 0 : splitLines(maxBytes, (line) => {
		onLine(name, line);
	});
	let headBytes = 0;
	addAbortSignal(cut, stream);
	stream.setEncoding("utf8");
	try {
		for await (const chunk of stream) {
			lines?.push(chunk);
			if (keep === "tail") result.text = utf8Tail(result.text + chunk, maxBytes);
			else if (!result.overflowed) {
				headBytes += Buffer.byteLength(chunk);
				if (headBytes > maxBytes) result.overflowed = true;
				else result.text += chunk;
			}
		}
	} catch (error) {
		if (!cut.aborted) throw error;
	}
	lines?.end();
	return result;
}
/** Runs one plugin's CLI program and owns each command until its process exits. */
var CliCommandExecutor = class {
	subprocess;
	options;
	lifetime = new AbortController();
	running = /* @__PURE__ */ new Set();
	constructor(subprocess, options) {
		this.subprocess = subprocess;
		this.options = options;
	}
	/**
	* Run one command to process exit and return its output whatever the exit code. Its pipes are read until they close,
	* at most until 2 seconds after the subprocess runtime reports the exit, so the result does not wait for a descendant
	* that inherited them to close them; what the descendant writes after that is dropped.
	* @param args - native arguments without the executable.
	* @param signal - caller cancellation; an abort rejects with its reason after the process exits.
	* @param options - the deadline choice and an observer for output lines.
	* @returns the exit code, the stdout head, and the stderr tail.
	* @throws after disposal; with the subprocess runtime's error when executable lookup fails, such as
	*   `SubprocessExecutableNotFoundError`, or the process cannot spawn; with what `onLine` throws; otherwise, with a
	*   message naming the command, when the deadline elapses, the process ends by a signal, or stdout exceeds 1 MiB.
	*/
	async run(args, signal, options = {}) {
		this.lifetime.signal.throwIfAborted();
		const task = this.execute(args, signal, options);
		this.running.add(task);
		try {
			return await task;
		} finally {
			this.running.delete(task);
		}
	}
	/**
	* Abort owned commands, wait for their processes to exit, and refuse later commands.
	* @returns settles once every owned command has settled.
	*/
	async dispose() {
		this.lifetime.abort(/* @__PURE__ */ new Error(`${this.options.program}: plugin disposed`));
		await Promise.allSettled([...this.running]);
	}
	/**
	* Name a command for diagnostics.
	* @param args - native arguments without the executable.
	* @returns the program and its arguments joined by spaces.
	*/
	commandLine(args) {
		return [this.options.program, ...args].join(" ");
	}
	async execute(args, upstream, options) {
		const env_1 = {
			stack: [],
			error: void 0,
			hasError: false
		};
		try {
			const timeoutMs = options.awaitsUser === true ? AUTHORIZATION_TIMEOUT_MS : this.options.commandTimeoutMs;
			const limit = __addDisposableResource(env_1, deadline(AbortSignal.any([upstream, this.lifetime.signal]), timeoutMs, TIMEOUT_CODE), false);
			try {
				return await this.collect(args, limit.signal, options.onLine);
			} catch (error) {
				if (timeoutOf(limit.signal, TIMEOUT_CODE) === void 0) throw error;
				throw new Error(`${this.commandLine(args)} timed out after ${String(timeoutMs)}ms`, { cause: error });
			}
		} catch (e_1) {
			env_1.error = e_1;
			env_1.hasError = true;
		} finally {
			__disposeResources(env_1);
		}
	}
	async collect(args, signal, onLine) {
		const executable = await this.subprocess.resolveExecutable(this.options.executable, void 0, signal);
		signal.throwIfAborted();
		const handle = this.subprocess.spawn({
			argv: [executable, ...args],
			cwd: homedir(),
			stdio: {
				stdin: "ignore",
				stdout: "pipe",
				stderr: "pipe"
			},
			graceMs: TERMINATE_GRACE_MS,
			signal
		});
		const cut = new AbortController();
		const readers = [readStream(handle.stdout, "stdout", MAX_OUTPUT_BYTES, "head", onLine, cut.signal), readStream(handle.stderr, "stderr", STDERR_TAIL_BYTES, "tail", onLine, cut.signal)];
		const output = Promise.all(readers);
		let drain;
		try {
			const outcome = await Promise.race([handle.done, output.then(() => handle.done)]);
			drain = setTimeout(() => {
				cut.abort();
			}, DRAIN_AFTER_EXIT_MS);
			const [out, err] = await output;
			signal.throwIfAborted();
			if (outcome.signal !== null) throw new Error(`${this.commandLine(args)} exited with ${outcome.signal}`);
			if (out.overflowed) throw new Error(`${this.commandLine(args)} output exceeded ${String(MAX_OUTPUT_BYTES)} bytes`);
			return {
				exitCode: outcome.exitCode,
				stdout: out.text,
				stderr: err.text
			};
		} finally {
			clearTimeout(drain);
			handle.terminate();
			cut.abort();
			await Promise.allSettled(readers);
			await handle.waitForExit();
		}
	}
};
//#endregion
//#region lib/types/runtime.js
/** One CLI plugin's account operations: one at a time, Host-owned, with a credential-free view that observers reread after each change. */
/**
* List the last command of a failed operation as the diagnostic items a Plugins page failure shows after the plugin's
* guidance.
* @param failure - the last command a failed operation ran and its exit code.
* @returns the command, then its exit code when it has one, such as `login` and `exit 3`; untranslated.
*/
function failureDetails(failure) {
	return failure.exitCode === null ? [failure.command] : [failure.command, `exit ${failure.exitCode}`];
}
var Operation = class {
	kind;
	cancellable;
	id = brandString(randomUUID());
	controller = new AbortController();
	phase = "checking";
	authorizationUrl;
	failure;
	done = Promise.resolve();
	constructor(kind, cancellable) {
		this.kind = kind;
		this.cancellable = cancellable;
	}
	get canCancel() {
		return this.cancellable.has(this.phase);
	}
	view() {
		const link = this.authorizationUrl === void 0 ? {} : { authorizationUrl: this.authorizationUrl };
		return {
			id: this.id,
			kind: this.kind,
			phase: this.phase,
			cancellable: this.canCancel,
			...link
		};
	}
};
/**
* Runs at most one account operation at a time; observers see it without owning it, and the Service registers it as
* the plugin's Plugins page account source. A failed operation logs and returns only its last command and that
* command's exit code, because exceptions and native output may contain credentials.
*/
var CliAccountRuntime = class {
	options;
	account;
	active;
	result;
	cancellable;
	listeners = /* @__PURE__ */ new Set();
	lifetime = new AbortController();
	/** @param options - the plugin's registration fields, executor, and logger. */
	constructor(options) {
		this.options = options;
		this.account = options.account;
		this.cancellable = new Set(options.cancellable);
	}
	/**
	* Replace the account the view reports and notify subscribers.
	* @param account - the account the latest check observed.
	*/
	publish(account) {
		this.account = account;
		this.changed();
	}
	/**
	* Read the account, the active operation, and the last result.
	* @returns a view without credentials.
	*/
	snapshot() {
		return {
			account: this.account,
			...this.active === void 0 ? {} : { operation: this.active.view() },
			...this.result === void 0 ? {} : { result: this.result }
		};
	}
	/**
	* Start one operation.
	* @param kind - the requested operation.
	* @returns the operation identity.
	* @throws while another operation runs, or after disposal.
	*/
	start(kind) {
		this.lifetime.signal.throwIfAborted();
		if (this.active !== void 0) throw new Error(`${this.options.name}: another account operation is in progress`);
		const operation = new Operation(kind, this.cancellable);
		this.active = operation;
		this.result = void 0;
		operation.done = this.execute(operation);
		this.changed();
		return operation.id;
	}
	/** Start a check unless an operation already runs or the runtime is disposed. */
	refresh() {
		if (this.active === void 0 && !this.lifetime.signal.aborted) this.start(this.options.check);
	}
	/**
	* Cancel the named operation if its current phase is cancellable, and wait for it to settle.
	* @param id - the operation to cancel; a finished operation or a phase that is not cancellable is ignored.
	* @returns after the operation settles, or at once when nothing is cancelled.
	*/
	async cancel(id) {
		const operation = this.active;
		if (operation?.id !== id || !operation.canCancel) return;
		this.interrupt(operation);
		await operation.done;
	}
	/**
	* Call `listener` after each change of the view, without starting a check. An exception a listener throws is logged
	* and stops neither the other listeners nor the operation or call that changed the view.
	* @param listener - called synchronously after the account, operation, or result changes.
	* @returns a disposer that stops the calls.
	*/
	observe(listener) {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}
	/**
	* Refuse new work, cancel the active operation, wait for it, and dispose the executor.
	* @returns after account work and owned processes stop.
	*/
	async dispose() {
		this.lifetime.abort(/* @__PURE__ */ new Error(`${this.options.name}: plugin disposed`));
		try {
			const operation = this.active;
			if (operation !== void 0) {
				this.interrupt(operation);
				await operation.done;
			}
		} finally {
			await this.options.executor.dispose();
		}
	}
	changed() {
		for (const notify of this.listeners) try {
			notify();
		} catch (error) {
			this.options.logger.error(`${this.options.name}: account observer failed: %o`, error);
		}
	}
	interrupt(operation) {
		operation.controller.abort(/* @__PURE__ */ new Error(`${this.options.name}: account operation cancelled`));
		operation.phase = "cancelling";
		operation.authorizationUrl = void 0;
		this.changed();
	}
	async execute(operation) {
		let outcome = "succeeded";
		let failure;
		const control = {
			stage: (phase) => {
				this.stage(operation, phase);
			},
			offer: (url) => this.offer(operation, url),
			run: (command, args, signal, options) => this.run(operation, command, args, signal, options),
			publish: (account) => {
				this.publish(account);
			}
		};
		try {
			await this.options.perform(operation.kind, control, AbortSignal.any([operation.controller.signal, this.lifetime.signal]));
		} catch (_error) {
			outcome = operation.controller.signal.aborted ? "cancelled" : "failed";
			if (outcome === "failed") {
				failure = operation.failure;
				this.options.logger.error(`${this.options.name}: account operation failed: %o`, {
					id: operation.id,
					kind: operation.kind,
					phase: operation.phase,
					...failure
				});
			}
		} finally {
			this.active = void 0;
			this.result = {
				id: operation.id,
				kind: operation.kind,
				outcome,
				...failure === void 0 ? {} : { failure }
			};
			this.changed();
		}
	}
	async run(operation, command, args, signal, options) {
		operation.failure = {
			command,
			exitCode: null
		};
		const result = await this.options.executor.run(args, signal, options);
		operation.failure = {
			command,
			exitCode: result.exitCode
		};
		return result;
	}
	stage(operation, phase) {
		operation.controller.signal.throwIfAborted();
		operation.phase = phase;
		operation.authorizationUrl = void 0;
		this.changed();
	}
	offer(operation, value) {
		if (operation.controller.signal.aborted || !URL.canParse(value)) return false;
		const url = new URL(value);
		if (!(url.protocol === "https:" && url.username === "" && url.password === "" && this.options.authorizationHosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`)))) return false;
		operation.authorizationUrl = url.href;
		this.changed();
		return true;
	}
};
//#endregion
//#region lib/types/text.js
/**
* Bind a plugin's dictionaries into the function its presenter writes text with; the browser resolves the result in its
* active language.
* @param dictionaries - the plugin's dictionaries by language, English included.
* @returns a function that renders one key in every language, replacing each `{name}` with `params[name]` and leaving a
*   placeholder without a value as written.
*/
function accountText(dictionaries) {
	return (key, params = {}) => {
		const fill = (template) => template.replace(/\{(\w+)\}/g, (placeholder, name) => params[name] ?? placeholder);
		const text = {};
		for (const [language, dictionary] of Object.entries(dictionaries)) text[language] = fill(dictionary[key]);
		return {
			...text,
			en: fill(dictionaries.en[key])
		};
	};
}
//#endregion
//#region lib/types/index.js
/**
* Host Service of CLI app plugins: a plugin registers its third-party CLI, which owns the user's account, once. The
* Service tells the model the CLI's absolute path in runtime context, runs the plugin's account operations one at a
* time, and shows the account on the Plugins page. Each plugin keeps its own commands, parsing, and states.
* @module @deepseek-ai/dsh-cli-account
*/
/**
* Holds what CLI app plugins register: for each plugin, the CLI path the model reads in runtime context, the account
* operations that run one at a time, and the account the Plugins page shows.
*/
var CliAccounts = class extends Service {
	config;
	static inject = ["subprocess", "systemPrompt"];
	static Config = z.object({ commandTimeoutMs: z.number().min(1).max(MAX_TIMER_DELAY_MS).default(3e4) });
	constructor(ctx, config) {
		super(ctx, "cliAccounts");
		this.config = config;
	}
	/**
	* Register the calling plugin's CLI and account: add the CLI's absolute path to required runtime context, run the
	* plugin's account operations one at a time, and show the account on the Plugins page while `connectorAccounts` is
	* loaded. With a `prepare` step, the path stays out of runtime context while the step reports that something is
	* missing, and each check first runs the step; a check that starts with nothing missing replaces an account the
	* step left `unprepared` with the registration's first account. The registration belongs to the calling plugin:
	* unloading that plugin withdraws it, after the active operation and the CLI processes it started have stopped.
	* @param registration - the plugin's CLI, account operations, and Plugins page text.
	* @returns the handle for the plugin's own reads and updates of the account.
	* @throws when the runtime-context name `<name>:cli` is already registered.
	*/
	register(registration) {
		const caller = this.ctx;
		const { name, packageName, cli, prepare } = registration;
		const text = accountText(registration.dictionaries);
		const runtime = new CliAccountRuntime({
			name,
			account: registration.account,
			check: registration.check,
			cancellable: registration.cancellable,
			authorizationHosts: registration.authorizationHosts,
			perform: async (kind, control, signal) => {
				if (kind === registration.check && prepare !== void 0) {
					if (!prepare.ready()) {
						control.stage(prepare.phase);
						try {
							await prepare.run(signal);
						} catch (error) {
							control.publish(prepare.unprepared);
							throw error;
						}
						control.stage("checking");
					}
					if (runtime.snapshot().account === prepare.unprepared) control.publish(registration.account);
				}
				await registration.perform(kind, control, signal);
			},
			executor: new CliCommandExecutor(caller.subprocess, {
				program: cli.program,
				executable: cli.executable,
				commandTimeoutMs: this.config.commandTimeoutMs
			}),
			logger: caller.logger
		});
		const operations = registration.operations(text);
		const copy = registration.copy(text);
		const present = (view) => {
			const display = registration.present(view, text);
			const failure = view.result?.failure;
			if (display.failure === void 0 || failure === void 0) return display;
			return {
				...display,
				failure: {
					...display.failure,
					details: failureDetails(failure)
				}
			};
		};
		const withdraw = caller.effect(function* () {
			yield registerCliPathContext(caller, `${name}:cli`, cli, prepare === void 0 ? void 0 : () => prepare.ready());
			yield () => runtime.dispose();
			yield caller.inject(["connectorAccounts"], (scope) => {
				scope.effect(() => scope.connectorAccounts.register({
					key: packageName,
					packageName,
					source: runtime,
					operations,
					copy,
					present
				}), `${name}: Plugins page account`);
			}).dispose;
		}, `cliAccounts.register(${name})`);
		let withdrawn;
		return {
			snapshot: () => runtime.snapshot(),
			publish: (account) => {
				runtime.publish(account);
			},
			refresh: () => {
				runtime.refresh();
			},
			dispose: () => withdrawn ??= Promise.resolve(withdraw())
		};
	}
};
//#endregion
export { CliAccounts as default };
