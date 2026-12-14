import z from "@deepseek-ai/schemastery";
import { PERSONA_PREFIX_SECTION, PERSONA_SUFFIX_SECTION } from "@deepseek-ai/dsh-system-prompt";
//#region lib/types/index.js
/**
* Persona prefix and suffix overrides as a composable row.
*
* Registers prefix and suffix as ordinary scoped system sections. Disposing
* the plugin reveals any inherited or earlier same-scope persona definitions.
* @module @deepseek-ai/dsh-persona
*/
/** Cordis plugin name. */
const name = "persona";
/** The prompt registry this row contributes to. */
const inject = ["systemPrompt"];
/** Runtime schema for the persona row. */
const Config = z.object({
	prefix: z.string().required(),
	suffix: z.string().default(""),
	complete: z.boolean().default(false),
	includeRuntimeContext: z.boolean().default(true)
});
/**
* Register persona prefix and suffix overrides in the mounting context.
* @param ctx - context owning the registrations and their scope visibility.
* @param config - the prefix, suffix, and complete-prompt policy.
*/
function apply(ctx, config) {
	ctx.systemPrompt.section({
		name: PERSONA_PREFIX_SECTION,
		order: ctx.systemPrompt.getSectionOrder("DEPLOYMENT_PERSONA_PREFIX"),
		text: config.prefix,
		complete: config.complete ?? false
	});
	ctx.systemPrompt.section({
		name: PERSONA_SUFFIX_SECTION,
		order: ctx.systemPrompt.getSectionOrder("DEPLOYMENT_PERSONA_SUFFIX"),
		text: config.suffix ?? ""
	});
	if (!(config.includeRuntimeContext ?? true)) ctx.systemPrompt.suppressRuntimeContext();
}
//#endregion
export { Config, PERSONA_PREFIX_SECTION, PERSONA_SUFFIX_SECTION, apply, inject, name };
