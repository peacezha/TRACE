import z from "@deepseek-ai/schemastery";
import { HostUnavailableError, ToolArgsError, ToolContextUnavailableError, defineTool } from "@deepseek-ai/dsh-tools";
import { FsError } from "@deepseek-ai/dsh-fs";
import { readLangHintForPath as langFromPath } from "@deepseek-ai/dsh-util-code-language";
import { structuredPatch } from "diff";
import { PatchParseError, applyHunks, parsePatch } from "@deepseek-ai/dsh-fs-patch";
import { assertNever } from "@deepseek-ai/dsh-util-values";
import { HarnessError } from "@deepseek-ai/dsh-llm";
import { basename, extname } from "node:path";
import { AttachmentError } from "@deepseek-ai/dsh-attachment";
import { HarnessError as HarnessError$1 } from "@deepseek-ai/dsh-error";
import { brandString } from "@deepseek-ai/dsh-brand";
import { ESCALATION_TARGETS, approveEscalation, escalationHintMarker, remoteSandboxPolicy, sandboxDenialMarker, sandboxPermissionsDescription, validateEscalationArgs } from "@deepseek-ai/dsh-sandbox";
import { ExecHostFiles } from "@deepseek-ai/dsh-fs-exec-host";
//#region lib/types/read-render.js
/**
* Pure read presentation: turn provider-decoded text into a bounded, line-numbered window and
* model-facing envelope. Chunk scanning caps the current line, so even one newline-free giant
* line cannot grow memory without bound.
* @module @deepseek-ai/dsh-tool-fs/read-render
*/
/** Default maximum characters returned for a single line (the `readMaxLineLength` config). */
const READ_MAX_LINE_LENGTH = 2e3;
/** Default maximum bytes returned for selected file lines (the `readMaxBytes` config). */
const READ_MAX_BYTES = 50 * 1024;
function newAccumulator() {
	return {
		lines: [],
		totalLines: 0,
		outputBytes: 0,
		truncatedByBytes: false
	};
}
function truncateLine(line, maxLineLength) {
	return line.length > maxLineLength ? `${line.substring(0, maxLineLength)}... (line truncated to ${maxLineLength} chars)` : line;
}
function lineByteSize(line, currentLineCount) {
	return Buffer.byteLength(line, "utf8") + (currentLineCount > 0 ? 1 : 0);
}
function wantsNextLine(acc, request) {
	return !acc.truncatedByBytes && acc.totalLines + 1 >= request.offset && acc.lines.length < request.limit;
}
function consumeLine(acc, rawLine, request) {
	const wanted = wantsNextLine(acc, request);
	acc.totalLines += 1;
	if (!wanted) return;
	const text = truncateLine(rawLine, request.maxLineLength);
	const bytes = lineByteSize(text, acc.lines.length);
	if (acc.outputBytes + bytes > request.maxBytes) {
		acc.truncatedByBytes = true;
		return;
	}
	acc.outputBytes += bytes;
	acc.lines.push({
		number: acc.totalLines,
		text
	});
}
function stripCarriageReturn(line) {
	return line.endsWith("\r") ? line.slice(0, -1) : line;
}
function finish(acc, request, displayPath) {
	if (!acc.truncatedByBytes && request.offset > acc.totalLines && !(acc.totalLines === 0 && request.offset === 1)) throw new FsError(`offset ${request.offset} is out of range for "${displayPath}" (${acc.totalLines} lines)`, "FS_NOT_FOUND");
	return {
		lines: acc.lines,
		totalLines: acc.totalLines,
		truncatedByBytes: acc.truncatedByBytes
	};
}
/**
* Build one window from streamed or whole-file chunks, enforcing line and byte caps while still
* scanning to an exact total line count, and throwing `FS_NOT_FOUND` when the requested offset is
* past EOF.
* @param chunks - decoded text chunks in file order; chunk boundaries carry no meaning. A kept line
*   that is a whole chunk is returned as that chunk, so a chunk must not be a substring of a larger string.
* @param request - the resolved window; the caller has already applied its defaults and caps.
* @param displayPath - the caller-facing path used in the offset-out-of-range error.
* @returns the numbered window lines, the total line count seen, and the byte-cap truncation flag.
*/
async function buildWindow(chunks, request, displayPath) {
	const acc = newAccumulator();
	const lineBufferCap = request.maxLineLength + 2;
	let lineBuffer = "";
	let lineHasText = false;
	let lineHasSlice = false;
	function appendToLineBuffer(chunk, start, end) {
		const stop = Math.min(end, start + lineBufferCap - lineBuffer.length);
		if (stop <= start || !wantsNextLine(acc, request)) return;
		if (start === 0 && stop === chunk.length) lineBuffer += chunk;
		else {
			lineBuffer += chunk.slice(start, stop);
			lineHasSlice = true;
		}
	}
	function flushLine() {
		consumeLine(acc, stripCarriageReturn(lineHasSlice ? Buffer.from(lineBuffer, "utf16le").toString("utf16le") : lineBuffer), request);
		lineBuffer = "";
		lineHasSlice = false;
	}
	for await (const chunk of chunks) {
		let startPos = 0;
		let newlinePos;
		while ((newlinePos = chunk.indexOf("\n", startPos)) !== -1) {
			appendToLineBuffer(chunk, startPos, newlinePos);
			flushLine();
			lineHasText = false;
			startPos = newlinePos + 1;
		}
		appendToLineBuffer(chunk, startPos, chunk.length);
		if (startPos < chunk.length) lineHasText = true;
	}
	if (lineHasText) flushLine();
	return finish(acc, request, displayPath);
}
/**
* Format a read outcome as one OpenCode-style line-numbered text block body.
* @param displayPath - the backend-resolved path rendered in the envelope's `<path>` element.
* @param outcome - the windowed read to render.
* @returns the model-facing envelope: numbered lines plus a continuation or end-of-file footer.
*/
function formatReadOutput(displayPath, outcome) {
	const endLine = outcome.lines.at(-1)?.number ?? Math.max(0, outcome.offset - 1);
	let footer;
	if (outcome.truncatedByBytes) footer = `(Output capped. Showing lines ${outcome.offset}-${endLine}. Use offset=${endLine + 1} to continue.)`;
	else if (endLine < outcome.totalLines) footer = `(Showing lines ${outcome.offset}-${endLine} of ${outcome.totalLines}. Use offset=${endLine + 1} to continue.)`;
	else footer = `(End of file - total ${outcome.totalLines} lines)`;
	return `<path>${displayPath}</path>
<type>file</type>
<content>
${outcome.lines.length > 0 ? `${outcome.lines.map((line) => `${line.number}: ${line.text}`).join("\n")}\n\n${footer}` : footer}
</content>`;
}
/**
* Whether `value` is a valid {@link FileTextLine} (defensive narrowing from
* opaque `meta`). `number` must be a 1-based integer line number, since a card
* rendered from a zero, fractional, or non-finite line number would violate the
* 1-based numbering contract the read window promises.
*/
function isFileTextLine(value) {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const { number, text } = value;
	return typeof number === "number" && Number.isInteger(number) && number >= 1 && typeof text === "string";
}
/**
* Narrow opaque live or replayed result metadata to a structured read window.
* Malformed metadata returns `undefined` so presentation can fall back to the
* generic text card instead of throwing during replay. Beyond shape, the
* semantic contract of a read window is enforced against replayed JSON that is
* well-typed but out of range: `offset` must be a 1-based integer, `totalLines`
* must be a non-negative integer, each line number must be a 1-based integer no
* less than `offset`, the line numbers must strictly increase, and no line number
* may exceed `totalLines`. Any violation declines to the generic fallback rather
* than emitting a card that misnumbers or overcounts.
* @param meta - result metadata.
* @returns the validated read window, or `undefined` for absent, malformed, or semantically invalid data.
*/
function readMetaFromMeta(meta) {
	if (typeof meta !== "object" || meta === null || Array.isArray(meta)) return void 0;
	const { path, offset, lines, totalLines, lang } = meta;
	if (typeof path !== "string" || typeof totalLines !== "number" || typeof offset !== "number") return void 0;
	if (!Number.isInteger(offset) || offset < 1) return void 0;
	if (!Number.isInteger(totalLines) || totalLines < 0) return void 0;
	if (!Array.isArray(lines) || !lines.every(isFileTextLine)) return void 0;
	if (lang !== void 0 && typeof lang !== "string") return void 0;
	let previous = offset - 1;
	for (const { number } of lines) {
		if (number <= previous || number > totalLines) return void 0;
		previous = number;
	}
	return {
		path,
		offset,
		lines,
		totalLines,
		...lang === void 0 ? {} : { lang }
	};
}
//#endregion
//#region lib/types/read-target.js
/**
* Shared path resolution and regular-file validation for model-facing read tools.
* @module @deepseek-ai/dsh-tool-fs/src/read-target
*/
/**
* Observe absence and require that `info` describes a regular file.
* @param ctx - the plugin context that emits observation events.
* @param target - the resolved target.
* @param info - the target's stat result, or undefined when absent.
* @param exec - the current tool execution, including the owning Agent and cancellation.
* @returns the regular-file stat result.
*/
function requireRegularReadTarget(ctx, target, info, exec) {
	if (info === void 0) {
		ctx.emit("fs/observed", target, { kind: "absent" }, exec);
		throw new FsError(`cannot read "${target.displayPath}": not found`, "FS_NOT_FOUND");
	}
	if (info.type !== "file") throw new FsError(`cannot read "${target.displayPath}": not a regular file`, "FS_NOT_REGULAR_FILE");
	return info;
}
/**
* Resolve a model-supplied path, observe absence, and require a regular file.
* @param ctx - the plugin context that emits observation events.
* @param files - the files of the call's execution host.
* @param exec - the current tool execution, including the owning Agent and cancellation.
* @param requestedPath - the raw path supplied to the tool.
* @returns the resolved target and its single stat result.
*/
async function resolveRegularReadTarget(ctx, files, exec, requestedPath) {
	const target = await files.fs.resolve(requestedPath, files.resolveOptions);
	return {
		target,
		info: requireRegularReadTarget(ctx, target, await files.fs.stat(target, exec.signal), exec)
	};
}
//#endregion
//#region lib/types/read.js
/**
* Model-facing UTF-8 read. It performs one provider stat for type, routing, and observed version,
* streams large or size-unknown files, renders a bounded window, then emits the observation.
* @module @deepseek-ai/dsh-tool-fs/src/read
*/
/** Default and maximum number of lines returned by one `read` call (the `readLimit` config). */
const READ_LIMIT = 2e3;
/**
* Default streaming threshold (the `readStreamMinSize` config): files at or
* above this size stream; smaller files read whole into memory.
*/
const STREAM_MIN_SIZE = 10 * 1024 * 1024;
function parsePositiveInteger(value, name) {
	if (!Number.isFinite(value) || !Number.isInteger(value) || value < 1) throw new ToolArgsError([`${name} must be a positive integer`]);
	return value;
}
/**
* Validate value constraints the schema DSL can't express. `maxLimit` is the deployment's line cap.
* @param args - the schema-validated raw tool arguments; `offset`/`limit` must be positive integers when given.
* @param maxLimit - the configured line cap: both the default `limit` and the largest one accepted.
* @returns the validated input with `offset` defaulted to 1 and `limit` to `maxLimit`.
*/
function parseReadArgs(args, maxLimit) {
	if (args.file_path.trim().length === 0) throw new ToolArgsError(["file_path must be a non-empty string"]);
	const offset = args.offset === void 0 ? 1 : parsePositiveInteger(args.offset, "offset");
	const limit = args.limit === void 0 ? maxLimit : parsePositiveInteger(args.limit, "limit");
	if (limit > maxLimit) throw new ToolArgsError([`limit must be less than or equal to ${maxLimit}`]);
	return {
		filePath: args.file_path,
		offset,
		limit
	};
}
async function loadReadChunks(ctx, files, exec, filePath, streamMinSize) {
	if (files.fs.readRegular !== void 0) {
		const result = await files.fs.readRegular(filePath, {
			...files.resolveOptions,
			streamMinSize
		});
		const info = requireRegularReadTarget(ctx, result.target, result.status === "absent" ? void 0 : result.info, exec);
		const chunks = result.status === "file" ? [result.content] : await files.fs.streamText(result.target, exec.signal);
		return {
			target: result.target,
			info,
			chunks
		};
	}
	const { target, info } = await resolveRegularReadTarget(ctx, files, exec, filePath);
	return {
		target,
		info,
		chunks: info.size === void 0 || info.size >= streamMinSize ? await files.fs.streamText(target, exec.signal) : [await files.fs.readText(target, exec.signal)]
	};
}
/**
* Register the `read` tool and its system-prompt guidance with the same lifetime.
* @param ctx - the plugin context; registrations are effects scoped to it, and execution uses the files of each call's execution host.
* @param caps - the deployment's resolved read caps (plugin config after defaulting).
* @param selection - the plugin's selection of each call's files.
*/
function applyReadTool(ctx, caps, selection) {
	ctx.tools.register(defineTool({
		name: "read",
		guidance: {
			order: "TOOL_READ",
			text: "Use the read tool — not shell commands like cat, sed, head, or tail — to inspect text files. Use offset and limit to read a line range or continue a large file.",
			retirement: "The read tool is no longer available. Its guidance no longer applies."
		},
		description: "Read a UTF-8 text file and return line-numbered content.",
		parameters: {
			file_path: {
				type: "string",
				required: true,
				description: "Path to read, resolved by the filesystem backend."
			},
			offset: {
				type: "number",
				description: "1-based first line to return. Defaults to 1."
			},
			limit: {
				type: "number",
				description: `Maximum number of lines to return. Defaults to ${caps.limit}.`
			}
		},
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					path: {
						type: "string",
						required: true,
						description: "Canonical absolute path in the filesystem execution world."
					},
					offset: {
						type: "integer",
						required: true
					},
					lines: {
						type: "array",
						required: true,
						items: {
							type: "object",
							additionalProperties: false,
							properties: {
								number: {
									type: "integer",
									required: true
								},
								text: {
									type: "string",
									required: true
								}
							}
						}
					},
					totalLines: {
						type: "integer",
						required: true
					}
				}
			},
			render: (args, value) => {
				const input = parseReadArgs(args, caps.limit);
				const endLine = value.lines.at(-1)?.number ?? Math.max(0, value.offset - 1);
				const truncatedByBytes = value.lines.length < input.limit && endLine < value.totalLines;
				return [{
					type: "text",
					text: formatReadOutput(value.path, {
						offset: value.offset,
						lines: value.lines,
						totalLines: value.totalLines,
						...truncatedByBytes ? { truncatedByBytes: true } : {}
					})
				}];
			},
			presentationMeta: (_args, value) => {
				const lang = langFromPath(value.path);
				return {
					path: value.path,
					offset: value.offset,
					lines: value.lines.map(({ number, text }) => ({
						number,
						text
					})),
					totalLines: value.totalLines,
					...lang === void 0 ? {} : { lang }
				};
			}
		},
		isConcurrencySafe: () => true,
		host: "bound",
		async execute(args, exec) {
			const input = parseReadArgs(args, caps.limit);
			const files = await selection.files(exec);
			const { target, info, chunks } = await loadReadChunks(ctx, files, exec, input.filePath, caps.streamMinSize);
			const window = await buildWindow(chunks, {
				offset: input.offset,
				limit: input.limit,
				maxLineLength: caps.maxLineLength,
				maxBytes: caps.maxBytes
			}, target.displayPath);
			const outcome = {
				path: files.fs.processPath(target),
				offset: input.offset,
				lines: window.lines,
				totalLines: window.totalLines
			};
			ctx.emit("fs/observed", target, {
				kind: "present",
				version: info.version
			}, exec);
			return outcome;
		},
		presentResult(_args, result) {
			if (result.isError) return void 0;
			const meta = readMetaFromMeta(result.meta);
			if (meta === void 0) return void 0;
			const only = result.content.length === 1 ? result.content[0] : void 0;
			const text = only?.type === "text" ? only.text : void 0;
			if (text === void 0) return void 0;
			const body = /^<path>[^\n]*<\/path>\n<type>file<\/type>\n<content>\n([\s\S]*)\n<\/content>$/u.exec(text)?.[1];
			if (body === void 0) return void 0;
			return {
				card: "read",
				path: meta.path,
				offset: meta.offset,
				lines: meta.lines,
				totalLines: meta.totalLines,
				...meta.lang === void 0 ? {} : { lang: meta.lang },
				content: [{
					type: "text",
					text: body
				}]
			};
		},
		presentCall(args) {
			const { offset, limit } = args;
			const window = limit !== void 0 && limit > 0 ? ` (${offset ?? 1} - ${(offset ?? 1) + limit - 1})` : offset !== void 0 ? ` (from line ${offset})` : "";
			return {
				card: "generic",
				title: `Read ${args.file_path}${window}`,
				kind: "read",
				locations: [{
					path: args.file_path,
					line: offset ?? 1
				}]
			};
		}
	}));
}
/**
* Compute one {@link FileDiff} per hunk between `before` and `after`, each carrying the
* applied change plus {@link DIFF_CONTEXT} context lines. Pure insertions use `oldText: null`,
* patch-only no-newline markers are omitted, and scattered replacements remain separate hunks.
*
* @param path - the path stamped on every produced diff (the model-facing `file_path`; the
*   bridge relativizes it).
* @param before - the file text before the change (the backend's LF-normalized diff basis).
* @param after - the file text after the change, on the same basis.
* @returns one diff per applied hunk, in file order; empty when the texts are identical.
*/
function computeHunkDiffs(path, before, after) {
	const patch = structuredPatch("", "", before, after, void 0, void 0, { context: 3 });
	const diffs = [];
	for (const hunk of patch.hunks) {
		const oldLines = [];
		const newLines = [];
		for (const line of hunk.lines) {
			if (line.startsWith("\\")) continue;
			const text = line.slice(1);
			if (line.startsWith("-")) oldLines.push(text);
			else if (line.startsWith("+")) newLines.push(text);
			else {
				oldLines.push(text);
				newLines.push(text);
			}
		}
		diffs.push({
			path,
			oldText: oldLines.length > 0 ? oldLines.join("\n") : null,
			newText: newLines.join("\n")
		});
	}
	return diffs;
}
/** Whether `value` is a valid {@link FileDiff} (defensive narrowing from opaque `meta`). */
function isFileDiff(value) {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const { path, oldText, newText } = value;
	return typeof path === "string" && (oldText === null || typeof oldText === "string") && typeof newText === "string";
}
/**
* Narrow opaque live or replayed result metadata to non-empty file diffs. Malformed metadata
* returns `undefined` so presentation can fall back instead of throwing during replay.
* @param meta - result metadata.
* @returns validated hunks, or `undefined` for absent or malformed data.
*/
function diffsFromMeta(meta) {
	if (typeof meta !== "object" || meta === null || Array.isArray(meta)) return void 0;
	const diffs = meta.diffs;
	if (!Array.isArray(diffs) || diffs.length === 0 || !diffs.every(isFileDiff)) return void 0;
	return diffs;
}
/**
* Narrow the patch tool's optional stopped flag from persisted metadata.
* @param meta - opaque live or replayed result metadata.
* @returns true only for an explicit stopped flag.
*/
function stoppedFromMeta(meta) {
	return typeof meta === "object" && meta !== null && !Array.isArray(meta) && meta.stopped === true;
}
/**
* Read the operation's file path even when the applied diff is empty.
* @param meta - opaque persisted result metadata.
* @returns the recorded path, or undefined for old or malformed metadata.
*/
function pathFromMeta(meta) {
	if (typeof meta !== "object" || meta === null || Array.isArray(meta)) return void 0;
	const path = meta.path;
	return typeof path === "string" && path.length > 0 ? path : void 0;
}
//#endregion
//#region lib/types/error.js
/**
* Model-facing diagnostics for guarded-mutation failures. Providers and
* policies retain operation-specific causes, while this package owns the
* stable message shown to the model.
* @module @deepseek-ai/dsh-tool-fs/src/error
*/
function remediateFsError(error, displayPath) {
	if (!(error instanceof FsError)) return error;
	if (error.code === "FS_NOT_OBSERVED") return new FsError(`cannot modify "${displayPath}": file has not been read — read the file, then retry`, error.code, { cause: error });
	if (error.code === "FS_STALE_VERSION") return new FsError(`${error.message} — re-read the file, then retry`, error.code, { cause: error });
	return error;
}
//#endregion
//#region lib/types/mutation-result.js
/** Shared observation and result fields for successful file mutations. */
/**
* Record the new file version and expose the mutation result with its canonical path.
* @param ctx - observation event owner.
* @param fs - the files of the call's execution host, which own the canonical path.
* @param target - resolved file that was mutated.
* @param outcome - successful provider result; its version stays in the observation event.
* @param exec - calling tool execution.
* @returns the provider's result fields without the version, plus the canonical absolute path.
*/
function mutationResult(ctx, fs, target, outcome, exec) {
	const { version, ...result } = outcome;
	ctx.emit("fs/observed", target, {
		kind: "present",
		version
	}, exec);
	return {
		path: fs.processPath(target),
		...result
	};
}
//#endregion
//#region lib/types/write.js
/**
* Model-facing full-file write. It obtains an optional intent from the single policy slot, calls
* `writeText` on the files of the call's execution host without a stat, then records the resulting
* version; no policy means an unconditional atomic create-or-overwrite.
* @module @deepseek-ai/dsh-tool-fs/src/write
*/
/**
* Validate value constraints the schema DSL can't express: only a non-blank
* `file_path` — an empty `content` is legitimate (it writes an empty file).
* @param args - the schema-validated raw tool arguments.
* @returns the camelCased input; `content` passes through untouched.
*/
function parseWriteArgs(args) {
	if (args.file_path.trim().length === 0) throw new ToolArgsError(["file_path must be a non-empty string"]);
	return {
		filePath: args.file_path,
		content: args.content
	};
}
/**
* Format a write outcome as one model-facing text block body.
* @param displayPath - the backend-resolved path rendered in the envelope's `<path>` element.
* @param outcome - the write outcome; its `operation` selects the Created/Updated wording.
* @returns the model-facing confirmation envelope (no file content is echoed back).
*/
function formatWriteOutput(displayPath, outcome) {
	return `<path>${displayPath}</path>
<type>file</type>
<content>
${outcome.operation === "create" ? "Created" : "Updated"} file
</content>`;
}
/**
* Register the `write` tool and its system-prompt guidance with the same lifetime.
* @param ctx - the plugin context; registrations are effects scoped to it, and execution uses the files of each call's execution host.
* @param sandbox - the shared sandbox-escalation API (advertisement, mode stamping, denial mapping).
* @param withEdit - whether this plugin also registers `edit`, which the guidance then recommends for targeted changes.
* @param selection - the plugin's selection of each call's files.
*/
function applyWriteTool(ctx, sandbox, withEdit, selection) {
	ctx.tools.register(defineTool({
		name: "write",
		guidance: {
			order: "TOOL_WRITE",
			text: `Read an existing file before overwriting it with write${withEdit ? " and prefer edit for targeted changes" : ""}.`,
			retirement: "The write tool is no longer available. Its guidance no longer applies."
		},
		description: "Create or fully replace a UTF-8 text file.",
		parameters: {
			file_path: {
				type: "string",
				required: true,
				description: "Path to write, resolved by the filesystem backend. Provide `file_path` before `content` in the arguments."
			},
			content: {
				type: "string",
				required: true,
				description: "Full UTF-8 text content to write."
			},
			...sandbox.escalationModes.length > 0 ? sandbox.schemaFields() : {}
		},
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					path: {
						type: "string",
						required: true,
						description: "Canonical absolute path in the filesystem execution world."
					},
					operation: {
						type: "string",
						required: true,
						enum: ["create", "update"]
					},
					before: {
						required: true,
						oneOf: [{ type: "string" }, { type: "null" }]
					},
					after: {
						type: "string",
						required: true
					}
				}
			},
			render: (_args, value) => [{
				type: "text",
				text: formatWriteOutput(value.path, value)
			}],
			presentationMeta: (_args, value) => ({
				operation: value.operation,
				path: value.path,
				diffs: value.before === null ? [] : computeHunkDiffs(value.path, value.before, value.after).map(({ path, oldText, newText }) => ({
					path,
					oldText,
					newText
				}))
			})
		},
		host: "bound",
		async execute(args, exec) {
			const input = parseWriteArgs(args);
			const policy = await sandbox.resolvePolicy("write", args, exec);
			const files = await selection.files(exec);
			const target = await files.fs.resolve(input.filePath, files.resolveOptions);
			const intent = await ctx.waterfall("fs/write-intent", target, exec, () => void 0);
			let outcome;
			try {
				outcome = await files.fs.writeText(target, input.content, intent, exec.signal, policy);
			} catch (error) {
				throw remediateFsError(sandbox.mapError(error, policy), target.displayPath);
			}
			return mutationResult(ctx, files.fs, target, outcome, exec);
		},
		presentCall(args) {
			return {
				card: "diff",
				title: `Write ${args.file_path}`,
				diffs: [{
					path: args.file_path,
					oldText: null,
					newText: args.content
				}],
				locations: [{ path: args.file_path }]
			};
		},
		presentResult(args, result) {
			if (result.isError) return void 0;
			const diffs = diffsFromMeta(result.meta) ?? [{
				path: pathFromMeta(result.meta) ?? args.file_path,
				oldText: null,
				newText: args.content
			}];
			return {
				card: "diff",
				title: `Write ${args.file_path}`,
				diffs
			};
		}
	}));
}
//#endregion
//#region lib/types/patch/plan.js
/**
* Resolve every operation without dropping repeated aliases or splitting moves.
* @param files - the files of the call's execution host, with its working directory and signal.
* @param sandbox - filesystem diagnostic mapper.
* @param request - raw patch and resolved per-call policy.
* @returns resolved operations sharing one target per canonical key, plus resolution refusals.
*/
async function planPatch(files, sandbox, request) {
	const parsed = parsePatch(request.patch);
	const targets = /* @__PURE__ */ new Map();
	const resolve = async (path) => {
		const target = await files.fs.resolve(path, files.resolveOptions);
		const prior = targets.get(target.targetKey);
		if (prior) return prior;
		targets.set(target.targetKey, target);
		return target;
	};
	const result = {
		operations: [],
		refusals: []
	};
	for (const [index, operation] of parsed.entries()) {
		const moveTo = operation.kind === "update" ? operation.moveTo : void 0;
		const record = {
			index,
			kind: moveTo === void 0 ? operation.kind : "move",
			path: operation.path,
			patchLine: operation.lineNumber,
			...moveTo === void 0 ? {} : { destination: moveTo }
		};
		let failurePath = operation.path;
		try {
			const target = await resolve(operation.path);
			record.path = target.displayPath;
			const base = {
				target,
				rawPath: operation.path,
				record
			};
			switch (operation.kind) {
				case "add":
					result.operations.push({
						...base,
						kind: "add",
						content: operation.content
					});
					break;
				case "delete":
					result.operations.push({
						...base,
						kind: "delete"
					});
					break;
				case "update":
					if (operation.moveTo === void 0) result.operations.push({
						...base,
						kind: "update",
						hunks: operation.hunks
					});
					else {
						failurePath = operation.moveTo;
						const destination = await resolve(operation.moveTo);
						record.destination = destination.displayPath;
						result.operations.push({
							...base,
							kind: "move",
							destination,
							hunks: operation.hunks
						});
					}
					break;
				/* v8 ignore next -- Closed parsed-operation union; assertNever checks exhaustiveness at compile time. */
				default: assertNever(operation);
			}
		} catch (error) {
			if (!(error instanceof FsError)) throw error;
			result.refusals.push({
				operation: record,
				failure: patchFailure(sandbox, request.policy, error, failurePath)
			});
		}
	}
	return result;
}
/**
* Obtain a source guard without recording an observation.
* @param ctx - intent dispatcher.
* @param exec - opaque observation actor.
* @param target - resolved source.
* @param kind - deletion or edit-family source policy.
* @returns the observed version, or undefined for a bare provider.
*/
function sourceIntent(ctx, exec, target, kind) {
	return kind === "delete" ? ctx.waterfall("fs/delete-intent", target, exec, () => void 0) : ctx.waterfall("fs/edit-intent", target, exec, () => void 0);
}
/**
* Obtain a write guard without recording an observation.
* @param ctx - intent dispatcher.
* @param exec - opaque observation actor.
* @param target - resolved write destination.
* @returns the observed write intent, or undefined for a bare provider.
*/
function destinationIntent(ctx, exec, target) {
	return ctx.waterfall("fs/write-intent", target, exec, () => void 0);
}
/**
* Preserve filesystem codes while applying the existing model-facing error policy.
* @param sandbox - shared denial mapper.
* @param policy - policy supplied by the request.
* @param error - expected filesystem failure.
* @param path - display path whose operation failed.
* @returns the remediated code and message; unexpected mapper defects reject.
*/
function patchFailure(sandbox, policy, error, path) {
	const mapped = remediateFsError(sandbox.mapError(error, policy), path);
	return {
		code: mapped.code,
		message: mapped.message
	};
}
/**
* List all targets the operation can mutate, with destination first for a move.
* @param operation - resolved operation.
* @returns targets whose versions the uncertainty comparison records.
*/
function mutationTargets(operation) {
	return operation.kind === "move" ? [operation.destination, operation.target] : [operation.target];
}
//#endregion
//#region lib/types/patch/execute.js
async function unchanged(fs, before) {
	try {
		for (const entry of before) if ((await fs.stat(entry.target))?.version !== entry.info?.version) return false;
		return true;
	} catch (error) {
		if (!(error instanceof FsError)) throw error;
		return false;
	}
}
/**
* Commit a fully admitted plan; the first failure stops later operations without rollback.
* @param ctx - observation dispatcher.
* @param fs - the files of the call's execution host.
* @param sandbox - existing model-facing denial mapper.
* @param exec - session actor and cancellation signal.
* @param policy - request's resolved confinement policy.
* @param operations - operations that all passed preflight.
* @returns known changes, failed or unknown effects, and skipped successors in patch order.
*/
async function commitPatch(ctx, fs, sandbox, exec, policy, operations) {
	const outcomes = operations.map((operation) => ({
		status: "skipped",
		operation: operation.record
	}));
	let cancelled = false;
	for (const [index, operation] of operations.entries()) {
		if (exec.signal.aborted) {
			cancelled = true;
			break;
		}
		let started = false;
		let before = [];
		let failurePath = operation.target.displayPath;
		const target = operation.target;
		const record = operation.record;
		let outcome;
		try {
			before = await Promise.all(mutationTargets(operation).map(async (target) => ({
				target,
				info: await fs.stat(target, exec.signal)
			})));
			switch (operation.kind) {
				case "add": {
					const intent = await destinationIntent(ctx, exec, target);
					started = true;
					const result = await fs.writeText(target, operation.content, intent, exec.signal, policy);
					ctx.emit("fs/observed", target, {
						kind: "present",
						version: result.version
					}, exec);
					outcome = {
						status: "completed",
						operation: record,
						changes: [{
							path: fs.processPath(target),
							before: result.before,
							after: result.after
						}]
					};
					break;
				}
				case "update": {
					const intent = await sourceIntent(ctx, exec, target, "edit");
					started = true;
					const result = await fs.patchText(target, operation.hunks, intent, exec.signal, policy);
					ctx.emit("fs/observed", target, {
						kind: "present",
						version: result.version
					}, exec);
					outcome = {
						status: "completed",
						operation: record,
						changes: [{
							path: fs.processPath(target),
							before: result.before,
							after: result.after
						}]
					};
					break;
				}
				case "delete": {
					const intent = await sourceIntent(ctx, exec, target, "delete");
					started = true;
					const result = await fs.deleteFile(target, intent, exec.signal, policy);
					ctx.emit("fs/observed", target, { kind: "absent" }, exec);
					outcome = {
						status: "completed",
						operation: record,
						changes: [{
							path: fs.processPath(target),
							before: result.before,
							after: null
						}]
					};
					break;
				}
				case "move": {
					const expectedSource = await sourceIntent(ctx, exec, target, "edit");
					failurePath = operation.destination.displayPath;
					const expectedDestination = await destinationIntent(ctx, exec, operation.destination);
					started = true;
					const result = await fs.moveFile(target, operation.destination, {
						hunks: operation.hunks,
						...expectedSource === void 0 ? {} : { expectedSource },
						...expectedDestination === void 0 ? {} : { expectedDestination }
					}, exec.signal, policy);
					const changes = [{
						path: fs.processPath(operation.destination),
						before: result.destination.before,
						after: result.destination.after
					}];
					ctx.emit("fs/observed", operation.destination, {
						kind: "present",
						version: result.destination.version
					}, exec);
					if (result.sourceDeleted) {
						ctx.emit("fs/observed", target, { kind: "absent" }, exec);
						outcome = {
							status: "completed",
							operation: record,
							changes: [...changes, {
								path: fs.processPath(target),
								before: result.sourceBefore,
								after: null
							}]
						};
					} else outcome = {
						status: "failed",
						operation: record,
						failure: patchFailure(sandbox, policy, new FsError(result.sourceFailure.message, result.sourceFailure.code), target.displayPath),
						changes
					};
					break;
				}
				/* v8 ignore next -- Closed parsed-operation union; assertNever checks exhaustiveness at compile time. */
				default: assertNever(operation);
			}
		} catch (error) {
			if (!(error instanceof FsError)) throw error;
			const failure = patchFailure(sandbox, policy, error, failurePath);
			outcome = started && (error.code === "FS_ABORTED" || error.code === "FS_IO_ERROR" && !await unchanged(fs, before)) ? {
				status: "unknown",
				operation: record,
				failure: {
					...failure,
					message: `${failure.message} — re-read the affected files before retrying`
				}
			} : {
				status: "failed",
				operation: record,
				failure,
				changes: []
			};
		}
		outcomes[index] = outcome;
		if (outcome.status !== "completed") {
			cancelled = exec.signal.aborted;
			break;
		}
	}
	return {
		phase: "commit",
		outcomes,
		affectedPaths: [...new Set(outcomes.flatMap((outcome) => "changes" in outcome ? outcome.changes.map((change) => change.path) : []))],
		cancelled
	};
}
//#endregion
//#region lib/types/patch/preflight.js
var Preflight = class {
	ctx;
	files;
	sandbox;
	exec;
	policy;
	failurePath = "";
	states = /* @__PURE__ */ new Map();
	constructor(ctx, files, sandbox, exec, policy) {
		this.ctx = ctx;
		this.files = files;
		this.sandbox = sandbox;
		this.exec = exec;
		this.policy = policy;
	}
	async state(target) {
		const known = this.states.get(target.targetKey);
		if (known) return known;
		const info = await this.files.fs.stat(target, this.exec.signal);
		const state = {
			exists: info !== void 0,
			info,
			touched: false
		};
		this.states.set(target.targetKey, state);
		return state;
	}
	regular(state, target) {
		if (state.info !== void 0 && state.info.type !== "file") throw new FsError(`cannot modify "${target.displayPath}": not a regular file`, "FS_NOT_REGULAR_FILE");
	}
	async source(state, target, kind) {
		const intent = state.touched ? void 0 : await sourceIntent(this.ctx, this.exec, target, kind === "delete" ? "delete" : "edit");
		if (!state.exists) throw new FsError(`cannot ${kind} "${target.displayPath}": not found`, "FS_NOT_FOUND");
		this.regular(state, target);
		if (intent !== void 0 && intent.version !== state.info?.version) throw new FsError(`cannot ${kind} "${target.displayPath}": file changed since it was read`, "FS_STALE_VERSION");
	}
	async destination(state, target) {
		const intent = state.touched ? void 0 : await destinationIntent(this.ctx, this.exec, target);
		this.regular(state, target);
		if (intent?.kind === "createIfAbsent" && state.exists) throw new FsError(`cannot overwrite existing "${target.displayPath}" without reading it first`, "FS_NOT_OBSERVED");
		if (intent?.kind === "replaceIfVersion" && (!state.exists || state.info?.version !== intent.version)) throw new FsError(`cannot write "${target.displayPath}": file changed since it was read`, "FS_STALE_VERSION");
	}
	async content(state, target) {
		if (state.content === void 0) {
			const text = await this.files.fs.readText(target, this.exec.signal);
			if (text.includes("\0")) throw new FsError(`cannot patch "${target.displayPath}": binary file`, "FS_NOT_TEXT");
			state.content = text.replace(/\r\n/g, "\n");
		}
		return state.content;
	}
	publish(target, content) {
		this.states.set(target.targetKey, {
			exists: content !== void 0,
			info: void 0,
			touched: true,
			...content === void 0 ? {} : { content }
		});
	}
	/** Simulate one operation; a filesystem refusal becomes the operation's failure. */
	async check(operation) {
		this.failurePath = operation.target.displayPath;
		try {
			return await this.simulate(operation);
		} catch (error) {
			if (!(error instanceof FsError)) throw error;
			return patchFailure(this.sandbox, this.policy, error, this.failurePath);
		}
	}
	async simulate(operation) {
		if (operation.kind === "move" && operation.target.targetKey === operation.destination.targetKey) throw new FsError(`cannot move "${operation.target.displayPath}" to itself`, "FS_SAME_TARGET");
		if (operation.kind === "delete" || operation.kind === "move") {
			if ((await this.files.fs.lstat(operation.rawPath, this.files.resolveOptions, this.exec.signal))?.type === "symlink") return {
				code: "PATCH_SYMLINK_SOURCE",
				message: `cannot ${operation.kind} "${operation.target.displayPath}": path is a symbolic link — operate on its target path instead`
			};
		}
		const state = await this.state(operation.target);
		switch (operation.kind) {
			case "add":
				await this.destination(state, operation.target);
				this.publish(operation.target, operation.content);
				return;
			case "delete":
				await this.source(state, operation.target, "delete");
				this.publish(operation.target);
				return;
			case "update":
			case "move": {
				await this.source(state, operation.target, operation.kind === "move" ? "move" : "edit");
				if (operation.kind === "move") {
					this.failurePath = operation.destination.displayPath;
					await this.destination(await this.state(operation.destination), operation.destination);
					this.failurePath = operation.target.displayPath;
				}
				const result = applyHunks(await this.content(state, operation.target), operation.hunks);
				if (!result.ok) {
					const first = result.failure.pattern.slice(0, 1).join("");
					const characters = Array.from(first);
					const preview = characters.length > 80 ? `${characters.slice(0, 80).join("")}…` : first;
					return {
						code: "FS_PATCH_MISMATCH",
						hunkLine: result.failure.hunkLineNumber,
						message: `cannot patch "${operation.target.displayPath}": hunk at patch line ${result.failure.hunkLineNumber} (${result.failure.stage}) does not match — ${preview}`
					};
				}
				if (operation.kind === "move") {
					this.publish(operation.destination, result.after);
					this.publish(operation.target);
				} else this.publish(operation.target, result.after);
				return;
			}
			/* v8 ignore next -- Closed parsed-operation union; assertNever checks exhaustiveness at compile time. */
			default: return assertNever(operation);
		}
	}
};
/**
* Collect every independent preflight refusal while simulating only admitted operations.
* Sandbox containment is the provider's decision at commit, as for write and edit.
* @param ctx - intent dispatcher; reads never emit observations.
* @param files - the files of the call's execution host.
* @param sandbox - model-facing denial mapper.
* @param exec - observation actor and cancellation signal.
* @param policy - resolved confinement policy used to label refusals.
* @param operations - complete resolved operation plan.
* @returns refused operations in patch order; any refusal forbids the commit phase.
*/
async function preflightPatch(ctx, files, sandbox, exec, policy, operations) {
	const preflight = new Preflight(ctx, files, sandbox, exec, policy);
	const refusals = [];
	for (const operation of operations) {
		const failure = await preflight.check(operation);
		if (failure !== void 0) refusals.push({
			operation: operation.record,
			failure
		});
	}
	return refusals;
}
//#endregion
//#region lib/types/patch/index.js
/**
* Preflight a whole patch before sequential guarded mutations; business failures become records.
* @param ctx - observation-policy events.
* @param files - the files of the call's execution host.
* @param sandbox - denial mapper shared with existing filesystem tools.
* @param exec - session cwd, observation actor, and cancellation signal.
* @param request - raw patch and policy already resolved by the caller.
* @returns the syntax failure, the preflight refusals, or ordered commit outcomes.
* @throws unexpected programming defects without starting further operations.
*/
async function executePatch(ctx, files, sandbox, exec, request) {
	let plan;
	try {
		plan = await planPatch(files, sandbox, request);
	} catch (error) {
		if (!(error instanceof PatchParseError)) throw error;
		return {
			phase: "syntax",
			failure: {
				code: "PATCH_SYNTAX",
				message: error.message
			}
		};
	}
	const [first, ...rest] = [...plan.refusals, ...await preflightPatch(ctx, files, sandbox, exec, request.policy, plan.operations)].sort((left, right) => left.operation.index - right.operation.index);
	if (first !== void 0) return {
		phase: "preflight",
		refusals: [first, ...rest]
	};
	return commitPatch(ctx, files.fs, sandbox, exec, request.policy, plan.operations);
}
//#endregion
//#region lib/types/apply-patch-output.js
/** Canonical patch results, typed refusals, and compact model output. */
/** Strict canonical output; full file texts feed rendering and are excluded from presentation metadata. */
const patchOutputSchema = {
	type: "object",
	additionalProperties: false,
	properties: {
		phase: {
			type: "string",
			const: "commit",
			required: true
		},
		cancelled: {
			type: "boolean",
			required: true
		},
		operations: {
			type: "array",
			required: true,
			items: {
				type: "object",
				additionalProperties: false,
				properties: {
					index: {
						type: "integer",
						required: true
					},
					kind: {
						type: "string",
						enum: [
							"add",
							"update",
							"delete",
							"move"
						],
						required: true
					},
					path: {
						type: "string",
						required: true
					},
					destination: { type: "string" },
					patchLine: {
						type: "integer",
						required: true
					},
					status: {
						type: "string",
						enum: [
							"completed",
							"failed",
							"unknown",
							"skipped"
						],
						required: true
					},
					code: { type: "string" },
					message: { type: "string" },
					hunkLine: { type: "integer" },
					changes: {
						type: "array",
						items: {
							type: "object",
							additionalProperties: false,
							properties: {
								path: {
									type: "string",
									required: true
								},
								before: {
									required: true,
									oneOf: [{ type: "string" }, { type: "null" }]
								},
								after: {
									required: true,
									oneOf: [{ type: "string" }, { type: "null" }]
								}
							}
						}
					}
				}
			}
		},
		affectedPaths: {
			type: "array",
			items: { type: "string" },
			required: true
		}
	}
};
/** Patch syntax and symbolic-link refusals retain their own stable codes. */
var PatchToolError = class extends HarnessError {};
function rejection(code, message) {
	return code === "PATCH_SYNTAX" || code === "PATCH_SYMLINK_SOURCE" ? new PatchToolError(message, code) : new FsError(message, code);
}
function refusalError(first, ...rest) {
	const refusals = [first, ...rest];
	const lines = refusals.map(({ operation, failure }) => `- operation ${operation.index + 1} (${operation.kind} ${operation.path}, patch line ${operation.patchLine}): ${failure.message}`);
	return rejection(first.failure.code, `Patch rejected before any change (${refusals.length} problems):\n${lines.join("\n")}`);
}
/**
* Convert a report into a commit value, or reject while no disk change exists.
* A commit whose first operation failed without any change, such as a provider sandbox
* denial, rejects like a preflight refusal so the error code reaches the same retry paths.
* @param report - executor report.
* @returns a flat, lossless JSON commit value, including partial failures.
* @throws FsError or PatchToolError for syntax, preflight, or first-operation refusals.
*/
function patchToolValue(report) {
	if (report.phase === "syntax") throw rejection(report.failure.code, report.failure.message);
	if (report.phase === "preflight") throw refusalError(...report.refusals);
	const [first, ...rest] = report.outcomes;
	if (first?.status === "failed" && first.changes.length === 0 && rest.every((outcome) => outcome.status === "skipped")) throw refusalError(first);
	return {
		phase: "commit",
		cancelled: report.cancelled,
		affectedPaths: report.affectedPaths,
		operations: report.outcomes.map((outcome) => ({
			...outcome.operation,
			status: outcome.status,
			..."failure" in outcome ? outcome.failure : {},
			..."changes" in outcome ? { changes: outcome.changes } : {}
		}))
	};
}
/**
* Identify a stopped commit, including cancellation before the next operation.
* @param value - canonical patch result.
* @returns whether the patch did not finish every operation.
*/
function patchStopped(value) {
	return value.cancelled || value.operations.some((operation) => operation.status !== "completed");
}
function completedLines(operations) {
	return [
		"add",
		"update",
		"delete"
	].flatMap((kind) => operations.filter((operation) => operation.status === "completed" && (operation.kind === "move" ? "update" : operation.kind) === kind).map((operation) => `${kind === "add" ? "A" : kind === "delete" ? "D" : "M"} ${operation.destination ?? operation.path}`));
}
/**
* Render completed paths and actionable stopped-operation diagnostics.
* @param value - canonical patch result; paths already use the executor's display spelling.
* @returns concise model-visible text without whole-file contents.
*/
function renderPatch(value) {
	if (!patchStopped(value)) return value.operations.length === 0 ? "Success. No operations in patch." : ["Success. Updated the following files:", ...completedLines(value.operations)].join("\n");
	const completed = value.operations.filter((operation) => operation.status === "completed").length;
	const lines = [`Patch stopped after ${completed} of ${value.operations.length} operations.`];
	if (completed > 0) lines.push("Completed:", ...completedLines(value.operations));
	for (const [status, title] of [
		["failed", "Failed:"],
		["unknown", "Outcome unknown:"],
		["skipped", "Not executed:"]
	]) {
		const operations = value.operations.filter((operation) => operation.status === status);
		if (operations.length === 0) continue;
		lines.push(title);
		for (const operation of operations) {
			const label = `- operation ${operation.index + 1} (${operation.kind} ${operation.path}`;
			if (status === "skipped") {
				lines.push(`${label})`);
				continue;
			}
			const destination = operation.destination === void 0 ? "" : ` -> ${operation.destination}`;
			lines.push(`${label}${destination}, patch line ${operation.patchLine}): ${operation.message}`);
			if (status === "failed" && operation.kind === "move" && operation.changes?.length) lines.push(`  destination ${operation.destination} was written; source ${operation.path} remains`);
		}
	}
	return lines.join("\n");
}
/**
* Derive hunks only from known completed effects, including a partial move destination.
* Creations store no diff, as for `write`; a removal without a bounded basis stores none either.
* @param value - canonical commit value containing the provider's bounded baselines.
* @returns serializable diff hunks and an explicit stopped flag; no whole-file change records.
*/
function patchPresentationMeta(value) {
	return {
		diffs: value.operations.flatMap((operation) => {
			if (operation.status !== "completed" && operation.status !== "failed") return [];
			return (operation.changes ?? []).flatMap(({ path, before, after }) => {
				if (before === null) return [];
				if (after === null) return [{
					path,
					oldText: before,
					newText: ""
				}];
				return computeHunkDiffs(path, before, after);
			});
		}).map(({ path, oldText, newText }) => ({
			path,
			oldText,
			newText
		})),
		stopped: patchStopped(value)
	};
}
//#endregion
//#region lib/types/apply-patch-presentation.js
/** Pure patch call previews and known applied diff metadata for Host and Web replay. */
/**
* Preview the requested operations without resolving paths or reading the filesystem.
* A deletion has no diff text to preview and appears only among the locations.
* @param patch - raw patch argument.
* @returns a diff call view, or undefined when syntax is invalid.
*/
function presentPatchCall(patch) {
	let operations;
	try {
		operations = parsePatch(patch);
	} catch (error) {
		if (!(error instanceof PatchParseError)) throw error;
		return;
	}
	const diffs = operations.flatMap((operation) => {
		const path = operation.path;
		switch (operation.kind) {
			case "add": return [{
				path,
				oldText: null,
				newText: operation.content
			}];
			case "delete": return [];
			case "update": return [{
				path,
				oldText: operation.hunks.flatMap((hunk) => hunk.oldLines).join("\n") || null,
				newText: operation.hunks.flatMap((hunk) => hunk.newLines).join("\n")
			}];
			/* v8 ignore next -- Exhaustive closed parser union. */
			default: return assertNever(operation);
		}
	});
	const paths = new Set(operations.flatMap((operation) => operation.kind === "update" && operation.moveTo !== void 0 ? [operation.path, operation.moveTo] : [operation.path]));
	return {
		card: "diff",
		title: `Apply patch (${paths.size} ${paths.size === 1 ? "file" : "files"})`,
		diffs,
		locations: [...paths].map((path) => ({ path }))
	};
}
/**
* Present applied metadata; failed or missing metadata uses generic result rendering.
* @param result - live or replayed tool result.
* @returns known applied hunks with a stopped title where appropriate.
*/
function presentPatchResult(result) {
	if (result.isError) return void 0;
	const diffs = diffsFromMeta(result.meta);
	if (diffs === void 0) return void 0;
	return {
		card: "diff",
		title: stoppedFromMeta(result.meta) ? "Apply patch (stopped)" : "Apply patch",
		diffs
	};
}
//#endregion
//#region lib/types/apply-patch.js
/**
* Register the patch tool and its guidance with the same lifetime, using the shared mutation controller.
* @param ctx - plugin effect scope and filesystem services.
* @param sandbox - per-call policy resolver and denial mapper.
* @param selection - the plugin's selection of each call's files.
*/
function applyApplyPatchTool(ctx, sandbox, selection) {
	ctx.tools.register(defineTool({
		name: "apply_patch",
		guidance: {
			order: "TOOL_APPLY_PATCH",
			text: "Prefer apply_patch over separate edit calls for changes across files or separated regions. Give every hunk enough surrounding context lines to match one place in the current file. The whole patch is checked first (syntax, hunk matching, missing files) and a rejected patch changes nothing; once applying starts, operations run in order, stop at the first failure, and are not rolled back, so re-read affected files before retrying when needed."
		},
		description: "Create, update, delete, or move UTF-8 text files with one patch; prefer it over multiple edit calls when a change spans several files or separated regions.",
		parameters: {
			input: {
				type: "string",
				required: true,
				description: "Patch text: start with *** Begin Patch and end with *** End Patch. Use *** Add File: path with + lines; *** Update File: path, optionally followed by *** Move to: path, with @@ or @@ context and space-prefixed context, + added, or - removed lines; *** End of File anchors the last hunk to the file end. Use *** Delete File: path to delete. Paths are relative to the Session working directory."
			},
			...sandbox.escalationModes.length > 0 ? sandbox.schemaFields() : {}
		},
		output: {
			schema: patchOutputSchema,
			render: (_args, value) => [{
				type: "text",
				text: renderPatch(value)
			}],
			presentationMeta: (_args, value) => patchPresentationMeta(value)
		},
		host: "bound",
		async execute(args, exec) {
			const policy = await sandbox.resolvePolicy("apply_patch", args, exec);
			return patchToolValue(await executePatch(ctx, await selection.files(exec), sandbox, exec, {
				patch: args.input,
				policy
			}));
		},
		presentCall: (args) => presentPatchCall(args.input),
		presentResult: (_args, result) => presentPatchResult(result)
	}));
}
//#endregion
//#region lib/types/edit.js
/**
* Model-facing literal edit, unique-match by default. It obtains an optional guard from the
* single intent slot, calls `editText` on the files of the call's execution host without a
* separate stat, then records the observed version; no policy means an unconditional atomic edit.
* @module @deepseek-ai/dsh-tool-fs/src/edit
*/
/**
* Validate value constraints the schema DSL can't express: a non-blank
* `file_path`, a non-empty `old_string`, and `old_string !== new_string`
* (an equal pair would be a guaranteed no-op edit).
* @param args - the schema-validated raw tool arguments.
* @returns the camelCased input with `replace_all` defaulted to false.
*/
function parseEditArgs(args) {
	if (args.file_path.trim().length === 0) throw new ToolArgsError(["file_path must be a non-empty string"]);
	if (args.old_string.length === 0) throw new ToolArgsError(["old_string must be a non-empty string"]);
	if (args.old_string === args.new_string) throw new ToolArgsError(["old_string and new_string must differ"]);
	return {
		filePath: args.file_path,
		oldString: args.old_string,
		newString: args.new_string,
		replaceAll: args.replace_all ?? false
	};
}
/**
* Format an edit success (single-match or replace-all) as a Claude-style model-facing message.
* @param displayPath - the backend-resolved path shown to the model.
* @param replaceAll - selects the all-occurrences wording over the single-replacement one.
* @returns the confirmation sentence the model sees as the tool result.
*/
function formatEditOutput(displayPath, replaceAll) {
	return replaceAll ? `The file ${displayPath} has been updated. All occurrences were successfully replaced.` : `The file ${displayPath} has been updated successfully.`;
}
/**
* Register the `edit` tool and its system-prompt guidance with the same lifetime.
* @param ctx - the plugin context; registrations are effects scoped to it, and execution uses the files of each call's execution host.
* @param sandbox - the shared sandbox-escalation API (advertisement, mode stamping, denial mapping).
* @param selection - the plugin's selection of each call's files.
*/
function applyEditTool(ctx, sandbox, selection) {
	ctx.tools.register(defineTool({
		name: "edit",
		guidance: {
			order: "TOOL_EDIT",
			text: "Read a file before editing it unless you just created or edited it in this session.",
			retirement: "The edit tool is no longer available. Its guidance no longer applies."
		},
		description: "Edit an existing UTF-8 text file by replacing literal text.",
		parameters: {
			file_path: {
				type: "string",
				required: true,
				description: "Path to edit, resolved by the filesystem backend. Provide `file_path` before `old_string` and `new_string` in the arguments."
			},
			old_string: {
				type: "string",
				required: true,
				description: "Literal text to replace."
			},
			new_string: {
				type: "string",
				required: true,
				description: "Literal replacement text. Use an empty string to delete the match."
			},
			replace_all: {
				type: "boolean",
				description: "Replace all matches. Defaults to false; when false, old_string must appear exactly once."
			},
			...sandbox.escalationModes.length > 0 ? sandbox.schemaFields() : {}
		},
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					path: {
						type: "string",
						required: true,
						description: "Canonical absolute path in the filesystem execution world."
					},
					before: {
						type: "string",
						required: true
					},
					after: {
						type: "string",
						required: true
					}
				}
			},
			render: (args, value) => [{
				type: "text",
				text: formatEditOutput(value.path, args.replace_all ?? false)
			}],
			presentationMeta: (_args, value) => ({
				path: value.path,
				diffs: computeHunkDiffs(value.path, value.before, value.after).map(({ path, oldText, newText }) => ({
					path,
					oldText,
					newText
				}))
			})
		},
		host: "bound",
		async execute(args, exec) {
			const input = parseEditArgs(args);
			const policy = await sandbox.resolvePolicy("edit", args, exec);
			const files = await selection.files(exec);
			const target = await files.fs.resolve(input.filePath, files.resolveOptions);
			let outcome;
			try {
				const intent = await ctx.waterfall("fs/edit-intent", target, exec, () => void 0);
				outcome = await files.fs.editText(target, {
					oldString: input.oldString,
					newString: input.newString,
					replaceAll: input.replaceAll
				}, intent, exec.signal, policy);
			} catch (error) {
				throw remediateFsError(sandbox.mapError(error, policy), target.displayPath);
			}
			return mutationResult(ctx, files.fs, target, outcome, exec);
		},
		presentCall(args) {
			return {
				card: "diff",
				title: `Edit ${args.file_path}`,
				diffs: [{
					path: args.file_path,
					oldText: args.old_string || null,
					newText: args.new_string
				}],
				locations: [{ path: args.file_path }]
			};
		},
		presentResult(args, result) {
			if (result.isError) return void 0;
			const diffs = diffsFromMeta(result.meta);
			if (diffs === void 0) return void 0;
			return {
				card: "diff",
				title: `Edit ${args.file_path}`,
				diffs
			};
		}
	}));
}
//#endregion
//#region lib/types/image-error.js
/** Typed `read_image` failures. @module @deepseek-ai/dsh-tool-fs/src/image-error */
/** Typed `read_image` failure; `code` is one of {@link IMAGE_INPUT_ERROR_CODES}. */
var ImageInputError = class extends HarnessError$1 {
	code;
	/**
	* @param message - model-facing refusal naming the path and the safe next step.
	* @param code - stable failure code.
	* @param options - standard `cause` chaining.
	*/
	constructor(message, code, options) {
		super(message, code, options);
		this.name = "ImageInputError";
		this.code = code;
	}
};
//#endregion
//#region lib/types/read-image.js
/**
* The model-facing `read_image` tool commits a PNG/JPEG/WebP/GIF file. A path
* without a file extension is identified from its file signature, while the
* attachment service's full decode stays authoritative. The files of the call's
* execution host (`ctx.fs` locally) own path resolution and read access; names only
* declare media type.
*
* The route gate is deliberately stricter than the host upload preflight. An
* image-reading tool is useful only when the exact calling route can inspect
* its result, so unknown capability refuses instead of relying on an adapter
* failure after filesystem and attachment work.
* @module @deepseek-ai/dsh-tool-fs/src/read-image
*/
/** Extensions `read_image` accepts; magic-byte validation at the attachment service stays authoritative. */
const IMAGE_EXTENSIONS = {
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".webp": "image/webp",
	".gif": "image/gif"
};
const PNG_SIGNATURE = [
	137,
	80,
	78,
	71,
	13,
	10,
	26,
	10
];
const JPEG_SIGNATURE = [
	255,
	216,
	255
];
function matchesBytes(data, offset, expected) {
	if (data.byteLength < offset + expected.length) return false;
	return expected.every((byte, index) => data[offset + index] === byte);
}
function matchesAscii(data, offset, value) {
	if (data.byteLength < offset + value.length) return false;
	for (let index = 0; index < value.length; index += 1) if (data[offset + index] !== value.charCodeAt(index)) return false;
	return true;
}
/**
* Identify the media type declared by a supported image file signature.
* @param data - file bytes read through the current filesystem backend.
* @returns the detected supported media type, or undefined for other bytes.
*/
function sniffImageMediaType(data) {
	if (matchesBytes(data, 0, PNG_SIGNATURE)) return "image/png";
	if (matchesBytes(data, 0, JPEG_SIGNATURE)) return "image/jpeg";
	if (matchesAscii(data, 0, "GIF87a") || matchesAscii(data, 0, "GIF89a")) return "image/gif";
	if (matchesAscii(data, 0, "RIFF") && matchesAscii(data, 8, "WEBP")) return "image/webp";
}
const IMAGE_VALUE_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: true,
	properties: {
		attachmentId: {
			type: "string",
			required: true
		},
		mediaType: {
			type: "string",
			enum: [
				"image/png",
				"image/jpeg",
				"image/webp",
				"image/gif"
			],
			required: true
		},
		bytes: {
			type: "integer",
			required: true
		},
		width: {
			type: "integer",
			required: true
		},
		height: {
			type: "integer",
			required: true
		},
		name: { type: "string" },
		originalDimensions: {
			type: "object",
			additionalProperties: false,
			properties: {
				width: {
					type: "integer",
					required: true
				},
				height: {
					type: "integer",
					required: true
				}
			}
		}
	}
};
/**
* Map a model-supplied path to its declared image media type by extension.
* @param filePath - the raw `file_path` argument (not yet resolved).
* @returns the declared media type, or undefined when the path does not claim an image.
*/
function imageMediaTypeForPath(filePath) {
	return IMAGE_EXTENSIONS[extname(filePath).toLowerCase()];
}
/**
* Enforce the strict image-capability gate for the calling route. Resolves the
* session's latest routed provider/model (request header config, then agent
* options) and requires the exact resolved route to declare `image` input explicitly.
* @param ctx - the plugin context used to resolve the optional `llm` service.
* @param exec - the tool-execution context supplying the calling agent.
* @param requestedPath - the raw, not-yet-resolved path rendered in refusal messages.
* @throws ToolContextUnavailableError when no Agent route or `llm` service is available.
* @throws ImageInputError `MODEL_DOES_NOT_SUPPORT_IMAGES` when the route does not declare image input.
*/
async function assertImageCapableRoute(ctx, exec, requestedPath) {
	const routed = exec.agent?.session.requestHeader()?.config;
	const provider = routed?.provider ?? exec.agent?.options.provider;
	const model = routed?.model ?? exec.agent?.options.model;
	const llm = ctx.get("llm");
	if (provider === void 0 || model === void 0 || llm === void 0) throw new ToolContextUnavailableError(`cannot read "${requestedPath}" as an image: the current model route could not be resolved`);
	const active = await llm.resolveModelInfo(provider, model, exec.signal);
	if (active.inputModalities === void 0 || !active.inputModalities.includes("image")) throw new ImageInputError(`cannot read "${requestedPath}" as an image: model "${model}" does not declare image input; switch to an image-capable model to read images`, "MODEL_DOES_NOT_SUPPORT_IMAGES");
}
/** Refuse a media type outside the deployment's accepted set, naming the offending path. */
function assertDeploymentAccepts(attachments, mediaType, displayPath) {
	if (!attachments.imageLimits.mediaTypes.includes(mediaType)) throw new ImageInputError(`cannot read "${displayPath}": ${mediaType} images are not accepted by this deployment`, "IMAGE_UNSUPPORTED_FORMAT");
}
/**
* Re-brand a structured image outcome into the durable attachment reference an
* `ImageBlock` carries.
* @param image - the image metadata from the output schema.
* @returns the branded attachment reference.
*/
function imageRefFromValue(image) {
	return {
		attachmentId: brandString(image.attachmentId),
		mediaType: image.mediaType,
		bytes: image.bytes,
		width: image.width,
		height: image.height,
		...image.name === void 0 ? {} : { name: image.name },
		...image.originalDimensions === void 0 ? {} : { originalDimensions: { ...image.originalDimensions } }
	};
}
/**
* Format an image read as the model-facing envelope beside its image block.
* A downscaled read names the on-disk dimensions and the multiplier that maps
* coordinates measured on the attached image back onto the original file.
* @param displayPath - the backend-resolved path rendered in the envelope's `<path>` element.
* @param image - the image metadata to summarize.
* @returns the model-facing envelope; the image itself rides the adjacent image block.
*/
function formatImageReadOutput(displayPath, image) {
	let scaled = "";
	if (image.originalDimensions !== void 0) {
		const x = (image.originalDimensions.width / image.width).toFixed(2);
		const y = (image.originalDimensions.height / image.height).toFixed(2);
		const advice = x === y ? `multiply coordinates by ${x}` : `multiply x coordinates by ${x} and y coordinates by ${y}`;
		scaled = ` (downscaled from ${image.originalDimensions.width}x${image.originalDimensions.height} px; ${advice} to locate features in the original file)`;
	}
	return `<path>${displayPath}</path>
<type>image</type>
<content>
${image.mediaType} image, ${image.width}x${image.height} px, ${image.bytes} bytes${scaled}
</content>`;
}
/**
* Project one structured image read into its model-facing envelope and image.
* @param value - the image-read outcome.
* @returns the two content blocks used by native and nested dispatches.
*/
function imageReadContent(value) {
	return [{
		type: "text",
		text: formatImageReadOutput(value.path, value.image)
	}, {
		type: "image",
		attachment: imageRefFromValue(value.image)
	}];
}
/**
* Add the read path and the next step to one `saveImage` rejection. The attachment store
* classifies its own failures, so an `AttachmentError` keeps its `name` and `code` and only
* gains a message naming the file and remedy, with the original as `cause`; a code without
* a remedy, and any value that is not an `AttachmentError`, passes through unchanged.
* @param error - the value `saveImage` rejected with.
* @param attachments - the store whose limits the message names.
* @param facts - the path and media-type facts the message names.
* @returns the error to throw from the tool body.
*/
function saveFailure(error, attachments, facts) {
	if (!(error instanceof AttachmentError)) return error;
	const detail = saveFailureDetail(error, attachments, facts);
	return detail === void 0 ? error : new AttachmentError(`cannot read "${facts.displayPath}": ${detail}`, error.code, { cause: error });
}
/** The model-facing remedy for one attachment rejection, or undefined when the store message stands. */
function saveFailureDetail(error, attachments, facts) {
	const { extension, mediaType, sniffed } = facts;
	switch (error.code) {
		case "IMAGE_DIMENSION_TOO_LARGE": return `at least one image side exceeds the ${attachments.imageLimits.maxImageDimension}px limit; downscale the image and read the smaller copy`;
		case "IMAGE_TOO_MANY_PIXELS": return `the image exceeds the ${attachments.imageLimits.maxImagePixels}-pixel decoded-size limit; downscale the image and read the smaller copy`;
		case "IMAGE_TOO_LARGE":
		case "IMAGES_TOO_LARGE": return "the image cannot be stored within the deployment's byte limits; downscale the image and read the smaller copy";
		case "UNSUPPORTED_IMAGE_TYPE": return `${mediaType} images are not accepted by this deployment`;
		case "INVALID_IMAGE": return "the bytes do not decode as a supported PNG/JPEG/WebP/GIF image; the file may be truncated or corrupt";
		case "IMAGE_TYPE_MISMATCH": return sniffed ? `the file signature claims ${mediaType}, but the bytes decode as a different image format; the file may be corrupt` : `the ${extension} extension declares ${mediaType}, but the bytes use a different image format; rename the file to match its actual format if it is PNG/JPEG/WebP/GIF, or convert it to one of those formats`;
		case "ATTACHMENT_WRITE_FAILED": return /16-bit PNG/iu.test(error.message) ? "the 16-bit PNG could not be converted to the normalized 8-bit sRGB form; convert it to an 8-bit PNG/JPEG/WebP and retry" : void 0;
		case "TOO_MANY_IMAGES":
		case "INVALID_IMAGE_BASE64":
		case "INVALID_FILE_BASE64":
		case "INVALID_ATTACHMENT_REF":
		case "ATTACHMENT_CORRUPT":
		case "ATTACHMENT_NOT_FOUND":
		case "ATTACHMENT_READ_FAILED":
		case "IMAGE_REQUEST_TOO_LARGE":
		case "ATTACHMENT_PROJECTION_UNSUPPORTED":
		case "ATTACHMENT_FILES_UNSUPPORTED": return;
		/* v8 ignore next -- Closed AttachmentErrorCode union; assertNever checks exhaustiveness at compile time. */
		default: return assertNever(error.code);
	}
}
/**
* Register the `read_image` tool into the given context. The composing plugin
* owns the attachments gate: `src/index.ts` calls this inside
* `ctx.inject(['attachments'], …)` so the tool exists only while a durable
* store is mounted. Execution still re-checks `ctx.get('attachments')` for
* direct callers and gates on the calling route's declared image input.
* @param ctx - the registration scope; execution uses the optional
*   `attachments`/`llm` services.
* @param selection - the plugin's selection of each call's files.
*/
function applyReadImageTool(ctx, selection) {
	ctx.tools.register(defineTool({
		name: "read_image",
		description: "Read a PNG/JPEG/WebP/GIF file and return the image itself. Large images are downscaled automatically; do not install image libraries or create thumbnails to inspect an image.",
		parameters: { file_path: {
			type: "string",
			required: true,
			description: "Path to the image file, resolved by the filesystem backend."
		} },
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					path: {
						type: "string",
						required: true,
						description: "Canonical absolute path in the filesystem execution world."
					},
					image: IMAGE_VALUE_SCHEMA
				}
			},
			render: (_args, value) => imageReadContent(value),
			presentationMeta: (_args, value) => ({ path: value.path })
		},
		isConcurrencySafe: () => true,
		host: "bound",
		async execute(args, exec) {
			if (args.file_path.trim().length === 0) throw new ToolArgsError(["file_path must be a non-empty string"]);
			const extension = extname(args.file_path).toLowerCase();
			const declared = imageMediaTypeForPath(args.file_path);
			if (declared === void 0 && extension !== "") throw new ImageInputError(`cannot read "${args.file_path}": the ${extension} extension does not declare a supported image format; read_image accepts PNG/JPEG/WebP/GIF files, including extension-less files in those formats`, "IMAGE_UNSUPPORTED_FORMAT");
			const attachments = ctx.get("attachments");
			if (attachments === void 0) throw new ToolContextUnavailableError(`cannot read "${args.file_path}" as an image: no attachment service is mounted`);
			if (declared !== void 0) assertDeploymentAccepts(attachments, declared, args.file_path);
			await assertImageCapableRoute(ctx, exec, args.file_path);
			const files = await selection.files(exec);
			const { target, info } = await resolveRegularReadTarget(ctx, files, exec, args.file_path);
			const byteCap = Math.min(attachments.imageLimits.maxImageBytes, attachments.imageLimits.maxMessageImageBytes);
			const data = await files.fs.readBytes(target, exec.signal, byteCap);
			const mediaType = declared ?? sniffImageMediaType(data);
			if (mediaType === void 0) throw new ImageInputError(`cannot read "${target.displayPath}": the file content is not a supported image format; read_image accepts PNG/JPEG/WebP/GIF`, "IMAGE_UNSUPPORTED_FORMAT");
			if (declared === void 0) assertDeploymentAccepts(attachments, mediaType, target.displayPath);
			let ref;
			try {
				ref = await attachments.saveImage({
					data,
					mediaType,
					name: basename(target.displayPath)
				});
			} catch (error) {
				throw saveFailure(error, attachments, {
					displayPath: target.displayPath,
					extension,
					mediaType,
					sniffed: declared === void 0
				});
			}
			ctx.emit("fs/observed", target, {
				kind: "present",
				version: info.version
			}, exec);
			return {
				path: files.fs.processPath(target),
				image: {
					attachmentId: ref.attachmentId,
					mediaType: ref.mediaType,
					bytes: ref.bytes,
					width: ref.width,
					height: ref.height,
					...ref.name === void 0 ? {} : { name: ref.name },
					...ref.originalDimensions === void 0 ? {} : { originalDimensions: { ...ref.originalDimensions } }
				}
			};
		},
		presentCall(args) {
			return {
				card: "generic",
				title: `Read image ${args.file_path}`,
				kind: "read",
				locations: [{ path: args.file_path }]
			};
		}
	}));
}
//#endregion
//#region lib/types/sandbox.js
/**
* The sandbox API shared by the mutating file tools: the per-call policy
* resolution, the advertised escalation fields, and the denial-marker mapping —
* all delegating the vocabulary and the fail-closed approval sequence to
* `@deepseek-ai/dsh-sandbox` (the same pieces `@deepseek-ai/dsh-tool-bash` uses),
* so bash and fs escalate identically. Built ONCE per plugin from
* `ctx.fs.sandboxMode` (the capability fact — is a confining backend mounted?)
* and shared by the mutating tools. A call bound to an execution host
* resolves the same standing or approved policy and carries it with every run
* there; its approval is asked on this host, naming the execution host.
*
* @module @deepseek-ai/dsh-tool-fs/sandbox
*/
/**
* The filesystem escalation API: advertisement gating, per-call policy
* resolution, the one-approved wider retry, and denial-marker mapping. A pure
* product of `ctx` at plugin apply time.
*/
var FsSandboxController = class {
	ctx;
	selection;
	/** The escalation targets this composition advertises (`[]` when no confining backend is mounted). */
	escalationModes;
	/** Shared per-session policy resolver, required by a confining backend. */
	policy;
	constructor(ctx, selection) {
		this.ctx = ctx;
		this.selection = selection;
		const defaultMode = ctx.fs.sandboxMode;
		this.escalationModes = defaultMode === void 0 ? [] : ESCALATION_TARGETS;
		this.policy = defaultMode === void 0 ? void 0 : ctx.get("sandboxPolicy");
		if (defaultMode !== void 0 && this.policy === void 0) throw new Error("tool-fs: the mounted filesystem confines but ctx.sandboxPolicy is missing");
	}
	/**
	* The escalation schema fields for a mutating tool's `parameters`. Call it
	* only under a confining backend (guard on {@link escalationModes}); the
	* enum pins the closed target vocabulary, the strict-wider check happens per
	* call at execution.
	* @returns the two escalation parameter specs.
	*/
	schemaFields() {
		return {
			sandbox_permissions: {
				type: "string",
				enum: [...this.escalationModes],
				description: sandboxPermissionsDescription("operation")
			},
			justification: {
				type: "string",
				description: "Required with sandbox_permissions: one sentence for the user explaining why this exact file operation needs the wider access. Use the language of the user’s current request."
			}
		};
	}
	/**
	* The policy each mutation of this call passes: an approved escalation grant (a
	* strictly wider retry resolved through `ctx.approval` before anything
	* executes), else the Session's standing mode. An omitted or repeated mode
	* permits an omitted or blank justification; repeating the mode needs no
	* approval. A different mode requires a non-empty justification, and a
	* non-empty justification without a mode is rejected. A local call's
	* workspace root is the original Session directory, or the deployment
	* fallback when absent.
	*
	* A call bound to a non-local exec host resolves the same mode under the
	* target machine's own workspace root, which the exec host enforces on its
	* own paths. Its approval is asked on this host before the call runs on that
	* machine, and the prompt names the exec host and the directory the call
	* runs in.
	* @param toolName - the mutating tool's name, for the approval audit trail.
	* @param args - the call's escalation arguments.
	* @param exec - the tool-execution context (agent, callId, signal).
	* @returns the policy, or undefined under an unsandboxed backend.
	*/
	async resolvePolicy(toolName, args, exec) {
		if (this.escalationModes.length === 0 && (args.sandbox_permissions !== void 0 || (args.justification ?? "").trim() !== "")) throw new ToolArgsError(["sandbox_permissions and justification are not available in this composition (no sandboxing filesystem to escalate)"]);
		const target = exec.host;
		const standingPolicy = this.policy?.resolve({ ...exec.agent ? { session: exec.agent.session } : {} });
		const mode = await this.approvedMode(toolName, args, exec, standingPolicy);
		const policy = mode === void 0 ? standingPolicy : {
			...standingPolicy,
			mode
		};
		return target === void 0 ? policy : await this.selection.sandbox(exec, target, policy);
	}
	/**
	* The mode an escalation request was granted, after asking `ctx.approval`; the prompt of a call bound to an
	* execution host names the host and its directory.
	* @param toolName - the mutating tool's name, for the approval audit trail.
	* @param args - the call's escalation arguments.
	* @param exec - the tool-execution context (agent, callId, signal, host).
	* @param standingPolicy - the Session's standing policy, or undefined under an unsandboxed backend.
	* @returns the granted mode, or undefined when the call asks for none beyond its standing mode.
	*/
	async approvedMode(toolName, args, exec, standingPolicy) {
		if (args.sandbox_permissions !== void 0 && args.sandbox_permissions === standingPolicy?.mode) return void 0;
		const justification = args.sandbox_permissions === void 0 && args.justification?.trim() === "" ? void 0 : args.justification;
		validateEscalationArgs(args.sandbox_permissions, justification);
		if (args.sandbox_permissions === void 0 || args.justification === void 0) return void 0;
		const target = exec.host;
		return approveEscalation({
			requestedMode: args.sandbox_permissions,
			justification: args.justification,
			effectiveMode: standingPolicy.mode,
			subject: "operation",
			...target === void 0 ? {} : { host: await this.selection.escalationHost(exec, target) }
		}, {
			approver: this.ctx.get("approval"),
			agent: exec.agent,
			callId: exec.callId,
			toolName,
			signal: exec.signal
		});
	}
	mapError(error, policy) {
		if (!(error instanceof FsError) || error.code !== "FS_SANDBOX_DENIED") return error;
		return new FsError(`${sandboxDenialMarker(policy.mode)}\n${escalationHintMarker("operation")}`, "FS_SANDBOX_DENIED", { cause: error });
	}
};
//#endregion
//#region lib/types/session-cwd.js
/**
* Resolution options for filesystem calls in the Session's current directory.
* Non-agent calls leave directory defaults to the filesystem provider.
* @module @deepseek-ai/dsh-tool-fs/session-cwd
*/
/**
* Resolve the current directory and cancellation for a filesystem call.
* @param ctx - context containing the working-directory service.
* @param exec - tool execution supplying the agent and cancellation.
* @returns filesystem resolution options for this call.
*/
async function sessionResolveOptions(ctx, exec) {
	const cwd = exec.agent === void 0 ? void 0 : await ctx.workingDirectory.ensure(exec.agent, exec.signal);
	return {
		...cwd !== void 0 ? { cwd } : {},
		signal: exec.signal
	};
}
//#endregion
//#region lib/types/exec-host.js
/**
* The files one file-tool call reads and writes: `ctx.fs` in the Session's working directory for a local call, or
* the exec host's files through `ctx.execHosts` for a call that targets a non-local exec host. A mutation on
* an exec host passes the call's sandbox policy, mapped onto that machine's own paths, so the daemon enforces
* exactly what a local call under the same policy leaves to this host.
* @module @deepseek-ai/dsh-tool-fs/exec-host
*/
/**
* The files of a local call.
* @param ctx - plugin context supplying `ctx.fs` and the working directory.
* @param exec - the call.
* @returns `ctx.fs` with the Session's working directory.
*/
async function localFiles(ctx, exec) {
	return {
		fs: ctx.fs,
		resolveOptions: await sessionResolveOptions(ctx, exec)
	};
}
/**
* Selects the files of each call for the file tools of one plugin. While an `execHosts` service is loaded, it
* holds the exec-host file functions defined once for that service.
*/
var CallFileSelection = class {
	ctx;
	execHost;
	/**
	* Follow the optional `execHosts` service for the lifetime of `ctx`.
	* @param ctx - plugin context supplying `ctx.fs`, the working directory, and the optional `execHosts` service.
	*/
	constructor(ctx) {
		this.ctx = ctx;
		ctx.inject(["execHosts"], (scope) => {
			this.execHost = {
				execHosts: scope.execHosts,
				files: new ExecHostFiles(scope.execHosts)
			};
			scope.effect(() => () => {
				this.execHost = void 0;
			}, "tool-fs exec-host files");
		});
	}
	/**
	* Map the policy this host resolved for one exec-host call onto that machine with `remoteSandboxPolicy`: the
	* workspace root becomes the call's directory there, else the exec host's default directory.
	* @param exec - the call; its cancellation.
	* @param target - the exec host the call's mutations run on.
	* @param policy - the standing or approved policy this host resolved, or undefined under an unsandboxed backend.
	* @returns the policy each mutation of the call passes, or undefined to pass none.
	* @throws HostUnavailableError when no `execHosts` service is loaded.
	*/
	async sandbox(exec, target, policy) {
		const execHosts = this.registry(target);
		const handle = execHosts.handle(target.id);
		return remoteSandboxPolicy(policy, target.cwd, async () => (await execHosts.capabilities(handle, { signal: exec.signal })).cwd);
	}
	/**
	* The exec host an escalation prompt names: its display name and the directory the call runs in there, which is
	* the call's own directory, else the exec host's default directory.
	* @param exec - the call; its cancellation.
	* @param target - the exec host the call runs on.
	* @returns the name and directory to show.
	* @throws HostUnavailableError when no `execHosts` service is loaded.
	*/
	async escalationHost(exec, target) {
		const execHosts = this.registry(target);
		const handle = execHosts.handle(target.id);
		const directory = target.cwd ?? (await execHosts.capabilities(handle, { signal: exec.signal })).cwd;
		return {
			name: execHosts.get(handle).displayName,
			directory
		};
	}
	/**
	* The registry a call bound to `target` runs in.
	* @param target - the exec host the call runs on, which a failure names.
	* @returns the loaded registry.
	* @throws HostUnavailableError when no `execHosts` service is loaded.
	*/
	registry(target) {
		const execHost = this.execHost;
		if (execHost === void 0) throw new HostUnavailableError(target.id);
		return execHost.execHosts;
	}
	/**
	* Select the files one call reads and writes. Relative paths of an exec-host call resolve against the directory its
	* target names, else the exec host's default directory.
	* @param exec - the call.
	* @returns the local files for a local call; the target exec host's files otherwise.
	* @throws HostUnavailableError when the call targets an exec host and no `execHosts` service is loaded.
	*/
	async files(exec) {
		const target = exec.host;
		if (target === void 0) return localFiles(this.ctx, exec);
		if (this.execHost === void 0) throw new HostUnavailableError(target.id);
		const { execHosts, files } = this.execHost;
		return {
			fs: files.files(execHosts.handle(target.id)),
			resolveOptions: {
				...target.cwd === void 0 ? {} : { cwd: target.cwd },
				signal: exec.signal
			}
		};
	}
};
//#endregion
//#region lib/types/index.js
/**
* Model-facing read, read_image, write, edit, and apply_patch tools over `ctx.fs`. This package owns schemas, validation,
* read windows, formatting, and observation events, never a concrete provider. An optional
* event policy supplies mutation guards; without one the tools use unconditional provider calls.
* A call bound to a non-local execution host uses that host's files through the optional
* `ctx.execHosts` service instead of `ctx.fs` (`ExecHostFiles` from `@deepseek-ai/dsh-fs-exec-host`).
* @module @deepseek-ai/dsh-tool-fs
*/
/** Cordis plugin name used by loader diagnostics. */
const name = "tool-fs";
/** Services required by the filesystem tool suite. */
const inject = [
	"tools",
	"fs",
	"systemPrompt",
	"workingDirectory"
];
const Config = z.object({
	read: z.boolean().default(true),
	readImage: z.boolean().default(true),
	write: z.boolean().default(true),
	edit: z.boolean().default(true),
	applyPatch: z.boolean(),
	readLimit: z.number().default(READ_LIMIT),
	readMaxLineLength: z.number().default(READ_MAX_LINE_LENGTH),
	readMaxBytes: z.number().default(READ_MAX_BYTES),
	readStreamMinSize: z.number().default(STREAM_MIN_SIZE)
});
/** Decide `applyPatch` from `edit` when the composition leaves it unset. */
function resolveConfig(config) {
	return {
		...config,
		applyPatch: config.applyPatch ?? config.edit
	};
}
/** Every read cap counts lines/chars/bytes — a positive integer, or windowing arithmetic misbehaves silently. */
function assertPositiveInteger(name, value) {
	if (!Number.isInteger(value) || value < 1) throw new Error(`tool-fs: ${name} must be a positive integer`);
}
/** Register the selected filesystem tools; `read_image` additionally requires a mounted attachment store. */
function apply(ctx, config) {
	const resolved = resolveConfig(config);
	assertPositiveInteger("readLimit", resolved.readLimit);
	assertPositiveInteger("readMaxLineLength", resolved.readMaxLineLength);
	assertPositiveInteger("readMaxBytes", resolved.readMaxBytes);
	assertPositiveInteger("readStreamMinSize", resolved.readStreamMinSize);
	const selection = new CallFileSelection(ctx);
	if (resolved.read) applyReadTool(ctx, {
		limit: resolved.readLimit,
		maxLineLength: resolved.readMaxLineLength,
		maxBytes: resolved.readMaxBytes,
		streamMinSize: resolved.readStreamMinSize
	}, selection);
	if (resolved.readImage) ctx.inject(["attachments"], (imageCtx) => {
		applyReadImageTool(imageCtx, selection);
	});
	if (resolved.write || resolved.edit || resolved.applyPatch) {
		const sandbox = new FsSandboxController(ctx, selection);
		if (resolved.write) applyWriteTool(ctx, sandbox, resolved.edit, selection);
		if (resolved.edit) applyEditTool(ctx, sandbox, selection);
		if (resolved.applyPatch) applyApplyPatchTool(ctx, sandbox, selection);
	}
}
//#endregion
export { Config, apply, inject, name };
