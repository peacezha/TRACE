import { createHash, randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { Service } from "@deepseek-ai/cordis";
import z from "@deepseek-ai/schemastery";
import { dshCachePath } from "@deepseek-ai/dsh-home-paths";
import { BUNDLED_SKILL_RANK, isSkillName } from "@deepseek-ai/dsh-skill";
import { MAX_TIMER_DELAY_MS } from "@deepseek-ai/dsh-timeout";
import { parse } from "yaml";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
//#region lib/types/archive.js
/** Download one upstream skill set from a GitHub commit archive: kept files, path checks, the size bound, and the digest. */
/** Entry types read as regular files. */
const FILE_TYPES = new Set([
	"File",
	"OldFile",
	"ContiguousFile"
]);
/** Whether a slash-separated path relative to the repository root is one of the selection's kept files. */
function isKept(selection, path) {
	return path === selection.license || path.startsWith(`${selection.directory}/`) && !selection.exclude.includes(path);
}
/**
* Read the kept files of a commit archive whose entries all sit under one top-level directory.
* @param archive - the gzip tarball.
* @param selection - which files to keep.
* @param maxBytes - the most bytes the kept files may hold; reading stops at the entry that exceeds it.
* @returns the kept files keyed by their path relative to the repository root.
* @throws when an entry path is empty, `.`, `..`, or holds a backslash (on Windows node-tar has already turned backslashes
*   into slashes, so the segments they separate are checked instead), entries sit under more than one top-level
*   directory, a kept path is not a regular file or appears twice, the kept files exceed `maxBytes`, the license file is
*   missing, or the archive is malformed.
*/
async function readArchive(archive, selection, maxBytes) {
	const files = /* @__PURE__ */ new Map();
	const seen = /* @__PURE__ */ new Set();
	let root;
	let bytes = 0;
	let failure;
	const fail = (error) => {
		failure ??= error;
		archive.destroy(failure);
	};
	const { t: list } = await import("tar");
	const parser = list({
		strict: true,
		onReadEntry: (entry) => {
			if (failure !== void 0) return;
			const segments = entry.path.replace(/\/$/u, "").split("/");
			if (segments.some((segment) => segment === "" || segment === "." || segment === ".." || segment.includes("\\"))) {
				fail(/* @__PURE__ */ new Error(`the archive holds the unsafe path ${entry.path}`));
				return;
			}
			const [top, ...rest] = segments;
			root ??= top;
			if (top !== root) {
				fail(/* @__PURE__ */ new Error(`the archive holds ${entry.path} outside its top-level directory ${String(root)}`));
				return;
			}
			const path = rest.join("/");
			if (rest.length === 0 || !isKept(selection, path) || entry.type === "Directory") return;
			if (!FILE_TYPES.has(entry.type)) {
				fail(/* @__PURE__ */ new Error(`the archive holds ${path} as a ${entry.type}, not a regular file`));
				return;
			}
			if (seen.has(path)) {
				fail(/* @__PURE__ */ new Error(`the archive holds ${path} twice`));
				return;
			}
			seen.add(path);
			bytes += entry.size;
			if (bytes > maxBytes) {
				fail(/* @__PURE__ */ new Error(`the kept files of the archive exceed ${String(maxBytes)} bytes`));
				return;
			}
			const chunks = [];
			entry.on("data", (chunk) => {
				chunks.push(chunk);
			});
			entry.on("end", () => {
				files.set(path, Buffer.concat(chunks));
			});
		}
	});
	try {
		await pipeline(archive, parser);
	} catch (error) {
		throw failure ?? error;
	}
	if (!files.has(selection.license)) throw new Error(`the archive holds no ${selection.license}`);
	return files;
}
/**
* Digest files by their sorted paths and their contents; the digest covers the files, not the archive bytes, which a
* host may compress differently.
* @param files - the files keyed by their path relative to the repository root.
* @returns the lowercase hexadecimal SHA-256 digest.
*/
function digestFiles(files) {
	const hash = createHash("sha256");
	for (const [path, content] of [...files].toSorted(([left], [right]) => left < right ? -1 : 1)) hash.update(`${path}\0${String(content.length)}\0`).update(content);
	return hash.digest("hex");
}
/**
* Write files under a directory at their repository paths.
* @param files - the files keyed by their path relative to the repository root.
* @param into - the existing directory that receives them.
* @returns after every file is written.
*/
async function writeFiles(files, into) {
	for (const [path, content] of files) {
		const file = join(into, ...path.split("/"));
		await mkdir(dirname(file), { recursive: true });
		await writeFile(file, content);
	}
}
/**
* The archive URL of a selection's commit under one download prefix.
* @param base - the prefix, with or without trailing slashes.
* @param selection - the repository and commit.
* @returns `<prefix>/<owner>/<repository>/tar.gz/<commit>`.
*/
function archiveUrl(base, selection) {
	return `${base.replace(/\/+$/u, "")}/${selection.repository}/tar.gz/${selection.commit}`;
}
/**
* Download an archive and read its kept files.
* @param url - the archive URL.
* @param selection - which files to keep.
* @param maxBytes - the most bytes the kept files may hold.
* @param signal - aborts the download.
* @returns the kept files keyed by their path relative to the repository root.
* @throws when the response is not successful or has no body, or when {@link readArchive} refuses the archive.
*/
async function fetchArchive(url, selection, maxBytes, signal) {
	const response = await fetch(url, { signal });
	if (!response.ok || response.body === null) {
		await response.body?.cancel();
		throw new Error(`${url} returned HTTP ${String(response.status)}`);
	}
	return readArchive(Readable.fromWeb(response.body, { signal }), selection, maxBytes);
}
/**
* Download the archive of the pinned commit from the first prefix whose kept files match the pinned size and digest.
* @param set - the pinned selection.
* @param urls - archive download prefixes tried in order; each serves `<owner>/<repository>/tar.gz/<commit>`.
* @param timeoutMs - how long one prefix may take to deliver the whole archive.
* @param signal - aborts the download without trying the next prefix.
* @param warn - receives one message and error for each prefix that fails.
* @returns the verified kept files.
* @throws the abort reason, or an error naming the set when every prefix fails.
*/
async function downloadSkillSet(set, urls, timeoutMs, signal, warn) {
	let failure;
	for (const base of urls) {
		const url = archiveUrl(base, set);
		try {
			const files = await fetchArchive(url, set, set.bytes, AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]));
			if (digestFiles(files) !== set.sha256) throw new Error(`the kept files of ${url} do not match the pinned digest`);
			return files;
		} catch (error) {
			signal.throwIfAborted();
			failure = error;
			warn(`downloading the upstream skills from ${base} failed`, error);
		}
	}
	const at = `${set.repository} at ${set.commit}`;
	throw new Error(`could not download the upstream skills of ${at} from any skills URL`, { cause: failure });
}
//#endregion
//#region lib/types/index.js
/**
* Upstream skills of CLI app plugins: the Host Service `ctx.upstreamSkills` downloads the files that a plugin's entry
* skill indexes from one directory of the vendor's GitHub repository at a pinned commit, verifies them, publishes them
* in the DSH cache, and lists the entry skill over them once they are there. In a profile, each plugin's files have
* a directory of their own, from which a registration deletes the other pins once its own pin is in place.
* @module @deepseek-ai/dsh-upstream-skills
*/
/** Accept a download prefix that parses as an HTTPS URL without credentials, a query, or a fragment. */
function skillsUrl(value) {
	if (!/^https:\/\/[^\s?#@]+$/u.test(value) || !URL.canParse(value)) throw new Error(`skillsUrls: ${value} is not an HTTPS URL without credentials, a query, or a fragment`);
	return value;
}
/** Holds what CLI app plugins register: for each plugin, the entry skill and the download of the upstream files it indexes. */
var UpstreamSkills = class extends Service {
	config;
	static inject = ["skills"];
	/** `skillsUrls` defaults to GitHub's archive host. */
	static Config = z.object({
		skillsUrls: z.array(z.transform(z.string(), skillsUrl)).min(1).default(["https://codeload.github.com"]),
		skillsTimeoutMs: z.natural().min(1).max(MAX_TIMER_DELAY_MS).default(12e4)
	});
	constructor(ctx, config) {
		super(ctx, "upstreamSkills");
		this.config = config;
	}
	/**
	* Register the calling plugin's entry skill and start downloading the upstream files unless they are in place. The
	* download starts at load so that a session without a client also gets the skill; a failure is logged as a warning
	* and the files stay missing until a call of `install()` downloads them. In a profile, the files go to that
	* profile's own directory for the plugin, and the registration deletes the other pins there once, the first time its
	* own pin is in place. The registration belongs to the calling plugin: unloading that plugin aborts the download and
	* removes the entry skill.
	* @param registration - the plugin's provider name, entry, pinned files, and optional skills directory.
	* @returns the handle the plugin reads the files' presence from and waits for the download through.
	* @throws when the entry has no skill name or description in its frontmatter, `skillsDir` is not a directory, or a
	*   skill provider named `name` is already registered.
	*/
	register(registration) {
		const caller = this.ctx;
		let provider;
		const withdraw = caller.skills.registerProvider((control) => {
			provider = new UpstreamSkillProvider(registration, this.config, control, caller.logger, caller.get("profileContext"));
			return provider;
		});
		provider.start();
		provider.prune();
		return {
			directory: provider.directory,
			installed: () => provider.installed(),
			install: (signal) => provider.install(signal),
			dispose: withdraw
		};
	}
};
/** The prefix of the directory name a pin is published under; the first 16 digits of its digest follow. */
const PIN_PREFIX = "skills-";
/** Lists the entry skill while its upstream files are in place, and owns their download. */
var UpstreamSkillProvider = class {
	options;
	config;
	control;
	logger;
	name;
	directory;
	/**
	* The profile's own directory for this plugin, from which {@link prune} deletes the other pins; the processes of
	* the profile share it. Undefined for a configured `skillsDir` and without a profile, where pins share
	* `$DSH_HOME/cache/<name>` and all stay.
	*/
	pins;
	/** Whether this registration has started deleting the other pins, which it does once. */
	pruned = false;
	candidate;
	content;
	/** The running download, which every `install()` call made while it runs waits for. */
	download;
	constructor(options, config, control, logger, profile) {
		this.options = options;
		this.config = config;
		this.control = control;
		this.logger = logger;
		this.name = options.name;
		const { skillsDir } = options;
		const pin = `${PIN_PREFIX}${options.set.sha256.slice(0, 16)}`;
		if (skillsDir !== void 0) {
			this.directory = resolve(skillsDir);
			if (!this.installed()) throw this.missing(skillsDir);
		} else if (profile === void 0) this.directory = dshCachePath(options.name, pin);
		else {
			this.pins = dshCachePath({ dshHome: profile.home }, options.name, profile.name);
			this.directory = join(this.pins, pin);
		}
		const entry = readEntry(options);
		this.content = entry.content;
		this.candidate = {
			path: options.entry,
			name: entry.name,
			description: entry.description,
			invocation: {
				modelInvocable: true,
				userInvocable: true
			},
			source: "bundled",
			provider: options.name,
			rank: BUNDLED_SKILL_RANK,
			locator: options.entry,
			resourceBase: {
				kind: "directory",
				path: this.directory
			}
		};
	}
	list() {
		return Promise.resolve(this.installed() ? [this.candidate] : []);
	}
	get() {
		if (!this.installed()) return Promise.resolve(void 0);
		const { rank: _rank, locator: _locator, ...summary } = this.candidate;
		return Promise.resolve({
			...summary,
			content: this.content
		});
	}
	installed() {
		return statSync(this.directory, { throwIfNoEntry: false })?.isDirectory() === true;
	}
	/** Start the download at load unless the files are in place. No caller waits for it; its failure is logged. */
	start() {
		if (!this.installed()) this.begin();
	}
	/** Wait for the files as {@link UpstreamSkillsHandle.install} states: join the running download or begin one. */
	async install(signal) {
		if (this.installed()) return;
		signal.throwIfAborted();
		this.control.signal.throwIfAborted();
		const { skillsDir } = this.options;
		if (skillsDir !== void 0) throw this.missing(skillsDir);
		const download = this.download ?? this.begin();
		const stop = () => {
			download.controller.abort(signal.reason);
		};
		signal.addEventListener("abort", stop, { once: true });
		try {
			await download.done;
		} finally {
			signal.removeEventListener("abort", stop);
		}
	}
	/**
	* Start deleting the other pins from the profile's own directory, once per registration: the first time this pin is
	* in place there. It returns at once, and does nothing without a profile, for a configured `skillsDir`, or after it
	* has started once. A registration whose pin a process running another plugin version deleted therefore downloads
	* it again without deleting that process's pin. A pin that cannot be deleted is logged as a warning and stays until
	* a later load.
	*/
	prune() {
		const { pins } = this;
		if (pins === void 0 || this.pruned || !this.installed()) return;
		this.pruned = true;
		const current = basename(this.directory);
		readdir(pins).then(async (names) => {
			for (const name of names) if (name !== current && name.startsWith(PIN_PREFIX)) await rm(join(pins, name), {
				recursive: true,
				force: true
			});
		}).catch((error) => {
			this.logger.warn(`${this.name}: could not delete the upstream skills this pin replaces`, error);
		});
	}
	/** The error for a configured `skillsDir` that is not a directory. */
	missing(skillsDir) {
		const remedy = `set it to a directory holding the files of ${this.options.set.directory} at their repository paths`;
		return /* @__PURE__ */ new Error(`${this.name}: skillsDir ${skillsDir} is not a directory; ${remedy}`);
	}
	begin() {
		const controller = new AbortController();
		const done = this.run(controller);
		done.catch(() => {});
		this.download = {
			controller,
			done
		};
		return this.download;
	}
	/**
	* Run one download to its end. It stops when `controller` aborts or the registration is withdrawn, neither of which
	* is logged; any other failure is logged as a warning.
	*/
	async run(controller) {
		const signal = AbortSignal.any([controller.signal, this.control.signal]);
		try {
			await this.publish(signal);
		} catch (error) {
			if (!this.installed()) {
				if (!signal.aborted) this.logger.warn(`${this.name}: the upstream skills are not available`, error);
				throw error;
			}
		} finally {
			this.download = void 0;
		}
		if (this.control.signal.aborted) return;
		this.control.invalidate();
		this.prune();
	}
	/** Download and verify the files, then publish them by renaming a sibling staging directory. */
	async publish(signal) {
		const { skillsUrls, skillsTimeoutMs } = this.config;
		const files = await downloadSkillSet(this.options.set, skillsUrls, skillsTimeoutMs, signal, (message, error) => {
			this.logger.warn(`${this.name}: ${message}`, error);
		});
		const staging = join(dirname(this.directory), `.${basename(this.directory)}-${randomUUID()}`);
		await mkdir(staging, { recursive: true });
		try {
			await writeFiles(files, staging);
			signal.throwIfAborted();
			await rename(staging, this.directory).catch((error) => {
				if (!this.installed()) throw error;
			});
		} finally {
			await rm(staging, {
				recursive: true,
				force: true
			});
		}
	}
};
/** Read the entry's skill name and description from its YAML frontmatter, and its body after the frontmatter. */
function readEntry(options) {
	const raw = readFileSync(options.entry, "utf8");
	const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw);
	const metadata = frontmatter?.[1] === void 0 ? void 0 : parse(frontmatter[1]);
	const fields = new Map(typeof metadata === "object" && metadata !== null ? Object.entries(metadata) : []);
	const name = fields.get("name");
	const description = fields.get("description");
	if (frontmatter === null || typeof name !== "string" || !isSkillName(name) || typeof description !== "string" || description === "") throw new Error(`${options.name}: ${options.entry} needs YAML frontmatter with a skill name and a description`);
	return {
		name,
		description,
		content: raw.slice(frontmatter[0].length).trim()
	};
}
//#endregion
export { UpstreamSkills as default };
