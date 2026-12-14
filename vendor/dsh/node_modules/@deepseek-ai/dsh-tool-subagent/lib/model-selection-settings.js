import { Service } from "@deepseek-ai/cordis";
import { SubagentError } from "@deepseek-ai/dsh-subagent";
import z from "@deepseek-ai/schemastery";
import "@deepseek-ai/dsh-brand";
import "@deepseek-ai/dsh-tools";
//#region lib/types/model-selection.js
/** Schema shared by the Host setting and its deployment base. */
const AllowedModelRouteSchema = z.object({
	provider: z.string().min(1).required(),
	model: z.string().min(1).required()
});
/**
* Stable identity for one provider/model pair.
* @param route - Exact provider/model route.
* @returns Opaque key for equality checks.
*/
function modelRouteKey(route) {
	return `${route.provider}\0${route.model}`;
}
/**
* Reject malformed or duplicate route policy entries at a durable or configuration boundary.
* @param routes - Candidate exact routes to validate.
* @returns an assertion that the candidate is a validated exact-route array.
* @throws {SubagentError} `INVALID_MODEL_SELECTION_SETTINGS` for malformed or repeated routes.
*/
function assertAllowedModelRoutes(routes) {
	if (!Array.isArray(routes)) throw new SubagentError("subagent model selection requires an array of routes", "INVALID_MODEL_SELECTION_SETTINGS");
	const seen = /* @__PURE__ */ new Set();
	const candidates = routes;
	for (const candidate of candidates) {
		if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate) || !("provider" in candidate) || typeof candidate.provider !== "string" || !("model" in candidate) || typeof candidate.model !== "string" || candidate.provider.length === 0 || candidate.model.length === 0) throw new SubagentError("subagent model selection requires non-empty provider and model ids", "INVALID_MODEL_SELECTION_SETTINGS");
		const route = {
			provider: candidate.provider,
			model: candidate.model
		};
		const key = modelRouteKey(route);
		if (seen.has(key)) throw new SubagentError(`subagent model selection repeats route "${route.provider}/${route.model}"`, "INVALID_MODEL_SELECTION_SETTINGS");
		seen.add(key);
	}
}
//#endregion
//#region lib/types/model-selection-settings.js
/** Host settings owner whose current value authorizes explicit child routes and names the default child route in every Session. */
var SubagentModelSelectionConfig = class extends Service {
	config;
	static Config = z.object({
		enabled: z.boolean().default(false).volatile(),
		allowedModels: z.array(AllowedModelRouteSchema).default([]).volatile(),
		defaultModel: AllowedModelRouteSchema.default(void 0).volatile()
	});
	constructor(ctx, config) {
		super(ctx, "subagentModelSelection");
		this.config = config;
	}
	/**
	* Read the routes the setting currently authorizes. Each call samples the
	* live setting, so an edit applies to the next delegation in every Session.
	* @returns a detached route list, or undefined when the setting is disabled.
	* @throws {SubagentError} `INVALID_MODEL_SELECTION_SETTINGS` when the enabled setting has no route,
	*   or its routes are malformed or repeated. Disabled settings do not read or validate routes.
	*/
	allowedRoutes() {
		if (!this.config.enabled.get()) return void 0;
		const allowedModels = this.config.allowedModels.get();
		assertAllowedModelRoutes(allowedModels);
		if (allowedModels.length === 0) throw new SubagentError("enabled subagent model selection requires at least one allowed model", "INVALID_MODEL_SELECTION_SETTINGS");
		return allowedModels.map((route) => ({ ...route }));
	}
	/**
	* Read the route a child uses when its delegation names none. Each call
	* samples the live setting, independently of `enabled` and `allowedModels`.
	* @returns a detached route, or undefined when the setting names none.
	*/
	defaultRoute() {
		const route = this.config.defaultModel.get();
		return route === void 0 ? void 0 : {
			provider: route.provider,
			model: route.model
		};
	}
};
const name = "subagent-model-selection-settings";
//#endregion
export { SubagentModelSelectionConfig, SubagentModelSelectionConfig as default, name };
