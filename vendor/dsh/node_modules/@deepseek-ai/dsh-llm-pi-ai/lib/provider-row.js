import z from "@deepseek-ai/schemastery";
import { credentialRef } from "@deepseek-ai/dsh-credentials";
import { MAX_TIMER_DELAY_MS } from "@deepseek-ai/dsh-timeout";
import { RetryPolicySchema, resolveRetryPolicy } from "@deepseek-ai/dsh-llm";
import "@deepseek-ai/dsh-util-values";
import { builtinProviders, getAllBuiltinModels, getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { googleGenerativeAIApi } from "@earendil-works/pi-ai/api/google-generative-ai.lazy";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
//#region lib/types/catalog.js
/**
* Materialization of one provider route's model catalog. The installed pi-ai
* catalog supplies defaults keyed by model id, and a profile's own model
* entries override them field by field, so a route naming a catalog provider
* stays configuration-free while a route pi-ai has never heard of is fully
* describable from `cordis.patch.yml`.
*
* Strict resolution rejects unserviceable models before settings writes.
* Deferred resolution retains their diagnostics so stored catalog drift does
* not prevent inspection, repair, or requests to independently valid models.
*
* @module dsh-llm-pi-ai/catalog
*/
/**
* Pricing for a model the installed catalog does not describe. The harness
* never reads pi-ai's cost metadata — `replay.ts` zeroes it and no consumer
* reports spend — so this is the absence of a fact, not a configurable rate.
*/
const NO_COST = {
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0
};
/** Every request modality a profile may declare. */
const MODALITIES = Object.keys({
	text: true,
	image: true
});
/**
* One entry's modality list, or `undefined` when it states no answer. Absent
* and empty mean the same thing — `[]` describes a model that accepts nothing
* and could serve no request — which is what makes an entry naming a catalog
* model without declaring modalities keep the catalog's, since the config
* schema materializes `[]` for an absent array.
* @param configured - the list a `models` or `modelOverrides` entry supplied.
* @returns the declared modalities, or `undefined` to ask the next level.
*/
function declaredInput(configured) {
	return configured === void 0 || configured.length === 0 ? void 0 : [...configured];
}
/** Every pi-ai thinking level a profile may declare, in escalation order. */
const THINKING_LEVELS = Object.keys({
	off: true,
	minimal: true,
	low: true,
	medium: true,
	high: true,
	xhigh: true,
	max: true
});
/** Reasoning-dispatch wire formats a profile may name, most-reached first. */
const SUPPORTED_THINKING_FORMATS = Object.keys({
	"openai": true,
	"deepseek": true,
	"openrouter": true,
	"together": true,
	"baseten": true,
	"zai": true,
	"qwen": true,
	"chat-template": true,
	"qwen-chat-template": true,
	"string-thinking": true,
	"ant-ling": true
});
/** The output-cap field spellings a profile may name. */
const MAX_TOKENS_FIELDS = Object.keys({
	max_completion_tokens: true,
	max_tokens: true
});
/** The reasoning-budget field spellings a profile may name. */
const THINKING_TOKEN_BUDGET_FIELDS = Object.keys({
	thinking_token_budget: true,
	thinking_budget: true,
	thinking_budget_tokens: true
});
/** The prompt-cache marker conventions a profile may name. */
const CACHE_CONTROL_FORMATS = Object.keys({ anthropic: true });
/** The `prompt_cache_key` modes a profile may name. */
const PROMPT_CACHE_KEY_MODES = Object.keys({
	auto: true,
	enabled: true,
	disabled: true
});
/** The request-state placeholders a profile may name. */
const CHAT_TEMPLATE_VARS = Object.keys({
	"thinking.enabled": true,
	"thinking.effort": true,
	"thinking.budget": true
});
let providerIndex;
/**
* Whether this adapter serves one installed catalog provider. It dispatches
* chat requests only, so a provider whose catalog lists models but no chat
* model (image-generation or classifier models alone) is not a catalog route;
* a provider whose catalog lists no models at all stays one.
* @param provider - the installed provider.
* @returns whether the provider ships a chat model or lists no models.
*/
function servesChat(provider) {
	const id = provider.id;
	return getBuiltinModels(id).length > 0 || getAllBuiltinModels(id).length === 0;
}
/**
* Installed catalog providers this adapter serves, by id, constructed once.
* Each entry owns the API implementations for its own models, which is why a
* catalog route reuses this provider instead of being rebuilt from parts.
* @returns the catalog provider index, in catalog order.
*/
function catalogProviders() {
	providerIndex ??= new Map(builtinProviders().filter(servesChat).map((provider) => [provider.id, provider]));
	return providerIndex;
}
/**
* The installed catalog provider for one route, when pi-ai ships one this
* adapter serves.
* @param provider - provider route key.
* @returns the catalog provider, or `undefined` for a route pi-ai does not ship
*   or ships without a chat model.
*/
function catalogProvider(provider) {
	return catalogProviders().get(provider);
}
/**
* The installed catalog models for one route, indexed by model id.
* @param provider - provider route key.
* @returns catalog models by id; empty for a route {@link catalogProvider} does not return.
*/
function catalogModels(provider) {
	if (!catalogProviders().has(provider)) return /* @__PURE__ */ new Map();
	const models = getBuiltinModels(provider);
	return new Map(models.map((model) => [model.id, model]));
}
/**
* Disposition of every `OpenAICompletionsCompat` field. The `Record` key type
* is a drift gate: a pi-ai upgrade that adds a field fails compilation here
* until it is classified, so the offer never silently lags the upstream set.
*/
const COMPLETIONS_COMPAT_GATE = {
	supportsStore: "offer",
	supportsDeveloperRole: "offer",
	supportsReasoningEffort: "offer",
	supportsUsageInStreaming: "offer",
	supportsFinishReason: "offer",
	maxTokensField: "offer",
	requiresToolResultName: "offer",
	requiresAssistantAfterToolResult: "offer",
	requiresNonNullAssistantContent: "offer",
	requiresToolsWithToolHistory: "offer",
	requiresThinkingAsText: "offer",
	requiresReasoningContentOnAssistantMessages: "offer",
	thinkingFormat: "offer",
	chatTemplateKwargs: "offer",
	chatTemplateArgs: "offer",
	supportsThinkingTokenBudget: "offer",
	thinkingTokenBudgetField: "offer",
	vllmPriority: "offer",
	supportsStrictMode: "offer",
	cacheControlFormat: "offer",
	promptCacheKeyMode: "offer",
	supportsLongCacheRetention: "offer",
	openRouterRouting: "withhold",
	vercelGatewayRouting: "withhold",
	zaiToolStream: "withhold",
	supportsOpenAIGrammarTools: "withhold",
	sendSessionAffinityHeaders: "withhold",
	supportsMidConvoSystemMessages: "withhold",
	supportsMidConvoToolAdditions: "withhold",
	sessionAffinityFormat: "withhold"
};
/** Disposition of every `OpenAIResponsesCompat` field; a drift gate like the one above. */
const RESPONSES_COMPAT_GATE = {
	supportsDeveloperRole: "offer",
	supportsMaxOutputTokens: "offer",
	supportsStrictMode: "offer",
	promptCacheKeyMode: "offer",
	supportsLongCacheRetention: "offer",
	sessionAffinityFormat: "withhold",
	supportsOpenAIGrammarTools: "withhold",
	supportsAdditionalTools: "withhold",
	supportsToolSearch: "withhold",
	supportsExplicitPromptCacheMode: "withhold",
	supportsMidConvoSystemMessages: "withhold",
	supportsMidConvoEffort: "withhold"
};
/** Disposition of every `AnthropicMessagesCompat` field; a drift gate like the one above. */
const ANTHROPIC_COMPAT_GATE = {
	supportsEagerToolInputStreaming: "offer",
	supportsLongCacheRetention: "offer",
	supportsCacheControlOnTools: "offer",
	supportsTemperature: "offer",
	forceAdaptiveThinking: "offer",
	allowEmptySignature: "offer",
	supportsStrictTools: "offer",
	supportsMessageThreads: "offer",
	supportsMidConvoSystemMessages: "offer",
	supportsMidConvoToolChanges: "offer",
	sendSessionAffinityHeaders: "withhold",
	sessionAffinityFormat: "withhold",
	supportsMidConvoEffort: "withhold",
	allowedFallbackModels: "withhold"
};
/** Disposition of every `BedrockCompat` field; a drift gate like the one above. */
const BEDROCK_COMPAT_GATE = {
	supportsStrictMode: "offer",
	supportsReasoningReplay: "withhold"
};
/** Disposition of every `MistralConversationsCompat` field. */
const MISTRAL_COMPAT_GATE = {
	supportsStrictMode: "offer",
	supportsMidConvoSystemMessages: "withhold"
};
/** Disposition of every `GoogleCompat` field, which both Google protocols share. */
const GOOGLE_COMPAT_GATE = { supportsStrictMode: "offer" };
/**
* The compat gate of every wire protocol a profile may configure.
*
* Keyed by protocol, but grouped by pi-ai's compat *type*: the three Responses
* protocols share `OpenAIResponsesCompat`, so a switch settable on one is
* settable on all three. Keying by protocol alone would refuse
* `azure-openai-responses` and `openai-codex-responses` the fields their own
* models declare.
*/
const COMPAT_GATES = {
	"mistral-conversations": MISTRAL_COMPAT_GATE,
	"openai-completions": COMPLETIONS_COMPAT_GATE,
	"openai-responses": RESPONSES_COMPAT_GATE,
	"azure-openai-responses": RESPONSES_COMPAT_GATE,
	"openai-codex-responses": RESPONSES_COMPAT_GATE,
	"anthropic-messages": ANTHROPIC_COMPAT_GATE,
	"bedrock-converse-stream": BEDROCK_COMPAT_GATE,
	"google-generative-ai": GOOGLE_COMPAT_GATE,
	"google-vertex": GOOGLE_COMPAT_GATE
};
/**
* The compat gate of one resolved protocol. A `string` lookup rather than a
* keyed read: a route's `api` is configuration, so it may name a protocol
* pi-ai gives no compat type — or none at all.
* @param api - resolved wire protocol.
* @returns that protocol's field gate, or `undefined` when it takes no compat.
*/
function compatGate(api) {
	return COMPAT_GATES[api];
}
/**
* The compat entries a profile actually set.
*
* schemastery materializes an absent dict as `{}` — the behavior
* `reasoningEfforts` works around with a union — so every parsed profile
* carries both template-argument keys whether or not anyone wrote them. An
* empty one states nothing here: it would send no arguments, which is exactly
* what leaving the field out does, so absent and empty are the same request
* and neither may make a route look like it configured a switch. A valueless
* scalar is the other thing schemastery lets through, and it is refused by
* {@link assertOfferedCompatFields} before this runs rather than filtered.
* @param compat - the configured switches, when any.
* @returns the entries carrying a value, in declaration order.
*/
function configuredCompatEntries(compat) {
	return Object.entries(compat ?? {}).flatMap(([field, value]) => {
		return typeof value === "object" && value !== null && !Array.isArray(value) && Object.keys(value).length === 0 ? [] : [[field, value]];
	});
}
/**
* The protocols offering one compat field, in {@link COMPAT_GATES} order.
* @param field - configured compat field name.
* @returns the protocols whose compat takes it; empty when none does, which
*   is either a withheld field or a name no upstream compat type declares.
*/
function compatProtocols(field) {
	return Object.entries(COMPAT_GATES).flatMap(([api, gate]) => gate[field] === "offer" ? [api] : []);
}
/**
* The compat fields one protocol offers, for a diagnostic that has to show
* what was available instead of the name that missed.
* @param api - wire protocol.
* @returns the offered field names, or an empty list for a protocol taking no compat.
*/
function offeredCompatFields(api) {
	return Object.entries(compatGate(api) ?? {}).flatMap(([field, disposition]) => disposition === "offer" ? [field] : []);
}
/**
* Every offered field name, deduplicated, for the one diagnostic that cannot
* narrow by protocol: the vocabulary check runs before any protocol resolves,
* which is what lets it refuse a misspelling on a route whose models would
* never have reached the protocol that declares the intended field.
* @returns the offered field names across every protocol, in gate order.
*/
function allOfferedCompatFields() {
	const fields = /* @__PURE__ */ new Set();
	for (const api of Object.keys(COMPAT_GATES)) for (const field of offeredCompatFields(api)) fields.add(field);
	return [...fields];
}
/**
* Reject a compat key no protocol offers. Runs before any protocol is
* resolved, so a withheld field or a misspelling fails even on a route whose
* models never reach the protocol that would have taken it — the alternative
* being the silent drop that let an unreadable switch look applied.
* @param provider - provider route key, for diagnostics.
* @param site - the configuration site, for diagnostics.
* @param compat - the configured switches, when any.
* @throws Error naming the offending key.
*/
function assertOfferedCompatFields(provider, site, compat) {
	for (const [field, value] of Object.entries(compat ?? {})) {
		if (compatProtocols(field).length === 0) {
			if (Object.values(COMPAT_GATES).some((gate) => gate[field] !== void 0)) invalid(provider, `${site} sets compat "${field}", which is not configurable here: pi-ai's installed catalog sets it for the vendors that need it, so name that provider as the route instead`);
			invalid(provider, `${site} sets compat "${field}", which no wire protocol declares; the configurable switches are ${allOfferedCompatFields().join(", ")}`);
		}
		if (value == null) invalid(provider, `${site} sets compat "${field}" with no value; give it one, or remove the key to leave the field to the next layer — the installed catalog entry, then pi-ai's own detection`);
	}
}
/** An expected configuration failure that stored-catalog reads may retain for repair. */
var PiAiCatalogError = class extends Error {};
/** Report a route the deployment cannot serve, naming the settings key at fault. */
function invalid(provider, detail) {
	throw new PiAiCatalogError(`llm-pi-ai: provider "${provider}" ${detail}`);
}
/**
* The one wire protocol a catalog route's shipped models agree on. This is what
* lets a deployment add a model the installed catalog has not caught up with —
* a provider's newest release — without restating the protocol its siblings
* already use. A route whose shipped models disagree (an OpenAI-style catalog
* spanning Responses and Chat Completions) has no such answer, so a model it
* does not describe must name its protocol at the route.
*/
function sharedCatalogApi(defaults) {
	const apis = /* @__PURE__ */ new Set();
	for (const model of defaults.values()) apis.add(model.api);
	return apis.size === 1 ? [...apis][0] : void 0;
}
/**
* Resolve one model's reasoning capability from its declared efforts.
*
* A declared dict translates to pi-ai's `thinkingLevelMap` with every level
* decided explicitly: declared levels carry their wire spelling, undeclared
* levels are pinned to `null` (unsupported). Pinning matters because pi-ai's
* own defaulting is asymmetric — an absent key means "supported" for the five
* base levels but "unsupported" for `xhigh`/`max` — and a profile author
* should not need to know that. A declared `off` with no value is the one
* exception: it stays absent from the map, which pi-ai reads as "supported,
* dispatched the protocol's own way" (see {@link PiAiReasoningEfforts}),
* while `off` with a value sends that value.
* @param provider - provider route key, for diagnostics.
* @param entry - the configured model entry.
* @param base - the installed catalog entry of the same id, when one exists.
* @returns the reasoning fields the materialized model carries.
*/
function resolveModelReasoning(provider, entry, base) {
	const efforts = entry.reasoningEfforts;
	if (efforts === void 0) return { reasoning: base?.reasoning ?? false };
	if (efforts === false) return { reasoning: false };
	if (efforts === null || Object.keys(efforts).length === 0) invalid(provider, `model "${entry.id}" has an empty reasoningEfforts; declare the offered levels, set false for a non-reasoning model, or omit the field to keep the installed catalog's capability`);
	const declared = THINKING_LEVELS.flatMap((level) => {
		const wire = efforts[level];
		return wire === void 0 ? [] : [[level, wire]];
	});
	for (const [level, wire] of declared) if (wire === null) {
		if (level !== "off") invalid(provider, `model "${entry.id}" reasoningEfforts.${level} needs the wire value dispatch should send; only "off" may leave it empty`);
	} else if (wire.length === 0) invalid(provider, `model "${entry.id}" reasoningEfforts.${level} must not be an empty string`);
	if (!declared.some(([level]) => level !== "off")) invalid(provider, `model "${entry.id}" reasoningEfforts offers no level beyond "off"; declare a thinking level, or set reasoningEfforts to false for a non-reasoning model`);
	const map = {};
	for (const level of THINKING_LEVELS) {
		const wire = efforts[level];
		if (wire === void 0) map[level] = null;
		else if (wire !== null) map[level] = wire;
	}
	return {
		reasoning: true,
		thinkingLevelMap: map
	};
}
/**
* Resolve one model's compat block from the profile's switches.
*
* A model switch wins over the route switch field by field; whatever neither
* sets keeps the installed entry's value, and a field no layer decides falls
* through to pi-ai's own detection. A model-level switch its protocol does not
* take fails resolution — about one named model it can only be a mistake —
* while a route-level one skips past such models, since a route default must
* stay settable on a route whose models do not all speak one protocol. Every
* field reaching here is offered by some protocol; {@link
* assertOfferedCompatFields} has already refused the rest.
* @param provider - provider route key, for diagnostics.
* @param entry - the configured model entry.
* @param route - the route-level switches, when any.
* @param base - the installed catalog entry of the same id, when one exists.
* @param api - the model's resolved wire protocol.
* @returns a `compat` field to spread into the model, or nothing.
*/
function resolveModelCompat(provider, entry, route, base, api) {
	const gate = compatGate(api);
	const configured = {};
	for (const [field, value] of configuredCompatEntries(route)) {
		if (gate?.[field] !== "offer") continue;
		configured[field] = value;
	}
	for (const [field, value] of configuredCompatEntries(entry.compat)) {
		if (gate?.[field] !== "offer") {
			const offered = offeredCompatFields(api);
			invalid(provider, `model "${entry.id}" sets compat "${field}", but its api is "${api}", which does not take it; that switch exists on ${compatProtocols(field).join(", ")}, and "${api}" offers ${offered.length === 0 ? "no configurable compat" : offered.join(", ")}`);
		}
		configured[field] = value;
	}
	if (Object.keys(configured).length === 0) return {};
	return { compat: {
		...base?.api === api ? base.compat : void 0,
		...configured
	} };
}
/**
* Materialize one route's catalog by merging the installed catalog defaults
* under the configured entries. A route with no configured `models` serves the
* installed catalog unchanged, which is what keeps an existing
* `providers: { deepseek: { apiKeyEnv: … } }` profile working untouched.
* @param request - the route-level catalog facts.
* @param validation - strict writes reject every error; deferred reads retain model diagnostics.
* @returns the materialized models and the explicitly configured request caps.
*/
function resolveRouteModels(request, validation = "strict") {
	const { provider } = request;
	const defaults = catalogModels(provider);
	const providerBaseUrl = catalogProvider(provider)?.baseUrl;
	const configured = request.models ?? [];
	const overrides = request.modelOverrides ?? {};
	const modelErrors = /* @__PURE__ */ new Map();
	for (const [id, override] of Object.entries(overrides)) {
		if (id.length === 0) invalid(provider, "has a modelOverrides entry with an empty model id");
		if (defaults.size === 0) invalid(provider, `sets modelOverrides for "${id}", but the installed catalog does not describe this route; a declared route spells every model out in its models list`);
		if (configured.length > 0) invalid(provider, `sets modelOverrides for "${id}" beside a models list; models already replaces the served catalog, so declare the fields on its entries`);
		if (!defaults.has(id)) {
			const message = `modelOverrides names "${id}", which the installed catalog does not describe`;
			if (validation === "strict") invalid(provider, message);
			modelErrors.set(id, `llm-pi-ai: provider "${provider}" ${message}`);
		}
		if ("id" in override) invalid(provider, `modelOverrides entry "${id}" sets "id", which is the dict key`);
	}
	const entries = configured.length > 0 ? configured : [...defaults.values()].map((model) => ({
		id: model.id,
		...overrides[model.id]
	}));
	if (entries.length === 0) invalid(provider, "resolves no models; the installed catalog does not describe this route, so its models must be listed in configuration");
	const routeApi = sharedCatalogApi(defaults);
	assertOfferedCompatFields(provider, "route", request.compat);
	const seen = /* @__PURE__ */ new Set();
	const configuredMaxTokens = /* @__PURE__ */ new Map();
	const resolveEntry = (entry) => {
		assertOfferedCompatFields(provider, `model "${entry.id}"`, entry.compat);
		if (entry.id.length === 0) invalid(provider, "has a model with an empty id");
		if (seen.has(entry.id)) invalid(provider, `lists model "${entry.id}" more than once`);
		seen.add(entry.id);
		const base = defaults.get(entry.id);
		const api = request.api ?? base?.api ?? routeApi;
		if (api === void 0) {
			if (defaults.size === 0) invalid(provider, `model "${entry.id}" needs an api; the installed catalog does not describe it, so set the route's api to the wire protocol its endpoint speaks`);
			invalid(provider, `cannot serve model "${entry.id}"; the installed catalog does not list it, and this provider's models use more than one API protocol, so its protocol cannot be inferred; add the model through a custom model API instead`);
		}
		const baseUrl = request.baseURL ?? base?.baseUrl ?? providerBaseUrl;
		if (baseUrl === void 0) invalid(provider, `model "${entry.id}" needs a baseURL; the installed catalog does not describe this route`);
		const contextWindow = entry.contextWindow ?? base?.contextWindow ?? request.defaultContextWindow;
		if (!Number.isInteger(contextWindow) || contextWindow <= 0) invalid(provider, `model "${entry.id}" contextWindow must be a positive integer`);
		const maxTokens = entry.maxTokens ?? base?.maxTokens ?? request.defaultMaxTokens;
		if (!Number.isInteger(maxTokens) || maxTokens <= 0) invalid(provider, `model "${entry.id}" maxTokens must be a positive integer`);
		if (entry.maxTokens !== void 0) configuredMaxTokens.set(entry.id, entry.maxTokens);
		return {
			...base,
			id: entry.id,
			name: entry.name ?? base?.name ?? entry.id,
			api,
			provider,
			baseUrl,
			input: declaredInput(entry.input) ?? base?.input ?? [...request.defaultInput],
			cost: base?.cost ?? NO_COST,
			contextWindow,
			maxTokens,
			...resolveModelReasoning(provider, entry, base),
			...resolveModelCompat(provider, entry, request.compat, base, api)
		};
	};
	const models = [];
	for (const entry of entries) {
		let model;
		try {
			model = resolveEntry(entry);
		} catch (error) {
			if (validation === "strict" || !(error instanceof PiAiCatalogError)) throw error;
			modelErrors.set(entry.id, error.message);
			continue;
		}
		models.push(model);
	}
	const serviceableModels = models.filter((model) => !modelErrors.has(model.id));
	for (const [field] of configuredCompatEntries(request.compat)) {
		const takers = compatProtocols(field);
		if (serviceableModels.some((model) => takers.includes(model.api))) continue;
		invalid(provider, `sets compat "${field}", but no model on the route speaks a protocol that takes it; it exists on ${takers.join(", ")}`);
	}
	return {
		models: serviceableModels,
		configuredMaxTokens,
		modelErrors
	};
}
//#endregion
//#region lib/types/models.js
/**
* Create the static, single-protocol provider used by configured custom routes.
* @param input - provider identity, models, authentication, and protocol implementation.
* @returns a provider that delegates each operation to the supplied protocol.
*/
function createProvider(input) {
	return {
		id: input.id,
		name: input.name,
		...input.baseUrl === void 0 ? {} : { baseUrl: input.baseUrl },
		auth: input.auth,
		getModels: () => input.models,
		stream: (model, context, options) => input.api.stream(model, context, options),
		streamSimple: (model, context, options) => input.api.streamSimple(model, context, options)
	};
}
//#endregion
//#region lib/types/provider.js
/**
* Construction of the pi-ai `Provider` that one configured route registers into
* the adapter's `Models` collection.
*
* Two constructions, one decision: a route the installed catalog ships, whose
* profile does not override the wire protocol, **reuses that catalog provider**
* with its models replaced — the catalog provider owns API implementations this
* package cannot reconstruct (Bedrock loads its Smithy module through a
* separate entry point), so rebuilding it from parts would silently narrow
* which providers work. Every other route — one pi-ai has never heard of, or a
* catalog route pointed at a different protocol — is built by `createProvider`
* over the protocol table below.
*
* Credentials never reach this module's storage: the harness resolves a route's
* key through `ctx.credentials` before the request enters pi-ai and hands it
* over as a stream option, which `Models` presents to `resolve()` as the
* credential key.
*
* @module dsh-llm-pi-ai/provider
*/
/**
* Wire protocols a configured route may name, mapped to pi-ai's lazily loaded
* implementations. Each entry is the factory that pi-ai's matching provider
* factory uses, so a hand-declared route reaches exactly the implementation a
* catalog route would.
*
* The table is deliberately narrow: the protocols a hand-declared route
* actually reads, each completely describable with a key, an
* endpoint, and headers. Bedrock signs with SigV4 over AWS credentials and a
* region, Vertex needs a project, a location, and application-default
* credentials, Azure needs provider environment plus an api-version, and Codex
* authenticates through OAuth — none of which this configuration shape can
* express, so offering them would hand back a provider that cannot
* authenticate. The remainder are absent for want of a consumer rather than a
* blocker: each is one line here once a deployment needs it. Catalog routes
* still reach every protocol through their own provider; only an explicit
* override is refused.
*/
const PROTOCOLS = {
	"openai-completions": openAICompletionsApi,
	"openai-responses": openAIResponsesApi,
	"anthropic-messages": anthropicMessagesApi,
	"google-generative-ai": googleGenerativeAIApi
};
/**
* Every wire protocol a configured route may name, most-reached first. The
* order is the table's and therefore stable; a configuration surface offering
* a choice presents the first as its default, which is why the protocol a
* hand-declared gateway most often speaks leads.
* @returns the supported protocol identifiers.
*/
function supportedProtocols() {
	return Object.keys(PROTOCOLS);
}
/**
* Api-key auth for a route the harness authenticates itself. `Models` calls
* this after the adapter has already resolved the route's credential, so a
* missing key here is not this layer's failure: a named-but-unresolvable
* reference has already failed the request with `MISSING_CREDENTIAL`, and a
* route naming no credential at all is deliberately unauthenticated. Reporting
* it as configured hands the decision to the protocol, which is where the
* requirement actually lives — pi-ai's OpenAI-compatible implementation, for
* one, still insists on a key or an `Authorization` header of its own.
* @param name - display name used as the resolution's status label.
* @returns the api-key auth for a harness-authenticated route.
*/
function harnessApiKeyAuth(name) {
	return {
		name,
		resolve: ({ credential }) => Promise.resolve({
			auth: credential?.key === void 0 ? {} : { apiKey: credential.key },
			source: name
		})
	};
}
/**
* The auth one route resolves its credential through.
*
* A catalog route keeps the installed provider's own auth, which is what
* preserves provider-native ambient discovery for a profile naming no
* credential. That holds even when the profile repoints the protocol: which
* environment a provider reads is a property of the provider, not of the wire
* format its models speak.
*
* The single addition covers a catalog provider that offers no api-key method
* at all. pi-ai resolves a request's `apiKey` override only when the provider
* declares one (`resolveProviderAuth` checks `provider.auth.apiKey` before
* honouring the override), so an OAuth-only provider — `openai-codex` is the
* one the installed catalog ships — would refuse a profile's explicit key with
* `Provider is not configured` before any request went out. Adding the harness
* method beside the provider's own restores that route. A keyless profile adds
* nothing and still reports the honest refusal, because this adapter resolves
* credentials through its own seam and holds no OAuth store to fall back on.
* @param spec - the resolved route facts.
* @param catalog - the installed catalog provider, when pi-ai ships one.
* @returns the auth to construct this route's provider with.
*/
function routeAuth(spec, catalog) {
	if (catalog === void 0) return { apiKey: harnessApiKeyAuth(spec.displayName) };
	if (catalog.auth.apiKey !== void 0 || !spec.namesCredential) return catalog.auth;
	return {
		...catalog.auth,
		apiKey: harnessApiKeyAuth(spec.displayName)
	};
}
/**
* Reuse an installed catalog provider with this route's models and identity.
* Model dispatch stays with the catalog provider, so its API implementations,
* compatibility quirks, and ambient credential discovery are preserved exactly.
* Catalog-owned dynamic refresh is dropped: this route's catalog is the
* settings document, and a background refresh would contradict it.
*/
function reuseCatalogProvider(base, spec) {
	const baseUrl = spec.baseURL ?? base.baseUrl;
	return {
		id: spec.provider,
		name: spec.displayName,
		...baseUrl === void 0 ? {} : { baseUrl },
		auth: routeAuth(spec, base),
		getModels: () => spec.models,
		stream: (model, context, options) => base.stream(model, context, options),
		streamSimple: (model, context, options) => base.streamSimple(model, context, options)
	};
}
/**
* Build the pi-ai provider for one resolved route.
* @param spec - the resolved route facts.
* @returns the provider to register in the adapter's `Models` collection.
* @throws Error when the route names a wire protocol this build cannot serve.
*/
function buildProvider(spec) {
	const catalog = catalogProvider(spec.provider);
	if (catalog !== void 0 && spec.api === void 0) return reuseCatalogProvider(catalog, spec);
	const factory = spec.api === void 0 ? void 0 : PROTOCOLS[spec.api];
	if (factory === void 0) throw new PiAiCatalogError(`llm-pi-ai: provider "${spec.provider}" names api "${spec.api}", which this build cannot serve; supported protocols are ${supportedProtocols().join(", ")}`);
	return createProvider({
		id: spec.provider,
		name: spec.displayName,
		...spec.baseURL === void 0 ? {} : { baseUrl: spec.baseURL },
		auth: routeAuth(spec, catalog),
		models: spec.models,
		api: factory()
	});
}
//#endregion
//#region lib/types/config.js
/** Default maximum idle interval while an adapter stream read is outstanding. */
const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 3e5;
/**
* Default cap on aggregate base64 image payload, excluding text, tools, and
* JSON overhead. Retained image count depends on actual encoded sizes;
* per-image catalog targets do not raise this cap. Deployments keep it below
* the gateway's complete request-size limit to leave room for other content.
*/
const DEFAULT_MAX_REQUEST_IMAGE_BYTES = 20 * 1024 * 1024;
/** Default total-pixel budget preserves the complete 2048px normalized attachment. */
const DEFAULT_REQUEST_IMAGE_PIXEL_BUDGET = 2048 * 2048;
/** Context capacity assumed for a model neither configuration nor the catalog sizes. */
const DEFAULT_CONTEXT_WINDOW = 1e6;
/** Output capability assumed for a model neither configuration nor the catalog sizes. */
const DEFAULT_MAX_TOKENS = 128e3;
/**
* Modalities assumed for a model neither configuration nor the catalog
* declares. Text is the floor every supported protocol certainly carries, so
* this is the absence of a declaration rather than a guess at the endpoint:
* nothing can interrogate a gateway for its modalities, and the two wrong
* answers do not cost the same. Under-claiming refuses the image before it is
* attached, naming the model. Over-claiming admits one the provider then
* rejects mid-turn, after the message is durable, leaving the session
* repeating a request that cannot succeed.
*/
const DEFAULT_INPUT = ["text"];
const thinkingBudgets = z.object({
	minimal: z.number(),
	low: z.number(),
	medium: z.number(),
	high: z.number()
});
/**
* One `chat_template_kwargs` or `chat_template_args` value. The `$var` member
* is pi-ai's placeholder for a value dispatch fills from the request's
* thinking state, which makes a template-driven gateway configurable without
* restating its template.
*/
const chatTemplateKwarg = z.union([
	z.string(),
	z.number(),
	z.boolean(),
	z.const(null),
	z.object({
		$var: z.union(CHAT_TEMPLATE_VARS).required(),
		omitWhenOff: z.boolean()
	})
]);
const compatProfile = z.object({
	supportsStore: z.boolean(),
	supportsDeveloperRole: z.boolean(),
	supportsReasoningEffort: z.boolean(),
	supportsUsageInStreaming: z.boolean(),
	supportsFinishReason: z.boolean(),
	maxTokensField: z.union(MAX_TOKENS_FIELDS),
	requiresToolResultName: z.boolean(),
	requiresAssistantAfterToolResult: z.boolean(),
	requiresNonNullAssistantContent: z.boolean(),
	requiresToolsWithToolHistory: z.boolean(),
	requiresThinkingAsText: z.boolean(),
	requiresReasoningContentOnAssistantMessages: z.boolean(),
	thinkingFormat: z.union(SUPPORTED_THINKING_FORMATS),
	chatTemplateKwargs: z.dict(chatTemplateKwarg),
	chatTemplateArgs: z.dict(chatTemplateKwarg),
	supportsThinkingTokenBudget: z.boolean(),
	thinkingTokenBudgetField: z.union(THINKING_TOKEN_BUDGET_FIELDS),
	vllmPriority: z.number().step(1),
	supportsMaxOutputTokens: z.boolean(),
	supportsStrictMode: z.boolean(),
	cacheControlFormat: z.union(CACHE_CONTROL_FORMATS),
	promptCacheKeyMode: z.union(PROMPT_CACHE_KEY_MODES),
	supportsLongCacheRetention: z.boolean(),
	supportsEagerToolInputStreaming: z.boolean(),
	supportsCacheControlOnTools: z.boolean(),
	supportsTemperature: z.boolean(),
	forceAdaptiveThinking: z.boolean(),
	allowEmptySignature: z.boolean(),
	supportsStrictTools: z.boolean(),
	supportsMessageThreads: z.boolean(),
	supportsMidConvoSystemMessages: z.boolean(),
	supportsMidConvoToolChanges: z.boolean()
});
/**
* Keys are the offered levels, values their wire spellings. A valueless key
* (`off:`) survives validation because schemastery passes nullable data
* through before any member schema runs — `z.const(null)` only controls the
* error for non-null wrong values and what a configuration UI renders.
* Only resolution decides which levels may leave the value empty, so the
* diagnostic can name the route and model. The assertion narrows
* schemastery's `Dict`, which types every literal key as required; dict
* validation checks only present keys, so the runtime value is a partial record.
*/
const reasoningEfforts = z.dict(z.union([z.string(), z.const(null)]), z.union(THINKING_LEVELS));
/** The fields a `models` entry and a `modelOverrides` value share; only the id's home differs. */
const modelFields = {
	name: z.string(),
	contextWindow: z.number().step(1).min(1),
	maxTokens: z.number().step(1).min(1),
	input: z.array(z.union(MODALITIES)),
	reasoningEfforts: z.union([z.const(false), reasoningEfforts]),
	compat: compatProfile
};
const modelProfile = z.object({
	id: z.string().required(),
	...modelFields
});
/** A {@link modelProfile} whose id lives in the `modelOverrides` dict key. */
const modelOverride = z.object(modelFields);
const profile = z.object({
	apiKeyEnv: z.string().role("credential-ref"),
	displayName: z.string(),
	api: z.union(supportedProtocols()),
	baseURL: z.string(),
	models: z.array(modelProfile),
	modelOverrides: z.dict(modelOverride),
	compat: compatProfile,
	defaultContextWindow: z.number().step(1).min(1).default(DEFAULT_CONTEXT_WINDOW),
	defaultMaxTokens: z.number().step(1).min(1).default(DEFAULT_MAX_TOKENS),
	defaultInput: z.array(z.union(MODALITIES)).default([...DEFAULT_INPUT]),
	headers: z.dict(z.string()),
	reasoning: z.union(THINKING_LEVELS),
	thinkingBudgets,
	cacheRetention: z.union([
		"none",
		"short",
		"long"
	]),
	transport: z.union([
		"sse",
		"websocket",
		"websocket-cached",
		"auto"
	]),
	timeoutMs: z.natural(),
	websocketConnectTimeoutMs: z.natural(),
	streamIdleTimeoutMs: z.number().min(Number.MIN_VALUE).max(MAX_TIMER_DELAY_MS).default(DEFAULT_STREAM_IDLE_TIMEOUT_MS),
	maxRequestImageBytes: z.number().step(1).min(1).default(DEFAULT_MAX_REQUEST_IMAGE_BYTES),
	maxRequestImages: z.number().step(1).min(1).default(50),
	imageOffloadCountQuantum: z.number().step(1).min(1),
	requestImageBudgetCount: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(20),
	requestImagePixelBudget: z.number().step(1).min(1).default(DEFAULT_REQUEST_IMAGE_PIXEL_BUDGET),
	requestImageMaxDimension: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER),
	requestImageMaxBytes: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER),
	retryPolicy: RetryPolicySchema
});
z.object({ providers: z.dict(profile).default({}).volatile() });
/** Field schemas of one route's profile, which an entry of the `providers` dict and a provider row share. */
const profileFields = profile.dict;
/**
* Runtime schema of one provider row, written flat: the route key in `provider`, then the profile fields of a
* `providers` entry. A changed profile field updates the running route in place; a changed `provider` restarts
* the row.
*/
const ProviderConfig = z.object({
	provider: z.string().required(),
	...Object.fromEntries(Object.entries(profileFields).map(([field, schema]) => [field, schema.volatile()]))
});
/**
* Read the profile a provider row configures.
* @param config - the row's parsed config.
* @returns the profile fields that have a value, without the route key.
*/
function rowProfile(config) {
	return Object.fromEntries(Object.entries(config).flatMap(([field, value]) => {
		if (field === "provider") return [];
		const current = Object.hasOwn(profileFields, field) ? value.get() : value;
		return current === void 0 ? [] : [[field, current]];
	}));
}
/** Reject removed pre-release profile fields and name their replacements. */
function rejectRemovedFields(provider, source) {
	const legacy = source;
	if ("provider" in legacy) throw new Error(`llm-pi-ai: provider "${provider}" sets "provider", which moved to the providers dict key`);
	if ("maxRetries" in legacy || "maxRetryDelayMs" in legacy) throw new Error(`llm-pi-ai: provider "${provider}" sets maxRetries or maxRetryDelayMs, which were removed; compose agent recovery with dsh-llm-retry`);
}
/** Reject a profile header that Fetch cannot put on a provider request. */
function assertValidHeaders(provider, headers) {
	for (const [name, value] of Object.entries(headers ?? {})) try {
		new Headers([[name, value]]);
	} catch {
		throw new Error(`llm-pi-ai: provider "${provider}" header "${name}" is not valid for Fetch; use a valid HTTP field name and a single-line value representable as bytes`);
	}
}
/**
* Resolve scalar defaults and materialize each route's serviceable models.
* Deferred catalog validation retains diagnostics without deleting configured
* routes. An omitted dict resolves to the empty, dormant route set.
* @param providers - configured provider profiles keyed by route.
* @param validation - writes require a complete catalog; stored reads retain catalog diagnostics.
* @returns validated profiles in configuration order.
*/
function resolveProfiles(providers, validation = "strict") {
	if (Array.isArray(providers)) throw new Error("llm-pi-ai: providers is now a dict keyed by provider route, not an array of profiles");
	const entries = Object.entries(providers ?? {});
	const resolved = /* @__PURE__ */ new Map();
	for (const [provider, source] of entries) {
		rejectRemovedFields(provider, source);
		if ("imageTargetBytes" in source) throw new Error("llm-pi-ai: imageTargetBytes is not configurable; pi uses the effective per-image cap as the target");
		if ("maxImageBytes" in source) throw new Error(`llm-pi-ai: provider "${provider}" must use requestImageMaxBytes to set the per-image cap; maxImageBytes is internal`);
		if (provider.length === 0) throw new Error("llm-pi-ai: provider names must be non-empty");
		if (source.baseURL !== void 0 && source.baseURL.length === 0) throw new Error(`llm-pi-ai: provider "${provider}" has an empty baseURL`);
		if (source.displayName !== void 0 && source.displayName.length === 0) throw new Error(`llm-pi-ai: provider "${provider}" has an empty displayName`);
		assertValidHeaders(provider, source.headers);
		const streamIdleTimeoutMs = source.streamIdleTimeoutMs ?? 3e5;
		if (!Number.isFinite(streamIdleTimeoutMs) || streamIdleTimeoutMs <= 0 || streamIdleTimeoutMs > MAX_TIMER_DELAY_MS) throw new Error(`llm-pi-ai: provider "${provider}" streamIdleTimeoutMs must be a positive finite number no greater than ${MAX_TIMER_DELAY_MS}`);
		const maxRequestImageBytes = source.maxRequestImageBytes ?? 20971520;
		if (!Number.isSafeInteger(maxRequestImageBytes) || maxRequestImageBytes <= 0) throw new Error(`llm-pi-ai: provider "${provider}" maxRequestImageBytes must be a positive integer`);
		const requestImageBudgetCount = source.requestImageBudgetCount ?? 20;
		if (!Number.isSafeInteger(requestImageBudgetCount) || requestImageBudgetCount <= 0) throw new Error(`llm-pi-ai: provider "${provider}" requestImageBudgetCount must be a positive safe integer`);
		if (requestImageBudgetCount > Math.floor(maxRequestImageBytes / 4)) throw new Error(`llm-pi-ai: provider "${provider}" maxRequestImageBytes must allow four base64 bytes per requestImageBudgetCount`);
		const maxRequestImages = source.maxRequestImages ?? 50;
		if (!Number.isSafeInteger(maxRequestImages) || maxRequestImages <= 0) throw new Error(`llm-pi-ai: provider "${provider}" maxRequestImages must be a positive safe integer`);
		const imageOffloadCountQuantum = source.imageOffloadCountQuantum ?? Math.min(10, maxRequestImages);
		if (!Number.isSafeInteger(imageOffloadCountQuantum) || imageOffloadCountQuantum <= 0 || imageOffloadCountQuantum > maxRequestImages) throw new Error(`llm-pi-ai: provider "${provider}" imageOffloadCountQuantum must be a positive safe integer no greater than maxRequestImages`);
		const requestImagePixelBudget = source.requestImagePixelBudget ?? 4194304;
		if (!Number.isSafeInteger(requestImagePixelBudget) || requestImagePixelBudget <= 0) throw new Error(`llm-pi-ai: provider "${provider}" requestImagePixelBudget must be a positive safe integer`);
		for (const field of ["requestImageMaxDimension", "requestImageMaxBytes"]) {
			const value = source[field];
			if (value !== void 0 && (!Number.isSafeInteger(value) || value <= 0)) throw new Error(`llm-pi-ai: provider "${provider}" ${field} must be a positive safe integer`);
		}
		const defaultInput = [...source.defaultInput ?? DEFAULT_INPUT];
		if (defaultInput.length === 0) throw new Error(`llm-pi-ai: provider "${provider}" defaultInput must name at least one modality`);
		const displayName = source.displayName ?? provider;
		let catalog;
		let piProvider;
		let catalogError;
		try {
			catalog = resolveRouteModels({
				provider,
				...source.api === void 0 ? {} : { api: source.api },
				...source.baseURL === void 0 ? {} : { baseURL: source.baseURL },
				...source.models === void 0 ? {} : { models: source.models },
				...source.modelOverrides === void 0 ? {} : { modelOverrides: source.modelOverrides },
				...source.compat === void 0 ? {} : { compat: source.compat },
				defaultInput,
				defaultContextWindow: source.defaultContextWindow ?? 1e6,
				defaultMaxTokens: source.defaultMaxTokens ?? 128e3
			}, validation);
			catalogError = catalog.modelErrors.values().next().value;
			piProvider = buildProvider({
				provider,
				displayName,
				...source.api === void 0 ? {} : { api: source.api },
				...source.baseURL === void 0 ? {} : { baseURL: source.baseURL },
				models: catalog.models,
				namesCredential: source.apiKeyEnv !== void 0
			});
		} catch (error) {
			if (validation === "strict" || !(error instanceof PiAiCatalogError)) throw error;
			catalogError ??= error.message;
		}
		const { apiKeyEnv, retryPolicy, models: _models, displayName: _displayName, requestImageMaxBytes, ...rest } = source;
		resolved.set(provider, {
			...rest,
			...requestImageMaxBytes === void 0 ? {} : { maxImageBytes: requestImageMaxBytes },
			provider,
			displayName,
			...apiKeyEnv === void 0 ? {} : { apiKeyEnv: credentialRef(apiKeyEnv) },
			streamIdleTimeoutMs,
			maxRequestImageBytes,
			maxRequestImages,
			imageOffloadCountQuantum,
			requestImagePixelBudget,
			requestImageBudgetCount,
			retryPolicy: resolveRetryPolicy(retryPolicy, `llm-pi-ai: provider "${provider}" retryPolicy`),
			...rest.headers === void 0 ? {} : { headers: { ...rest.headers } },
			...rest.thinkingBudgets === void 0 ? {} : { thinkingBudgets: { ...rest.thinkingBudgets } },
			configuredMaxTokens: catalog?.configuredMaxTokens ?? /* @__PURE__ */ new Map(),
			modelErrors: catalog?.modelErrors ?? /* @__PURE__ */ new Map(),
			...piProvider === void 0 ? {} : { piProvider },
			...catalogError === void 0 ? {} : { catalogError }
		});
	}
	return resolved;
}
//#endregion
//#region lib/types/provider-row.js
const name = "llm-pi-ai-provider";
const inject = ["piAiProviders"];
const Config = ProviderConfig;
/** Register this row's provider route and keep it current with the row's config. */
function apply(ctx, config) {
	ctx.on("internal/config", (fiber, next) => {
		const candidate = next();
		if (fiber === ctx.fiber) resolveProfiles({ [candidate.provider]: structuredClone(rowProfile(candidate)) });
		return candidate;
	}, { prepend: true });
	const registration = ctx.piAiProviders.register(config.provider, rowProfile(config));
	ctx.on("loader/volatile-update", () => {
		registration.replace(rowProfile(config));
	});
	ctx.inject(["settings"], (child) => {
		child.effect(() => child.settings.configure({ auto: false }, ctx.fiber));
	});
}
//#endregion
export { Config, apply, inject, name };
