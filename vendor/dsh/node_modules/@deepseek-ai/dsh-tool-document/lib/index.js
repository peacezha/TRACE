import { basename } from "node:path";
import z from "@deepseek-ai/schemastery";
import { AttachmentError } from "@deepseek-ai/dsh-attachment";
import { FsError } from "@deepseek-ai/dsh-fs";
import { SubagentError } from "@deepseek-ai/dsh-subagent";
import { brandString } from "@deepseek-ai/dsh-brand";
import { OfficeKitError } from "@deepseek-ai/dsh-office-kit";
import { ToolArgsError, ToolContextUnavailableError, defineTool } from "@deepseek-ai/dsh-tools";
import { AgentToolRegistry } from "@deepseek-ai/dsh-tools/pipeline";
import { HarnessError } from "@deepseek-ai/dsh-error";
//#region lib/types/formats.js
/**
* Office document families, accepted formats, and input-dependent argument rules.
* @module @deepseek-ai/dsh-tool-document/formats
*/
const FAMILIES = {
	doc: "text",
	docx: "text",
	odt: "text",
	xls: "spreadsheet",
	xlsx: "spreadsheet",
	ods: "spreadsheet",
	ppt: "presentation",
	pptx: "presentation",
	odp: "presentation",
	pdf: "pdf"
};
/** Conversion outputs per input family. */
const CONVERSION_OUTPUTS = {
	text: [
		"pdf",
		"docx",
		"odt",
		"txt"
	],
	spreadsheet: [
		"pdf",
		"xlsx",
		"ods",
		"csv"
	],
	presentation: [
		"pdf",
		"pptx",
		"odp"
	]
};
/** Every conversion or recalculation output format. */
const OUTPUT_FORMATS = [
	"pdf",
	"docx",
	"odt",
	"txt",
	"xlsx",
	"ods",
	"csv",
	"pptx",
	"odp"
];
/** Every recalculation output format. */
const RECALCULATION_FORMATS = ["xlsx", "ods"];
/**
* Refuse argument keys the called tool does not declare, because the open parameter object would otherwise ignore
* them; a key that another Office tool declares names that tool.
* @param tool - called tool.
* @param args - call arguments.
* @param declared - parameter names of every Office tool.
* @throws ToolArgsError naming the undeclared key and the Office tools that accept it.
*/
function checkParameterNames(tool, args, declared) {
	for (const key of Object.keys(args)) {
		if (declared[tool].includes(key)) continue;
		const owners = Object.keys(declared).filter((other) => declared[other].includes(key));
		throw new ToolArgsError([owners.length === 0 ? `${tool} does not accept ${key}` : `${key} applies only to ${owners.join(" or ")}`]);
	}
}
/**
* Lowercase file extension of a path without its dot.
* @param path - resolved or model-supplied path.
* @returns the extension, or an empty string when the name has none.
*/
function extensionOf(path) {
	const name = path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
	const dot = name.lastIndexOf(".");
	return dot <= 0 ? "" : name.slice(dot + 1).toLowerCase();
}
/**
* Select the document family of an input for one operation.
* @param operation - requested operation.
* @param path - input path whose extension names the format.
* @returns the family the operation accepts.
* @throws ToolArgsError naming the accepted formats when the operation does not accept this input.
*/
function inputFamily(operation, path) {
	const family = FAMILIES[extensionOf(path)];
	if (operation === "recalculate") {
		if (family !== "spreadsheet") throw new ToolArgsError([`cannot recalculate "${path}": recalculate accepts xls, xlsx, or ods workbooks`]);
		return family;
	}
	if (family === void 0 || family === "pdf" && operation === "convert") throw new ToolArgsError([`cannot ${operation} "${path}": ${operation} accepts ${operation === "render" ? "doc, docx, odt, xls, xlsx, ods, ppt, pptx, odp, or pdf" : "doc, docx, odt, xls, xlsx, ods, ppt, pptx, or odp"} files`]);
	return family;
}
/**
* Check render selections that the tool schema subset cannot express.
* @param args - schema-validated call arguments.
* @param family - input family selected by {@link inputFamily}.
* @throws ToolArgsError naming the misplaced or malformed argument.
*/
function checkRenderArguments(args, family) {
	if (args.pages !== void 0) {
		if (family === "spreadsheet") throw new ToolArgsError(["pages does not apply to spreadsheets; select sheet and range instead"]);
		if (args.pages.length === 0 || args.pages.some((page) => !Number.isSafeInteger(page) || page < 1) || new Set(args.pages).size !== args.pages.length) throw new ToolArgsError(["pages must list distinct one-based page numbers"]);
	}
	if (family !== "spreadsheet" && args.sheet !== void 0) throw new ToolArgsError(["sheet applies only to spreadsheets"]);
	if (args.range !== void 0 && args.sheet === void 0) throw new ToolArgsError(["range requires sheet"]);
	if (args.sheet !== void 0 && args.sheet.trim() === "") throw new ToolArgsError(["sheet must be an exact worksheet name"]);
	if (args.dpi !== void 0 && (!Number.isSafeInteger(args.dpi) || args.dpi < 24 || args.dpi > 600)) throw new ToolArgsError(["dpi must be an integer from 24 to 600"]);
	if (args.renderer === "poppler" && family !== "pdf") throw new ToolArgsError(["renderer poppler renders only pdf; omit renderer or choose libreoffice"]);
}
/**
* Check conversion formats and worksheet selection against the input family.
* @param args - schema-validated conversion arguments.
* @param family - input family.
* @throws ToolArgsError naming the formats available for this input.
*/
function checkConversionArguments(args, family) {
	const accepted = CONVERSION_OUTPUTS[family];
	if (!accepted.includes(args.format)) throw new ToolArgsError([`cannot convert "${args.input}" to ${args.format}: this file converts to ${accepted.join(", ")}`]);
	if (args.sheet !== void 0 && args.format !== "csv") throw new ToolArgsError(["sheet applies only to CSV conversion"]);
	if (args.sheet !== void 0 && args.sheet.trim() === "") throw new ToolArgsError(["sheet must be an exact worksheet name"]);
}
//#endregion
//#region lib/types/content.js
/**
* Canonical Office tool results and their model-facing content.
* @module @deepseek-ai/dsh-tool-document/content
*/
function fontsLine(missingFonts) {
	return missingFonts.length === 0 ? "" : `\nFonts not installed and substituted: ${missingFonts.join(", ")}.`;
}
function location(image) {
	if (image.page !== void 0) return `Page ${image.page}`;
	if (image.sheet === void 0) return "Image";
	return image.range === void 0 ? `Sheet "${image.sheet}"` : `Sheet "${image.sheet}" ${image.range}`;
}
/**
* Project a render into a summary, then one label and image per rendered page or area.
* @param value - canonical render result.
* @returns text and image blocks in document order.
*/
function renderImagesContent(value) {
	const count = value.images.length;
	const blocks = [{
		type: "text",
		text: `Rendered ${count} image${count === 1 ? "" : "s"} of ${value.path} (${value.pageCount} in the document) at ${value.dpi} DPI with ${value.renderer}.${fontsLine(value.missingFonts)}`
	}];
	for (const image of value.images) {
		blocks.push({
			type: "text",
			text: `${location(image)}: ${image.width}x${image.height} px`
		});
		blocks.push({
			type: "image",
			attachment: {
				attachmentId: brandString(image.attachmentId),
				mediaType: image.mediaType,
				bytes: image.bytes,
				width: image.width,
				height: image.height,
				...image.originalDimensions === void 0 ? {} : { originalDimensions: { ...image.originalDimensions } }
			}
		});
	}
	return blocks;
}
/**
* Project a conversion or recalculation into its temporary file and the copy instruction.
* @param value - canonical file result.
* @returns one text block naming the temporary file.
*/
function renderFileContent(value) {
	const verb = value.operation === "convert" ? "Converted" : "Recalculated";
	const pages = value.pageCount === void 0 ? "" : `, ${value.pageCount} page${value.pageCount === 1 ? "" : "s"}`;
	return [{
		type: "text",
		text: `${verb} ${value.path} to ${value.format} (${value.bytes} bytes${pages}): ${value.file}\nCopy this temporary file to its destination with the shell now; it may be deleted after a retention period or to free space, and is deleted when this conversation ends.${fontsLine(value.missingFonts)}`
	}];
}
//#endregion
//#region lib/types/error.js
/** Typed Office tool failures. @module @deepseek-ai/dsh-tool-document/src/error */
/** Tool failure code for each Office service failure code; the `OfficeKitError` stays the `cause`. */
const OFFICE_KIT_FAILURE_CODES = {
	"unavailable": "OFFICE_UNAVAILABLE",
	"busy": "OFFICE_BUSY",
	"input-too-large": "OFFICE_INPUT_TOO_LARGE",
	"output-too-large": "OFFICE_OUTPUT_TOO_LARGE",
	"invalid-document": "OFFICE_INVALID_DOCUMENT",
	"unsupported-format": "OFFICE_UNSUPPORTED_FORMAT",
	"invalid-request": "OFFICE_INVALID_REQUEST",
	"invalid-output": "OFFICE_INVALID_OUTPUT",
	"timeout": "OFFICE_TIMEOUT",
	"source-changed": "OFFICE_SOURCE_CHANGED",
	"failed": "OFFICE_CONVERSION_FAILED"
};
/** Typed Office tool failure; `code` is one of {@link OFFICE_TOOL_ERROR_CODES}. */
var OfficeToolError = class extends HarnessError {
	code;
	/**
	* @param message - model-facing refusal naming the operation, the path, and the safe next step.
	* @param code - stable failure code.
	* @param options - standard `cause` chaining; an Office service failure keeps its `OfficeKitError`.
	*/
	constructor(message, code, options) {
		super(message, code, options);
		this.name = "OfficeToolError";
		this.code = code;
	}
};
//#endregion
//#region lib/types/index.js
/**
* Model-facing Office tools render document pages, convert documents, and recalculate workbooks through the shared
* `officeKit` service. Tools are added for an Agent after an Office skill loads; a missing service makes their calls fail
* as `unavailable`. Reads use the filesystem backend's read authority; each call reads
* one source byte before the service runs, so a cached result never answers a call that cannot read the source.
* Converted files stay in the Office kit's private output store; the model copies them into the workspace with the
* shell, so these tools write no workspace file.
* @module @deepseek-ai/dsh-tool-document
*/
/** Cordis plugin name used by Loader diagnostics. */
const name = "tool-document";
/** Required services; `officeKit` is read at each call, and `attachments` and `llm` are checked when rendering. */
const inject = [
	"tools",
	"fs",
	"workingDirectory",
	"agents"
];
/** Validated activation skills and render bounds. */
const Config = z.object({
	activationSkills: z.array(z.string().pattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)).min(1).default(["office"]),
	maxImages: z.natural().min(1).max(1e4).default(20),
	maxImagePixels: z.natural().min(1).max(16777216).default(8388608),
	maxImageDimension: z.natural().min(1).max(16777216).default(8192),
	maxImageBytes: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(32 * 1024 * 1024)
});
const IMAGE_SCHEMA = {
	type: "object",
	additionalProperties: false,
	properties: {
		page: { type: "integer" },
		sheet: { type: "string" },
		range: { type: "string" },
		attachmentId: {
			type: "string",
			required: true
		},
		mediaType: {
			type: "string",
			enum: [
				"image/png",
				"image/jpeg",
				"image/webp"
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
const MISSING_FONTS_SCHEMA = {
	type: "array",
	required: true,
	items: { type: "string" }
};
const RENDERERS = ["libreoffice", "poppler"];
const DOCUMENT_TOOL_NAMES = [
	"document_render",
	"document_convert",
	"document_recalculate"
];
/**
* Tool names whose declaration in a Session's request header adds the tools for a resumed or forked Agent. The
* `office_*` names are the earlier names of these tools, so Sessions recorded before the rename get the tools too.
*/
const DECLARED_TOOL_NAMES = [
	...DOCUMENT_TOOL_NAMES,
	"office_render",
	"office_convert",
	"office_recalculate"
];
const RENDER_PARAMETERS = {
	input: {
		type: "string",
		required: true,
		description: "Path to doc, docx, odt, xls, xlsx, ods, ppt, pptx, odp, or pdf; not modified."
	},
	pages: {
		type: "array",
		items: { type: "integer" },
		description: "Distinct one-based pages or slides; omit for all. Spreadsheets use sheet and range instead."
	},
	sheet: {
		type: "string",
		description: "Exact worksheet name; omit to render every visible sheet."
	},
	range: {
		type: "string",
		description: "A1 range, such as A1:H40; requires sheet. Omit for the used area."
	},
	dpi: {
		type: "integer",
		description: "Resolution from 24 to 600; default 144."
	},
	renderer: {
		type: "string",
		enum: RENDERERS,
		description: "Rendering backend; omit to use the first available for this file type. poppler renders pdf only."
	}
};
const CONVERT_PARAMETERS = {
	input: {
		type: "string",
		required: true,
		description: "Path to doc, docx, odt, xls, xlsx, ods, ppt, pptx, or odp; not modified."
	},
	format: {
		type: "string",
		required: true,
		enum: OUTPUT_FORMATS,
		description: "Word: pdf, docx, odt, txt. Excel: pdf, xlsx, ods, csv. PowerPoint: pdf, pptx, odp."
	},
	sheet: {
		type: "string",
		description: "Exact worksheet name for CSV only; required when the workbook has several sheets."
	}
};
const RECALCULATE_PARAMETERS = {
	input: {
		type: "string",
		required: true,
		description: "Path to an xls, xlsx, or ods workbook; not modified."
	},
	format: {
		type: "string",
		required: true,
		enum: RECALCULATION_FORMATS,
		description: "Output workbook format."
	}
};
const PARAMETER_NAMES = {
	document_render: Object.keys(RENDER_PARAMETERS),
	document_convert: Object.keys(CONVERT_PARAMETERS),
	document_recalculate: Object.keys(RECALCULATE_PARAMETERS)
};
/** Output definition of a file-producing `operation` whose `format` is one of `formats`. */
function fileOutput(operation, formats) {
	return {
		schema: {
			type: "object",
			additionalProperties: false,
			properties: {
				operation: {
					type: "string",
					const: operation,
					required: true
				},
				path: {
					type: "string",
					required: true,
					description: "Canonical absolute input path."
				},
				file: {
					type: "string",
					required: true,
					description: "Absolute path of the temporary output file."
				},
				format: {
					type: "string",
					required: true,
					enum: formats
				},
				bytes: {
					type: "integer",
					required: true
				},
				pageCount: {
					type: "integer",
					description: "Page count the converter reports for the output."
				},
				missingFonts: MISSING_FONTS_SCHEMA
			}
		},
		render: (_args, value) => renderFileContent(value),
		presentationMeta: (_args, value) => ({
			path: value.path,
			file: value.file
		})
	};
}
/**
* Register Office tools and add them for each Agent after a successful skill load or an earlier Office declaration.
* @param ctx - registration scope; disposing it removes the tools.
* @param config - validated activation skills and render bounds.
*/
function apply(ctx, config) {
	const skills = new Set(config.activationSkills);
	const tools = new AgentToolRegistry();
	const add = (agent) => {
		tools.set(agent, DOCUMENT_TOOL_NAMES);
	};
	ctx.on("tools/result", (exec, result) => {
		if (exec.agent === void 0 || exec.name !== "skill" || result.isError) return;
		const args = exec.arguments;
		if (typeof args === "object" && args !== null && "name" in args && typeof args.name === "string" && skills.has(args.name)) add(exec.agent);
	});
	ctx.on("session/event", (session, event) => {
		if (event.type !== "user/message" || event.data.source.kind !== "skill-invocation" || !skills.has(event.data.source.name)) return;
		const agent = ctx.agents.get(session.id);
		if (agent?.session === session) add(agent);
	});
	const restore = (agent) => {
		const tools = agent.session.requestHeader()?.tools;
		if (Array.isArray(tools) && tools.some((tool) => typeof tool === "object" && tool !== null && "name" in tool && typeof tool.name === "string" && DECLARED_TOOL_NAMES.includes(tool.name))) add(agent);
	};
	ctx.on("agent/created", ({ agent }) => {
		restore(agent);
	});
	ctx.effect(() => tools.register(defineTool({
		name: "document_render",
		description: "Render document pages, slides, or worksheet areas as images you can view.",
		parameters: RENDER_PARAMETERS,
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					operation: {
						type: "string",
						const: "render",
						required: true
					},
					path: {
						type: "string",
						required: true,
						description: "Canonical absolute input path."
					},
					pageCount: {
						type: "integer",
						required: true,
						description: "Pages or slides of a document, or visible worksheets."
					},
					dpi: {
						type: "integer",
						required: true
					},
					images: {
						type: "array",
						required: true,
						items: IMAGE_SCHEMA
					},
					missingFonts: MISSING_FONTS_SCHEMA,
					renderer: {
						type: "string",
						enum: RENDERERS,
						required: true
					}
				}
			},
			render: (_args, value) => renderImagesContent(value),
			presentationMeta: (_args, value) => ({ path: value.path })
		},
		isConcurrencySafe: () => true,
		async execute(args, exec) {
			checkParameterNames("document_render", args, PARAMETER_NAMES);
			checkRenderArguments(args, inputFamily("render", args.input));
			const { agent, kit, target, source } = await prepareInput(ctx, exec, "render", args.input);
			return render(ctx, kit, config, agent, exec.signal, args, target, source);
		},
		presentCall: (args) => ({
			card: "generic",
			title: `Render ${args.input}`,
			kind: "read",
			locations: [{ path: args.input }]
		})
	})), "tool-document.document_render");
	ctx.effect(() => tools.register(defineTool({
		name: "document_convert",
		description: "Convert a document to another format. Return a temporary file to copy to its destination with the shell.",
		parameters: CONVERT_PARAMETERS,
		output: fileOutput("convert", OUTPUT_FORMATS),
		isConcurrencySafe: () => false,
		async execute(args, exec) {
			checkParameterNames("document_convert", args, PARAMETER_NAMES);
			checkConversionArguments(args, inputFamily("convert", args.input));
			const { agent, kit, target, source } = await prepareInput(ctx, exec, "convert", args.input);
			return convertFile(ctx, kit, agent, exec.signal, "convert", args, target, source);
		},
		presentCall: (args) => ({
			card: "generic",
			title: `Convert ${args.input} to ${args.format}`,
			kind: "other",
			locations: [{ path: args.input }]
		})
	})), "tool-document.document_convert");
	ctx.effect(() => tools.register(defineTool({
		name: "document_recalculate",
		description: "Recalculate spreadsheet formulas. Return a temporary workbook to copy to its destination with the shell.",
		parameters: RECALCULATE_PARAMETERS,
		output: fileOutput("recalculate", RECALCULATION_FORMATS),
		isConcurrencySafe: () => false,
		async execute(args, exec) {
			checkParameterNames("document_recalculate", args, PARAMETER_NAMES);
			inputFamily("recalculate", args.input);
			const { agent, kit, target, source } = await prepareInput(ctx, exec, "recalculate", args.input);
			return convertFile(ctx, kit, agent, exec.signal, "recalculate", args, target, source);
		},
		presentCall: (args) => ({
			card: "generic",
			title: `Recalculate ${args.input}`,
			kind: "other",
			locations: [{ path: args.input }]
		})
	})), "tool-document.document_recalculate");
	ctx.tools.include(tools);
	for (const agent of ctx.agents.list()) restore(agent);
}
/**
* Resolve the calling Agent and the current Office service, then authorize the read before a cache lookup. A missing
* service fails before any filesystem access.
*/
async function prepareInput(ctx, exec, operation, input) {
	const { agent, signal } = exec;
	if (agent === void 0) throw new ToolContextUnavailableError(`cannot ${operation} "${input}": Office tools run only in an Agent step`);
	const kit = ctx.get("officeKit");
	if (kit === void 0) throw officeFailure(operation, input, new OfficeKitError("unavailable", "The document converter is unavailable."));
	const { target, info } = await readableInput(ctx, input, {
		cwd: await ctx.workingDirectory.ensure(agent, signal),
		signal
	});
	try {
		await authorizeContent(ctx, target, info, signal);
	} catch (error) {
		throw officeFailure(operation, target.displayPath, error);
	}
	return {
		agent,
		kit,
		target,
		source: officeSource(ctx, agent, target, info)
	};
}
/** Resolve an input through the filesystem backend and require a regular file. */
async function readableInput(ctx, path, options) {
	const target = await ctx.fs.resolve(path, options);
	const info = await ctx.fs.stat(target, options.signal);
	if (info === void 0) throw new FsError(`cannot read "${target.displayPath}": not found`, "FS_NOT_FOUND");
	if (info.type !== "file") throw new FsError(`cannot read "${target.displayPath}": not a regular file`, "FS_NOT_REGULAR_FILE");
	return {
		target,
		info
	};
}
/** Refuse a source whose type or version differs from its authorizing stat. */
async function assertUnchanged(ctx, target, info, signal) {
	const current = await ctx.fs.stat(target, signal);
	if (current?.type !== "file" || current.version !== info.version) throw new OfficeKitError("source-changed", "The source changed.");
}
/**
* Confirm this call may read the source content before the Office service can answer from its cache, which skips the
* deferred read. Reads one byte, then refuses a source changed since its authorizing stat.
*/
async function authorizeContent(ctx, target, info, signal) {
	await ctx.fs.readByteRange(target, {
		offset: 0,
		length: 1
	}, signal);
	await assertUnchanged(ctx, target, info, signal);
}
/** A deferred bounded read that refuses a source changed since its authorizing stat. */
function officeSource(ctx, agent, target, info) {
	return {
		key: brandString(JSON.stringify([agent.session.id, ctx.fs.processPath(target)])),
		version: info.version,
		...info.size === void 0 ? {} : { bytes: info.size },
		async read(signal, maxBytes) {
			await assertUnchanged(ctx, target, info, signal);
			const bytes = await ctx.fs.readBytes(target, signal, maxBytes).catch((cause) => {
				if (codeOf(cause) !== "FS_TOO_LARGE") throw cause;
				throw new OfficeKitError("input-too-large", "The source exceeds the reserved byte capacity.", { cause });
			});
			await assertUnchanged(ctx, target, info, signal);
			return {
				bytes,
				version: info.version
			};
		}
	};
}
function codeOf(error) {
	return typeof error === "object" && error !== null && "code" in error ? error.code : void 0;
}
/**
* Model-facing failure for a classified Office service error, with the matching `OfficeToolError` code and the
* service error as `cause`; other failures pass through unchanged. An unavailable explicitly requested `poppler`
* renderer points to the other renderer instead of reporting the operation unavailable.
*/
function officeFailure(verb, path, error, renderer) {
	if (!(error instanceof OfficeKitError)) return error;
	const hint = error.code === "unavailable" ? renderer === "poppler" ? " Omit renderer, or choose libreoffice." : " Tell the user this operation is unavailable, or retry later if the cause may be temporary; do not substitute system soffice, npx, or another converter." : error.code === "busy" ? " Retry after other document operations finish." : error.code === "output-too-large" && verb === "render" ? " Select fewer pages, a smaller range, or a lower dpi." : "";
	return new OfficeToolError(`cannot ${verb} "${path}": ${error.message}${hint}`, OFFICE_KIT_FAILURE_CODES[error.code], { cause: error });
}
/**
* Require the calling model route to declare image input. The route is the Session's latest request header
* configuration, falling back to the agent options; a model whose capability is unknown is refused.
*/
async function assertRenderRoute(ctx, agent, signal, displayPath) {
	const llm = ctx.get("llm");
	const header = agent.session.requestHeader()?.config;
	const model = header?.model ?? agent.options.model;
	const provider = header?.provider ?? agent.options.provider;
	if (llm === void 0 || provider === void 0 || model === void 0) throw new ToolContextUnavailableError(`cannot render "${displayPath}": the current model route could not be resolved`);
	const { inputModalities = [] } = await llm.resolveModelInfo(provider, model, signal);
	if (!inputModalities.includes("image")) throw new OfficeToolError(`cannot render "${displayPath}": model "${model}" does not accept images`, "MODEL_DOES_NOT_SUPPORT_IMAGES");
}
async function render(ctx, kit, config, agent, signal, args, target, source) {
	const path = ctx.fs.processPath(target);
	const attachments = ctx.get("attachments");
	if (attachments === void 0) throw new ToolContextUnavailableError(`cannot render "${target.displayPath}": no attachment service is mounted`);
	await assertRenderRoute(ctx, agent, signal, target.displayPath);
	const limits = attachments.imageLimits;
	let result;
	try {
		result = await kit.renderImages({
			extension: extensionOf(args.input),
			source,
			...args.pages === void 0 ? {} : { pages: args.pages },
			...args.sheet === void 0 ? {} : { sheet: args.sheet },
			...args.range === void 0 ? {} : { range: args.range },
			...args.dpi === void 0 ? {} : { dpi: args.dpi },
			...args.renderer === void 0 ? {} : { renderer: args.renderer },
			maxImages: Math.min(config.maxImages, limits.maxImagesPerMessage),
			maxPixels: Math.min(config.maxImagePixels, limits.maxImagePixels),
			maxDimension: Math.min(config.maxImageDimension, limits.maxImageDimension),
			maxBytes: Math.min(config.maxImageBytes, limits.maxMessageImageBytes)
		}, signal);
	} catch (error) {
		throw officeFailure("render", target.displayPath, error, args.renderer);
	}
	if (result.images.find((image) => image.png.byteLength > limits.maxImageBytes) !== void 0) throw new OfficeToolError(`cannot render "${target.displayPath}": an image exceeds the ${limits.maxImageBytes}-byte image limit; select a smaller range or a lower dpi`, "OFFICE_OUTPUT_TOO_LARGE");
	const stem = basename(target.displayPath);
	let refs;
	try {
		refs = await attachments.saveImages(result.images.map((image, index) => ({
			data: image.png,
			mediaType: "image/png",
			name: `${stem}-${index + 1}.png`
		})));
	} catch (error) {
		if (!attachments.isAttachmentError(error)) throw error;
		throw new AttachmentError(`cannot render "${target.displayPath}": ${error.message}`, error.code, { cause: error });
	}
	return {
		operation: "render",
		path,
		pageCount: result.pageCount,
		dpi: result.dpi,
		missingFonts: result.missingFonts,
		renderer: result.renderer,
		images: result.images.map((image, index) => {
			const ref = refs[index];
			const { mediaType } = ref;
			if (mediaType === "image/gif") throw new Error(`cannot render "${target.displayPath}": the attachment service stored a rendered PNG as GIF`);
			return {
				...image.page === void 0 ? {} : { page: image.page },
				...image.sheet === void 0 ? {} : { sheet: image.sheet },
				...image.range === void 0 ? {} : { range: image.range },
				attachmentId: ref.attachmentId,
				mediaType,
				bytes: ref.bytes,
				width: ref.width,
				height: ref.height,
				...ref.originalDimensions === void 0 ? {} : { originalDimensions: { ...ref.originalDimensions } }
			};
		})
	};
}
/**
* Output-store owner for a conversion: the root Session of the caller's subagent tree, so a subagent's output stays
* until the conversation that delegated it ends. Without the `subagents` service every Agent is its own root, and a
* caller whose tree root is already disposed owns its output itself.
*/
function outputOwner(ctx, agent) {
	const subagents = ctx.get("subagents");
	if (subagents === void 0) return agent.session.id;
	try {
		return subagents.rootOf(agent).session.id;
	} catch (error) {
		if (error instanceof SubagentError && error.code === "UNAUTHORIZED") return agent.session.id;
		throw error;
	}
}
async function convertFile(ctx, kit, agent, signal, operation, args, target, source) {
	const { format } = args;
	if (ctx.fs.processPathFromHostPath(kit.outputDirectory) === void 0) throw new OfficeToolError(`cannot ${operation} "${target.displayPath}": converted files are not available when the workspace is on a remote host`, "OFFICE_UNSUPPORTED_REMOTE_WORKSPACE");
	const extension = extensionOf(args.input);
	const stem = basename(target.displayPath).replace(/\.[^.]*$/u, "");
	const output = {
		owner: outputOwner(ctx, agent),
		name: `${stem}.${format}`
	};
	let result;
	try {
		result = operation === "convert" ? await kit.convertTo({
			extension,
			format,
			..."sheet" in args ? { sheet: args.sheet } : {},
			source,
			output
		}, signal) : await kit.recalculate({
			extension,
			format,
			source,
			output
		}, signal);
	} catch (error) {
		throw officeFailure(operation, target.displayPath, error);
	}
	return {
		operation,
		path: ctx.fs.processPath(target),
		file: ctx.fs.processPathFromHostPath(result.path),
		format,
		bytes: result.bytes,
		...result.pageCount === void 0 ? {} : { pageCount: result.pageCount },
		missingFonts: result.missingFonts
	};
}
//#endregion
export { Config, apply, inject, name };
