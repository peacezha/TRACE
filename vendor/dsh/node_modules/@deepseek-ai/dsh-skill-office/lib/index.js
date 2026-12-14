import { readFile } from "node:fs/promises";
import { isAbsolute, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import z from "@deepseek-ai/schemastery";
import { BUNDLED_SKILL_RANK } from "@deepseek-ai/dsh-skill";
import { parse } from "yaml";
//#region lib/types/index.js
/** Bundled Office workflows and filesystem resources for document authoring and operations. */
const SKILL_NAMES = ["office"];
const PYTHON_ENVIRONMENT_SECTIONS = {
	"workspace-dependencies": "Follow an explicit user or applicable AGENTS.md requirement for a Python environment. Otherwise call `load_workspace_dependencies` and run scripts with its Python executable and bundled libraries. Do not install packages or search for a system Python for the default workflow. If the tool is unavailable, use an already configured environment and report a missing dependency only when it prevents the requested operation.",
	user: "Follow an explicit user or applicable AGENTS.md requirement for a Python environment. Otherwise use the project's or user's existing Python, such as `python3` or `python` on PATH. Before the first script, check that this Python can import the libraries the workflow needs. If Python or a library is missing, tell the user which packages to install; do not install packages into a global environment without the user's agreement."
};
/** Validated resource configuration. */
const Config = z.object({
	assetRoot: z.string().min(1),
	pythonEnvironment: z.union([z.const("workspace-dependencies"), z.const("user")]).default("workspace-dependencies")
});
/** Cordis plugin identity. */
const name = "skill-office";
/** Registry used by the bundled provider. */
const inject = ["skills"];
function parseSkill(raw, path) {
	const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw);
	if (frontmatter?.[1] === void 0) throw new Error(`skill-office: ${path} has no YAML frontmatter`);
	const metadata = parse(frontmatter[1]);
	const description = typeof metadata === "object" && metadata !== null && "description" in metadata ? metadata.description : void 0;
	if (typeof description !== "string" || description.length === 0) throw new Error(`skill-office: ${path} has no description`);
	return {
		description,
		content: raw.slice(frontmatter[0].length).trim()
	};
}
/** Missing paths persist until the file appears; other read errors, such as locks, may clear. */
function persistentReadFailure(error) {
	const code = error instanceof Error && "code" in error ? error.code : void 0;
	return code === "ENOENT" || code === "ENOTDIR";
}
/**
* Register the `office` skill whose `office/SKILL.md` the provider reads from `assetRoot` during catalog discovery and
* loading; each distinct failure is reported once as a warning. A missing or invalid skill file omits the skill from a
* complete catalog, and its failed load returns `undefined` and invalidates the catalog. Any other read error leaves
* discovery incomplete, so the registry retries it, and rejects a load.
* @param ctx - Context carrying the skill registry.
* @param config - Resolved configuration; `assetRoot` falls back to the packaged assets.
* @throws When `assetRoot` is not absolute.
*/
function apply(ctx, config) {
	const assetRoot = config.assetRoot ?? fileURLToPath(new URL("../assets/", import.meta.url));
	if (!isAbsolute(assetRoot)) throw new Error("skill-office: assetRoot must be an absolute directory");
	const reportedFailures = /* @__PURE__ */ new Map();
	async function readSkill(skillName, signal) {
		const path = join(assetRoot, skillName, "SKILL.md");
		let raw;
		try {
			raw = await readFile(path, {
				encoding: "utf8",
				signal
			});
		} catch (error) {
			if (signal?.aborted === true) throw error;
			return failed(skillName, error, persistentReadFailure(error));
		}
		let skill;
		try {
			skill = parseSkill(raw, path);
		} catch (error) {
			return failed(skillName, error, true);
		}
		reportedFailures.delete(skillName);
		return {
			kind: "loaded",
			...skill
		};
	}
	function failed(skillName, error, persistent) {
		const failure = String(error);
		if (reportedFailures.get(skillName) !== failure) {
			reportedFailures.set(skillName, failure);
			ctx.logger.warn(`skill-office: skill "${skillName}" is unavailable: ${failure}`);
		}
		return {
			kind: "failed",
			error,
			persistent
		};
	}
	ctx.skills.registerProvider((control) => ({
		name: "dsh-office",
		async list(options) {
			const reads = await Promise.all(SKILL_NAMES.map(async (skillName) => ({
				skillName,
				read: await readSkill(skillName, options.signal)
			})));
			const candidates = [];
			for (const { skillName, read } of reads) {
				if (read.kind === "failed") continue;
				const directory = join(assetRoot, skillName);
				candidates.push({
					name: skillName,
					description: read.description,
					invocation: {
						modelInvocable: true,
						userInvocable: true
					},
					provider: "dsh-office",
					source: "bundled",
					rank: BUNDLED_SKILL_RANK,
					resourceBase: {
						kind: "directory",
						path: directory.split(sep).join("/")
					},
					locator: join(directory, "SKILL.md")
				});
			}
			return {
				candidates,
				complete: reads.every(({ read }) => read.kind === "loaded" || read.persistent)
			};
		},
		async get(candidate, options) {
			const { rank: _rank, locator: _locator, ...summary } = candidate;
			const read = await readSkill(candidate.name, options.signal);
			if (read.kind === "failed") {
				if (!read.persistent) throw read.error;
				control.invalidate();
				return;
			}
			const content = `${read.content}\n\n## Python environment\n\n${PYTHON_ENVIRONMENT_SECTIONS[config.pythonEnvironment]}`;
			return {
				...summary,
				content
			};
		}
	}));
}
//#endregion
export { Config, apply, inject, name };
