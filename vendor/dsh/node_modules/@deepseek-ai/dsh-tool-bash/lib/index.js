import z from "@deepseek-ai/schemastery";
import { isAbsolute, posix, sep } from "node:path";
import { HostUnavailableError, TOOL_ABORTED, ToolArgsError, ToolContextUnavailableError, defineTool } from "@deepseek-ai/dsh-tools";
import { HarnessError } from "@deepseek-ai/dsh-llm";
import { ESCALATION_TARGETS, approveEscalation, escalationHintMarker, remoteSandboxPolicy, sandboxDenialMarker, sandboxPermissionsDescription, validateEscalationArgs } from "@deepseek-ai/dsh-sandbox";
import { subprocessSpawnFailure } from "@deepseek-ai/dsh-subprocess";
import { DSH_ENV_PREFIX, parseExitStatus } from "@deepseek-ai/dsh-shell";
import { z as z$1 } from "zod";
//#region lib/types/background.js
/**
* Generic-job adaptation for bash process handles: the terminal outcome the
* registry records, the pull sources it pumps, and the ring read a foreground
* call renders when it stops waiting.
*
* @module @deepseek-ai/dsh-tool-bash/background
*/
/**
* Sandbox facts worth the terminal detail: a runner that never ran the
* command, or a denial (with the escalation hint this composition offers).
* @param sandbox - settled sandbox facts, when this was a confined process.
* @param escalationModes - escalation targets advertised by this composition.
* @returns the markers to append, oldest first.
*/
function sandboxNotes(sandbox, escalationModes) {
	if (sandbox?.runnerFailed) return [`[sandbox: the sandbox runner itself failed under ${sandbox.mode} mode — the command did not run; this is a sandbox problem, not a command failure]`];
	if (sandbox?.denied) {
		const notes = [sandboxDenialMarker(sandbox.mode)];
		if (escalationModes.length > 0) notes.push(escalationHintMarker("command"));
		return notes;
	}
	return [];
}
/**
* Map a settled background process onto the generic job-outcome vocabulary:
* `killed` stays `killed` (detail: the signal when one is known), everything
* else is `completed` with the exit code as detail. A nonzero command exit is
* reported, not failed, exactly like the foreground rendering. Sandbox facts
* join the detail, since a job's terminal reason is the one line every
* reader — the model's status line, the roster row — shows.
* @param proc - the settled process facts: a local process handle, or an exec-host command's exit.
* @param escalationModes - escalation targets advertised by this composition.
* @returns the outcome for the `ctx.jobs` registration.
*/
function processOutcome(proc, escalationModes = []) {
	const base = proc.status === "killed" ? {
		status: "killed",
		detail: proc.signal !== null ? `signal: ${proc.signal}` : "killed before exit"
	} : {
		status: "completed",
		detail: `exit code: ${proc.exitCode ?? 0}`,
		exitCode: proc.exitCode ?? 0
	};
	const notes = sandboxNotes(proc.sandbox, escalationModes);
	return notes.length === 0 ? base : {
		...base,
		detail: `${base.detail}; ${notes.join(" ")}`
	};
}
/**
* The process's non-consuming stream readers as registry pull sources. They
* bind lazily because the process is spawned inside the starter, after the
* registry admitted the job; a read before the spawn yields nothing, and the
* pump keeps the model's consuming cursor untouched. A rejected spawn's
* stderr reader carries the provider's `subprocess failed before reporting an
* outcome: …` note.
* @param proc - the started process's observed streams, once the starter has spawned it.
* @returns one source per stream, stdout first.
*/
function processSources(proc) {
	const source = (channel) => ({
		channel,
		read: (fromByte) => {
			const live = proc();
			return live === void 0 ? {
				text: "",
				nextOffset: fromByte,
				lossy: false
			} : live.observed[channel].readFrom(fromByte);
		}
	});
	return [source("stdout"), source("stderr")];
}
/**
* The ring chunks of one consuming registry read as the shell tools render a
* process read: stdout chunks in order, then every stderr chunk in one
* `[stderr]` section, so the output a foreground call hands over when it
* stops waiting reads exactly like the `job_output` reads that follow it.
* @param chunks - the chunks since the model cursor, in offset order.
* @returns the delta text, possibly empty.
*/
function ringDelta(chunks) {
	const out = chunks.filter((chunk) => chunk.channel !== "stderr").map((chunk) => chunk.text).join("");
	const err = chunks.filter((chunk) => chunk.channel === "stderr").map((chunk) => chunk.text).join("");
	const separator = out.length > 0 && !out.endsWith("\n") ? "\n" : "";
	return out + (err.length > 0 ? `${separator}[stderr]\n${err}` : "");
}
/**
* Adapt asynchronous shell preparation after job admission without exposing a partial process.
* @param start - starts the process with job-owned cancellation.
* @param outcome - projects the settled process into the job outcome.
* @returns synchronous job hooks whose completion includes preparation and process settlement,
*   and the original error of a failed preparation for a caller that reports it.
*/
function processJob(start, outcome) {
	const controller = new AbortController();
	let process;
	let failure;
	return {
		cancel: (reason) => {
			if (controller.signal.aborted) return;
			controller.abort(reason);
			process?.kill();
		},
		done: (async () => {
			try {
				process = await start(controller.signal);
				try {
					if (controller.signal.aborted) process.kill();
				} finally {
					await process.done;
				}
				return outcome(process);
			} catch (error) {
				const killed = controller.signal.aborted && process === void 0;
				if (!killed) failure = { error };
				return {
					status: killed ? "killed" : "failed",
					detail: error instanceof Error ? error.message : String(error)
				};
			}
		})(),
		failure: () => failure
	};
}
//#endregion
//#region lib/types/render.js
/**
* Model-facing result rendering for the bash tool.
*
* @module @deepseek-ai/dsh-tool-bash/render
*/
/** Append the truncation notice (with the full-output spill path) to a stream's text. */
function streamText(output) {
	if (!output.truncated) return output.text;
	const notice = `[output truncated; full output: ${output.spillPath ?? "(unavailable)"}]`;
	return output.text.length === 0 ? notice : `${output.text}\n${notice}`;
}
/**
* Shape one finished run into the text the model sees: stdout, then a marked
* stderr section, then exit-status markers. Non-zero exits are reported, not
* errored — the model decides how to react; only infrastructure failures
* (spawn errors, aborts) surface as isError results.
* @param result - the completed foreground run from the executor.
* @param escalationModes - the escalation targets this composition advertises;
*   non-empty adds the same-turn escalation hint after a denial marker
*   (default `[]`: no hint).
* @returns the model-facing text: output body (or `(no output)`), then any timeout/stopped/signal/exit markers, each on its own line.
*/
function renderResult(result, escalationModes = []) {
	const out = streamText(result.stdout);
	const err = streamText(result.stderr);
	let body = out;
	if (err.length > 0) {
		if (body.length > 0 && !body.endsWith("\n")) body += "\n";
		body += `[stderr]\n${err}`;
	}
	if (body.length === 0) body = "(no output)";
	const markers = [];
	if (result.sandbox?.denied) {
		markers.push(sandboxDenialMarker(result.sandbox.mode));
		if (escalationModes.length > 0) markers.push(escalationHintMarker("command"));
	}
	if (result.timedOut) markers.push(`[timed out after ${result.timeoutMs}ms]`);
	if (result.stopped !== void 0) markers.push(`[stopped: ${result.stopped}]`);
	if (result.signal !== null) markers.push(`[killed by signal: ${result.signal}]`);
	else if (result.exitCode !== 0) markers.push(`[exit code: ${result.exitCode}]`);
	if (markers.length === 0) return body;
	if (!body.endsWith("\n")) body += "\n";
	return body + markers.join("\n");
}
/**
* Shape a foreground call that stopped waiting into the text the model sees:
* the output captured so far (one consuming registry read taken at that
* point, so `job_output` continues exactly after it), then the still-running
* marker. The `tool:jobs` system-prompt section explains how to follow up.
* @param promoted - the promoted result value: the job id, the wait that
*   expired, and the output so far.
* @returns the model-facing text for a promoted call.
*/
function renderPromoted(promoted) {
	return `${promoted.output.length > 0 ? promoted.output.endsWith("\n") ? promoted.output : `${promoted.output}\n` : ""}[still running after ${promoted.timeoutMs}ms; moved to background job ${promoted.jobId}]`;
}
/**
* Shape the one consuming registry read a foreground call embeds in its
* result when it stops waiting: the output produced so far, plus the
* dropped-output notice (naming the job's spill files) when the model cursor
* fell behind the ring, and the sandbox notices. Later `job_output` reads
* render the same ring through the job tools.
* @param delta - the read's chunks as rendered text.
* @param lossy - whether bytes before the delta were evicted unread.
* @param spillPaths - the complete-stream files the job currently advertises.
* @param sandbox - settled sandbox facts, when this was a confined process.
* @param escalationModes - escalation targets advertised by this composition.
* @returns the delta text with any loss or sandbox notice appended.
*/
function renderJobRead(delta, lossy, spillPaths, sandbox, escalationModes = []) {
	const notices = [];
	if (lossy) notices.push(`[some output was dropped from memory; full output: ${spillPaths.length > 0 ? spillPaths.join(", ") : "(unavailable)"}]`);
	if (sandbox?.runnerFailed) notices.push(`[sandbox: the sandbox runner itself failed under ${sandbox.mode} mode — the command did not run; this is a sandbox problem, not a command failure]`);
	else if (sandbox?.denied) {
		notices.push(sandboxDenialMarker(sandbox.mode));
		if (escalationModes.length > 0) notices.push(escalationHintMarker("command"));
	}
	if (notices.length === 0) return delta;
	return `${delta}${delta.length > 0 && !delta.endsWith("\n") ? "\n" : ""}${notices.join("\n")}`;
}
//#endregion
//#region lib/types/exec-host.js
/**
* The `bash` tool's calls that target a non-local execution host. Each
* command is one run of an exec-host function that executes it with `bash -c`
* through the exec host's `exec` and returns the tail of each output stream
* after the command exits. A foreground call waits for that run; a background job owns
* it, and its kill waits until the exec host confirms the command stopped.
* The sandbox policy resolved for the call travels with the run: the target
* machine enforces it and reports the command's sandbox facts, or refuses the
* command before it spawns when it has no runner to confine it.
* @module @deepseek-ai/dsh-tool-bash/exec-host
*/
/** The exec host's rejection of a run whose cancellation it confirmed: every process the run started has ended. */
const EXEC_HOST_RUN_STOPPED = "EXEC_HOST_RUN_STOPPED";
/** The exec host's rejection of a run whose connection ended before the daemon answered. */
const EXEC_HOST_OUTCOME_UNKNOWN = "EXEC_HOST_OUTCOME_UNKNOWN";
/** One captured stream, as the local executor reports it but without a spill file. */
const streamSchema = z$1.object({
	text: z$1.string(),
	truncated: z$1.boolean()
});
/**
* The sandbox facts the target machine reports for one command: the mode it enforced, how completely, and whether it
* denied a file effect. Absent when the run carried no policy, because then nothing enforced anything.
*/
const sandboxSchema = z$1.object({
	mode: z$1.enum([
		"read-only",
		"workspace-write",
		"danger-full-access"
	]),
	enforcement: z$1.enum(["full", "none"]).optional(),
	denied: z$1.boolean()
});
const outcomeSchema = z$1.discriminatedUnion("kind", [
	z$1.object({
		kind: z$1.literal("exited"),
		cwd: z$1.string(),
		exitCode: z$1.number().int().nullable(),
		signal: z$1.string().nullable(),
		stdout: streamSchema,
		stderr: streamSchema,
		sandbox: sandboxSchema.optional()
	}),
	z$1.object({
		kind: z$1.literal("workdir"),
		cwd: z$1.string()
	}),
	z$1.object({
		kind: z$1.literal("platform"),
		platform: z$1.string()
	})
]);
/**
* Exec-host side of one command; sent as source text, so it references only its
* parameters and the context's globals. Runs `bash -c request.command` with
* the null device as stdin and the daemon's environment variables, until it
* exits however much it prints. Each stream keeps its last `maxBytes` bytes,
* further bounded so both streams fit one result message, and is marked
* truncated when `exec` or this bound discarded earlier bytes.
*/
async function execHostBash(request, host) {
	if (host.platform === "win32") return {
		kind: "platform",
		platform: host.platform
	};
	const base = request.cwd ?? host.cwd;
	const cwd = request.workdir === void 0 ? base : host.path.resolve(base, request.workdir);
	let directory = false;
	try {
		directory = (await host.fs.stat(cwd)).isDirectory();
	} catch (_missing) {}
	if (!directory) return {
		kind: "workdir",
		cwd
	};
	const budget = Math.max(0, Math.min(request.maxBytes, Math.floor((host.limits.maxMessageBytes - 4096 - 2 * cwd.length) / 4)));
	const tail = (text, discarded) => {
		const bytes = Buffer.from(text, "utf8");
		if (bytes.length <= budget) return {
			text,
			truncated: discarded
		};
		let start = bytes.length - budget;
		while (start < bytes.length && (bytes[start] & 192) === 128) start++;
		return {
			text: bytes.subarray(start).toString("utf8"),
			truncated: true
		};
	};
	const result = await host.exec([
		"/usr/bin/env",
		"bash",
		"-c",
		request.command
	], { cwd });
	const { sandbox } = result;
	return {
		kind: "exited",
		cwd,
		exitCode: result.exitCode,
		signal: result.signal,
		stdout: tail(result.stdout, result.stdoutTruncated),
		stderr: tail(result.stderr, result.stderrTruncated),
		...sandbox === void 0 ? {} : { sandbox }
	};
}
/**
* The sandbox facts one result reports. The mode and enforcement come from the target machine; a call that carried a
* policy but got no report back — because it timed out, or because the target ran the command under no policy at all —
* reports the mode it sent and no denial.
* @param policy - the policy the call carried, or undefined when the composition mounts none.
* @param report - the facts the target machine reported, when it reported any.
* @returns the facts to publish, or undefined without a policy.
*/
function sandboxFacts(policy, report) {
	if (policy === void 0) return void 0;
	if (report === void 0) return {
		mode: policy.mode,
		denied: false,
		remote: true
	};
	return {
		mode: report.mode,
		denied: report.denied,
		remote: true,
		...report.enforcement === "full" ? { enforcement: "full" } : {}
	};
}
/**
* Start one run of the exec-host function for a command.
* @param defined - the registry and runner to use.
* @param target - the exec host and directory the command runs in.
* @param signal - cancels the run.
* @param command - the command, its byte cap, and the resolved sandbox policy.
* @param awaitStop - whether a cancelled run settles only once the exec host confirms it stopped.
* @returns the exec-host function's outcome; rejects with the exec host's failures.
*/
async function execute({ execHosts, run }, target, signal, command, awaitStop) {
	const handle = execHosts.handle(target.id);
	const sandbox = await remoteSandboxPolicy(command.sandboxPolicy, target.cwd, async () => (await execHosts.capabilities(handle, { signal })).cwd);
	return run(handle, {
		command: command.command,
		cwd: target.cwd,
		workdir: command.workdir,
		maxBytes: command.maxBytes
	}, {
		signal,
		awaitStop,
		...sandbox === void 0 ? {} : { sandbox }
	});
}
/**
* The directory a command runs in, as this host names it without the exec-host function's answer: a directory relative
* to the daemon's unknown directory stays relative.
* @param target - the exec host and directory the command runs in.
* @param workdir - the call's `workdir`.
* @returns the directory.
*/
function requestedDirectory(target, workdir) {
	if (workdir === void 0) return target.cwd ?? ".";
	return posix.isAbsolute(workdir) || target.cwd === void 0 ? workdir : posix.join(target.cwd, workdir);
}
/**
* The failure of a command the exec-host function did not run to its exit.
* @param outcome - the exec-host function's refusal.
* @param host - the exec host the command targeted.
* @returns the error a foreground call throws, whose message a background job reports.
*/
function refusal(outcome, host) {
	switch (outcome.kind) {
		case "workdir": return new ToolArgsError([`workdir "${outcome.cwd}" is not a directory on host "${host}"`]);
		case "platform": return new HarnessError(`bash runs only on POSIX hosts; host "${host}" runs on ${outcome.platform}`, "REMOTE_SHELL_UNSUPPORTED");
	}
}
/**
* The outcome of a background job whose run rejected.
* @param error - the rejection: an exec-host failure, or the job's own cancellation reason when the job was
*   cancelled before its run was sent.
* @param signal - the job's cancellation.
* @param host - the exec host the command targeted.
* @returns `killed` once the exec host confirmed the stop or nothing was sent; otherwise `failed`, with a detail
*   that says the command's state is unknown when the connection ended before the exec host answered.
*/
function rejectedOutcome(error, signal, host) {
	const code = error instanceof HarnessError ? error.code : void 0;
	if (code === EXEC_HOST_RUN_STOPPED || signal.aborted && error === signal.reason) return {
		status: "killed",
		detail: `stopped on host "${host}"`
	};
	const { message } = error;
	if (code !== EXEC_HOST_OUTCOME_UNKNOWN) return {
		status: "failed",
		detail: message
	};
	return {
		status: "failed",
		detail: `the connection to host "${host}" ended ${signal.aborted ? "before it confirmed that the command stopped" : "before the command finished"}, so whether the command still runs there is unknown: ${message}`
	};
}
/**
* Append one captured stream to a job's output.
* @param job - the job's producer face.
* @param stream - the stream's kept tail.
* @param channel - the stream's label.
*/
function appendStream(job, stream, channel) {
	job.append(stream.text, {
		channel,
		...stream.truncated ? { gapBefore: true } : {}
	});
}
/**
* The same-turn escalation hint for a command an exec host could not confine. Every confined mode needs the runner
* that is missing or failing there, so only `danger-full-access` can run the command, and the hint names it rather
* than the narrowest wider mode a denial's hint asks for.
*/
const UNCONFINABLE_HINT = "[sandbox: no confined mode can run commands on this host — retry this exact command once with sandbox_permissions: danger-full-access + justification; the approval prompt asks the user]";
/**
* Add the same-turn escalation hint to an exec host's refusal to confine a command, which an approved
* `danger-full-access` can retry; any other failure passes through unchanged. The refusal keeps its class name and
* code, so result observers see the same failure with the hint appended.
* @param error - the failure of an exec-host call.
* @param escalationModes - the escalation targets this composition advertises; without `danger-full-access` it offers
*   no hint.
* @returns the refusal carrying the hint, else the unchanged failure.
*/
function withEscalationHint(error, escalationModes) {
	if (!escalationModes.includes("danger-full-access") || !(error instanceof HarnessError) || error.code !== "SANDBOX_UNAVAILABLE") return error;
	const hinted = new HarnessError(`${error.message}\n${UNCONFINABLE_HINT}`, error.code, { cause: error });
	hinted.name = error.name;
	return hinted;
}
/**
* Create the exec-host command runners of one plugin context. The exec-host function
* is defined once each time an `execHosts` registry becomes available to the
* context, and dropped when that registry unloads; a background job keeps the
* definition it started with.
* @param ctx - plugin context supplying the optional `execHosts` registry.
* @param escalationModes - the escalation targets this composition advertises, which a background job's denial and
*   refusal offer as a retry.
* @returns the foreground runner, the background starter, and the escalation prompt's exec host.
*/
function execHostBashRunners(ctx, escalationModes) {
	let defined;
	ctx.inject(["execHosts"], (scoped) => {
		defined = {
			execHosts: scoped.execHosts,
			run: scoped.execHosts.define(execHostBash, { result: outcomeSchema })
		};
		scoped.effect(() => () => {
			defined = void 0;
		});
	});
	const registered = (target) => {
		if (defined === void 0) throw new HostUnavailableError(target.id);
		return defined;
	};
	return {
		async escalationHost(target, signal) {
			const { execHosts } = registered(target);
			const handle = execHosts.handle(target.id);
			const directory = target.cwd ?? (await execHosts.capabilities(handle, { signal })).cwd;
			return {
				name: execHosts.get(handle).displayName,
				directory
			};
		},
		async run(target, signal, call) {
			const definition = registered(target);
			const timeout = new AbortController();
			const timer = setTimeout(() => {
				timeout.abort(/* @__PURE__ */ new Error(`timed out after ${call.timeoutMs}ms`));
			}, call.timeoutMs);
			let outcome;
			try {
				outcome = await execute(definition, target, AbortSignal.any([signal, timeout.signal]), call, false);
			} catch (error) {
				if (signal.aborted || !timeout.signal.aborted) throw error;
				const sandbox = sandboxFacts(call.sandboxPolicy, void 0);
				return {
					kind: "foreground",
					cwd: requestedDirectory(target, call.workdir),
					exitCode: null,
					signal: null,
					timedOut: true,
					aborted: false,
					timeoutMs: call.timeoutMs,
					stdout: {
						text: "",
						truncated: true
					},
					stderr: {
						text: "",
						truncated: false
					},
					...sandbox !== void 0 ? { sandbox } : {}
				};
			} finally {
				clearTimeout(timer);
			}
			if (outcome.kind !== "exited") throw refusal(outcome, target.id);
			const { sandbox: report, ...exited } = outcome;
			const sandbox = sandboxFacts(call.sandboxPolicy, report);
			return {
				...exited,
				kind: "foreground",
				timedOut: false,
				aborted: false,
				timeoutMs: call.timeoutMs,
				...sandbox !== void 0 ? { sandbox } : {}
			};
		},
		start(target, command) {
			return {
				cwd: requestedDirectory(target, command.workdir),
				run: (job) => {
					const definition = registered(target);
					const controller = new AbortController();
					return {
						cancel: () => {
							controller.abort(/* @__PURE__ */ new Error("the background job was stopped"));
						},
						done: (async () => {
							let outcome;
							try {
								outcome = await execute(definition, target, controller.signal, command, true);
							} catch (error) {
								return rejectedOutcome(withEscalationHint(error, escalationModes), controller.signal, target.id);
							}
							if (outcome.kind !== "exited") return {
								status: "failed",
								detail: refusal(outcome, target.id).message
							};
							appendStream(job, outcome.stdout, "stdout");
							appendStream(job, outcome.stderr, "stderr");
							const sandbox = sandboxFacts(command.sandboxPolicy, outcome.sandbox);
							return processOutcome({
								status: outcome.exitCode === null ? "killed" : "completed",
								exitCode: outcome.exitCode,
								signal: outcome.signal,
								...sandbox !== void 0 ? { sandbox } : {}
							}, escalationModes);
						})()
					};
				}
			};
		}
	};
}
//#endregion
//#region lib/types/index.js
/**
* Model-facing Consumer of the `ctx.shell` capability seam. While a job
* registry is composed, every local call registers its process with `ctx.jobs` as
* it starts: `run_in_background` returns the id at once, and a foreground call
* waits on its job until the command finishes or the wait times out, at which
* point it returns the same id. Without a registry the tool is foreground-only
* and the executor's deadline kills the command. A call that targets a
* non-local execution host runs there through `./exec-host.ts`: in the
* foreground until the command exits or times out, or, with
* `run_in_background`, as a job bound to the target the call named. The
* sandbox policy resolved here, or the mode an escalation approved here,
* travels with the run and that machine enforces it.
*
* TODO(permissions): deployment policy belongs in `tools/pre-execute` and
* sandboxing executors; see docs/architecture.md § Where new behavior goes.
* @module @deepseek-ai/dsh-tool-bash
*/
const name = "tool-bash";
const inject = [
	"tools",
	"shell",
	"systemPrompt",
	"shellEnv",
	"workingDirectory"
];
/** Runtime configuration schema for the bash tool plugin. */
const Config = z.object({
	enableRunInBackground: z.boolean().default(true),
	promoteOnTimeout: z.boolean().default(true)
});
/**
* Reject arguments the schema does not advertise. Schema validation checks
* advertised keys only, so these still reach `execute`; the model fixes the call
* by dropping them, which makes them argument errors. Runs before escalation
* pairing checks, approval, and working-directory setup.
* @param args - the call's arguments.
* @param advertised - the argument groups this composition advertises.
*/
function rejectUnadvertisedArgs(args, advertised) {
	if (!advertised.escalation && (args.sandbox_permissions !== void 0 || (args.justification ?? "").trim() !== "")) throw new ToolArgsError(["sandbox_permissions and justification are not available in this composition (no sandboxing executor to escalate)"]);
	if (!advertised.background && args.run_in_background === true) throw new ToolArgsError(["run_in_background is disabled for this deployment (enableRunInBackground: false)"]);
}
/** Check the value constraints of the arguments every call carries, local or on an exec host. */
function validateCommandArgs(args) {
	if (args.command.trim().length === 0) throw new ToolArgsError(["invalid command: expected a non-empty string"]);
	if (args.description.trim().length === 0) throw new ToolArgsError(["invalid description: expected a non-empty string"]);
	if (args.timeoutMs !== void 0 && (!Number.isFinite(args.timeoutMs) || args.timeoutMs <= 0)) throw new ToolArgsError([`invalid timeoutMs: expected a positive number, got ${JSON.stringify(args.timeoutMs)}`]);
}
function validateBashArgs(args, effectiveMode, advertised) {
	validateCommandArgs(args);
	rejectUnadvertisedArgs(args, advertised);
	if (args.sandbox_permissions !== void 0 && args.sandbox_permissions === effectiveMode) return;
	const justification = args.sandbox_permissions === void 0 && args.justification?.trim() === "" ? void 0 : args.justification;
	validateEscalationArgs(args.sandbox_permissions, justification);
}
function bashDescription() {
	return `Execute a bash command (\`bash -c\`) and return its stdout/stderr. Each call runs in a fresh shell; pass \`workdir\` instead of using \`cd\`. Managed \`$${DSH_ENV_PREFIX}*\` variables expose current harness environment facts. Long output is truncated to its tail; the full output is saved to a file whose path is reported when available. Provide \`description\` before \`command\` in the arguments. Before any delete or move, verify that the resolved absolute target path is the intended one; never run it against a computed path you have not checked. An unset variable expands to an empty string, so guard variables in such paths with \`\${VAR:?}\`. Commands may run under a file sandbox; a blocked file operation is reported as \`[sandbox: file access denied under <mode> mode]\`, a policy denial: do not retry another way.`;
}
function presentBashCall(args) {
	if (args.run_in_background === true) return {
		card: "generic",
		title: args.command,
		kind: "execute",
		rawInput: args.command,
		content: [{
			type: "text",
			text: args.description
		}]
	};
	return {
		card: "terminal",
		title: args.command,
		description: args.description,
		...args.workdir !== void 0 ? { cwd: args.workdir } : {}
	};
}
/**
* Present completed foreground output as a terminal; background acknowledgements
* and execution errors use generic fenced output without an exit-status pill.
*/
function presentBashResult(args, result) {
	const block = result.content.length === 1 ? result.content[0] : void 0;
	if (block === void 0 || block.type !== "text") return void 0;
	const raw = block.text;
	const isBackground = typeof args === "object" && args !== null && args.run_in_background === true;
	const isPromoted = result.value?.kind === "promoted";
	if (isBackground || isPromoted || result.isError) return {
		card: "generic",
		content: [{
			type: "text",
			text: `\`\`\`console\n${raw.replace(/\n+$/, "")}\n\`\`\``
		}]
	};
	const { body, ...exit } = parseExitStatus(raw);
	return {
		card: "terminal",
		output: body,
		...exit
	};
}
/** Resolve a relative per-call override against the Session's current directory. */
function resolveWorkdir(modelWorkdir, sessionCwd) {
	if (modelWorkdir === void 0) return sessionCwd;
	if (sessionCwd !== void 0 && !isAbsolute(modelWorkdir)) return `${sessionCwd}${sep}${modelWorkdir}`;
	return modelWorkdir;
}
/** Detach the executor DTO from readonly Service Definition types into plain JSON data. */
function canonicalBashResult(result, cwd) {
	const output = (stream) => ({
		text: stream.text,
		truncated: stream.truncated,
		...stream.spillPath !== void 0 ? { spillPath: stream.spillPath } : {}
	});
	return {
		cwd,
		exitCode: result.exitCode,
		signal: result.signal,
		timedOut: result.timedOut,
		aborted: result.aborted,
		timeoutMs: result.timeoutMs,
		stdout: output(result.stdout),
		stderr: output(result.stderr),
		...result.sandbox !== void 0 ? { sandbox: {
			mode: result.sandbox.mode,
			denied: result.sandbox.denied,
			...result.sandbox.enforcement !== void 0 ? { enforcement: result.sandbox.enforcement } : {},
			...result.sandbox.runnerFailed !== void 0 ? { runnerFailed: result.sandbox.runnerFailed } : {}
		} } : {}
	};
}
/** The structured abort the foreground paths throw when the caller cancels the call. */
function toolAborted() {
	const error = new HarnessError("tool call aborted", TOOL_ABORTED);
	error.name = "AbortError";
	return error;
}
/**
* Report a launch or preparation rejection as this tool's failure. This
* call's cancellation reason stays as thrown so the registry records it as
* aborted; a platform spawn error is classified as a subprocess spawn failure
* with the original as `cause`; any other value, including a coded error,
* keeps its own identity.
*/
function launchFailure(error, signal) {
	return signal.aborted && error === signal.reason ? error : subprocessSpawnFailure(error, "bash");
}
/** The failure of a background call in a composition without a job registry. */
const BACKGROUND_UNAVAILABLE = "background jobs unavailable: load @deepseek-ai/dsh-jobs and @deepseek-ai/dsh-tool-jobs";
/**
* The registration fields of a call's job, local or on an exec host: the command as its label, the call that created
* it, and
* the calling agent's Session as its owner.
*/
function jobIdentity(args, exec) {
	return {
		kind: "bash",
		label: args.command,
		toolCall: {
			callId: exec.callId,
			rootCallId: exec.rootCallId
		},
		...exec.agent ? { owner: exec.agent.id } : {}
	};
}
/** Canonical background-handle properties shared by the bash output union. */
const BACKGROUND_OUTPUT_PROPERTIES = {
	kind: {
		type: "string",
		required: true,
		const: "background"
	},
	jobId: {
		type: "string",
		required: true
	},
	cwd: {
		type: "string",
		required: true
	}
};
function apply(ctx, config = {}) {
	const backgroundEnabled = config.enableRunInBackground ?? true;
	const promoteOnTimeout = (config.promoteOnTimeout ?? true) && backgroundEnabled;
	const defaultMode = ctx.shell.sandboxMode;
	const escalationModes = defaultMode === void 0 ? [] : ESCALATION_TARGETS;
	const sandboxPolicy = defaultMode === void 0 ? void 0 : ctx.get("sandboxPolicy");
	if (defaultMode !== void 0 && sandboxPolicy === void 0) throw new Error("tool-bash: the mounted bash executor confines but ctx.sandboxPolicy is missing");
	/** Resolve the complete standing policy for this call when a confining executor is mounted. */
	const resolveSandboxPolicy = (exec) => sandboxPolicy?.resolve(exec.agent === void 0 ? {} : { session: exec.agent.session });
	/**
	* Resolve a sandbox-escalation request through `ctx.approval` BEFORE
	* anything executes, delegating the shared fail-closed sequence (strict
	* widening, channel resolution, outcome mapping) to
	* {@link approveEscalation}. This tool contributes only the approval
	* ingredients; {@link validateBashArgs} has already rejected the fields when
	* no sandboxing executor advertises them. The shared policy resolver is
	* required whenever the executor advertises confinement, so a split
	* composition fails at tool-plugin load.
	*/
	const approveBashEscalation = (mode, justification, exec, standingPolicy, host) => {
		const effectiveMode = standingPolicy.mode;
		return approveEscalation({
			requestedMode: mode,
			justification,
			effectiveMode,
			subject: "command",
			...host === void 0 ? {} : { host }
		}, {
			approver: ctx.get("approval"),
			agent: exec.agent,
			callId: exec.callId,
			toolName: "bash",
			signal: exec.signal
		});
	};
	ctx.systemPrompt.section({
		name: "tool:bash",
		order: ctx.systemPrompt.getSectionOrder("TOOL_BASH"),
		text: "Check the [exit code: N] marker on every bash result; investigate failures before moving on.",
		retirement: "The bash tool is no longer available. Its guidance no longer applies."
	});
	/**
	* Run a call that targets a non-local execution host, with no local sandbox. A
	* foreground call takes the executor's resolved timeout and output cap; a
	* background call takes the output cap, no timeout, and the target this call
	* names, so a later host switch leaves the job where it started. The standing
	* `ctx.sandboxPolicy`, or the mode an escalation granted, travels with the
	* call, so the target machine enforces that policy itself, or refuses a
	* command it cannot confine. An escalation is approved on this host before
	* anything reaches that machine, and its prompt names the execution host.
	*/
	const execHostBash = execHostBashRunners(ctx, escalationModes);
	const executeOnExecHost = async (args, exec, target, jobs) => {
		const standingPolicy = resolveSandboxPolicy(exec);
		validateBashArgs(args, standingPolicy?.mode, {
			escalation: escalationModes.length > 0,
			background: backgroundEnabled
		});
		const approvedMode = args.sandbox_permissions !== void 0 && args.justification !== void 0 ? await approveBashEscalation(args.sandbox_permissions, args.justification, exec, standingPolicy, await execHostBash.escalationHost(target, exec.signal)) : void 0;
		const resolved = approvedMode === void 0 ? standingPolicy : {
			...standingPolicy,
			mode: approvedMode
		};
		if (args.run_in_background === true) {
			if (jobs === void 0) throw new ToolContextUnavailableError(BACKGROUND_UNAVAILABLE);
			if (exec.signal.aborted) throw toolAborted();
			const { stdoutMaxBytes } = ctx.shell.resolve({
				command: args.command,
				onExpiry: "none"
			});
			const job = execHostBash.start(target, {
				command: args.command,
				workdir: args.workdir,
				maxBytes: stdoutMaxBytes,
				sandboxPolicy: resolved
			});
			return {
				kind: "background",
				jobId: jobs.start({
					...jobIdentity(args, exec),
					run: job.run
				}),
				cwd: job.cwd
			};
		}
		const spec = ctx.shell.resolve({
			command: args.command,
			...args.timeoutMs !== void 0 ? { timeoutMs: args.timeoutMs } : {}
		});
		try {
			const request = {
				command: args.command,
				workdir: args.workdir,
				timeoutMs: spec.timeoutMs,
				maxBytes: spec.stdoutMaxBytes,
				sandboxPolicy: resolved
			};
			return await execHostBash.run(target, exec.signal, request);
		} catch (error) {
			if (exec.signal.aborted) throw toolAborted();
			throw withEscalationHint(error, escalationModes);
		}
	};
	/**
	* One registration of the `bash` tool. With a registry, every local call
	* registers its process as a job at its start, and an exec-host background call
	* registers its run; without one the tool is foreground-only and the
	* executor's deadline kills the command.
	*/
	const bashTool = (jobs) => {
		const background = jobs !== void 0;
		const promote = background && promoteOnTimeout;
		/** Register the command as a job; the process spawns inside the starter, after admission. */
		const startJob = (registry, args, exec, spec) => {
			let proc;
			let stopped;
			let hooks;
			return {
				id: registry.start({
					...jobIdentity(args, exec),
					output: processSources(() => proc),
					run: () => {
						const job = processJob(async (signal) => {
							proc = await ctx.shell.execute({
								...spec,
								signal
							});
							return proc;
						}, (started) => processOutcome(started, escalationModes));
						hooks = job;
						return {
							done: job.done,
							cancel: (reason) => {
								stopped = reason;
								job.cancel(reason);
							}
						};
					}
				}),
				process: () => proc,
				stopped: () => stopped,
				failure: () => hooks?.failure()
			};
		};
		/** Wait on a registered foreground command until it settles or the timeout passes. */
		const waitOnJob = async (registry, attached, exec, spec) => {
			const owner = exec.agent?.id;
			const timeoutMs = spec.timeoutMs;
			/**
			* Stop the job on this call's own account and stay on it until it
			* settles, so the settlement is `awaited` and no completion notice
			* follows a result this call already carries; the record then leaves
			* with the call, as the model never saw the id.
			*/
			const stop = async (reason) => {
				registry.kill(attached.id, owner, reason);
				const settled = await registry.wait(attached.id, timeoutMs, owner);
				if (settled.status !== "running" && settled.status !== "stopping") registry.remove(attached.id, owner);
				return settled;
			};
			let view;
			try {
				view = await registry.wait(attached.id, timeoutMs, owner, exec.signal);
			} catch {
				await stop("tool call aborted");
				throw toolAborted();
			}
			if ((view.status === "running" || view.status === "stopping") && attached.process() === void 0) {
				await stop("timed out during preparation");
				return {
					kind: "foreground",
					cwd: spec.workdir,
					exitCode: null,
					signal: null,
					timedOut: true,
					aborted: false,
					timeoutMs,
					stdout: {
						text: "",
						truncated: false
					},
					stderr: {
						text: "",
						truncated: false
					},
					...spec.sandboxPolicy !== void 0 ? { sandbox: {
						mode: spec.sandboxPolicy.mode,
						denied: false
					} } : {}
				};
			}
			if (view.status === "running" || view.status === "stopping") {
				const read = registry.read(attached.id, owner);
				return {
					kind: "promoted",
					cwd: spec.workdir,
					jobId: attached.id,
					timeoutMs,
					output: renderJobRead(ringDelta(read.chunks), read.lossy, read.job.output.spillPaths ?? [], attached.process()?.sandbox, escalationModes)
				};
			}
			registry.remove(attached.id, owner);
			const process = attached.process();
			if (process === void 0) {
				const failure = attached.failure();
				throw failure === void 0 ? new Error(view.detail) : launchFailure(failure.error, exec.signal);
			}
			const result = await process.result().catch((error) => {
				throw launchFailure(error, exec.signal);
			});
			const stopped = attached.stopped();
			return {
				kind: "foreground",
				...canonicalBashResult(result, spec.workdir),
				...stopped !== void 0 ? { stopped } : {}
			};
		};
		return defineTool({
			name: "bash",
			description: bashDescription(),
			parameters: {
				description: {
					type: "string",
					required: true,
					description: "Clear, concise description of what this command does in active voice, 5-10 words (shown in the UI). Examples: \"ls\" → \"List files in current directory\"; \"git status\" → \"Show working tree status\"; \"npm install\" → \"Install package dependencies\"."
				},
				command: {
					type: "string",
					required: true,
					description: "The bash command to execute."
				},
				timeoutMs: {
					type: "number",
					description: promote ? "Timeout in milliseconds. The executor applies its configured default and cap; on expiry the command moves to the background as a job instead of being killed." : "Timeout in milliseconds. The executor applies its configured default and cap, and kills the command on expiry."
				},
				workdir: {
					type: "string",
					description: "Working directory for this command. Defaults to the session workspace; a relative path is resolved against it."
				},
				...background ? { run_in_background: {
					type: "boolean",
					description: "Run in the background and return a job id immediately (collect with job_output, stop with job_kill). No timeout applies."
				} } : {},
				...escalationModes.length > 0 ? {
					sandbox_permissions: {
						type: "string",
						enum: [...escalationModes],
						description: sandboxPermissionsDescription("command")
					},
					justification: {
						type: "string",
						description: "Required with sandbox_permissions: one sentence for the user explaining why this exact command needs the wider access. Use the language of the user’s current request."
					}
				} : {}
			},
			output: {
				schema: { oneOf: [
					{
						type: "object",
						additionalProperties: false,
						properties: BACKGROUND_OUTPUT_PROPERTIES
					},
					{
						type: "object",
						additionalProperties: false,
						properties: {
							kind: {
								type: "string",
								required: true,
								const: "promoted"
							},
							cwd: {
								type: "string",
								required: true
							},
							jobId: {
								type: "string",
								required: true
							},
							timeoutMs: {
								type: "number",
								required: true
							},
							output: {
								type: "string",
								required: true
							}
						}
					},
					{
						type: "object",
						additionalProperties: false,
						properties: {
							kind: {
								type: "string",
								required: true,
								const: "foreground"
							},
							cwd: {
								type: "string",
								required: true
							},
							exitCode: {
								required: true,
								oneOf: [{ type: "integer" }, { type: "null" }]
							},
							signal: {
								required: true,
								oneOf: [{ type: "string" }, { type: "null" }]
							},
							timedOut: {
								type: "boolean",
								required: true
							},
							aborted: {
								type: "boolean",
								required: true
							},
							stopped: { type: "string" },
							timeoutMs: {
								type: "number",
								required: true
							},
							stdout: {
								type: "object",
								additionalProperties: false,
								required: true,
								properties: {
									text: {
										type: "string",
										required: true
									},
									truncated: {
										type: "boolean",
										required: true
									},
									spillPath: { type: "string" }
								}
							},
							stderr: {
								type: "object",
								additionalProperties: false,
								required: true,
								properties: {
									text: {
										type: "string",
										required: true
									},
									truncated: {
										type: "boolean",
										required: true
									},
									spillPath: { type: "string" }
								}
							},
							sandbox: {
								type: "object",
								additionalProperties: false,
								properties: {
									mode: {
										type: "string",
										required: true
									},
									denied: {
										type: "boolean",
										required: true
									},
									enforcement: { type: "string" },
									runnerFailed: { type: "boolean" },
									remote: { type: "boolean" }
								}
							}
						}
					}
				] },
				render: (_args, value) => {
					if (value.kind === "background") return [{
						type: "text",
						text: `started background job ${value.jobId}`
					}];
					if (value.kind === "promoted") return [{
						type: "text",
						text: renderPromoted(value)
					}];
					return [{
						type: "text",
						text: renderResult(value, escalationModes)
					}];
				},
				presentationMeta: (_args, value) => ({ cwd: value.cwd })
			},
			host: "bound",
			async execute(args, exec) {
				if (exec.host !== void 0) return executeOnExecHost(args, exec, exec.host, jobs);
				const standingPolicy = resolveSandboxPolicy(exec);
				validateBashArgs(args, standingPolicy?.mode, {
					escalation: escalationModes.length > 0,
					background: backgroundEnabled
				});
				const approvedMode = args.sandbox_permissions !== void 0 && args.justification !== void 0 ? await approveBashEscalation(args.sandbox_permissions, args.justification, exec, standingPolicy) : void 0;
				const policy = approvedMode === void 0 ? standingPolicy : {
					...standingPolicy,
					mode: approvedMode
				};
				const cwd = exec.agent === void 0 ? void 0 : await ctx.workingDirectory.ensure(exec.agent, exec.signal);
				const workdir = resolveWorkdir(args.workdir, cwd);
				const dshEnv = ctx.shellEnv.collect(exec);
				const request = {
					command: args.command,
					...workdir !== void 0 ? { workdir } : {},
					...args.timeoutMs !== void 0 ? { timeoutMs: args.timeoutMs } : {},
					dshEnv,
					...policy !== void 0 ? { sandboxPolicy: policy } : {}
				};
				if (args.run_in_background === true) {
					if (jobs === void 0) throw new ToolContextUnavailableError(BACKGROUND_UNAVAILABLE);
					if (exec.signal.aborted) throw toolAborted();
					const spec = ctx.shell.resolve({
						...request,
						onExpiry: "none"
					});
					return {
						kind: "background",
						jobId: startJob(jobs, args, exec, spec).id,
						cwd: spec.workdir
					};
				}
				if (jobs !== void 0 && promote) {
					const spec = ctx.shell.resolve({
						...request,
						onExpiry: "none"
					});
					let attached;
					try {
						attached = startJob(jobs, args, exec, spec);
					} catch (error) {
						ctx.logger.warn(`bash: job registration refused, running in the foreground with the timeout kill instead: ${String(error)}`);
					}
					if (attached !== void 0) return waitOnJob(jobs, attached, exec, spec);
				}
				const spec = ctx.shell.resolve({
					...request,
					signal: exec.signal
				});
				let result;
				try {
					result = await (await ctx.shell.execute(spec)).result();
				} catch (error) {
					throw launchFailure(error, exec.signal);
				}
				if (result.aborted) throw toolAborted();
				return {
					kind: "foreground",
					...canonicalBashResult(result, spec.workdir)
				};
			},
			presentCall: presentBashCall,
			presentResult: presentBashResult
		});
	};
	if (!backgroundEnabled) {
		ctx.tools.register(bashTool(void 0));
		return;
	}
	let foregroundOnly = ctx.get("jobs") === void 0 ? ctx.tools.register(bashTool(void 0)) : void 0;
	ctx.inject(["jobs"], (jobCtx) => {
		foregroundOnly?.();
		foregroundOnly = void 0;
		const unregister = ctx.tools.register(bashTool(jobCtx.jobs));
		jobCtx.effect(() => () => {
			unregister();
			if (ctx.fiber.state === 2) foregroundOnly = ctx.tools.register(bashTool(void 0));
		});
	});
}
//#endregion
export { Config, apply, inject, name };
