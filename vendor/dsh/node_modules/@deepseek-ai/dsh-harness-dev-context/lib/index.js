import { fileURLToPath } from "node:url";
import { z } from "zod";
//#region lib/types/index.js
/**
* @deepseek-ai/dsh-harness-dev-context — model context for an agent that can
* inspect and extend the DeepSeek Harness serving its Web GUI. It registers
* path- and URL-free prompt sections and states the current implementation
* checkout and Web GUI URL as runtime context, so a process started from
* another checkout, port, or installation leaves the system prompt unchanged.
* A Session whose admitted prompt holds the paragraphs that embedded those
* values keeps them verbatim, so resuming it never rewrites its logged prompt.
* @module @deepseek-ai/dsh-harness-dev-context
*/
/** Stable Cordis plugin name. */
const name = "harness-dev-context";
/** Prompt registries, the projection registry, and the Web GUI whose URL the model learns. */
const inject = [
	"systemPrompt",
	"sessionProjections",
	"webApp"
];
/** This installation's root, four directories above this package's source or built entry. */
const SOURCE_ROOT = fileURLToPath(new URL("../../../..", import.meta.url));
/** Prompt-section and runtime-context name for the implementation checkout. */
const HARNESS_SOURCE = "harness:source";
/** Prompt-section and runtime-context name for the Web GUI orientation and its URL. */
const WEB_SURFACE = "app:web-surface";
const HARNESS_SOURCE_PROMPT = `The runtime context names the DeepSeek Harness implementation checkout. The checkout location and current working directory are separate values and may differ; never infer the working directory from the checkout path. Use pwd to determine the current working directory. Use this checkout only to inspect or extend DSH itself.`;
const WEB_SURFACE_PROMPT = `You are interacting with the user through the DeepSeek Harness Web GUI whose URL the runtime context names. When the user refers to "this page", "this GUI", or "this app" without naming another target, they mean this GUI. The browser provides no implicit DOM, route, or screenshot context. The client-plugin HMR receiver is active, but client-plugin changes reload without a refresh only while \`pnpm run dev:web\` is also running from this same checkout to rebuild their bundles; verify that watcher before promising automatic updates. Every other change — the apps/web shell and plain packages — requires rebuilding the affected Web artifacts and verifying this existing URL after a page refresh. Starting another server does not update this GUI. The apps/web Vite entry builds the shell but is not a standalone application because only dsh web injects window.__DSH_BOOT__. Do not start a replacement server unless the user asks; if one is needed, use a managed background job and verify its exact URL.`;
/**
* Fixed text around the value in each paragraph that embedded it, frozen as
* those releases rendered it: never edit these together with the current
* guidance, or Sessions holding the earlier paragraphs stop matching and
* rewrite their logged prompt.
*/
const LEGACY_SOURCE = {
	prefix: "The DeepSeek Harness implementation checkout is at ",
	suffix: ". The checkout location and current working directory are separate values and may differ; never infer the working directory from this path. Use pwd to determine the current working directory. Use this checkout only to inspect or extend DSH itself."
};
const LEGACY_WEB_SURFACE = {
	prefix: "You are interacting with the user through the DeepSeek Harness Web GUI at ",
	suffix: ". When the user refers to \"this page\", \"this GUI\", or \"this app\" without naming another target, they mean this GUI. The browser provides no implicit DOM, route, or screenshot context. The client-plugin HMR receiver is active, but client-plugin changes reload without a refresh only while `pnpm run dev:web` is also running from this same checkout to rebuild their bundles; verify that watcher before promising automatic updates. Every other change — the apps/web shell and plain packages — requires rebuilding the affected Web artifacts and verifying this existing URL after a page refresh. Starting another server does not update this GUI. The apps/web Vite entry builds the shell but is not a standalone application because only dsh web injects window.__DSH_BOOT__. Do not start a replacement server unless the user asks; if one is needed, use a managed background job and verify its exact URL."
};
/** Host-only projection key of the value-bearing paragraphs a Session admitted. */
const LEGACY_PROMPT = "harnessDevLegacyPrompt";
const legacyPromptSchema = z.object({
	source: z.string().nullable(),
	web: z.string().nullable()
});
/** The complete single-line paragraph between `prefix` and `suffix`, or `null` when the prompt has none. */
function legacyParagraph(prompt, { prefix, suffix }) {
	const start = prompt.indexOf(prefix);
	if (start < 0) return null;
	const end = prompt.indexOf(suffix, start + prefix.length);
	if (end < 0) return null;
	const paragraph = prompt.slice(start, end + suffix.length);
	return paragraph.includes("\n") ? null : paragraph;
}
/** Preserve legacy paragraphs until that section explicitly changes or retires. */
function foldLegacyPrompt(state, event) {
	if (event.type !== "system/message") return state;
	const { content, source: metadata } = event.data.message;
	if (metadata.sections === void 0) {
		const text = content.flatMap((block) => block.type === "text" ? [block.text] : []).join("");
		if (text === "") return state;
		const source = legacyParagraph(text, LEGACY_SOURCE);
		const web = legacyParagraph(text, LEGACY_WEB_SURFACE);
		return source === state.source && web === state.web ? state : {
			source,
			web
		};
	}
	let source = metadata.reset === true ? null : state.source;
	let web = metadata.reset === true ? null : state.web;
	for (const section of metadata.sections) {
		if (section.name !== HARNESS_SOURCE && section.name !== WEB_SURFACE) continue;
		if (section.state === "retired") {
			if (section.name === HARNESS_SOURCE) source = null;
			else web = null;
			continue;
		}
		const text = content[section.contentIndex].text;
		if (section.name === HARNESS_SOURCE) source = legacyParagraph(text, LEGACY_SOURCE);
		else web = legacyParagraph(text, LEGACY_WEB_SURFACE);
	}
	return source === state.source && web === state.web ? state : {
		source,
		web
	};
}
const ADMITS_NOTHING = {
	source: null,
	web: null
};
/**
* Register the two sections, their runtime-context values, and the
* projection that keeps a Session's admitted paragraphs. An Agent whose only
* machine is a selected execution host, because `ctx.toolExecHosts` reports
* that the model cannot switch hosts, receives neither value: both name this
* machine.
* @param ctx - plugin context with every {@link inject} service.
* @returns after the projection reader and prompt registrations are ready.
*/
async function apply(ctx) {
	const legacyPromptProjectionHandle = await ctx.sessionProjections.register({
		key: LEGACY_PROMPT,
		stateVersion: 2,
		stateSchema: legacyPromptSchema,
		init: () => ADMITS_NOTHING,
		apply: foldLegacyPrompt
	});
	const admitted = (context) => {
		const session = context.agent?.session;
		return session === void 0 ? ADMITS_NOTHING : legacyPromptProjectionHandle.stateOf(session);
	};
	const onThisMachine = ({ agent }) => {
		if (agent === void 0 || ctx.get("toolExecHosts")?.allowHostSwitch !== false) return true;
		return ctx.get("workingDirectory")?.host(agent.session) === void 0;
	};
	ctx.systemPrompt.section({
		name: HARNESS_SOURCE,
		order: ctx.systemPrompt.getSectionOrder("HARNESS_SOURCE"),
		interpolate: false,
		text: (context) => admitted(context).source ?? HARNESS_SOURCE_PROMPT,
		retirement: "The harness-development instructions no longer apply."
	});
	ctx.systemPrompt.context({
		name: HARNESS_SOURCE,
		order: ctx.systemPrompt.getContextOrder("HARNESS_SOURCE"),
		interpolate: false,
		text: (context) => {
			if (!onThisMachine(context)) return "";
			return `Current DeepSeek Harness implementation checkout: ${JSON.stringify(SOURCE_ROOT)}.`;
		}
	});
	ctx.systemPrompt.section({
		name: WEB_SURFACE,
		order: ctx.systemPrompt.getSectionOrder("WEB_SURFACE"),
		interpolate: false,
		text: (context) => admitted(context).web ?? WEB_SURFACE_PROMPT,
		retirement: "The Web-client development instructions no longer apply."
	});
	ctx.systemPrompt.context({
		name: WEB_SURFACE,
		order: ctx.systemPrompt.getContextOrder("WEB_SURFACE"),
		interpolate: false,
		text: (context) => {
			if (!onThisMachine(context)) return "";
			return `Current DeepSeek Harness Web GUI URL: ${JSON.stringify(ctx.webApp.getAdvertisedUrl())}.`;
		}
	});
}
//#endregion
export { apply, inject, name };
