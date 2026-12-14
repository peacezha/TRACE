import z from "@deepseek-ai/schemastery";
import { MAX_TIMER_DELAY_MS } from "@deepseek-ai/dsh-timeout";
import { isAbsolute, relative, sep } from "node:path";
import { HostUnavailableError, ToolArgsError, defineTool } from "@deepseek-ai/dsh-tools";
import { resolveRgPath, spawnRipgrep } from "@deepseek-ai/dsh-util-ripgrep";
import { HarnessError } from "@deepseek-ai/dsh-llm";
import { ItemRetainer, TextRetainer } from "@deepseek-ai/dsh-output-retention";
import { z as z$1 } from "zod";
//#region lib/types/search-core.js
/**
* Shared execution plumbing for the `glob` / `grep` search tools: the
* package-owned `SEARCH_*` error vocabulary, one spawn helper that runs the
* PACKAGED ripgrep binary (`@vscode/ripgrep`) with a plain argv vector and
* returns complete raw stdout, the interpretation of a finished `rg` process
* that local and execution-host searches share, the exit classification
* that decides between a failure and a partial search, the best-effort
* formatted-result spill handoff, and workdir-relative path display.
*
* Both tools execute as ordinary foreground spawns through `ctx.subprocess` —
* never `ctx.shell`, never `ctx.shell.start()`, never a model-visible background
* task. The ripgrep binary ships inside the npm package, so no system `rg`
* install is required, and no shell layer exists between the argv vector and
* ripgrep, so no shell quoting is involved. Raw `rg` stdout is an internal
* transport detail: the tools request a per-run stdout capture budget from the
* subprocess seam, parse only complete in-memory stdout within
* `rawOutputMaxBytes`, and never read spill files. The model-facing recovery
* artifact is the formatted result saved through `ctx.spillStore.saveText()`
* ({@link trySaveFormattedResult}).
*
* @module @deepseek-ai/dsh-tool-fs-search/search-core
*/
/**
* Default cap on the complete raw `rg` stdout the tools will parse (the
* `rawOutputMaxBytes` config), matching Claude Code's ripgrep raw buffer.
*/
const RAW_OUTPUT_MAX_BYTES = 2e7;
/**
* Default cooperative tool-call timeout budget in milliseconds (the `timeoutMs`
* config), attached to both tool definitions for
* `@deepseek-ai/dsh-tool-call-timeout-policy` to enforce through `exec.signal`.
*/
const SEARCH_TIMEOUT_MS = 3e4;
/**
* Default cap in bytes on the retained stderr tail of one search run — a
* diagnostic excerpt only (the tool never reads a stderr spill path, and the
* collect disposition requests none). The excerpt rides in `SEARCH_*` error
* messages and, for a partial search, in the model-facing result.
*/
const SEARCH_STDERR_MAX_BYTES = 64 * 1024;
/** Default terminate grace period for a search process (ms). */
const SEARCH_GRACE_MS = 3e3;
/**
* Default cap in bytes on one search's serialized `presentationMeta` (the
* `searchMetaMaxBytes` config). The inline match/path caps already bound the item
* COUNT, but retained matches of a broad search (many long lines) can still
* serialize to hundreds of kilobytes, and `meta` is persisted with the session
* log and re-sent on every request. A deployment's final output budget
* (`dsh-spill-policy`) only shrinks a result's `content`, never its `meta`, so the
* projection owns this cap. 64 KiB holds the full default-capped result of a
* typical search while bounding the pathological one.
*/
const SEARCH_META_MAX_BYTES = 65536;
/**
* Typed search failure. Extends {@link HarnessError} so it carries a stable
* {@link SearchErrorCode} and chains `cause`; the tool registry exposes
* `{ name, code }` on `isError` results so retry/permission/UI layers can
* branch without parsing messages.
*/
var SearchError = class extends HarnessError {
	code;
	constructor(message, code, options) {
		super(message, code, options);
		this.code = code;
	}
};
/**
* The retained stderr tail as a diagnostic excerpt, with a truncation note when
* the subprocess seam dropped bytes.
*/
function stderrExcerpt(stderrText, truncated) {
	const text = stderrText.trim();
	if (text.length === 0) return "";
	return truncated ? `${text} [stderr truncated]` : text;
}
/**
* Classify a nonzero-exit `rg` run into the search error vocabulary. There is
* no shell layer, so an exit 127 or shell "command not found" text cannot
* occur — a launch failure rejects at spawn (see {@link runRipgrep}).
*/
function classifyRunFailure(toolName, exitCode, stderr) {
	if (/regex parse error|error parsing glob/i.test(stderr)) return new SearchError(`${toolName} pattern rejected by ripgrep: ${stderr}`, "SEARCH_INVALID_PATTERN");
	return new SearchError(`${toolName} search failed (exit ${exitCode})${stderr.length > 0 ? `: ${stderr}` : ""}`, "SEARCH_FAILED");
}
/**
* Classify one finished run against the results the caller parsed from its
* stdout.
*
* Exit 2 reports an error for part of the search — an unreadable directory or
* file, a target the process may not open — while ripgrep still searches and
* prints everything it could reach. Those results stand, and the run becomes a
* partial search whose diagnostics say what could not be searched. Without any
* result the run is a failure, because an empty result would otherwise read as
* a complete search of a target that does not exist or of an unsearchable tree.
* A rejected pattern or glob is a failure in every case, and any other exit
* code is unclassified and therefore fatal.
*
* @param toolName - `glob` or `grep`, used in error messages.
* @param run - the finished run.
* @param found - how many results the caller parsed from `run.stdout`.
* @returns the fatal error, the partial-search diagnostics, or neither.
*/
function classifySearchRun(toolName, run, found) {
	if (run.exitCode === 0 || run.exitCode === 1) return {
		error: void 0,
		incomplete: void 0
	};
	const error = classifyRunFailure(toolName, run.exitCode, run.stderr);
	if (run.exitCode !== 2 || found === 0 || error.code === "SEARCH_INVALID_PATTERN") return {
		error,
		incomplete: void 0
	};
	return {
		error: void 0,
		incomplete: run.stderr
	};
}
/**
* The model-facing note that marks a partial search result: the caller keeps
* what ripgrep found and states what the result does not cover.
*/
const PARTIAL_SEARCH_NOTE = "(Incomplete result: ripgrep reported an error for part of this search, so some results are missing.)";
/**
* Append one run's partial-search diagnostics and the note that marks the
* result incomplete.
*
* The note ends the result so that it survives the deployment's output budget,
* which keeps a head and a tail of an oversized result and drops the middle; a
* result's matches can already exceed that budget on their own.
*
* @param text - the complete formatted result.
* @param incomplete - the run's diagnostics, or `undefined` for a complete search.
* @returns the result text; unchanged when every path was searched.
*/
function withPartialDiagnostics(text, incomplete) {
	if (incomplete === void 0) return text;
	return incomplete.length > 0 ? `${text}\n\n${incomplete}\n\n${PARTIAL_SEARCH_NOTE}` : `${text}\n\n${PARTIAL_SEARCH_NOTE}`;
}
/**
* Interpret one finished `rg` process, wherever it ran: an aborted call is `SEARCH_ABORTED` and a signal
* `SEARCH_FAILED`. Discarded stdout, or complete stdout over `rawOutputMaxBytes`, fails as
* `SEARCH_RAW_OUTPUT_OVERFLOW` before anything parses a partial result. Every exit code passes through with the
* stderr excerpt; {@link classifySearchRun} reads it against the parsed results, because whether exit 2 is a partial
* search or a failure depends on what was found.
* @param toolName - `glob` or `grep`, used in error messages.
* @param signal - the call's abort signal.
* @param outcome - the process's exit facts and retained output.
* @param rawOutputMaxBytes - cap on the complete raw stdout the tool will parse.
* @param discarded - what the overflow failure says, after the tool name, about stdout whose earlier bytes were discarded.
* @returns the complete stdout, the exit code and the stderr excerpt.
* @throws SearchError for an aborted call, a signal, or unusable raw output.
*/
function interpretRipgrep(toolName, signal, outcome, rawOutputMaxBytes, discarded) {
	if (signal.aborted) throw new SearchError(`${toolName} was aborted before completion (tool timeout or caller cancellation)`, "SEARCH_ABORTED");
	if (outcome.signal !== null || outcome.exitCode === null) throw new SearchError(`${toolName} search command was killed by signal ${outcome.signal ?? "(unknown)"}`, "SEARCH_FAILED");
	const narrow = "narrow pattern, path, or include and retry";
	if (outcome.stdoutTruncated) throw new SearchError(`${toolName} ${discarded}; ${narrow}`, "SEARCH_RAW_OUTPUT_OVERFLOW");
	const bytes = Buffer.byteLength(outcome.stdout, "utf8");
	if (bytes > rawOutputMaxBytes) throw new SearchError(`${toolName} produced ${bytes} bytes of raw output, over the ${rawOutputMaxBytes}-byte cap; ${narrow}`, "SEARCH_RAW_OUTPUT_OVERFLOW");
	return {
		stdout: outcome.stdout,
		exitCode: outcome.exitCode,
		stderr: stderrExcerpt(outcome.stderr, outcome.stderrTruncated)
	};
}
/**
* Run the packaged ripgrep binary with a plain argv vector and return its
* complete raw stdout. The working directory is the calling agent's session
* current directory when available, else
* `process.cwd()`. `exec.signal` is forwarded so the cooperative tool timeout
* (`@deepseek-ai/dsh-tool-call-timeout-policy`) and caller cancellation terminate the
* process tree.
*
* The spawn is unconfined (a plain `ctx.subprocess` call), so `--no-config`
* is prepended: a host `RIPGREP_CONFIG_PATH` (or `rg.conf` next to the
* binary) can otherwise inject `--pre` and make ripgrep execute an arbitrary
* preprocessor for every matched file. The collect dispositions are the
* seam's diagnostic-tail shape (no spill files): the tools never read a raw
* spill path, and truncated stdout fails as `SEARCH_RAW_OUTPUT_OVERFLOW`.
*
* Exit semantics belong to the caller: {@link interpretRipgrep} reports the
* exit status and the stderr excerpt, and fails only for an abort
* (`SEARCH_ABORTED`), a signal kill (`SEARCH_FAILED`) or unusable raw output
* (`SEARCH_RAW_OUTPUT_OVERFLOW`); {@link classifySearchRun} then reads the exit
* status against the parsed results. Both launch-time failure domains are
* classified: a synchronous throw at spawn CREATION (a NUL in argv, an abort
* racing the pre-check, a rejected `@vscode/ripgrep` resolution) reports that
* the command could not start, while a rejection of `handle.done` reports a
* provider failure without claiming whether execution began. Both become
* `SEARCH_FAILED` with the original as `cause`; an abort already observed by
* creation time becomes `SEARCH_ABORTED` instead.
*
* @param ctx - the plugin context; execution uses its `subprocess` service.
* @param exec - the tool-execution context; supplies the owning Agent and the abort signal.
* @param toolName - `glob` or `grep`, used in error messages.
* @param argv - the ripgrep arguments (every model value an unquoted argv element; no shell layer exists).
* @param rawOutputMaxBytes - cap on the complete raw stdout the tool will parse.
* @param graceMs - the seam's terminate-escalation grace period.
* @param stderrMaxBytes - cap on the retained stderr diagnostic tail.
* @returns the complete stdout, the exit status, the stderr excerpt, and the resolved workdir.
*/
async function runRipgrep(ctx, exec, toolName, argv, rawOutputMaxBytes, graceMs, stderrMaxBytes) {
	if (exec.signal.aborted) throw new SearchError(`${toolName} was aborted before completion (tool timeout or caller cancellation)`, "SEARCH_ABORTED");
	const workdir = exec.agent === void 0 ? process.cwd() : await ctx.workingDirectory.ensure(exec.agent, exec.signal);
	let handle;
	try {
		handle = await spawnRipgrep(ctx.subprocess, {
			argv,
			cwd: workdir,
			stdio: {
				stdin: "ignore",
				stdout: { maxBytes: rawOutputMaxBytes },
				stderr: { maxBytes: stderrMaxBytes }
			},
			graceMs,
			signal: exec.signal
		});
	} catch (error) {
		if (exec.signal.aborted) throw new SearchError(`${toolName} was aborted before completion (tool timeout or caller cancellation)`, "SEARCH_ABORTED");
		throw new SearchError(`${toolName} could not start its search command (ripgrep launch failed)`, "SEARCH_FAILED", { cause: error });
	}
	let outcome;
	try {
		outcome = await handle.done;
	} catch (error) {
		throw new SearchError(`${toolName} subprocess failed before reporting an outcome (ripgrep provider failure)`, "SEARCH_FAILED", { cause: error });
	}
	const stdout = handle.collected.stdout?.readFrom(0);
	const stderr = handle.collected.stderr?.readFrom(0);
	if (stdout === void 0 || stderr === void 0) throw new SearchError(`${toolName} search command produced no collected output streams`, "SEARCH_FAILED");
	const finished = {
		exitCode: outcome.exitCode,
		signal: outcome.signal,
		stdout: stdout.text,
		stdoutTruncated: stdout.lossy,
		stderr: stderr.text,
		stderrTruncated: stderr.lossy
	};
	const discarded = `produced more raw output than the subprocess seam retained within the ${rawOutputMaxBytes}-byte cap`;
	return {
		...interpretRipgrep(toolName, exec.signal, finished, rawOutputMaxBytes, discarded),
		workdir
	};
}
/**
* Map an `rg` output path to its display form: absolute paths inside the
* resolved workdir become workdir-relative; everything else (relative output,
* paths outside the workdir) passes through unchanged. Display-only —
* returned paths are follow-up-readable in co-located workdir/filesystem
* deployments where both resolve the same workspace (the documented v1
* deployment requirement).
*
* @param path - one path as ripgrep printed it.
* @param workdir - the resolved workdir the command ran in.
* @returns the workdir-relative display path when possible, else `path` unchanged.
*/
function toWorkdirRelative(path, workdir) {
	if (!isAbsolute(path)) return path;
	const rel = relative(workdir, path);
	if (rel.length === 0) return ".";
	if (rel === ".." || rel.startsWith(`..${sep}`)) return path;
	return rel;
}
/**
* Bound one matched-line preview to `maxBytes` (UTF-8 boundary preserved) and
* mark the cut. The cap is a per-line budget fact; the complete line stays in
* the searched file for `read`.
*
* @param line - the matched line text (trailing newline already stripped).
* @param maxBytes - the preview budget in bytes.
* @returns the preview, suffixed with ` (line truncated)` when bytes were cut.
*/
function previewLine(line, maxBytes) {
	const retainer = new TextRetainer({
		kind: "head",
		maxBytes
	});
	retainer.push(line);
	const kept = retainer.finish();
	return kept.truncated ? `${kept.text} (line truncated)` : kept.text;
}
/**
* Apply the shared inline cap to a canonical `grep` match list: preview each
* retained line to `maxLineBytes` and keep the first `maxMatches`. The single
* retention pass both the model-facing render ({@link module:@deepseek-ai/dsh-tool-fs-search/grep}
* `formatGrepOutput`) and the search-card projection
* ({@link module:@deepseek-ai/dsh-tool-fs-search/presentation} `grepSearchMeta`)
* consume, so text and card never disagree about which matches survived.
*
* @param matches - every match the search parsed (the canonical value's matches).
* @param maxMatches - the inline match cap (the `grepMaxMatches` config).
* @param maxLineBytes - the per-matched-line preview budget in bytes.
* @returns the retention outcome over the previewed matches.
*/
function retainGrepMatches(matches, maxMatches, maxLineBytes) {
	const retainer = new ItemRetainer({
		kind: "head",
		maxItems: maxMatches
	});
	for (const match of matches) retainer.push({
		...match,
		line: previewLine(match.line, maxLineBytes)
	});
	return retainer.finish();
}
/**
* Best-effort save of one COMPLETE formatted search result through
* `ctx.spillStore.saveText()` — the model-facing recovery path for a capped
* result. `spillStore` is read with `ctx.get()` (not static inject) because
* formatted-result spill is optional; the spill owner is the calling agent's
* session header id and the source is the tool execution identity. A missing
* backend, a call with no session owner, or a `saveText()` rejection logs a
* warning and returns `undefined` — the caller keeps the inline result and
* reports that the complete result could not be saved; search success never
* turns into `isError` because spill storage is unavailable.
*
* @param ctx - the plugin context; `spillStore` is looked up opportunistically.
* @param exec - the tool-execution context; supplies the owning session, tool name, and call id.
* @param suggestedName - the backend-sanitized filename hint (e.g. `grep-results.txt`).
* @param content - the complete formatted result to persist.
* @returns the saved spill reference, or `undefined` when the result could not be saved.
*/
async function trySaveFormattedResult(ctx, exec, suggestedName, content) {
	const sessionId = exec.agent?.session.header.id;
	if (sessionId === void 0) {
		ctx.logger.warn(`tool-fs-search: no session owner for ${exec.name} result; complete result not saved`);
		return;
	}
	const spillStore = ctx.get("spillStore");
	if (!spillStore) {
		ctx.logger.warn(`tool-fs-search: no ctx.spillStore backend loaded; complete ${exec.name} result not saved`);
		return;
	}
	const save = {
		owner: { sessionId },
		source: {
			kind: "tool",
			toolName: exec.name,
			callId: exec.callId,
			label: "result"
		},
		suggestedName,
		content
	};
	try {
		return await spillStore.saveText(save);
	} catch (error) {
		ctx.logger.warn(`tool-fs-search: saveText failed for ${exec.name}: ${String(error)}; complete result not saved`);
		return;
	}
}
//#endregion
//#region lib/types/presentation.js
/**
* Result-time search-card presentation for `grep` and `glob`. Both tools land on
* one `card: 'search'` render intent ({@link SearchResultView}) with two
* `shape`-discriminated variants: `grep` projects its matches grouped by file
* ({@link SearchMatchesResultView}), `glob` projects a flat path list
* ({@link SearchPathsResultView}). This module owns the value→`presentationMeta`
* projection each tool declares and the defensive `meta`→view narrowing each
* tool's `presentResult` reads back on replay.
*
* The canonical value never crosses the wire — only the model-facing render text
* and this JSON `meta` do — so the structured shape a UI renders MUST ride in
* `meta`. Each projection consumes the SAME retained matches/paths the
* model-facing render consumes ({@link module:@deepseek-ai/dsh-tool-fs-search/search-core}
* `retainGrepMatches`/`retainGlobPaths`), so text and card agree about which
* results survived the inline cap, and reports `total` (every result found) and
* `truncated`, so a UI never presents a capped result as complete.
*
* A second, independent cap bounds the JSON `meta` itself: the retained matches
* of a broad search (hundreds of long lines) can still serialize to hundreds of
* kilobytes, and `meta` is persisted with the session log and re-sent on every
* request. {@link capMetaBytes} drops trailing groups/paths until the serialized
* `meta` fits `maxMetaBytes` and marks the result `truncated`; a deployment's
* final output budget (`dsh-spill-policy`) only shrinks `content`, never `meta`,
* so this projection owns keeping `meta` bounded.
*
* @module @deepseek-ai/dsh-tool-fs-search/presentation
*/
/**
* Group flat matches by file (first-seen order) into the structured by-file shape
* a UI renders as expandable per-file groups. The grouping matches the
* model-facing text grouping
* ({@link module:@deepseek-ai/dsh-tool-fs-search/grep} `formatGrepMatches`), so
* card and text agree about file order and membership.
*
* @param matches - the retained matches to group, in output order.
* @returns one entry per file, in first-seen order.
*/
function groupMatchesByFile(matches) {
	const byFile = /* @__PURE__ */ new Map();
	for (const match of matches) {
		const entry = {
			lineNumber: match.lineNumber,
			line: match.line
		};
		const group = byFile.get(match.path);
		if (group !== void 0) group.push(entry);
		else byFile.set(match.path, [entry]);
	}
	return Array.from(byFile, ([path, fileMatches]) => ({
		path,
		matches: fileMatches
	}));
}
/** The serialized UTF-8 byte size of one meta payload (the size persisted and re-sent). */
function metaBytes(meta) {
	return Buffer.byteLength(JSON.stringify(meta), "utf8");
}
/**
* Drop trailing top-level items (file groups or paths) until the serialized meta
* fits `maxMetaBytes`, marking the result `truncated` when anything was dropped.
* `total` is preserved (it counts what the search found, not what meta retains).
* A single item too large to fit on its own is kept: the invariant is a bounded
* payload wherever droppable, never an empty card that hides a real result.
*
* @param meta - the projected meta, already capped to the inline item count.
* @param maxMetaBytes - the serialized-meta byte budget.
* @returns the same meta when it fits, else a byte-bounded copy marked `truncated`.
*/
function capMetaBytes(meta, maxMetaBytes) {
	if (metaBytes(meta) <= maxMetaBytes) return meta;
	if (meta.shape === "matches") {
		const files = [...meta.files];
		while (files.length > 1 && metaBytes({
			...meta,
			files,
			truncated: true
		}) > maxMetaBytes) files.pop();
		return {
			...meta,
			files,
			truncated: true
		};
	}
	const paths = [...meta.paths];
	while (paths.length > 1 && metaBytes({
		...meta,
		paths,
		truncated: true
	}) > maxMetaBytes) paths.pop();
	return {
		...meta,
		paths,
		truncated: true
	};
}
/**
* Project the retained `grep` matches into {@link SearchMeta} for the search
* card. Consumes the same {@link RetainedItems} the model-facing render consumes
* (preview budget and inline match cap already applied), groups the retained
* matches by file, reports `total` (every parsed match) and `truncated`, then
* bounds the serialized meta to `maxMetaBytes`.
*
* @param retained - the retention outcome over every parsed match (previewed, capped).
* @param maxMetaBytes - the serialized-meta byte budget.
* @returns the `matches`-shaped search metadata.
*/
function grepSearchMeta(retained, maxMetaBytes) {
	return capMetaBytes({
		shape: "matches",
		files: groupMatchesByFile(retained.items),
		truncated: retained.truncated,
		total: retained.seen
	}, maxMetaBytes);
}
function detachText(text) {
	return Buffer.from(text, "utf16le").toString("utf16le");
}
/**
* Project the retained `glob` paths into {@link SearchMeta} for the search card.
* Consumes the same {@link RetainedItems} the model-facing render consumes (inline
* path cap already applied), reports `total` (every discovered path) and
* `truncated`, then bounds the serialized meta to `maxMetaBytes`. Returned paths hold no reference
* to the strings in `retained`.
*
* @param retained - the retention outcome over every discovered path (capped).
* @param maxMetaBytes - the serialized-meta byte budget.
* @returns the `paths`-shaped search metadata.
*/
function globSearchMeta(retained, maxMetaBytes) {
	return capMetaBytes({
		shape: "paths",
		paths: retained.items.map(detachText),
		truncated: retained.truncated,
		total: retained.seen
	}, maxMetaBytes);
}
/** Whether `value` is a valid {@link SearchLineMatch} (defensive narrowing from opaque `meta`). */
function isSearchLineMatch(value) {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const { lineNumber, line } = value;
	return typeof lineNumber === "number" && typeof line === "string";
}
/** Whether `value` is a valid {@link SearchFileMatches} (defensive narrowing from opaque `meta`). */
function isSearchFileMatches(value) {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const { path, matches } = value;
	return typeof path === "string" && Array.isArray(matches) && matches.every(isSearchLineMatch);
}
/**
* Narrow opaque live or replayed result metadata to a {@link SearchResultView}.
* Malformed metadata returns `undefined` so `presentResult` can fall back to the
* generic card instead of throwing during replay of an older or hand-edited log.
* The view carries no result text: a UI without a search card falls back to the
* raw `tool/result` content.
*
* A zero-result meta (`files: []` / `paths: []`) narrows to a valid empty card —
* unlike the mirrored `diffsFromMeta`, which rejects empty diffs, because a
* zero-match grep is a legitimate result a UI shows as "no matches", not an
* absent projection.
*
* @param meta - result metadata (the {@link SearchMeta} the tool projected).
* @returns the search view, or `undefined` for absent or malformed metadata.
*/
function searchViewFromMeta(meta) {
	if (typeof meta !== "object" || meta === null || Array.isArray(meta)) return void 0;
	const record = meta;
	const { truncated, total } = record;
	if (typeof truncated !== "boolean" || typeof total !== "number") return void 0;
	if (record.shape === "matches") {
		const { files } = record;
		if (!Array.isArray(files) || !files.every(isSearchFileMatches)) return void 0;
		return {
			card: "search",
			shape: "matches",
			files,
			truncated,
			total
		};
	}
	if (record.shape === "paths") {
		const { paths } = record;
		if (!Array.isArray(paths) || !paths.every((path) => typeof path === "string")) return void 0;
		return {
			card: "search",
			shape: "paths",
			paths,
			truncated,
			total
		};
	}
}
//#endregion
//#region lib/types/direct-call.js
/** Shared top-level-call post-policy selection for search result spill. @module dsh-tool-fs-search/direct-call */
/**
* Return the accepted canonical value only when this tool's definition, or an entry a root derived from it
* through `origin` such as its offer on an execution host, ran a direct successful top-level call and no
* downstream policy replaced either projection.
* @param tool - the exact registered definition whose value may be projected.
* @param exec - the completed execution identity and the definition it ran.
* @param result - the canonical result before post-policy decisions are applied.
* @param decision - the composed downstream post-policy decision.
* @returns the canonical value to project, or `undefined` when spill must defer.
*/
function acceptedDirectCallValue(tool, exec, result, decision) {
	if (decision.kind !== "accept" || decision.content !== void 0 || Object.hasOwn(decision, "value") || exec.parent !== void 0 || result.isError) return void 0;
	for (let definition = exec.definition; definition !== void 0; definition = definition.origin) if (definition === tool) return result.value;
}
//#endregion
//#region lib/types/exec-host.js
/**
* `glob` and `grep` on a non-local execution host: one self-contained function, run through `ctx.execHosts`,
* starts the ripgrep executable the exec host's provider installed (`host.ripgrep`) through `host.exec`, with the
* argv the local search builds. This host then interprets the outcome with {@link interpretRipgrep}, as the local
* search does. The `@deepseek-ai/dsh-exec-host` package is a development dependency imported only for types; the
* service is read with `ctx.get('execHosts')`.
*
* A search carries no sandbox policy: ripgrep started with `--no-config` only reads, so a policy would confine nothing
* a search does.
* @module @deepseek-ai/dsh-tool-fs-search/exec-host
*/
/**
* Exec-host side of both tools; sent as source text, so it references only its parameters. It runs ripgrep with
* `--no-config` before the request's arguments, so a configuration file on that machine cannot add a preprocessor.
* @param request - ripgrep arguments and working directory.
* @param host - the exec-host context the daemon passes to the function.
* @returns ripgrep's exec result and the directory it ran in.
* @throws Error when the exec host has no ripgrep executable, or the exec call's own failure.
*/
async function execHostSearch(request, host) {
	if (host.ripgrep === void 0) throw new Error(`ripgrep is not installed on this ${host.platform} machine: its exec-host provider could not install it, or @vscode/ripgrep has no build for its architecture; the Harness log names the cause`);
	const workdir = request.cwd ?? host.cwd;
	return {
		...await host.exec([
			host.ripgrep,
			"--no-config",
			...request.argv
		], { cwd: workdir }),
		workdir
	};
}
/** Valid result of {@link execHostSearch}. */
const searchResult = z$1.object({
	exitCode: z$1.number().int().nullable(),
	signal: z$1.string().nullable(),
	stdout: z$1.string(),
	stderr: z$1.string(),
	stdoutTruncated: z$1.boolean(),
	stderrTruncated: z$1.boolean(),
	workdir: z$1.string()
});
/**
* Create one tool's exec-host search. It defines {@link execHostSearch} once each time an `execHosts` service
* loads, and drops that definition when the service unloads.
* @param ctx - the plugin context; the definition's lifetime is an `execHosts` injection scoped to it.
* @returns the search the tool calls for each call that targets an exec host.
*/
function createExecHostSearch(ctx) {
	let defined;
	ctx.inject(["execHosts"], (scoped) => {
		defined = {
			execHosts: scoped.execHosts,
			run: scoped.execHosts.define(execHostSearch, { result: searchResult })
		};
		scoped.effect(() => () => {
			defined = void 0;
		});
	});
	return async (exec, target, toolName, argv, rawOutputMaxBytes) => {
		if (defined === void 0) throw new HostUnavailableError(target.id);
		const { execHosts, run } = defined;
		let result;
		try {
			result = await run(execHosts.handle(target.id), {
				argv,
				cwd: target.cwd
			}, { signal: exec.signal });
		} catch (error) {
			if (exec.signal.aborted) throw new SearchError(`${toolName} was aborted before completion (tool timeout or caller cancellation)`, "SEARCH_ABORTED", { cause: error });
			const failure = error instanceof HarnessError && error.code === "EXEC_HOST_RUN_FAILED" ? error.remote : void 0;
			if (failure === void 0) throw error;
			throw new SearchError(`${toolName} search failed: ${failure.message}`, "SEARCH_FAILED", { cause: error });
		}
		return {
			...interpretRipgrep(toolName, exec.signal, result, rawOutputMaxBytes, "produced more raw output than the exec host returns, so the exec host discarded earlier output"),
			workdir: result.workdir
		};
	};
}
//#endregion
//#region lib/types/glob.js
/**
* The model-facing `glob` tool: discover files whose paths match a glob
* pattern, sorted by modification time. Execution spawns the packaged
* ripgrep binary (`@vscode/ripgrep`) directly through the subprocess seam
* with a plain argv vector — this module owns the model-facing schema,
* argument validation, argv construction, result parsing, inline sampling,
* and formatting; process concerns (spawn execution, tree termination,
* environment scrubbing, output capture) stay behind `ctx.subprocess`.
* @module @deepseek-ai/dsh-tool-fs-search/glob
*/
/**
* Default cap on paths retained inline by one `glob` call (the `globMaxResults`
* config), matching Claude Code's default `GlobTool` result limit.
*/
const GLOB_MAX_RESULTS = 100;
/**
* Directory names ripgrep must never descend into for a discovery listing: VCS
* metadata stores. `--no-ignore --hidden` would otherwise surface them in every
* broad search. Each name is excluded with TWO negated `--glob`s (see
* {@link buildGlobCommand}): an any-depth directory glob that matches — and
* prunes — the directory during traversal, and a contents glob that still
* excludes the internals when the search root itself is at or inside the
* directory (an explicit `path` of `.git` or `sub/.git`), where the prune glob
* alone never matches.
*/
const GLOB_VCS_EXCLUDES = [
	".git",
	".svn",
	".hg",
	".bzr",
	".jj",
	".sl"
];
/**
* Validate value constraints the schema DSL can't express: a non-blank
* `pattern`, and a non-blank `path` when given. Throws `ToolArgsError`
* (`INVALID_ARGS`) otherwise.
*
* @param args - the schema-validated `glob` arguments.
* @returns the accepted input, unchanged.
*/
function parseGlobArgs(args) {
	if (args.pattern.trim().length === 0) throw new ToolArgsError(["pattern must be a non-empty string"]);
	if (args.path !== void 0 && args.path.trim().length === 0) throw new ToolArgsError(["path must be a non-empty string when given"]);
	return {
		pattern: args.pattern,
		...args.path !== void 0 ? { path: args.path } : {}
	};
}
/**
* Build the fixed `rg --files` argv for one `glob` call. Every
* model-controlled value ({@link GlobInput.pattern}, {@link GlobInput.path})
* is a plain argv element — no shell layer exists, so no quoting applies; the
* search root rides behind `--` so a leading-dash path can never be parsed as
* a flag. `--sort=modified` orders by modification time, `--no-ignore
* --hidden` searches ignored and hidden files, and
* {@link GLOB_VCS_EXCLUDES} keeps VCS metadata out. Simple directory prefixes
* prune unrelated subtrees through directory-name globs without changing the
* search root, path separators, or symlink handling. The last matching glob
* wins. A fixed 8 KiB budget bounds added argv bytes; larger additions retain
* the original traversal, since even linear growth can exceed command-line limits.
*
* @param input - the validated arguments.
* @returns the complete ripgrep argument vector (excluding the binary itself).
*/
function buildGlobCommand(input) {
	const directories = input.pattern.split("/").slice(0, -1);
	const pruning = [];
	if (input.path === void 0 && directories.length > 0 && directories.every((part) => /^[\w .-]+$/.test(part) && part !== "." && part !== ".." && !GLOB_VCS_EXCLUDES.includes(part))) {
		const directoryGlob = `--glob={${[...new Set(directories)].join(",")}}/`;
		if (directoryGlob.length + 10 + 2 <= 8 * 1024) pruning.push("--glob=!**", directoryGlob);
	}
	const parts = [
		"--files",
		...pruning,
		`--glob=${input.pattern}`,
		"--sort=modified",
		"--no-ignore",
		"--hidden",
		...GLOB_VCS_EXCLUDES.flatMap((name) => [`--glob=!**/${name}`, `--glob=!**/${name}/**`])
	];
	if (input.path !== void 0) parts.push("--", input.path);
	return parts;
}
/** Remove the displayed search-root prefix before choosing a top-level group. */
function relativeToSearchRoot(path, root) {
	if (root === ".") return path.startsWith(`.${sep}`) ? path.slice(2) : path;
	let rootEnd = root.length;
	while (rootEnd > 0 && root[rootEnd - 1] === sep) rootEnd -= 1;
	const trimmedRoot = root.slice(0, rootEnd);
	if (trimmedRoot.length === 0) return stripLeadingSeparators(path);
	if (path === trimmedRoot) return "";
	if (path.startsWith(`${trimmedRoot}${sep}`)) return path.slice(trimmedRoot.length + 1);
	return path;
}
/** Strip only separators recognized by the execution platform. */
function stripLeadingSeparators(path) {
	let start = 0;
	while (path[start] === sep) start += 1;
	return path.slice(start);
}
/**
* The leading path segment of one display path — the top-level entry, relative
* to the search root, that the path sits under. A path with no separator is its
* own top-level entry. Leading separators are stripped first so an absolute path
* (one outside the workdir, which {@link toWorkdirRelative} leaves untouched)
* groups by its first real name instead of collapsing every such path into one
* empty group.
*/
function topLevelSegment(path) {
	const trimmed = stripLeadingSeparators(path);
	const cut = trimmed.indexOf(sep);
	return cut === -1 ? trimmed : trimmed.slice(0, cut);
}
/**
* Choose the inline page of an over-cap result by round-robin across the
* complete result's top-level entries, instead of taking its head.
*
* Every top-level entry receives a slot before any receives a second; exhausted
* groups drop out. Group order and order within each group follow `paths`, so a
* flat result reproduces the modification-time head.
*
* @param paths - the complete result, in ripgrep's modification-time order.
* @param maxItems - how many paths the page may hold; the caller has already established it is smaller than `paths`.
* @param root - the search root in the same display-path space as `paths`.
* @returns the page grouped by top-level entry, with the shown/total top-level spread.
*/
function sampleAcrossTopLevel(paths, maxItems, root = ".") {
	const groups = /* @__PURE__ */ new Map();
	let active = [];
	for (const path of paths) {
		const key = topLevelSegment(relativeToSearchRoot(path, root));
		const group = groups.get(key);
		if (group === void 0) {
			const items = [path];
			groups.set(key, items);
			active.push({
				key,
				items,
				index: 0,
				current: path
			});
		} else group.push(path);
	}
	const taken = /* @__PURE__ */ new Map();
	let count = 0;
	while (active.length > 0 && count < maxItems) {
		const nextActive = [];
		for (const { key, items, index, current } of active) {
			if (count >= maxItems) break;
			count += 1;
			const bucket = taken.get(key);
			if (bucket === void 0) taken.set(key, [current]);
			else bucket.push(current);
			const nextIndex = index + 1;
			const nextPath = items[nextIndex];
			if (nextPath !== void 0) nextActive.push({
				key,
				items,
				index: nextIndex,
				current: nextPath
			});
		}
		active = nextActive;
	}
	return {
		items: [...taken.values()].flat(),
		shown: taken.size,
		total: groups.size
	};
}
/**
* Format a capped sampled page and its complete-result recovery path. A flat
* result keeps the plain footer because its sample is the modification-time head.
*
* @param sample - the inline page and its top-level spread.
* @param seen - how many paths the complete result holds; always more than the page.
* @param spillRef - the saved complete-result reference, or `undefined` when unsaved.
* @returns the model-facing text.
*/
function formatGlobOutput(sample, seen, spillRef) {
	const basis = sample.total === seen ? "." : `, sampled across ${sample.shown} of the ${sample.total} top-level entries this pattern matched instead of taken in modification-time order.` + (sample.shown < sample.total ? " Narrow path to inspect a specific subtree." : "");
	return formatGlobPage(sample.items, seen, spillRef, basis);
}
/** Format one bounded page and the recovery path for its complete sorted result. */
function formatGlobPage(items, seen, spillRef, basis) {
	const body = items.join("\n");
	const recovery = spillRef !== void 0 ? `Full sorted result stored at: ${spillRef.locator}. ${spillRef.retrievalHint}` : "The complete result could not be saved; narrow pattern or path to see more.";
	return `${body}\n\n(Showing ${items.length} of ${seen} paths${basis} ${recovery})`;
}
/** Bound and format one canonical path list for the Native surface relative to its search root. */
function renderGlobPaths(paths, caps, root, spillRef) {
	if (paths.length === 0) return "No files found";
	if (paths.length <= caps.maxResults) return paths.join("\n");
	if (!caps.sampleOverCapGlobResults) return formatGlobPage(paths.slice(0, caps.maxResults), paths.length, spillRef, ".");
	return formatGlobOutput(sampleAcrossTopLevel(paths, caps.maxResults, root), paths.length, spillRef);
}
/**
* The inline page of paths a completed `glob` card shows, computed the SAME way
* {@link renderGlobPaths} computes its model-facing page so the card and the text
* agree on which paths survived the cap. A result within the cap is shown whole;
* an over-cap result is either the modification-time head or the top-level sample,
* matching the deployment's `sampleOverCapGlobResults`.
*
* @param paths - the complete discovered path list, in modification-time order.
* @param caps - the resolved glob caps (the inline cap and the sampling switch).
* @param root - the search root in the same display-path space as `paths`.
* @returns the inline page and whether the complete result was capped.
*/
function globCardPage(paths, caps, root) {
	if (paths.length <= caps.maxResults) return {
		items: paths,
		truncated: false
	};
	if (!caps.sampleOverCapGlobResults) return {
		items: paths.slice(0, caps.maxResults),
		truncated: true
	};
	return {
		items: sampleAcrossTopLevel(paths, caps.maxResults, root).items,
		truncated: true
	};
}
/**
* Pending-call presentation: a search card titled by the pattern (and root).
*
* @param args - the raw tool arguments; `pattern` and `path` feed the title.
* @returns the generic card view (`kind: 'search'`) shown while the call runs.
*/
function presentGlobCall(args) {
	const where = args.path !== void 0 ? ` in ${args.path}` : "";
	return {
		card: "generic",
		title: `Glob ${args.pattern}${where}`,
		kind: "search",
		rawInput: args.pattern
	};
}
/**
* Completed-call presentation: the search card projected from the result's
* `presentationMeta` (the discovered path list, with the truncation signal). A UI
* without a search card falls back to the raw `tool/result` content, so the view
* carries no result text of its own. Malformed or absent metadata (an obsolete or
* hand-edited replayed log) falls back to the generic card.
*
* @param _args - the raw tool arguments; unused, the view derives from the result.
* @param result - the final model-facing tool result carrying the projected metadata.
* @returns the search card view, or `undefined` for the generic fallback.
*/
function presentGlobResult(_args, result) {
	if (result.isError) return void 0;
	const view = searchViewFromMeta(result.meta);
	if (view === void 0 || view.shape !== "paths") return void 0;
	return view;
}
/**
* Register the `glob` tool and its system-prompt guidance with the same lifetime.
*
* @param ctx - the plugin context; registrations are effects scoped to it, and
*   execution uses its `subprocess` service.
* @param caps - the deployment's resolved glob caps (plugin config after defaulting).
*/
function applyGlobTool(ctx, caps) {
	const searchExecHost = createExecHostSearch(ctx);
	const overCapDescription = caps.sampleOverCapGlobResults ? "is sampled across top-level entries" : "keeps the first paths";
	const tool = defineTool({
		name: "glob",
		guidance: {
			order: "TOOL_GLOB",
			text: "Use the glob tool — not shell find — to discover files by path pattern.",
			retirement: "The glob tool is no longer available. Its guidance no longer applies."
		},
		description: `Find files, not directories, whose paths match a glob pattern, including hidden and ignored files. Returns up to ${caps.maxResults} paths in modification-time order; a larger result ${overCapDescription} and reports where the complete list was saved.`,
		parameters: {
			pattern: {
				type: "string",
				required: true,
				description: "Glob pattern to match file paths against (e.g. \"**/*.ts\", \"src/**/*.test.js\"). A pattern with no \"/\" matches the basename at any depth, so \"*\" and \"*.ts\" both search the whole tree; include a separator to anchor the depth."
			},
			path: {
				type: "string",
				description: "Directory to search in. Defaults to the session workspace; a relative path resolves against it."
			}
		},
		timeoutMs: caps.timeoutMs,
		host: "bound",
		isConcurrencySafe: () => true,
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					root: {
						type: "string",
						required: true
					},
					paths: {
						type: "array",
						required: true,
						items: { type: "string" }
					},
					incomplete: {
						type: "string",
						description: "Ripgrep's diagnostics for what it could not search, present only when part of the search failed; the paths are everything ripgrep found in the paths it could search. Empty when ripgrep printed no diagnostics."
					}
				}
			},
			render: (_args, value) => [{
				type: "text",
				text: withPartialDiagnostics(renderGlobPaths(value.paths, caps, value.root), value.incomplete)
			}],
			presentationMeta: (_args, value) => {
				const page = globCardPage(value.paths, caps, value.root);
				return globSearchMeta({
					items: page.items,
					truncated: page.truncated,
					seen: value.paths.length
				}, caps.maxMetaBytes);
			}
		},
		async execute(args, exec) {
			const input = parseGlobArgs(args);
			const argv = buildGlobCommand(input);
			const run = exec.host === void 0 ? await runRipgrep(ctx, exec, "glob", argv, caps.rawOutputMaxBytes, caps.graceMs, caps.stderrMaxBytes) : await searchExecHost(exec, exec.host, "glob", argv, caps.rawOutputMaxBytes);
			const root = input.path === void 0 ? "." : toWorkdirRelative(input.path, run.workdir);
			const all = [];
			for (const line of run.stdout.split("\n")) {
				if (line.length === 0) continue;
				const displayPath = toWorkdirRelative(line, run.workdir);
				all.push(displayPath);
			}
			const outcome = classifySearchRun("glob", run, all.length);
			if (outcome.error !== void 0) throw outcome.error;
			return {
				root,
				paths: all,
				...outcome.incomplete !== void 0 ? { incomplete: outcome.incomplete } : {}
			};
		},
		presentCall: presentGlobCall,
		presentResult: presentGlobResult
	});
	ctx.tools.register(tool);
	ctx.on("tools/post-execute", async (exec, result, next) => {
		const decision = await next();
		const value = acceptedDirectCallValue(tool, exec, result, decision);
		if (value === void 0) return decision;
		const paths = value.paths;
		if (paths.length <= caps.maxResults) return decision;
		const spillRef = await trySaveFormattedResult(ctx, exec, "glob-results.txt", paths.join("\n"));
		return {
			kind: "accept",
			content: [{
				type: "text",
				text: withPartialDiagnostics(renderGlobPaths(paths, caps, value.root, spillRef), value.incomplete)
			}],
			...decision.additionalContexts !== void 0 ? { additionalContexts: decision.additionalContexts } : {}
		};
	});
}
//#endregion
//#region lib/types/grep.js
/**
* The model-facing `grep` tool: search file contents with a ripgrep regular
* expression. Execution spawns the packaged ripgrep binary
* (`@vscode/ripgrep`) directly through the subprocess seam with a plain argv
* vector using a fixed line-oriented `rg --json` command so file path, line
* number, and line text parse without colon-splitting ambiguity — this module
* owns the model-facing schema, argument validation, argv construction,
* `--json` record parsing, per-line preview retention, match retention,
* grouping, and formatting; process concerns stay behind `ctx.subprocess`.
*
* @module @deepseek-ai/dsh-tool-fs-search/grep
*/
/**
* Default cap on flat matches retained inline by one `grep` call (the
* `grepMaxMatches` config), matching Claude Code's default `GrepTool`
* `head_limit`.
*/
const GREP_MAX_MATCHES = 250;
/**
* Default cap in bytes on one matched-line preview (the `grepMaxLineBytes`
* config); the cut preserves UTF-8 boundaries.
*/
const GREP_MAX_LINE_BYTES = 2e3;
/**
* Reject an `include` that is not ONE positive glob filter: blank strings,
* negated patterns (`!…`), and comma-separated lists. A comma inside a brace
* group is fine — `*.{ts,tsx}` is one glob with alternation, not a list.
*/
function validateInclude(include) {
	if (include.trim().length === 0) throw new ToolArgsError(["include must be a non-empty glob when given"]);
	if (include.startsWith("!")) throw new ToolArgsError(["include must be a positive glob filter; negated patterns (\"!…\") are not supported"]);
	let braceDepth = 0;
	for (const char of include) if (char === "{") braceDepth++;
	else if (char === "}") braceDepth = Math.max(0, braceDepth - 1);
	else if (char === "," && braceDepth === 0) throw new ToolArgsError(["include must be one glob, not a comma-separated list (use {a,b} alternation instead)"]);
}
/**
* Validate value constraints the schema DSL can't express: a non-EMPTY
* `pattern` (whitespace is a legitimate regex), a non-blank `path` when given,
* and a single positive `include` glob ({@link GrepInput}). An exact empty
* `include` is treated as omitted; whitespace-only values remain invalid.
* Throws `ToolArgsError` (`INVALID_ARGS`) otherwise.
*
* @param args - the schema-validated `grep` arguments.
* @returns the accepted input with an empty `include` omitted.
*/
function parseGrepArgs(args) {
	if (args.pattern.length === 0) throw new ToolArgsError(["pattern must be a non-empty string"]);
	if (args.path !== void 0 && args.path.trim().length === 0) throw new ToolArgsError(["path must be a non-empty string when given"]);
	const include = args.include === "" ? void 0 : args.include;
	if (include !== void 0) validateInclude(include);
	return {
		pattern: args.pattern,
		...args.path !== void 0 ? { path: args.path } : {},
		...include !== void 0 ? { include } : {}
	};
}
/**
* Build the fixed line-oriented `rg --json` argv for one `grep` call. Every
* model-controlled value ({@link GrepInput.pattern}, {@link GrepInput.path},
* {@link GrepInput.include}) is a plain argv element — no shell layer exists,
* so no quoting applies; the pattern and include ride in `--flag=value` form
* and the target behind `--`, so a leading-dash value can never be parsed as
* a flag.
*
* @param input - the validated arguments.
* @returns the complete ripgrep argument vector (excluding the binary itself).
*/
function buildGrepCommand(input) {
	const parts = ["--json", `--regexp=${input.pattern}`];
	if (input.include !== void 0) parts.push(`--glob=${input.include}`);
	if (input.path !== void 0) parts.push("--", input.path);
	return parts;
}
/**
* The uniform malformed-output failure: raw `rg --json` is an internal
* transport, so missing or invalid response fields cause a search failure, not a partial result.
*/
function malformedRecord(detail, cause) {
	return new SearchError(`grep received malformed ripgrep --json output (${detail})`, "SEARCH_FAILED", cause !== void 0 ? { cause } : void 0);
}
/**
* Parse one `rg --json` NDJSON line into a match, `undefined` for the
* non-match record types (`begin`/`end`/`context`/`summary`). A line that is
* not JSON, or a `match` record missing its path / line number / line content,
* throws {@link SearchError} `SEARCH_FAILED`. A match whose line is not valid
* UTF-8 (ripgrep sends base64 `bytes` instead of `text`) yields a placeholder
* preview rather than failing the whole search.
*/
function parseRecord(line) {
	let parsed;
	try {
		parsed = JSON.parse(line);
	} catch (error) {
		throw malformedRecord("a line is not JSON", error);
	}
	if (typeof parsed !== "object" || parsed === null) throw malformedRecord("a record is not an object");
	const record = parsed;
	if (record.type !== "match") return void 0;
	if (typeof record.data !== "object" || record.data === null) throw malformedRecord("a match record has no data");
	const data = record.data;
	const pathText = typeof data.path === "object" && data.path !== null ? data.path.text : void 0;
	if (typeof pathText !== "string") throw malformedRecord("a match record has no path text");
	if (typeof data.line_number !== "number") throw malformedRecord("a match record has no line number");
	if (typeof data.lines !== "object" || data.lines === null) throw malformedRecord("a match record has no line content");
	const lines = data.lines;
	if (typeof lines.text === "string") return {
		path: pathText,
		lineNumber: data.line_number,
		line: lines.text.replace(/\r?\n$/, "")
	};
	if (typeof lines.bytes === "string") return {
		path: pathText,
		lineNumber: data.line_number,
		line: "(line is not valid UTF-8)"
	};
	throw malformedRecord("a match record has neither line text nor bytes");
}
/**
* Parse complete `rg --json` stdout into flat matches, in output order (ripgrep
* emits one file's matches contiguously). Only `match` records are consumed.
*
* @param stdout - the complete raw `rg --json` stdout.
* @returns the flat matches; empty for output with no match records.
*/
function parseGrepMatches(stdout) {
	const matches = [];
	for (const line of stdout.split("\n")) {
		if (line.length === 0) continue;
		const match = parseRecord(line);
		if (match !== void 0) matches.push(match);
	}
	return matches;
}
/** `match` / `matches` for a count. */
function matchNoun(count) {
	return count === 1 ? "match" : "matches";
}
/**
* Group flat matches by file (first-seen order) into the model-facing body:
* each file's display path, then one `Line N: <text>` row per match.
*
* @param matches - the flat matches to render.
* @returns the grouped body text.
*/
function formatGrepMatches(matches) {
	const byFile = /* @__PURE__ */ new Map();
	for (const match of matches) {
		const group = byFile.get(match.path);
		if (group !== void 0) group.push(match);
		else byFile.set(match.path, [match]);
	}
	const sections = [];
	for (const [path, group] of byFile) sections.push(`${path}\n${group.map((m) => `Line ${m.lineNumber}: ${m.line}`).join("\n")}`);
	return sections.join("\n\n");
}
/**
* Format the model-facing `grep` result: a found-count header, the retained
* matches grouped by file, then — when the result was capped — a footer
* carrying either the formatted-spill recovery locator or the could-not-save
* explanation. The omitted count is a budget fact: the search itself completed.
*
* @param retained - the retention outcome over every parsed match.
* @param spillRef - the saved complete-result reference, or `undefined` when unsaved.
* @returns the model-facing text.
*/
function formatGrepOutput(retained, spillRef) {
	const header = retained.truncated ? `Found ${retained.kept} of ${retained.seen} matches` : `Found ${retained.seen} ${matchNoun(retained.seen)}`;
	const body = formatGrepMatches(retained.items);
	if (!retained.truncated) return `${header}\n\n${body}`;
	return `${header}\n\n${body}\n\n(${spillRef !== void 0 ? `Full grep result stored at: ${spillRef.locator}. ${spillRef.retrievalHint}` : "The complete result could not be saved; narrow pattern, path, or include to see more."})`;
}
/** Format one already-retained match list for the Native surface. */
function formatRetainedGrep(retained, spillRef) {
	if (retained.seen === 0) return "No matches found";
	return formatGrepOutput(retained, spillRef);
}
/**
* Pending-call presentation: a search card titled by the pattern (and target /
* include filter). An exact empty include contributes no filter suffix.
*
* @param args - the raw tool arguments; `pattern`, `path`, and `include` feed the title.
* @returns the generic card view (`kind: 'search'`) shown while the call runs.
*/
function presentGrepCall(args) {
	const where = args.path !== void 0 ? ` in ${args.path}` : "";
	const filter = args.include !== void 0 && args.include !== "" ? ` (${args.include})` : "";
	return {
		card: "generic",
		title: `Grep ${args.pattern}${where}${filter}`,
		kind: "search",
		rawInput: args.pattern
	};
}
/**
* Completed-call presentation: the search card projected from the result's
* `presentationMeta` (matches grouped by file, with the truncation signal). A UI
* without a search card falls back to the raw `tool/result` content, so the view
* carries no result text of its own. Malformed or absent metadata (an obsolete or
* hand-edited replayed log) falls back to the generic card.
*
* @param _args - the raw tool arguments; unused, the view derives from the result.
* @param result - the final model-facing tool result carrying the projected metadata.
* @returns the search card view, or `undefined` for the generic fallback.
*/
function presentGrepResult(_args, result) {
	if (result.isError) return void 0;
	const view = searchViewFromMeta(result.meta);
	if (view === void 0 || view.shape !== "matches") return void 0;
	return view;
}
/**
* Register the `grep` tool and its system-prompt guidance with the same lifetime.
*
* @param ctx - the plugin context; registrations are effects scoped to it, and
*   execution uses its `subprocess` service.
* @param caps - the deployment's resolved grep caps (plugin config after defaulting).
*/
function applyGrepTool(ctx, caps) {
	const searchExecHost = createExecHostSearch(ctx);
	const tool = defineTool({
		name: "grep",
		guidance: {
			order: "TOOL_GREP",
			text: "Use the grep tool — not shell grep or rg — to search file contents. Use read on a matched file when you need surrounding context.",
			retirement: "The grep tool is no longer available. Its guidance no longer applies."
		},
		description: `Search file contents with a ripgrep regular expression. Returns matching lines with line numbers, grouped by file. Returns up to ${caps.maxMatches} matches; a larger result reports where the complete match list was saved.`,
		parameters: {
			pattern: {
				type: "string",
				required: true,
				description: "Regular expression to search for (ripgrep syntax)."
			},
			path: {
				type: "string",
				description: "File or directory to search. Defaults to the session workspace; a relative path resolves against it."
			},
			include: {
				type: "string",
				description: "One glob filter for which files to search (e.g. \"*.ts\", \"*.{js,jsx}\"). Not a list; negation is not supported."
			}
		},
		timeoutMs: caps.timeoutMs,
		host: "bound",
		isConcurrencySafe: () => true,
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					matches: {
						type: "array",
						required: true,
						items: {
							type: "object",
							additionalProperties: false,
							properties: {
								path: {
									type: "string",
									required: true
								},
								lineNumber: {
									type: "integer",
									required: true
								},
								line: {
									type: "string",
									required: true
								}
							}
						}
					},
					incomplete: {
						type: "string",
						description: "Ripgrep's diagnostics for what it could not search, present only when part of the search failed; the matches are everything ripgrep found in the paths it could search. Empty when ripgrep printed no diagnostics."
					}
				}
			},
			render: (_args, value) => [{
				type: "text",
				text: withPartialDiagnostics(formatRetainedGrep(retainGrepMatches(value.matches, caps.maxMatches, caps.maxLineBytes)), value.incomplete)
			}],
			presentationMeta: (_args, value) => grepSearchMeta(retainGrepMatches(value.matches, caps.maxMatches, caps.maxLineBytes), caps.maxMetaBytes)
		},
		async execute(args, exec) {
			const argv = buildGrepCommand(parseGrepArgs(args));
			const run = exec.host === void 0 ? await runRipgrep(ctx, exec, "grep", argv, caps.rawOutputMaxBytes, caps.graceMs, caps.stderrMaxBytes) : await searchExecHost(exec, exec.host, "grep", argv, caps.rawOutputMaxBytes);
			const all = [];
			for (const raw of parseGrepMatches(run.stdout)) {
				const match = {
					path: toWorkdirRelative(raw.path, run.workdir),
					lineNumber: raw.lineNumber,
					line: raw.line
				};
				all.push(match);
			}
			const outcome = classifySearchRun("grep", run, all.length);
			if (outcome.error !== void 0) throw outcome.error;
			return {
				matches: all,
				...outcome.incomplete !== void 0 ? { incomplete: outcome.incomplete } : {}
			};
		},
		presentCall: presentGrepCall,
		presentResult: presentGrepResult
	});
	ctx.tools.register(tool);
	ctx.on("tools/post-execute", async (exec, result, next) => {
		const decision = await next();
		const value = acceptedDirectCallValue(tool, exec, result, decision);
		if (value === void 0) return decision;
		const matches = value.matches;
		if (matches.length <= caps.maxMatches) return decision;
		const previewedAll = matches.map((match) => ({
			...match,
			line: previewLine(match.line, caps.maxLineBytes)
		}));
		const spillRef = await trySaveFormattedResult(ctx, exec, "grep-results.txt", `Found ${matches.length} ${matchNoun(matches.length)}\n\n${formatGrepMatches(previewedAll)}`);
		return {
			kind: "accept",
			content: [{
				type: "text",
				text: withPartialDiagnostics(formatRetainedGrep(retainGrepMatches(matches, caps.maxMatches, caps.maxLineBytes), spillRef), value.incomplete)
			}],
			...decision.additionalContexts !== void 0 ? { additionalContexts: decision.additionalContexts } : {}
		};
	});
}
//#endregion
//#region lib/types/index.js
/**
* The model-facing filesystem discovery tool suite (`glob`, `grep`) over the
* packaged ripgrep binary (`@vscode/ripgrep`). This single plugin registers
* both tools; the binary ships inside the npm dependency, so no system `rg`
* install and no shell layer is involved.
*
* ## Spawn-backed, not a `ctx.fs` provider method
*
* Local workspace discovery is a process-backed `rg` workflow, so these tools
* execute through `ctx.subprocess.spawn()` with fixed ripgrep argv templates —
* never `ctx.shell`, never `ctx.shell.start()`, never a model-visible background
* task. The tool layer owns schemas, argument validation, argv construction
* ({@link module:@deepseek-ai/dsh-tool-fs-search/glob} /
* {@link module:@deepseek-ai/dsh-tool-fs-search/grep}), result parsing,
* retention, formatted-result spill, and timeout declaration; the subprocess
* seam owns spawn execution, process-tree termination, environment scrubbing,
* and raw output capture. The package injects `tools`, `systemPrompt`, and
* `subprocess` — deliberately NOT `fs`, and `ctx.spillStore` is read
* opportunistically with `ctx.get()` because formatted-result spill is optional.
*
* A call that targets a non-local execution host searches through the
* optional `ctx.execHosts` service instead
* ({@link module:@deepseek-ai/dsh-tool-fs-search/exec-host}).
*
* Returned paths are displayed relative to the resolved workdir and are
* follow-up-readable only in co-located deployments where the workdir and the
* filesystem `read` root are the same workspace — a documented v1 deployment
* requirement, not runtime-validated.
*
* @module @deepseek-ai/dsh-tool-fs-search
*/
/** Cordis plugin name used by loader diagnostics. */
const name = "tool-fs-search";
/** Services required by the search tool suite (`spillStore` is optional, read via `ctx.get()`). */
const inject = [
	"tools",
	"systemPrompt",
	"subprocess",
	"workingDirectory"
];
const Config = z.object({
	sampleOverCapGlobResults: z.boolean().required(),
	globMaxResults: z.number().default(100),
	grepMaxMatches: z.number().default(250),
	grepMaxLineBytes: z.number().default(GREP_MAX_LINE_BYTES),
	searchMetaMaxBytes: z.number().default(SEARCH_META_MAX_BYTES),
	rawOutputMaxBytes: z.number().default(RAW_OUTPUT_MAX_BYTES),
	graceMs: z.number().default(SEARCH_GRACE_MS),
	stderrMaxBytes: z.number().default(SEARCH_STDERR_MAX_BYTES),
	timeoutMs: z.number().default(SEARCH_TIMEOUT_MS)
});
/** Every search cap counts items/bytes/milliseconds — a positive integer, or retention and timeout arithmetic misbehaves silently. */
function assertPositiveInteger(name, value) {
	if (!Number.isInteger(value) || value < 1) throw new Error(`tool-fs-search: ${name} must be a positive integer`);
}
/**
* Register the `glob`/`grep` filesystem discovery tool suite. The packaged
* ripgrep binary is always available (an npm dependency), so registration is
* unconditional.
*
* @param ctx - plugin context; registrations are effects scoped to this plugin.
* @param config - resolved plugin configuration from schemastery.
*/
async function apply(ctx, config) {
	const resolved = config;
	assertPositiveInteger("globMaxResults", resolved.globMaxResults);
	assertPositiveInteger("grepMaxMatches", resolved.grepMaxMatches);
	assertPositiveInteger("grepMaxLineBytes", resolved.grepMaxLineBytes);
	assertPositiveInteger("searchMetaMaxBytes", resolved.searchMetaMaxBytes);
	assertPositiveInteger("rawOutputMaxBytes", resolved.rawOutputMaxBytes);
	assertPositiveInteger("graceMs", resolved.graceMs);
	if (resolved.graceMs > MAX_TIMER_DELAY_MS) throw new Error(`tool-fs-search: graceMs must be no greater than ${MAX_TIMER_DELAY_MS}`);
	assertPositiveInteger("stderrMaxBytes", resolved.stderrMaxBytes);
	assertPositiveInteger("timeoutMs", resolved.timeoutMs);
	applyGlobTool(ctx, {
		sampleOverCapGlobResults: resolved.sampleOverCapGlobResults,
		maxResults: resolved.globMaxResults,
		maxMetaBytes: resolved.searchMetaMaxBytes,
		rawOutputMaxBytes: resolved.rawOutputMaxBytes,
		graceMs: resolved.graceMs,
		stderrMaxBytes: resolved.stderrMaxBytes,
		timeoutMs: resolved.timeoutMs
	});
	applyGrepTool(ctx, {
		maxMatches: resolved.grepMaxMatches,
		maxLineBytes: resolved.grepMaxLineBytes,
		maxMetaBytes: resolved.searchMetaMaxBytes,
		rawOutputMaxBytes: resolved.rawOutputMaxBytes,
		graceMs: resolved.graceMs,
		stderrMaxBytes: resolved.stderrMaxBytes,
		timeoutMs: resolved.timeoutMs
	});
}
//#endregion
export { Config, GLOB_MAX_RESULTS, GLOB_VCS_EXCLUDES, GREP_MAX_LINE_BYTES, GREP_MAX_MATCHES, RAW_OUTPUT_MAX_BYTES, SEARCH_GRACE_MS, SEARCH_META_MAX_BYTES, SEARCH_STDERR_MAX_BYTES, SEARCH_TIMEOUT_MS, SearchError, apply, applyGlobTool, applyGrepTool, buildGlobCommand, buildGrepCommand, formatGlobOutput, formatGrepMatches, formatGrepOutput, inject, name, parseGlobArgs, parseGrepArgs, parseGrepMatches, presentGlobCall, presentGlobResult, presentGrepCall, presentGrepResult, previewLine, resolveRgPath, runRipgrep, sampleAcrossTopLevel, toWorkdirRelative, trySaveFormattedResult };
