import { createRequire } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, mkdtemp, open, readdir, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, sep } from "node:path";
import z from "@deepseek-ai/schemastery";
import { dshHomePath } from "@deepseek-ai/dsh-home-paths";
import { brandString } from "@deepseek-ai/dsh-brand";
import { constants, lstatSync } from "node:fs";
import { Remote, RemoteError, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import { SubprocessExecutableNotFoundError } from "@deepseek-ai/dsh-subprocess";
//#region lib/types/locate.js
/** Locate LibreOffice Kit and its engine packages from the consumer's Kit installation without module hooks. */
/**
* Locate Kit for a consumer that loads it with a dynamic `import()`.
* @param lookupKitEntry - Consumer's Kit lookup; anchoring at the consumer, not this library, selects the installation the consumer uses.
* @returns `available` with the entry file URL and an engine resolver created by {@link createEnginePackageResolver},
* or `missing` when the lookup throws.
* @throws Node's error if a returned entry cannot be used by `createRequire`.
*/
function resolveKitModule(lookupKitEntry) {
	const located = lookupEntry(lookupKitEntry);
	if (located.kind === "missing") return located;
	return {
		kind: "available",
		entry: located.entry,
		resolveEnginePackage: createEnginePackageResolver(located.entry)
	};
}
/**
* Anchor engine resolution to the Kit entry actually used by the consumer, not this package's installation.
* Each returned callback retains its own Node resolver and installs no module hooks.
* @param kitEntry - Absolute Kit entry path or file URL, normally the consumer's `import.meta.resolve('@deepseek-ai/libreoffice-kit')`.
* @returns A callback for Kit's `resolveEnginePackage` option. Native paths map the first ASAR segment to its unpacked copy;
* WASM and paths outside archives stay unchanged. Kit validates the returned manifest and required engine assets.
* @throws Node's error if `kitEntry` cannot be used by `createRequire`.
* On invocation, the callback preserves Node errors for absent packages and other resolution failures.
* An installed package with an unresolvable manifest throws an incomplete-installation Error with the Node error as its cause,
* preventing engine fallback. Filesystem inspection errors propagate unchanged.
*/
function createEnginePackageResolver(kitEntry) {
	const fromKit = createRequire(kitEntry);
	return (name) => {
		let manifest;
		try {
			manifest = fromKit.resolve(`${name}/package.json`);
		} catch (error) {
			if (error instanceof Error && "code" in error && error.code === "MODULE_NOT_FOUND") {
				if ((fromKit.resolve.paths(name) ?? []).some((directory) => lstatSync(join(directory, name), { throwIfNoEntry: false }) !== void 0)) throw new Error(`Installed LibreOfficeKit package is incomplete: ${name}. Reinstall the package.`, { cause: error });
			}
			throw error;
		}
		return name === "@deepseek-ai/libreoffice-kit-wasm" ? manifest : unpackedPath(manifest);
	};
}
function lookupEntry(lookupKitEntry) {
	let entry;
	try {
		entry = lookupKitEntry();
	} catch (error) {
		return {
			kind: "missing",
			error
		};
	}
	return {
		kind: "found",
		entry: typeof entry === "string" ? entry : entry.href
	};
}
/**
* Map an ASAR path to its physical unpacked copy for native files read outside Electron's archive support.
* @param path - Filesystem path, including paths with Windows separators.
* @returns The path with its first `.asar` segment replaced by `.asar.unpacked`; already-unpacked paths stay unchanged.
*/
function unpackedPath(path) {
	return path.replace(/\.asar(?=[\\/]|$)/, ".asar.unpacked");
}
//#endregion
//#region lib/types/errors.js
/**
* Classified conversion failure; engine details stay in the cause. The same lowercase `code` is the
* `document-render/failed` reason the Office preview localizes, so its spelling is a wire value and a client
* localization key.
*/
var OfficeKitError = class extends Error {
	code;
	/**
	* @param code - category suitable for a conversion consumer.
	* @param message - diagnostic explaining the failed conversion.
	* @param options - underlying engine or filesystem failure.
	*/
	constructor(code, message, options) {
		super(message, options);
		this.code = code;
		this.name = "OfficeKitError";
	}
};
//#endregion
//#region lib/types/output.js
/** Read only bounded, regular output files created inside a private task directory. */
const PNG_SIGNATURE$1 = Buffer.from([
	137,
	80,
	78,
	71,
	13,
	10,
	26,
	10
]);
/**
* Refuse missing, link-shaped, oversized, and truncated output.
* @param path - kit output path in the provider-owned scratch directory.
* @param limit - inclusive byte limit.
* @param signal - conversion lifetime.
* @returns complete bytes independent of the scratch file.
* @throws {OfficeKitError} `invalid-output` for a non-regular or changing file and `output-too-large` above `limit`.
*/
async function readOutput(path, limit, signal) {
	signal.throwIfAborted();
	if (!(await lstat(path)).isFile()) throw new OfficeKitError("invalid-output", "The converter output is not a regular file.");
	const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
	try {
		const info = await file.stat();
		if (!info.isFile()) throw new OfficeKitError("invalid-output", "The converter output is not a regular file.");
		if (info.size > limit) throw new OfficeKitError("output-too-large", "The converter output exceeds its byte limit.");
		const bytes = Buffer.alloc(info.size + 1);
		let length = 0;
		while (length < bytes.length) {
			signal.throwIfAborted();
			const read = await file.read(bytes, length, bytes.length - length, null);
			if (read.bytesRead === 0) break;
			length += read.bytesRead;
		}
		signal.throwIfAborted();
		if (length > limit) throw new OfficeKitError("output-too-large", "The converter output exceeds its byte limit.");
		if (length !== info.size) throw new OfficeKitError("invalid-output", "The converter output changed while it was read.");
		return bytes.subarray(0, length);
	} finally {
		await file.close();
	}
}
/**
* Refuse missing, link-shaped, oversized, truncated, and non-PDF output.
* @param path - kit output path in the provider-owned scratch directory.
* @param limit - inclusive PDF byte limit.
* @param signal - conversion lifetime.
* @returns complete bytes independent of the scratch file.
*/
async function readPdf(path, limit, signal) {
	const pdf = await readOutput(path, limit, signal);
	if (!pdf.subarray(0, 8).toString("ascii").match(/^%PDF-\d\.\d/u) || !pdf.subarray(-1024).toString("ascii").trimEnd().endsWith("%%EOF")) throw new OfficeKitError("invalid-output", "The converter did not produce a complete PDF.");
	return pdf;
}
/**
* Refuse missing, link-shaped, oversized, and non-PNG image output.
* @param path - kit image path in the provider-owned scratch directory.
* @param limit - inclusive PNG byte limit.
* @param signal - rendering lifetime.
* @returns complete PNG bytes independent of the scratch file.
*/
async function readPng(path, limit, signal) {
	const png = await readOutput(path, limit, signal);
	if (!png.subarray(0, PNG_SIGNATURE$1.length).equals(PNG_SIGNATURE$1)) throw new OfficeKitError("invalid-output", "The converter did not produce a PNG image.");
	return png;
}
//#endregion
//#region lib/types/outputs.js
/** Private, bounded, Session-owned files for converted and recalculated Office outputs. */
/** Names {@link ownerDirectory} generates. */
const OWNER_DIRECTORY = /^session-[0-9a-f]{24}$/u;
/** Names of per-output directories, which `randomUUID()` generates. */
const OUTPUT_DIRECTORY = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
/** Directory name for one owner, independent of characters the owner id may contain. */
function ownerDirectory(owner) {
	return `session-${createHash("sha256").update(owner).digest("hex").slice(0, 24)}`;
}
/** Create an output's private directory and write its file, removing the directory when either step fails. */
async function writeOutput(directory, path, data) {
	try {
		await mkdir(directory, {
			recursive: true,
			mode: 448
		});
		await writeFile(path, data, {
			flag: "wx",
			mode: 384
		});
	} catch (error) {
		await rm(directory, {
			recursive: true,
			force: true
		});
		throw error;
	}
}
function isMissingPath(error) {
	return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}
/**
* Keeps each saved output in its own private directory under a per-owner directory. Files leave when their retention
* expires, when newer files need the byte budget, when their owner is released, and when the store is disposed. A file
* counts toward the byte budget until its deletion succeeds; a failed deletion is reported and retried by later
* eviction, release, and disposal. Only files this store saved are deleted, apart from a startup sweep of expired
* leftovers of earlier processes. The sweep considers only real directories, never links or junctions, whose names this
* store generates: `session-` and 24 lowercase hexadecimal digits under the root, and a lowercase UUID v4 below that.
*/
var OutputStore = class {
	options;
	warn;
	entries = /* @__PURE__ */ new Map();
	bytes = 0;
	disposed = false;
	sweep;
	saving = Promise.resolve();
	/** Deletions and releases in progress, awaited by disposal. */
	pending = /* @__PURE__ */ new Set();
	/**
	* @param options - root directory, retention, and byte budget.
	* @param warn - receives contained cleanup failures.
	*/
	constructor(options, warn) {
		this.options = options;
		this.warn = warn;
		this.sweep = this.sweepExpired();
	}
	/**
	* Save one output for an owner.
	* @param owner - opaque owner identity, such as a Session id.
	* @param name - file name shown to the consumer; only its final path component is used.
	* @param data - complete output bytes.
	* @returns the absolute path of the saved file.
	* @throws {OfficeKitError} `output-too-large` when the file alone exceeds the byte budget, and `unavailable` after
	* disposal or when retained files whose deletion failed leave too little of the budget.
	*/
	save(owner, name, data) {
		const saved = this.saving.then(() => this.saveNow(owner, name, data));
		this.saving = saved.catch((_failedSave) => void 0);
		return saved;
	}
	/** Saves run one at a time so the byte budget covers every retained file. */
	async saveNow(owner, name, data) {
		await this.sweep;
		if (this.disposed) throw new OfficeKitError("unavailable", "The document converter is unavailable.");
		if (data.byteLength > this.options.maxBytes) throw new OfficeKitError("output-too-large", `The output exceeds the ${this.options.maxBytes}-byte output store limit.`);
		for (const entry of [...this.entries.values()]) {
			if (this.bytes + data.byteLength <= this.options.maxBytes) break;
			await this.remove(entry);
		}
		if (this.bytes + data.byteLength > this.options.maxBytes) throw new OfficeKitError("unavailable", "Earlier outputs could not be deleted to make room for this output.");
		const directory = join(this.options.root, ownerDirectory(owner), randomUUID());
		const path = join(directory, basename(name));
		await writeOutput(directory, path, data).catch((error) => {
			if (!isMissingPath(error)) throw error;
			return writeOutput(directory, path, data);
		});
		const timer = setTimeout(() => {
			this.remove(entry);
		}, this.options.retentionMs);
		timer.unref();
		const entry = {
			path,
			directory,
			owner,
			bytes: data.byteLength,
			timer
		};
		this.entries.set(path, entry);
		this.bytes += data.byteLength;
		return path;
	}
	/**
	* Delete every file saved for an owner. Disposal waits for a release in progress.
	* @param owner - owner whose files are released.
	* @returns completion after deletion settles; failed deletions are reported and retained for retry.
	*/
	release(owner) {
		return this.track(this.releaseNow(owner));
	}
	async releaseNow(owner) {
		await Promise.all([...this.entries.values()].filter((entry) => entry.owner === owner).map((entry) => this.remove(entry)));
		await this.removeEmpty(join(this.options.root, ownerDirectory(owner)));
	}
	/**
	* Refuse further saves, wait for deletions and releases in progress, and delete every file this store saved,
	* retrying earlier failed deletions once more.
	* @returns completion after deletion settles; files that still cannot be deleted are reported.
	*/
	async dispose() {
		this.disposed = true;
		await this.sweep;
		await this.saving;
		await this.settle();
		const owners = new Set([...this.entries.values()].map((entry) => entry.owner));
		await Promise.all([...owners].map((owner) => this.release(owner)));
		await this.settle();
	}
	/** Wait until no deletion or release is in progress, including ones started while waiting. */
	async settle() {
		while (this.pending.size > 0) await Promise.all(this.pending);
	}
	/** Record a non-rejecting deletion or release as in progress until it settles. */
	track(operation) {
		this.pending.add(operation);
		const settled = () => {
			this.pending.delete(operation);
		};
		operation.then(settled, settled);
		return operation;
	}
	/**
	* Delete one saved file, sharing a deletion already in progress. The entry and its bytes leave the store only after
	* the deletion succeeds; a failure is reported and leaves the entry for a later retry.
	* @returns whether the file is gone.
	*/
	remove(entry) {
		if (entry.removal !== void 0) return entry.removal;
		if (this.entries.get(entry.path) !== entry) return Promise.resolve(true);
		clearTimeout(entry.timer);
		const removal = this.track(rm(entry.directory, {
			recursive: true,
			force: true
		}).then(() => {
			this.entries.delete(entry.path);
			this.bytes -= entry.bytes;
			return true;
		}, (error) => {
			this.warn(`office-kit: could not delete output ${entry.path}: ${String(error)}`);
			return false;
		}).finally(() => {
			delete entry.removal;
		}));
		entry.removal = removal;
		return removal;
	}
	async removeEmpty(directory) {
		try {
			await rmdir(directory);
		} catch (_notEmptyOrMissing) {}
	}
	/**
	* Delete output directories, including those of earlier processes, whose files are older than the retention. Only
	* real directories with store-generated names are considered; links, junctions, and other entries stay untouched.
	*/
	async sweepExpired() {
		const cutoff = Date.now() - this.options.retentionMs;
		for (const owner of await generatedDirectories(this.options.root, OWNER_DIRECTORY)) {
			for (const directory of await generatedDirectories(owner, OUTPUT_DIRECTORY)) try {
				if ((await lstat(directory)).mtimeMs < cutoff) await rm(directory, {
					recursive: true,
					force: true
				});
			} catch (error) {
				this.warn(`office-kit: could not sweep output ${directory}: ${String(error)}`);
			}
			await this.removeEmpty(owner);
		}
	}
};
/**
* List the real subdirectories of `directory` whose names match `name`.
* @param directory - directory to list; a missing or unreadable directory has none.
* @param name - names the store generates at this level.
* @returns absolute paths, excluding links, junctions, and non-directories.
*/
async function generatedDirectories(directory, name) {
	return (await readdir(directory, { withFileTypes: true }).catch((_missingDirectory) => [])).filter((entry) => entry.isDirectory() && name.test(entry.name)).map((entry) => join(directory, entry.name));
}
//#endregion
//#region lib/types/poppler.js
/**
* PDF rasterization with Poppler's `pdfinfo` and `pdftoppm` as short-lived subprocesses. The PDF reaches each process
* through stdin and `pdftoppm` returns PNG images through stdout, so no file is shared with the process and the
* subprocess provider's execution world needs no access to Host files. Each process receives argv only, never a shell
* command or a caller-supplied path, and is terminated and awaited before its call settles.
*/
/** Resolution used when a request omits `dpi`; equal to the LibreOffice Kit default. */
const DEFAULT_DPI = 144;
/** Retained stderr tail of one process, kept only as a failure cause. */
const STDERR_BYTES = 8192;
/** Retained pdfinfo stdout tail; the document properties precede `Pages:`, and only short fixed fields follow it. */
const PDFINFO_STDOUT_BYTES = 65536;
/** Bytes written to stdin before waiting for the process to read them. */
const STDIN_CHUNK_BYTES = 65536;
/** Termination grace for a canceled or timed-out process. */
const GRACE_MS = 2e3;
const PNG_SIGNATURE = Buffer.from([
	137,
	80,
	78,
	71,
	13,
	10,
	26,
	10
]);
/**
* Locate Poppler where the subprocess provider runs processes: the provider must exist and resolve both executables.
* Only a completed lookup that found no executable makes Poppler unavailable; every other lookup failure, such as an
* unreachable provider, keeps its own error so the caller can report the real cause.
* @param ctx - provider context holding the optional `subprocess` service.
* @param executables - configured executable names or absolute paths.
* @param signal - cancellation of executable lookup.
* @returns the resolved executables and their subprocess provider.
* @throws {OfficeKitError} `unavailable` when the provider is absent or an executable is not found; other lookup
* failures pass through unchanged, and cancellation rejects with its reason.
*/
async function locatePoppler(ctx, executables, signal) {
	const subprocess = ctx.get("subprocess");
	if (subprocess === void 0) throw new OfficeKitError("unavailable", "Poppler rendering requires the subprocess service.");
	try {
		const [pdftoppm, pdfinfo] = await Promise.all([subprocess.resolveExecutable(executables.pdftoppm, void 0, signal), subprocess.resolveExecutable(executables.pdfinfo, void 0, signal)]);
		return {
			subprocess,
			pdftoppm,
			pdfinfo
		};
	} catch (cause) {
		signal?.throwIfAborted();
		if (!(cause instanceof SubprocessExecutableNotFoundError)) throw cause;
		throw new OfficeKitError("unavailable", `Poppler was not found: ${cause.message} Install Poppler or configure poppler executable paths.`, { cause });
	}
}
/**
* Render selected PDF pages with Poppler under one deadline. One `pdfinfo` reads the page count, then one
* `pdftoppm -cropbox` renders each run of consecutive pages. Page dimensions are checked only after rendering, from
* each PNG header; Poppler renders inclusive page ranges and a check before rendering would send the whole PDF to one
* more process.
* @param tools - located Poppler executables.
* @param pdf - complete source bytes, written to each process's stdin.
* @param operation - selection, resolution, and complete-result limits.
* @param timeoutMs - deadline for every pdfinfo and pdftoppm process of this call.
* @param signal - caller cancellation; terminates the running process.
* @returns PNG images in ascending page order with the document's page count.
* @throws {OfficeKitError} `invalid-request` for a malformed or out-of-range selection, `output-too-large` above a
* count, pixel, dimension, or byte limit, `invalid-document` when Poppler cannot open the PDF, `invalid-output` for
* unexpected Poppler output, `timeout` past the deadline, and `failed` for other process failures; cancellation
* rejects with its reason.
*/
async function renderPdf(tools, pdf, operation, timeoutMs, signal) {
	const dpi = operation.dpi ?? DEFAULT_DPI;
	checkSelection(operation);
	const deadline = new AbortController();
	const timer = setTimeout(() => {
		deadline.abort(new OfficeKitError("timeout", `Poppler rendering exceeded ${timeoutMs} ms.`));
	}, timeoutMs);
	const run = AbortSignal.any([signal, deadline.signal]);
	try {
		const pageCount = parsePageCount(await runTool(tools, "pdfinfo", ["-"], pdf, run, PDFINFO_STDOUT_BYTES));
		const runs = contiguousRuns(selectPages(operation, pageCount));
		const images = [];
		let remaining = operation.maxBytes;
		for (const [first, last] of runs) {
			const splitter = new PngSplitter(remaining);
			await runTool(tools, "pdftoppm", [
				"-png",
				"-cropbox",
				"-r",
				String(dpi),
				"-f",
				String(first),
				"-l",
				String(last),
				"-"
			], pdf, run, async (stdout) => {
				for await (const chunk of stdout) splitter.push(chunk);
			});
			const pngs = splitter.finish();
			if (pngs.length !== last - first + 1) throw new OfficeKitError("invalid-output", `pdftoppm returned ${pngs.length} images for ${last - first + 1} pages.`);
			for (const [index, { png, width, height }] of pngs.entries()) {
				const page = first + index;
				if (width > operation.maxDimension || height > operation.maxDimension || width * height > operation.maxPixels) throw new OfficeKitError("output-too-large", `Page ${page} rendered at ${width}x${height} px, above maxPixels or maxDimension; reduce DPI or raise the image limits.`);
				remaining -= png.byteLength;
				images.push({
					png,
					width,
					height,
					page
				});
			}
		}
		return {
			kind: "images",
			images,
			pageCount,
			dpi,
			missingFonts: []
		};
	} catch (cause) {
		if (deadline.signal.aborted && !signal.aborted) throw deadline.signal.reason;
		throw cause;
	} finally {
		clearTimeout(timer);
	}
}
/**
* Refuse a selection with more pages than the image limit before any process starts. The model-facing tool owns the
* resolution range, page uniqueness, and worksheet-argument rules; a request that reaches this provider has already
* passed them.
*/
function checkSelection(operation) {
	const { pages } = operation;
	if (pages !== void 0 && pages.length > operation.maxImages) throw new OfficeKitError("output-too-large", "Selected page count exceeds maxImages.");
}
/** Ascending selected pages of a `pageCount`-page document. */
function selectPages(operation, pageCount) {
	if (pageCount < 1) throw new OfficeKitError("invalid-document", "The document contains no renderable pages.");
	if (operation.pages === void 0) {
		if (pageCount > operation.maxImages) throw new OfficeKitError("output-too-large", "Selected page count exceeds maxImages; select pages or raise the limit.");
		return Array.from({ length: pageCount }, (_, index) => index + 1);
	}
	const pages = [...operation.pages].sort((left, right) => left - right);
	if (Math.max(...pages) > pageCount) throw new OfficeKitError("invalid-request", `Selected page lies outside the ${pageCount}-page document.`);
	return pages;
}
/** Group distinct ascending pages into inclusive `[first, last]` ranges of consecutive pages. */
function contiguousRuns(pages) {
	const runs = [];
	for (const page of pages) {
		const last = runs.at(-1);
		if (last !== void 0 && last[1] + 1 === page) last[1] = page;
		else runs.push([page, page]);
	}
	return runs;
}
/**
* Read the page count from the last `Pages:` line. pdfinfo prints document properties such as Title before it, and a
* property value containing a newline can forge an earlier `Pages:` line; only fixed-format fields follow the real one.
*/
function parsePageCount(stdout) {
	const match = [...stdout.matchAll(/^Pages:\s+(\d+)\s*$/gmu)].at(-1);
	if (match === void 0) throw new OfficeKitError("invalid-output", "pdfinfo did not report the page count.");
	return Number(match[1]);
}
/**
* Split concatenated PNG streams at chunk boundaries as bytes arrive. Each image is a signature, an IHDR chunk, and
* further chunks through IEND; a chunk header or signature may span reads.
*/
var PngSplitter = class {
	maxBytes;
	images = [];
	parts = [];
	/** Signature or chunk header bytes collected so far. */
	header = Buffer.alloc(8);
	headerBytes = 0;
	/** Data and CRC bytes still to pass through for the current chunk. */
	chunkBytes = 0;
	chunkType = "";
	inImage = false;
	total = 0;
	/** @param maxBytes - inclusive limit of all bytes received. */
	constructor(maxBytes) {
		this.maxBytes = maxBytes;
	}
	/**
	* Consume the next stdout bytes.
	* @param data - bytes in stream order.
	* @throws {OfficeKitError} `output-too-large` once the total exceeds the limit and `invalid-output` for bytes that do not
	* form PNG images.
	*/
	push(data) {
		this.total += data.byteLength;
		if (this.total > this.maxBytes) throw new OfficeKitError("output-too-large", `The rendered images exceed the ${this.maxBytes}-byte limit.`);
		let offset = 0;
		while (offset < data.byteLength) {
			if (this.chunkBytes > 0) {
				const take = Math.min(this.chunkBytes, data.byteLength - offset);
				this.parts.push(data.subarray(offset, offset + take));
				offset += take;
				this.chunkBytes -= take;
				if (this.chunkBytes === 0 && this.chunkType === "IEND") this.completeImage();
				continue;
			}
			const take = Math.min(8 - this.headerBytes, data.byteLength - offset);
			data.copy(this.header, this.headerBytes, offset, offset + take);
			this.parts.push(data.subarray(offset, offset + take));
			offset += take;
			this.headerBytes += take;
			if (this.headerBytes === 8) this.readHeader();
		}
	}
	/**
	* End the stream.
	* @returns every complete image in stream order.
	* @throws {OfficeKitError} `invalid-output` when the stream ends inside an image.
	*/
	finish() {
		if (this.parts.length > 0) throw new OfficeKitError("invalid-output", "pdftoppm output ended inside a PNG image.");
		return this.images;
	}
	readHeader() {
		this.headerBytes = 0;
		if (!this.inImage) {
			if (!this.header.equals(PNG_SIGNATURE)) throw new OfficeKitError("invalid-output", "pdftoppm did not produce a PNG image.");
			this.inImage = true;
			this.chunkType = "";
			return;
		}
		const length = this.header.readUInt32BE(0);
		this.chunkType = this.header.toString("latin1", 4, 8);
		this.chunkBytes = length + 4;
	}
	completeImage() {
		const png = Buffer.concat(this.parts);
		this.parts = [];
		this.inImage = false;
		this.images.push({
			png,
			width: png.readUInt32BE(16),
			height: png.readUInt32BE(20)
		});
	}
};
/**
* Write `bytes` to a process's stdin, waiting whenever the stream asks the writer to, then close it. A stream error,
* such as EPIPE after the process stops reading, or a closed stream ends the write; the process's exit status then
* reports the outcome.
*/
async function feed(stdin, bytes) {
	const state = { stopped: false };
	const stop = new Promise((resolve) => {
		const end = () => {
			state.stopped = true;
			resolve();
		};
		stdin.on("error", end);
		stdin.once("close", end);
	});
	for (let offset = 0; offset < bytes.byteLength && !state.stopped; offset += STDIN_CHUNK_BYTES) if (!stdin.write(bytes.subarray(offset, offset + STDIN_CHUNK_BYTES))) await Promise.race([new Promise((resolve) => {
		stdin.once("drain", resolve);
	}), stop]);
	if (!state.stopped) stdin.end();
}
/**
* Run one Poppler process with `input` on stdin to completion. Text stdout is collected up to `stdout` bytes, or a
* reader consumes piped stdout while stdin is written. Settles only after the provider's managed range is empty,
* including after a reader failure or cancellation.
* @returns collected stdout text, or an empty string when a reader consumed it.
*/
async function runTool(tools, program, args, input, signal, stdout) {
	signal.throwIfAborted();
	const executable = tools[program];
	const handle = tools.subprocess.spawn({
		argv: [executable, ...args],
		cwd: dirname(executable),
		graceMs: GRACE_MS,
		signal,
		stdio: {
			stdin: "pipe",
			stdout: typeof stdout === "number" ? { maxBytes: stdout } : "pipe",
			stderr: { maxBytes: STDERR_BYTES }
		}
	});
	const stdin = handle.stdin;
	const feeding = feed(stdin, input);
	const exited = handle.done.then((outcome) => ({ outcome }), (error) => ({ error }));
	let settled;
	try {
		if (typeof stdout !== "number") await stdout(handle.stdout);
		settled = await exited;
	} finally {
		handle.terminate();
		await handle.waitForExit();
		stdin.destroy();
		await feeding;
	}
	if ("error" in settled) throw settled.error;
	signal.throwIfAborted();
	const { outcome } = settled;
	if (outcome.exitCode === 0) return handle.collected.stdout?.readFrom(0).text ?? "";
	const stderr = handle.collected.stderr?.readFrom(0).text ?? "";
	const status = outcome.exitCode ?? outcome.signal;
	const cause = /* @__PURE__ */ new Error(`${program} exited with ${status}: ${stderr.trim()}`);
	if (outcome.exitCode === 1) throw new OfficeKitError("invalid-document", "Poppler could not open the PDF.", { cause });
	throw new OfficeKitError("failed", `${program} failed with exit ${status}.`, { cause });
}
//#endregion
//#region lib/types/queue.js
/** Bounded source admission, shared content conversion, and caller-owned output delivery. */
/** Bytes a retained output occupies. */
function outputBytes(output) {
	switch (output.kind) {
		case "pdf": return output.pdf.byteLength;
		case "file": return output.data.byteLength;
		case "images": return output.images.reduce((sum, image) => sum + image.png.byteLength, 0);
		/* v8 ignore next -- OfficeOperationOutput is a closed union */
		default: return exhausted(output);
	}
}
/** Independent copy of every byte array and list in an output. */
function copyOutput(result) {
	switch (result.kind) {
		case "pdf": return {
			...result,
			pdf: Uint8Array.from(result.pdf),
			missingFonts: [...result.missingFonts]
		};
		case "file": return {
			...result,
			data: Uint8Array.from(result.data),
			missingFonts: [...result.missingFonts]
		};
		case "images": return {
			...result,
			missingFonts: [...result.missingFonts],
			images: result.images.map((image) => ({
				...image,
				png: Uint8Array.from(image.png)
			}))
		};
		/* v8 ignore next -- OfficeOperationOutput is a closed union */
		default: return exhausted(result);
	}
}
/* v8 ignore next 3 -- reached only through an unchecked closed-union member */
function exhausted(value) {
	throw new Error(`Unexpected Office output: ${JSON.stringify(value)}`);
}
/** One converter generation owns every queued source, conversion, reader, and retained PDF. */
var ConversionQueue = class {
	config;
	generation;
	convert;
	ready = /* @__PURE__ */ new Map();
	aliases = /* @__PURE__ */ new Map();
	sources = /* @__PURE__ */ new Map();
	digests = /* @__PURE__ */ new Map();
	queue = [];
	tasks = /* @__PURE__ */ new Set();
	jobs = /* @__PURE__ */ new Set();
	cachedBytes = 0;
	sourceBytes = 0;
	running = 0;
	background = 0;
	readers = 0;
	disposed = false;
	/**
	* @param config - validated queue, source, reader, and completed-result limits.
	* @param generation - provider lifetime; prevents reuse after engine or font replacement.
	* @param convert - executes one admitted conversion and settles after scratch cleanup.
	*/
	constructor(config, generation, convert) {
		this.config = config;
		this.generation = generation;
		this.convert = convert;
	}
	/**
	* Admit metadata before loading source bytes and share conversion across authorized readers.
	* @param request - already-authorized metadata and deferred bounded source read.
	* @param signal - this reader's cancellation; the final reader cancels shared work.
	* @returns independent output bytes; busy or canceled readers reject without releasing active engine capacity early.
	*/
	async read(request, signal) {
		return await this.readStored(request, signal);
	}
	async readStored(request, signal) {
		signal?.throwIfAborted();
		if (this.disposed) throw this.unavailable();
		if (request.source.bytes !== void 0 && request.source.bytes > this.config.maxInputBytes) throw new OfficeKitError("input-too-large", "The Office source exceeds maxInputBytes.");
		const operation = JSON.stringify(request.operation);
		const source = JSON.stringify([
			request.source.key,
			request.source.version,
			request.extension,
			operation
		]);
		const alias = this.aliases.get(source);
		const cached = alias === void 0 ? void 0 : this.ready.get(alias);
		if (cached !== void 0) {
			this.ready.delete(cached.cacheKey);
			this.ready.set(cached.cacheKey, cached);
			this.aliases.delete(source);
			this.aliases.set(source, cached.cacheKey);
			return this.copy(cached);
		}
		const readerLimit = request.priority === "background" ? this.config.maxReaders - 1 : this.config.maxReaders;
		if (this.readers >= readerLimit) throw this.busy();
		if (request.priority === "background" && this.config.maxBackgroundConversions === 0) throw this.busy();
		let job = this.sources.get(source);
		if (job === void 0) {
			if (this.queue.length >= this.config.maxQueuedJobs) {
				const obsolete = request.priority === "foreground" ? this.queue.find((item) => item.priority === "background") : void 0;
				if (obsolete === void 0) throw this.busy();
				this.fail(obsolete, this.busy());
			}
			job = {
				request,
				operation,
				priority: request.priority,
				controller: new AbortController(),
				readers: /* @__PURE__ */ new Set(),
				sources: new Set([source]),
				state: "queued"
			};
			this.sources.set(source, job);
			this.jobs.add(job);
			this.queue.push(job);
		}
		const shared = job;
		if (request.priority === "foreground") shared.priority = "foreground";
		this.readers++;
		const promise = new Promise((resolve, reject) => {
			const abort = () => {
				this.release(reader);
				const reason = signal?.reason;
				reject(reason instanceof Error ? reason : new Error("Office conversion cancelled", { cause: reason }));
				if (reader.job.readers.size === 0) this.cancel(reader.job);
				this.drain();
			};
			const reader = {
				job: shared,
				source,
				priority: request.priority,
				resolve,
				reject,
				cleanup: () => signal?.removeEventListener("abort", abort)
			};
			shared.readers.add(reader);
			signal?.addEventListener("abort", abort, { once: true });
		});
		this.drain();
		return promise;
	}
	/** Cancel all readers and wait until actual reads, conversions, and scratch cleanup finish. */
	async dispose() {
		this.disposed = true;
		for (const job of this.jobs) this.fail(job, this.unavailable());
		this.ready.clear();
		this.aliases.clear();
		this.cachedBytes = 0;
		await Promise.allSettled(this.tasks);
	}
	busy() {
		return new OfficeKitError("busy", "The document converter has reached its admission limit.");
	}
	unavailable() {
		return new OfficeKitError("unavailable", "The document converter is unavailable.");
	}
	copy(result) {
		return copyOutput(result);
	}
	release(reader) {
		reader.job.readers.delete(reader);
		if (reader.job.state === "queued") reader.job.priority = [...reader.job.readers].some((other) => other.priority === "foreground") ? "foreground" : "background";
		if (![...reader.job.readers].some((other) => other.source === reader.source)) {
			reader.job.sources.delete(reader.source);
			if (this.sources.get(reader.source) === reader.job) this.sources.delete(reader.source);
		}
		reader.cleanup();
		this.readers--;
	}
	cancel(job) {
		job.controller.abort();
		if (job.state === "queued") {
			this.queue.splice(this.queue.indexOf(job), 1);
			job.state = "finished";
			this.jobs.delete(job);
		}
	}
	fail(job, error) {
		for (const reader of job.readers) {
			this.release(reader);
			reader.reject(error);
		}
		this.cancel(job);
	}
	reservation(job) {
		return Math.max(1, job.request.source.bytes ?? this.config.maxInputBytes);
	}
	drain() {
		while (!this.disposed && this.running < this.config.maxConcurrentConversions) {
			const eligible = (job) => this.sourceBytes + this.reservation(job) <= this.config.maxSourceBytes && (job.priority === "foreground" || this.background < Math.min(this.config.maxBackgroundConversions, Math.max(1, this.config.maxConcurrentConversions - 1)));
			const foregroundWaiting = this.queue.some((item) => item.priority === "foreground");
			const job = this.queue.find((item) => (!foregroundWaiting || item.priority === "foreground") && eligible(item));
			if (job === void 0) return;
			this.queue.splice(this.queue.indexOf(job), 1);
			job.state = "running";
			const background = job.priority === "background";
			const reserved = this.reservation(job);
			this.running++;
			if (background) this.background++;
			this.sourceBytes += reserved;
			const task = this.execute(job, reserved).catch((error) => {
				this.fail(job, error);
			}).finally(() => {
				this.running--;
				if (background) this.background--;
				this.sourceBytes -= reserved;
				job.state = "finished";
				this.jobs.delete(job);
				this.tasks.delete(task);
				this.drain();
			});
			this.tasks.add(task);
		}
	}
	async execute(job, reserved) {
		const signal = job.controller.signal;
		signal.throwIfAborted();
		const input = await job.request.source.read(signal, reserved);
		signal.throwIfAborted();
		if (input.version !== job.request.source.version) throw new OfficeKitError("source-changed", "The source changed while waiting for conversion.");
		if (input.bytes.byteLength > reserved) throw new OfficeKitError("input-too-large", "The source exceeds its reserved read capacity.");
		const digest = createHash("sha256").update(job.request.extension).update("\0").update(job.operation).update("\0").update(input.bytes).digest("hex");
		const key = brandString(`${this.generation}:${digest}`);
		const cached = this.ready.get(key);
		if (cached !== void 0) {
			this.ready.delete(key);
			this.ready.set(key, cached);
			this.finish(job, cached);
			return;
		}
		const existing = this.digests.get(key);
		if (existing !== void 0 && !existing.controller.signal.aborted) {
			if (job.priority === "foreground") existing.priority = "foreground";
			for (const reader of job.readers) {
				reader.job = existing;
				existing.readers.add(reader);
			}
			job.readers.clear();
			for (const source of job.sources) {
				existing.sources.add(source);
				this.sources.set(source, existing);
			}
			job.sources.clear();
			return;
		}
		this.digests.set(key, job);
		try {
			const converted = await this.convert(input.bytes, job.request, signal);
			signal.throwIfAborted();
			const result = {
				...converted,
				cacheKey: key,
				generation: this.generation
			};
			this.retain(result);
			this.finish(job, result);
		} finally {
			if (this.digests.get(key) === job) this.digests.delete(key);
		}
	}
	finish(job, result) {
		for (const source of job.sources) this.sources.delete(source);
		if (this.ready.has(result.cacheKey)) for (const source of job.sources) {
			this.aliases.delete(source);
			this.aliases.set(source, result.cacheKey);
			while (this.aliases.size > this.config.maxSourceEntries) this.aliases.delete(this.aliases.keys().next().value);
		}
		for (const reader of job.readers) {
			this.release(reader);
			reader.resolve(this.copy(result));
		}
	}
	retain(result) {
		const bytes = outputBytes(result);
		if (bytes > this.config.maxCachedBytes) return;
		while (this.ready.size >= this.config.maxCachedEntries || this.cachedBytes + bytes > this.config.maxCachedBytes) {
			const [key, oldest] = this.ready.entries().next().value;
			this.ready.delete(key);
			this.cachedBytes -= outputBytes(oldest);
			for (const [source, digest] of this.aliases) if (digest === key) this.aliases.delete(source);
		}
		this.ready.set(result.cacheKey, result);
		this.cachedBytes += bytes;
	}
};
//#endregion
//#region lib/types/identity.js
/** Source locators and converter-owned identities for shared PDF reuse. */
/**
* Label an authorized source locator for pre-read deduplication.
* @param key - unambiguous encoding of authorization scope, execution world, and canonical path.
* @returns branded source locator; source authorization remains the caller's responsibility.
*/
function OfficeSourceKey(key) {
	return brandString(key);
}
/**
* Label a provider lifetime.
* @param value - unique generation created by the provider.
* @returns branded converter generation.
*/
function OfficeKitGeneration(value) {
	return brandString(value);
}
/**
* Label a converter-owned content identity.
* @param value - generation and content identity created by the provider.
* @returns branded conversion identity.
*/
function OfficeKitKey(value) {
	return brandString(value);
}
//#endregion
//#region lib/types/index.js
/**
* Host Office provider: reusable LibreOffice Kit converters, Poppler PDF rasterization through short-lived
* subprocesses, shared admission, and private disk input/output.
*/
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
const RENDERER = z.union(["libreoffice", "poppler"]);
/** Deployment defaults resolved before provider construction. */
const Config = z.object({
	maxConcurrentConversions: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(2),
	maxQueuedJobs: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(8),
	maxReaders: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(32),
	maxSourceBytes: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(104857600),
	maxBackgroundConversions: z.natural().min(0).max(Number.MAX_SAFE_INTEGER).default(1),
	maxCachedEntries: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(8),
	maxCachedBytes: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(134217728),
	maxSourceEntries: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(64),
	outputDirectory: z.string().min(1).default(dshHomePath("office-kit", "outputs")),
	outputRetentionMs: z.natural().min(1).max(2147483647).default(1440 * 60 * 1e3),
	maxOutputStoreBytes: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(512 * 1024 * 1024),
	timeoutMs: z.natural().min(1).max(2147483647).default(6e4),
	maxInputBytes: z.natural().min(1).max(Number.MAX_SAFE_INTEGER - 1).default(50 * 1024 * 1024),
	maxOutputBytes: z.natural().min(1).max(Number.MAX_SAFE_INTEGER - 1).default(100 * 1024 * 1024),
	maxImageResolution: z.natural().min(1).max(2147483647).default(192),
	maxArchiveEntries: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(1e4),
	maxUncompressedBytes: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(250 * 1024 * 1024),
	fontDirectories: z.array(z.string().min(1)).extra("default", void 0),
	fontFallbacks: z.array(z.array(z.string().pattern(/\S/)).min(2)).extra("default", void 0),
	maxFontFiles: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(2e4),
	maxFontFileBytes: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(256 * 1024 * 1024),
	maxLoadedFontBytes: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(512 * 1024 * 1024),
	renderers: z.object({
		office: z.array(RENDERER).min(1).default(["libreoffice"]),
		pdf: z.array(RENDERER).min(1).default(["poppler", "libreoffice"])
	}),
	poppler: z.object({
		pdftoppm: z.string().min(1).default("pdftoppm"),
		pdfinfo: z.string().min(1).default("pdfinfo")
	})
});
const KIT_INSTALL_HINT = "This deployment does not provide LibreOffice Kit; install or enable it as this deployment requires, then retry.";
/** A provider lifetime owns all converters, Poppler processes, queued calls, and temporary files. */
let OfficeKit = (() => {
	let _classSuper = TypertRemoteService;
	let _instanceExtraInitializers = [];
	let _render_decorators;
	let _getGeneration_decorators;
	return class OfficeKit extends _classSuper {
		static {
			const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
			_render_decorators = [Remote];
			_getGeneration_decorators = [Remote("generation")];
			__esDecorate(this, null, _render_decorators, {
				kind: "method",
				name: "render",
				static: false,
				private: false,
				access: {
					has: (obj) => "render" in obj,
					get: (obj) => obj.render
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _getGeneration_decorators, {
				kind: "method",
				name: "getGeneration",
				static: false,
				private: false,
				access: {
					has: (obj) => "getGeneration" in obj,
					get: (obj) => obj.getGeneration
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
		config = __runInitializers(this, _instanceExtraInitializers);
		static Config = Config;
		/** Changes whenever engine, font, or conversion configuration is replaced. */
		generation = brandString(randomUUID());
		/** Absolute Host directory holding converted and recalculated files; consumers check that their execution world reads it. */
		outputDirectory;
		remoteLifetime = new AbortController();
		remoteRequests = /* @__PURE__ */ new Set();
		slots = [];
		queue;
		outputs;
		options;
		loadedKit;
		loadedEditor;
		reportedKitFailures = /* @__PURE__ */ new Set();
		/**
		* @param ctx - owning Host context.
		* @param config - resolved rendering, font, and concurrency limits.
		*/
		constructor(ctx, config) {
			super(ctx, "officeKit");
			this.config = config;
			if (config.fontDirectories?.some((path) => !isAbsolute(path))) throw new Error("fontDirectories must contain absolute paths.");
			if (config.maxSourceBytes < config.maxInputBytes) throw new Error("maxSourceBytes must be at least maxInputBytes.");
			if (!isAbsolute(config.outputDirectory)) throw new Error("outputDirectory must be an absolute path.");
			for (const [type, renderers] of Object.entries(config.renderers)) if (new Set(renderers).size !== renderers.length) throw new Error(`renderers.${type} must not repeat a renderer.`);
			if (config.renderers.office.includes("poppler")) throw new Error("renderers.office must not include poppler, which renders only pdf.");
			const { fontDirectories, fontFallbacks, timeoutMs, maxInputBytes, maxOutputBytes, maxImageResolution, maxArchiveEntries, maxUncompressedBytes, maxFontFiles, maxFontFileBytes, maxLoadedFontBytes } = config;
			this.options = {
				timeoutMs,
				maxInputBytes,
				maxOutputBytes,
				maxImageResolution,
				maxArchiveEntries,
				maxUncompressedBytes,
				maxFontFiles,
				maxFontFileBytes,
				maxLoadedFontBytes,
				...fontDirectories === void 0 ? {} : { fontDirectories },
				...fontFallbacks === void 0 ? {} : { fontFallbacks }
			};
			this.queue = new ConversionQueue(config, this.generation, (bytes, request, signal) => this.runOperation(bytes, request, signal));
			this.outputDirectory = config.outputDirectory;
			this.outputs = new OutputStore({
				root: config.outputDirectory,
				retentionMs: config.outputRetentionMs,
				maxBytes: config.maxOutputStoreBytes
			}, ctx.logger.warn.bind(ctx.logger));
			ctx.on("session/disposed", (session) => {
				this.outputs.release(session.id);
			});
			ctx.effect(() => async () => {
				this.remoteLifetime.abort();
				await this.queue.dispose();
				await this.outputs.dispose();
				await Promise.allSettled(this.remoteRequests);
				const failures = (await Promise.allSettled(this.slots.map(async (slot) => {
					await (await slot.converter)?.dispose();
				}))).filter((result) => result.status === "rejected");
				if (failures.length > 0) throw new AggregateError(failures.map((result) => result.reason), "LibreOffice converter disposal failed.");
			});
		}
		/**
		* Convert Office bytes to PDF without modifying the source or writing Session events.
		* @param request - authorized metadata and deferred bounded source read.
		* @param signal - caller cancellation; provider disposal also stops active work.
		* @returns caller-owned PDF bytes after conversion and scratch cleanup settle; canceled readers reject independently.
		* @throws {OfficeKitError} Invalid input, unusable output, or engine failure; cancellation rejects with its reason.
		*/
		async convert(request, signal) {
			const { kind: _kind, ...result } = await this.queue.read({
				...request,
				operation: { kind: "pdf" }
			}, signal);
			return result;
		}
		/**
		* Render selected pages, slides, or worksheet areas of one document as PNG images. Requests share the admission
		* queue, concurrency, source-byte reservation, and cache with previews, and run at foreground priority. The backend
		* is chosen before admission: `request.renderer` exclusively, otherwise the first available entry of the configured
		* `renderers` order, where the last entry is used without an availability check. A backend that fails after it
		* starts rejects without trying another. Poppler renders without a LibreOffice converter slot.
		* @param request - authorized metadata, deferred bounded source read, selection, backend, and complete-result limits.
		* @param signal - caller cancellation; provider disposal also stops active work.
		* @returns caller-owned images in document order whose count, per-image size, and total bytes satisfy the limits,
		* with the backend that rendered them.
		* @throws {OfficeKitError} `unsupported-format` for `poppler` with non-PDF input, `unavailable` when the requested
		* or last configured backend cannot run, `invalid-request` for a selection the engine rejects, `output-too-large`
		* when the selection exceeds a limit, and the other conversion codes; cancellation rejects with its reason.
		*/
		async renderImages(request, signal) {
			const { extension, source, pages, sheet, range, dpi, maxImages, maxPixels, maxDimension, maxBytes } = request;
			const renderer = await this.resolveRenderer(extension, request.renderer, signal);
			const result = await this.queue.read({
				extension,
				priority: "foreground",
				source,
				operation: {
					kind: "images",
					renderer,
					...pages === void 0 ? {} : { pages: [...pages] },
					...sheet === void 0 ? {} : { sheet },
					...range === void 0 ? {} : { range },
					...dpi === void 0 ? {} : { dpi },
					maxImages,
					maxPixels,
					maxDimension,
					maxBytes
				}
			}, signal);
			return {
				images: result.images,
				pageCount: result.pageCount,
				dpi: result.dpi,
				missingFonts: result.missingFonts,
				renderer
			};
		}
		/** Select the rendering backend for one request; see {@link renderImages}. */
		async resolveRenderer(extension, requested, signal) {
			signal?.throwIfAborted();
			if (requested !== void 0) {
				if (requested === "poppler" && extension !== "pdf") throw new OfficeKitError("unsupported-format", "The poppler renderer accepts only pdf input.");
				const unavailable = await this.unavailableRenderer(requested, signal);
				if (unavailable !== void 0) throw unavailable;
				return requested;
			}
			const candidates = extension === "pdf" ? this.config.renderers.pdf : this.config.renderers.office;
			for (const candidate of candidates.slice(0, -1)) if (await this.unavailableRenderer(candidate, signal) === void 0) return candidate;
			return candidates[candidates.length - 1];
		}
		/**
		* Check whether `renderer` can start on this Host.
		* @returns undefined when it can, otherwise the `unavailable` failure; cancellation rejects with its reason.
		*/
		async unavailableRenderer(renderer, signal) {
			try {
				switch (renderer) {
					case "libreoffice":
						await this.loadKit();
						return;
					case "poppler":
						await locatePoppler(this.ctx, this.config.poppler, signal);
						return;
					/* v8 ignore next -- DocumentRenderer is a closed union */
					default: throw new Error(`Unexpected Office renderer: ${JSON.stringify(renderer)}`);
				}
			} catch (error) {
				signal?.throwIfAborted();
				return error;
			}
		}
		/**
		* Convert one document to another format at foreground priority, sharing admission, concurrency, and cache with
		* previews, and save the result in the provider's output store.
		* @param request - authorized metadata, deferred bounded source read, target format, and output owner and name.
		* @param signal - caller cancellation; provider disposal also stops active work.
		* @returns the saved file's absolute Host path and size; the file is deleted after `outputRetentionMs`, when older
		* outputs need `maxOutputStoreBytes`, when the Session whose id is `output.owner` is disposed, or when the provider is disposed.
		* @throws {OfficeKitError} `invalid-request` for a format or sheet the engine rejects and the other conversion
		* codes; cancellation rejects with its reason.
		*/
		async convertTo(request, signal) {
			const { extension, source, format, sheet, output } = request;
			return this.saveFile(output, await this.queue.read({
				extension,
				priority: "foreground",
				source,
				operation: {
					kind: "convert",
					format,
					...sheet === void 0 ? {} : { sheet }
				}
			}, signal), signal);
		}
		/**
		* Recalculate every formula of one workbook at foreground priority and save formulas with refreshed cached results, sharing admission,
		* concurrency, and cache with previews, and save the workbook in the provider's output store. This does not validate
		* formulas or business data.
		* @param request - authorized workbook metadata, deferred bounded source read, output format, and output owner and name.
		* @param signal - caller cancellation; provider disposal also stops active work.
		* @returns the saved workbook's absolute Host path and size, retained like {@link convertTo} outputs.
		* @throws {OfficeKitError} Invalid input, unusable output, or engine failure; cancellation rejects with its reason.
		*/
		async recalculate(request, signal) {
			const { extension, source, format, output } = request;
			return this.saveFile(output, await this.queue.read({
				extension,
				priority: "foreground",
				source,
				operation: {
					kind: "recalculate",
					format
				}
			}, signal), signal);
		}
		async saveFile(output, result, signal) {
			signal?.throwIfAborted();
			return {
				path: await this.outputs.save(output.owner, output.name, result.data),
				bytes: result.data.byteLength,
				...result.pageCount === void 0 ? {} : { pageCount: result.pageCount },
				missingFonts: result.missingFonts
			};
		}
		/**
		* Inspect installed LibreOffice Kit runtime metadata without starting an engine.
		* @returns Runtime metadata when Kit and an engine are available; `undefined` when the provider is disposed,
		* Kit is missing or unloadable, or Kit reports its runtime unavailable (each distinct failure is logged once).
		* @throws Unexpected discovery or non-`unavailable` Kit errors.
		*/
		async discoverRuntime() {
			if (this.remoteLifetime.signal.aborted) return void 0;
			const kit = await this.loadKit().catch(() => void 0);
			if (kit === void 0) return void 0;
			try {
				return await kit.module.discoverRuntime({ resolveEnginePackage: kit.resolveEnginePackage });
			} catch (cause) {
				if (cause instanceof kit.module.ConversionError && cause.code === "unavailable") {
					this.unavailableKit("LibreOffice Kit reported its runtime unavailable.", cause);
					return;
				}
				throw cause;
			}
		}
		/**
		* Open an interactive native Office document through the provider's Kit installation without using the conversion
		* queue or cache. The caller owns the returned document and must call `close()` when finished.
		* @param request - Document bytes, format, rendering backend, cancellation signal, progress callback, and optional
		* per-document limit overrides applied on top of this provider's configured Kit font and archive settings.
		* @returns Caller-owned interactive editor document.
		* @throws {OfficeKitError} `unavailable` when the provider is disposed or Kit cannot be loaded; cancellation
		* rejects with its signal reason; engine opening failures propagate from Kit.
		*/
		async openDocument(request) {
			const checkActive = () => {
				if (this.remoteLifetime.signal.aborted) throw new OfficeKitError("unavailable", "Office kit has been disposed.");
				request.signal?.throwIfAborted();
			};
			checkActive();
			const { resolveEnginePackage } = await this.loadKit();
			checkActive();
			const { openDocument } = await this.loadEditor();
			checkActive();
			return openDocument({
				...request,
				options: {
					...this.options,
					...request.options,
					resolveEnginePackage
				}
			});
		}
		/**
		* Read and convert one Office file using the Session's ordinary filesystem authorization.
		* @param workspaceFileScope - Session header lookup shared with workspaceFiles.
		* @param path - absolute or workspace-relative Office path.
		* @param priority - foreground preview or speculative background work.
		* @param signal - Remote cancellation; disposal also cancels outstanding reads and conversions.
		* @returns complete PDF bytes with original source identity and missing font families.
		*/
		async render(workspaceFileScope, path, priority, signal) {
			const upstream = AbortSignal.any([signal, this.remoteLifetime.signal]);
			const operation = this.renderFile(workspaceFileScope, path, priority, upstream);
			this.remoteRequests.add(operation);
			try {
				return await operation;
			} finally {
				this.remoteRequests.delete(operation);
			}
		}
		/**
		* Read the current rendering generation before reusing a Client PDF.
		* @param signal - Remote caller cancellation.
		* @returns provider lifetime, replaced with rendering, font, or engine configuration.
		*/
		getGeneration(signal) {
			signal.throwIfAborted();
			return this.generation;
		}
		async renderFile(scope, path, priority, signal) {
			try {
				signal.throwIfAborted();
				const extension = extname(path).slice(1).toLowerCase();
				if (extension !== "doc" && extension !== "docx" && extension !== "xls" && extension !== "xlsx" && extension !== "ppt" && extension !== "pptx") throw new OfficeKitError("unsupported-format", "The path must end in doc, docx, xls, xlsx, ppt, or pptx.");
				const files = this.ctx.get("workspaceFiles");
				const fs = this.ctx.get("fs");
				if (files === void 0 || fs === void 0) throw new OfficeKitError("unavailable", "Office file rendering requires workspaceFiles and fs.");
				const authorized = await files.readBytes(scope, path, { range: {
					offset: 0,
					length: 1
				} }, signal);
				const source = await files.stat(scope, path, signal);
				const assertUnchanged = (current) => {
					if (current.absolutePath !== source.absolutePath || current.version !== source.version) throw new OfficeKitError("source-changed", "The source changed.");
				};
				assertUnchanged(authorized);
				signal.throwIfAborted();
				const result = await this.convert({
					extension,
					priority,
					source: {
						key: brandString(JSON.stringify([
							scope.sessionId,
							scope.workspaceRoot,
							source.absolutePath
						])),
						version: source.version,
						...source.bytes === void 0 ? {} : { bytes: source.bytes },
						read: async (upstream, maxBytes) => {
							const target = await fs.resolve(source.absolutePath, { signal: upstream });
							const info = await fs.stat(target, upstream);
							if (info === void 0 || info.type !== "file") throw new OfficeKitError("source-changed", "The source changed.");
							assertUnchanged({
								absolutePath: fs.processPath(target),
								version: info.version
							});
							const bytes = await fs.readBytes(target, upstream, maxBytes).catch(async (cause) => {
								if (typeof cause === "object" && cause !== null && "code" in cause && cause.code === "FS_TOO_LARGE") {
									assertUnchanged(await files.stat(scope, path, upstream));
									throw new OfficeKitError("input-too-large", "The source exceeds the reserved byte capacity.", { cause });
								}
								throw cause;
							});
							upstream.throwIfAborted();
							assertUnchanged(await files.stat(scope, path, upstream));
							return {
								bytes,
								version: source.version
							};
						}
					}
				}, signal);
				signal.throwIfAborted();
				return {
					absolutePath: source.absolutePath,
					version: source.version,
					offset: 0,
					eof: true,
					bytes: result.pdf.byteLength,
					data: result.pdf,
					missingFonts: result.missingFonts,
					generation: result.generation
				};
			} catch (cause) {
				if (signal.aborted) throw new RemoteError("gateway/cancelled", "The document preview was cancelled.", {}, { cause });
				if (cause instanceof OfficeKitError) throw new RemoteError("document-render/failed", "Office conversion failed.", { reason: cause.code }, { cause });
				throw cause;
			}
		}
		/**
		* Locate and import Kit for a converter. A successful import is reused for the provider lifetime; a missing or
		* unloadable Kit rejects as `unavailable` without being retained, so the next converter request locates Kit again.
		*/
		loadKit() {
			if (this.loadedKit !== void 0) return this.loadedKit;
			const loading = this.importKit();
			this.loadedKit = loading;
			loading.catch(() => {
				delete this.loadedKit;
			});
			return loading;
		}
		async importEntry(lookup, subject) {
			const kit = resolveKitModule(lookup);
			if (kit.kind === "missing") throw this.unavailableKit(`${subject} is not installed.`, kit.error);
			try {
				return {
					module: await import(kit.entry),
					resolveEnginePackage: kit.resolveEnginePackage
				};
			} catch (cause) {
				throw this.unavailableKit(`${subject} could not be loaded.`, cause);
			}
		}
		async importKit() {
			const { module, resolveEnginePackage } = await this.importEntry(() => import.meta.resolve("@deepseek-ai/libreoffice-kit"), "LibreOffice Kit");
			return {
				module,
				resolveEnginePackage
			};
		}
		/**
		* Locate and import Kit's interactive editor entry lazily. A successful import is reused for the provider lifetime;
		* a missing or unloadable entry rejects as `unavailable` without being retained, so a later open retries.
		*/
		loadEditor() {
			if (this.loadedEditor !== void 0) return this.loadedEditor;
			const loading = this.importEditor();
			this.loadedEditor = loading;
			loading.catch(() => {
				delete this.loadedEditor;
			});
			return loading;
		}
		async importEditor() {
			const { module } = await this.importEntry(() => import.meta.resolve("@deepseek-ai/libreoffice-kit/editor"), "LibreOffice Kit editor");
			return { openDocument: module.openDocument };
		}
		/** Classify a Kit failure as `unavailable`, logging each distinct message and cause once per provider lifetime. */
		unavailableKit(message, cause) {
			const error = new OfficeKitError("unavailable", `${message} ${KIT_INSTALL_HINT}`, { cause });
			const key = `${message}\n${cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause)}`;
			if (!this.reportedKitFailures.has(key)) {
				this.reportedKitFailures.add(key);
				this.ctx.logger.warn(error);
			}
			return error;
		}
		async runOperation(bytes, request, signal) {
			signal.throwIfAborted();
			const { operation } = request;
			if (operation.kind === "images" && operation.renderer === "poppler") return this.runPoppler(bytes, operation, signal);
			let slot = this.slots.find((candidate) => !candidate.busy);
			if (slot === void 0) {
				slot = { busy: false };
				this.slots.push(slot);
			}
			slot.busy = true;
			let directory;
			try {
				if (slot.converter === void 0) slot.converter = this.loadKit().then(({ module, resolveEnginePackage }) => module.createConverter({
					...this.options,
					resolveEnginePackage
				})).catch((error) => {
					delete slot.converter;
					throw error;
				});
				const converter = await slot.converter;
				signal.throwIfAborted();
				directory = await mkdtemp(join(tmpdir(), "dsh-office-kit-"));
				const inputPath = join(directory, `source.${request.extension}`);
				await writeFile(inputPath, bytes, {
					flag: "wx",
					mode: 384,
					signal
				});
				signal.throwIfAborted();
				const output = await this.runEngine(converter, inputPath, directory, request.operation, signal);
				signal.throwIfAborted();
				return output;
			} catch (cause) {
				signal.throwIfAborted();
				if (cause instanceof OfficeKitError) throw cause;
				if (cause instanceof TypeError || cause instanceof RangeError) throw new OfficeKitError("invalid-request", cause.message, { cause });
				const code = typeof cause === "object" && cause !== null && "code" in cause ? cause.code : void 0;
				switch (code) {
					case "input-too-large":
					case "output-too-large":
					case "invalid-document":
					case "unsupported-format":
					case "invalid-output":
					case "timeout":
					case "unavailable": throw new OfficeKitError(code, cause instanceof Error ? cause.message : "LibreOffice conversion failed.", { cause });
					default: throw new OfficeKitError("failed", "LibreOffice conversion failed.", { cause });
				}
			} finally {
				try {
					if (directory !== void 0) await rm(directory, {
						recursive: true,
						force: true
					});
				} finally {
					slot.busy = false;
				}
			}
		}
		/**
		* Render PDF pages with Poppler subprocesses through stdin and stdout, without a converter slot. Cancellation and
		* provider disposal terminate the running process; the call settles after it exits.
		*/
		async runPoppler(bytes, operation, signal) {
			try {
				return await renderPdf(await locatePoppler(this.ctx, this.config.poppler, signal), bytes, operation, this.config.timeoutMs, signal);
			} catch (cause) {
				signal.throwIfAborted();
				if (cause instanceof OfficeKitError) throw cause;
				throw new OfficeKitError("failed", "Poppler rendering failed.", { cause });
			}
		}
		/** Run one engine operation in a private scratch directory and read its complete, bounded output. */
		async runEngine(converter, inputPath, directory, operation, signal) {
			switch (operation.kind) {
				case "pdf": {
					const outputPath = join(directory, "converted.pdf");
					const result = await converter.render({
						inputPath,
						outputPath
					}, signal);
					return {
						kind: "pdf",
						pdf: await this.readFile(outputPath, "pdf", signal),
						missingFonts: result.missingFonts
					};
				}
				case "convert":
				case "recalculate": {
					const outputPath = join(directory, `output.${operation.format}`);
					const result = operation.kind === "convert" ? await converter.convert({
						inputPath,
						outputPath,
						...operation.sheet === void 0 ? {} : { sheet: operation.sheet }
					}, signal) : await converter.recalculate({
						inputPath,
						outputPath
					}, signal);
					return {
						kind: "file",
						data: await this.readFile(outputPath, operation.format, signal),
						...result.pageCount === void 0 ? {} : { pageCount: result.pageCount },
						missingFonts: result.missingFonts
					};
				}
				case "images": return this.renderPng(converter, inputPath, directory, operation, signal);
				/* v8 ignore next -- OfficeOperation is a closed union */
				default: throw new Error(`Unexpected Office operation: ${JSON.stringify(operation)}`);
			}
		}
		async readFile(path, format, signal) {
			try {
				return format === "pdf" ? await readPdf(path, this.config.maxOutputBytes, signal) : await readOutput(path, this.config.maxOutputBytes, signal);
			} catch (cause) {
				if (cause instanceof OfficeKitError) throw cause;
				throw new OfficeKitError("invalid-output", "The converter output could not be read.", { cause });
			}
		}
		async renderPng(converter, inputPath, directory, operation, signal) {
			const outputDir = join(directory, "images");
			const result = await converter.renderImages({
				inputPath,
				outputDir,
				...operation.pages === void 0 ? {} : { pages: operation.pages },
				...operation.sheet === void 0 ? {} : { sheet: operation.sheet },
				...operation.range === void 0 ? {} : { range: operation.range },
				...operation.dpi === void 0 ? {} : { dpi: operation.dpi },
				maxPages: operation.maxImages,
				maxPixels: operation.maxPixels,
				maxDimension: operation.maxDimension
			}, signal);
			const declared = result.images.reduce((sum, image) => sum + image.byteLength, 0);
			if (declared > operation.maxBytes) throw new OfficeKitError("output-too-large", `The rendered images total ${declared} bytes, above the ${operation.maxBytes}-byte limit.`);
			const images = [];
			let remaining = operation.maxBytes;
			for (const image of [...result.images].sort((left, right) => left.index - right.index)) {
				const within = relative(outputDir, image.path);
				if (within === "" || within === ".." || within.startsWith(`..${sep}`) || isAbsolute(within)) throw new OfficeKitError("invalid-output", "The converter reported an image outside its output directory.");
				let png;
				try {
					png = await readPng(image.path, remaining, signal);
				} catch (cause) {
					if (cause instanceof OfficeKitError) throw cause;
					throw new OfficeKitError("invalid-output", "The rendered image could not be read.", { cause });
				}
				remaining -= png.byteLength;
				images.push({
					png,
					width: image.width,
					height: image.height,
					...image.page === void 0 ? {} : { page: image.page },
					...image.sheet === void 0 ? {} : { sheet: image.sheet },
					...image.range === void 0 ? {} : { range: image.range }
				});
			}
			return {
				kind: "images",
				images,
				pageCount: result.pageCount,
				dpi: result.dpi,
				missingFonts: result.missingFonts
			};
		}
	};
})();
//#endregion
export { Config, OfficeKit, OfficeKit as default, OfficeKitError, OfficeKitGeneration, OfficeKitKey, OfficeSourceKey };
