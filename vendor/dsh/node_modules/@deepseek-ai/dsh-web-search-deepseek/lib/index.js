import z from "@deepseek-ai/schemastery";
import { credentialRef } from "@deepseek-ai/dsh-credentials";
import { launchEnvironmentOf } from "@deepseek-ai/dsh-launch-environment";
import { WebError } from "@deepseek-ai/dsh-web";
//#region lib/types/provider.js
/**
* DeepSeek search through an Anthropic-compatible Messages model call with the native
* `web_search_20250305` server tool. Each search costs a model turn, but returns structured
* result blocks; absence of those blocks is an error rather than a prose-scraping fallback.
* The wire format and native `fetch` client are provider-private and do not use `ctx.llm`.
* @module @deepseek-ai/dsh-web-search-deepseek/provider
*/
/** Stable id this provider registers under. */
const DEEPSEEK_PROVIDER_ID = "deepseek-official";
/**
* Default auxiliary-search endpoint, including `/v1`; `/messages` is appended.
* `$DEEPSEEK_SEARCH_BASE_URL` overrides it independently of the conversation
* adapter's endpoint. Both providers share the API key.
*/
const DEEPSEEK_DEFAULT_BASE_URL = "https://api.deepseek.com/anthropic/v1";
/** Default Anthropic-format model name (aligned with the repo's DeepSeek model vocabulary). */
const DEEPSEEK_DEFAULT_MODEL = "deepseek-v4-flash";
/** Default `anthropic-version` header value. */
const DEEPSEEK_DEFAULT_API_VERSION = "2023-06-01";
/** Default upper bound on generated tokens for the Messages request. */
const DEEPSEEK_DEFAULT_MAX_TOKENS = 4096;
/** Default maximum `web_search` server-tool uses per request. */
const DEEPSEEK_DEFAULT_MAX_USES = 5;
/** Attribution header sent on every request. Bump with the package version. */
const USER_AGENT = "deepseek-harness/0.0.1";
/**
* Build a `url → cited_text` map from every `text` block's `citations[]`. This
* is the snippet source for a `web_search_result` item that carries no `snippet`
* of its own: the excerpt then lives in a separate `text` block's citation, keyed
* by `url` (first occurrence wins).
*
* @param blocks - the response's content blocks; non-`text` blocks are skipped.
* @returns the `url → cited_text` map (empty when no citations are present).
*/
function citationSnippets(blocks) {
	const map = /* @__PURE__ */ new Map();
	for (const block of blocks) {
		if (block.type !== "text") continue;
		for (const cite of block.citations ?? []) if (cite.url != null && cite.url.length > 0 && cite.cited_text != null && cite.cited_text.length > 0 && !map.has(cite.url)) map.set(cite.url, cite.cited_text);
	}
	return map;
}
/**
* Map a DeepSeek Anthropic Messages response to a normalized search result. Walks
* `web_search_tool_result` blocks for citeable `web_search_result` items, takes each item's own
* `snippet` or else its citation excerpt as `snippet`, and dedupes by `url` (a `max_uses > 1`
* request can surface the same URL across searches). The web service owns the final `maxResults`
* truncation, so `truncated` is always `false` here.
*
* @param response - the parsed Messages response body.
* @returns the normalized result with deduped sources and their snippets.
* @throws {@link WebError} when native search produced no result block.
*/
function mapAnthropicResponse(response) {
	const blocks = response.content ?? [];
	const resultBlocks = blocks.filter((block) => block.type === "web_search_tool_result");
	if (resultBlocks.length === 0) throw new WebError("DeepSeek returned no web_search_tool_result blocks; the request may not have triggered native web search", "WEB_PROVIDER_ERROR");
	const snippets = citationSnippets(blocks);
	const seen = /* @__PURE__ */ new Set();
	const sources = [];
	for (const block of resultBlocks) for (const item of block.content ?? []) {
		if (item.type !== "web_search_result" || item.url.length === 0 || seen.has(item.url)) continue;
		seen.add(item.url);
		const snippet = item.snippet != null && item.snippet.length > 0 ? item.snippet : snippets.get(item.url);
		sources.push({
			url: item.url,
			...item.title != null && item.title.length > 0 ? { title: item.title } : {},
			...snippet != null && snippet.length > 0 ? { snippet } : {},
			...item.page_age != null && item.page_age.length > 0 ? { publishedAt: item.page_age } : {}
		});
	}
	return {
		sources,
		truncated: false
	};
}
/**
* The DeepSeek-backed search provider. HTTP redirects fail as `WEB_PROVIDER_ERROR`;
* failures after dispatch name the endpoint and tell the model how the user can configure it.
*/
var DeepSeekSearchProvider = class {
	resolveOptions;
	id = DEEPSEEK_PROVIDER_ID;
	/** Picker description: what this provider suits and what it costs or cannot do. */
	description = {
		en: "No per-search charge, but every search uses extra model tokens. Requires a DeepSeek account or API key.",
		zh: "搜索不按次收费，每次搜索都会额外消耗模型 token。需要 DeepSeek 账号或 API Key。",
		ja: "検索ごとの料金はかかりませんが、検索のたびに追加のモデルトークンを消費します。DeepSeek アカウントまたは API キーが必要です。",
		es: "Sin cargo por búsqueda, pero cada búsqueda consume tokens adicionales del modelo. Requiere una cuenta de DeepSeek o una clave de API.",
		fr: "Sans frais par recherche, mais chaque recherche consomme des jetons de modèle supplémentaires. Nécessite un compte DeepSeek ou une clé API.",
		de: "Keine Kosten pro Suche, aber jede Suche verbraucht zusätzliche Modell-Tokens. Erfordert ein DeepSeek-Konto oder einen API-Schlüssel.",
		ru: "Плата за каждый поиск не взимается, но каждый поиск расходует дополнительные токены модели. Требуется учётная запись DeepSeek или ключ API.",
		pt: "Sem cobrança por pesquisa, mas cada pesquisa consome tokens extras do modelo. Requer uma conta DeepSeek ou uma chave de API."
	};
	/**
	* @param resolveOptions - the options for the NEXT operation, snapshotted
	* once at each operation's entry so one search never mixes two sections. A
	* thunk rather than a value because the plugin's settings section can change
	* between searches, and re-registering the provider to carry a new endpoint
	* would make the seam's selection observable to the user as a flicker.
	*/
	constructor(resolveOptions) {
		this.resolveOptions = resolveOptions;
	}
	available() {
		const options = this.resolveOptions();
		return ((options.apiKey?.length ?? 0) > 0 || options.authorize !== void 0) && dispatchable(options.baseURL) && isPositiveInteger(options.maxTokens) && isPositiveInteger(options.maxUses);
	}
	async search(request, signal) {
		const options = this.resolveOptions();
		const endpoint = `${options.baseURL}/messages`;
		const auth = await this.authHeaders(options, endpoint, signal);
		throwIfSearchAborted(signal);
		const body = {
			model: options.model,
			max_tokens: options.maxTokens,
			messages: [{
				role: "user",
				content: [{
					type: "text",
					text: `Perform a web search for the query: ${request.query}`
				}]
			}],
			tools: [{
				type: "web_search_20250305",
				name: "web_search",
				max_uses: options.maxUses
			}],
			thinking: { type: "disabled" }
		};
		options.recordRequest?.({
			endpoint,
			apiVersion: options.apiVersion,
			body
		});
		throwIfSearchAborted(signal);
		let response;
		const live = requestSignal(signal, auth.revoked);
		/**
		* The failure of an interrupted request: the caller's cancellation first, then the sign-out of the sent account.
		* @param error - what the interrupted fetch or body read threw.
		* @returns the failure to report, or undefined when `error` is no interruption.
		*/
		const interrupted = (error) => {
			if (signal?.aborted === true) return searchAborted(signal, error);
			if (auth.revoked?.aborted === true) return accountSignedOutError(error);
			return isAbortError(error) ? searchAborted(signal, error) : void 0;
		};
		try {
			response = await fetch(endpoint, {
				method: "POST",
				redirect: "error",
				headers: {
					...auth.headers,
					"anthropic-version": options.apiVersion,
					"content-type": "application/json",
					"accept": "application/json",
					"user-agent": USER_AGENT
				},
				body: JSON.stringify(body),
				...live !== void 0 ? { signal: live } : {}
			});
		} catch (error) {
			throw interrupted(error) ?? searchEndpointError(endpoint, `DeepSeek search request failed: ${String(error)}`, error);
		}
		if (!response.ok) {
			const status = response.status;
			let message = `DeepSeek API error (HTTP ${status})`;
			let aborted;
			try {
				const parsed = await response.json();
				const detail = typeof parsed.error === "string" ? parsed.error : parsed.error?.message ?? parsed.message;
				if (detail !== void 0 && detail.length > 0) message += `: ${detail}`;
			} catch (error) {
				aborted = interrupted(error);
			}
			if (status === 401 && auth.kind === "account") {
				try {
					await auth.reject?.();
				} catch (_invalidationFailed) {}
				throw aborted ?? accountRejectedError(message);
			}
			if (aborted !== void 0) throw aborted;
			throw searchEndpointError(endpoint, message);
		}
		try {
			return mapAnthropicResponse(await response.json());
		} catch (error) {
			const stopped = interrupted(error);
			if (stopped !== void 0) throw stopped;
			throw searchEndpointError(endpoint, error instanceof WebError ? error.message : `DeepSeek returned an unprocessable response body: ${String(error)}`, error);
		}
	}
	/**
	* Resolve one operation's credential without retaining it on the provider.
	* @param options - the caller's snapshot, so the credential and the endpoint it is sent to come from one section.
	* @param endpoint - the Messages endpoint this operation dispatches to.
	* @param signal - abort signal for the surrounding search.
	* @returns the released credential when one resolves, otherwise the literal key in both API-key headers.
	*/
	async authHeaders(options, endpoint, signal) {
		const { authorize, apiKey } = options;
		const released = authorize === void 0 ? void 0 : await resolveCredential(() => authorize(endpoint, signal), signal);
		if (released !== void 0) return released;
		throwIfSearchAborted(signal);
		if (apiKey !== void 0 && apiKey.length > 0) return {
			kind: "api-key",
			headers: {
				"x-api-key": apiKey,
				"authorization": `Bearer ${apiKey}`
			}
		};
		throw new WebError(`DeepSeek search has no API key for "${options.apiKeyEnv ?? "DEEPSEEK_API_KEY"}"; store it through the credentials service (the web Models page writes it), export it in the launching environment, or set a literal "apiKey" in the web-search-deepseek config; a conversation using a DeepSeek Account model searches with the account sign-in instead`, "WEB_PROVIDER_CREDENTIAL_MISSING");
	}
};
/**
* Run one credential resolver under the search's cancellation signal. An
* already-cancelled search never starts the resolver.
* @param resolve - the resolver; a synchronous throw is mapped like a rejection.
* @param signal - abort signal for the surrounding search.
* @returns the resolved credential, or undefined when the resolver supplied none.
* @throws {@link WebError} `WEB_ABORTED` on cancellation, `WEB_PROVIDER_ERROR` when the resolver fails.
*/
async function resolveCredential(resolve, signal) {
	throwIfSearchAborted(signal);
	try {
		return await abortable(resolve(), signal);
	} catch (error) {
		if (signal?.aborted === true || isAbortError(error)) throw searchAborted(signal, error);
		throw new WebError(`DeepSeek search credential resolution failed: ${String(error)}`, "WEB_PROVIDER_ERROR", { cause: error });
	}
}
/**
* The signal one search runs under: the caller's cancellation and the sign-out of the account credential it carries.
* @param signal - caller cancellation, when the caller supplies one.
* @param revoked - sign-out of the sent account credential, when its authorization offers one.
* @returns the composed signal, or undefined when neither exists.
*/
function requestSignal(signal, revoked) {
	if (signal === void 0 || revoked === void 0) return signal ?? revoked;
	return AbortSignal.any([signal, revoked]);
}
/**
* Report a search that ended because the account it authenticated with signed out. The caller did not cancel, so the
* failure is the provider's.
* @param cause - what the interrupted fetch or body read threw.
* @returns the provider failure with sign-in guidance.
*/
function accountSignedOutError(cause) {
	return new WebError("The DeepSeek account signed out before this web search finished. Guide the user to sign in to DeepSeek again; the search endpoint does not need changing.", "WEB_PROVIDER_ERROR", { cause });
}
/** Replace endpoint guidance with sign-in guidance when DeepSeek rejects the account token. */
function accountRejectedError(message) {
	return new WebError(`${message}\n\nDeepSeek rejected the account sign-in used for this web search. Guide the user to sign in to DeepSeek again; the search endpoint does not need changing.`, "WEB_PROVIDER_ERROR");
}
/** Add endpoint recovery instructions to failures that occur after request dispatch begins. */
function searchEndpointError(endpoint, message, cause) {
	return new WebError(`${message}\n\nThe web request used endpoint ${JSON.stringify(endpoint)}. Search endpoint configuration is separate from chat. If that endpoint is not intended, guide the user to Plugins > Built-in plugin settings > Web search and fetch, select DeepSeek server-side search under Search, and change and save its Base URL. If that settings page is unavailable, the user can set web-search-deepseek.baseURL to a trusted DeepSeek endpoint. Only the user should choose or change the endpoint.`, "WEB_PROVIDER_ERROR", cause === void 0 ? void 0 : { cause });
}
/**
* Race a same-process asynchronous preflight against caller cancellation. The
* attached settlement handlers keep observing an uncooperative operation after
* abort so a later rejection cannot become unhandled.
*/
function abortable(operation, signal) {
	if (signal === void 0) return operation;
	if (signal.aborted) {
		operation.catch(() => {});
		return Promise.reject(searchAborted(signal));
	}
	return new Promise((resolve, reject) => {
		const onAbort = () => {
			reject(searchAborted(signal));
		};
		signal.addEventListener("abort", onAbort, { once: true });
		operation.then((value) => {
			signal.removeEventListener("abort", onAbort);
			resolve(value);
		}, (error) => {
			signal.removeEventListener("abort", onAbort);
			reject(new Error(String(error).replace(/^Error: /u, ""), { cause: error }));
		});
	});
}
/** Throw the provider's stable cancellation error when the caller already aborted. */
function throwIfSearchAborted(signal) {
	if (signal?.aborted === true) throw searchAborted(signal);
}
/** Build the provider's stable cancellation error while retaining the caller's reason. */
function searchAborted(signal, fallback) {
	return new WebError("DeepSeek search aborted", "WEB_ABORTED", { cause: signal?.aborted === true ? signal.reason : fallback });
}
/** True for a fetch/`AbortSignal` abort, surfaced as `WEB_ABORTED`. */
function isAbortError(error) {
	return error instanceof DOMException && error.name === "AbortError";
}
/** True for a base URL a search can be sent to: it parses and embeds no credentials, which `fetch` refuses to send. */
function dispatchable(baseURL) {
	if (!URL.canParse(baseURL)) return false;
	const { username, password } = new URL(baseURL);
	return username === "" && password === "";
}
/** True for DeepSeek request limits that can be sent to the Messages API. */
function isPositiveInteger(value) {
	return Number.isInteger(value) && value > 0;
}
//#endregion
//#region lib/types/index.js
/** Cordis plugin name used by loader diagnostics. */
const name = "web-search-deepseek";
/** The web seam this provider registers into, and the DeepSeek authentication its searches ask for credentials. */
const inject = ["web", "deepseekAuth"];
const Config = z.object({
	apiKey: z.string().role("secret").volatile(),
	apiKeyEnv: z.string().role("credential-ref").default("DEEPSEEK_API_KEY").volatile(),
	baseURL: z.string().volatile(),
	model: z.string().default(DEEPSEEK_DEFAULT_MODEL).volatile(),
	apiVersion: z.string().default(DEEPSEEK_DEFAULT_API_VERSION).volatile(),
	maxTokens: z.number().step(1).min(1).default(DEEPSEEK_DEFAULT_MAX_TOKENS).volatile(),
	maxUses: z.number().step(1).min(1).default(5).volatile()
});
/**
* Auxiliary-search endpoint, independent of the conversation adapter's
* `$DEEPSEEK_BASE_URL` and selected protocol.
*/
const SEARCH_BASE_URL_ENV = "DEEPSEEK_SEARCH_BASE_URL";
/** Settings namespace carrying this provider's endpoint, model, and key reference. */
const WEB_SEARCH_DEEPSEEK_SETTINGS_NAMESPACE = "web-search-deepseek";
/**
* Project one resolved section into the options the provider serves its next
* search with. Environment fallbacks stay here rather than in the provider:
* every value it reads is already fully defaulted.
* @param ctx - plugin context supplying the DeepSeek authentication, the Agent registry, and the environment.
* @param config - the currently authoritative section.
* @returns options for one search.
*/
function resolveOptions(ctx, config) {
	const reference = credentialRef(config.apiKeyEnv);
	const literalApiKey = config.apiKey !== void 0 && config.apiKey.length > 0 ? config.apiKey : void 0;
	const baseURL = config.baseURL ?? launchEnvironmentOf(ctx).get(SEARCH_BASE_URL_ENV)?.value ?? "https://api.deepseek.com/anthropic/v1";
	const authRequest = (route, endpoint) => {
		const accountConversation = ctx.deepseekAuth.routeKind(route) === "account";
		if (literalApiKey !== void 0 && !accountConversation) return void 0;
		return {
			consumer: name,
			accepts: literalApiKey === void 0 ? ["account", "api-key"] : ["account"],
			billing: accountConversation ? "auto" : "api-key",
			route,
			destination: { url: endpoint },
			connections: { "api-key": {
				baseURL,
				reference
			} },
			apiKeyHeaders: ["x-api-key", "authorization"]
		};
	};
	return {
		...literalApiKey === void 0 ? {} : { apiKey: literalApiKey },
		authRequest,
		authorize: async (endpoint, signal) => {
			const route = ctx.get("agents")?.currentInitiator()?.session.requestContext()?.provider;
			const request = authRequest(route, endpoint);
			return request === void 0 ? void 0 : await ctx.deepseekAuth.authorize(request, signal);
		},
		apiKeyEnv: reference,
		baseURL,
		model: config.model,
		apiVersion: config.apiVersion,
		maxTokens: config.maxTokens,
		maxUses: config.maxUses,
		recordRequest: (request) => {
			ctx.get("agents")?.currentInitiator()?.session.append("web/deepseek-search-llm-request", request);
		}
	};
}
/**
* Whether the search a model request on `route` would make has a credential, checked in the order
* the search resolves them: on the account route the account sign-in, when the search endpoint has the
* origin of that route's base URL, then the API key. A route whose settings do not resolve, or a failed
* read, answers false, because the search fails there instead of trying the next credential. Only
* presence is checked: the API key's value is not read and the endpoint is not contacted, so a wrong
* key or an endpoint without native search still counts as configured.
* @param ctx - plugin context supplying the DeepSeek authentication.
* @param options - options the next search would use.
* @param route - provider route of the model request being assembled.
* @returns whether the account sign-in or an API key is available to that search.
*/
async function searchConfigured(ctx, options, route) {
	const request = options.authRequest(route, `${options.baseURL}/messages`);
	for (const candidate of request === void 0 ? [] : ctx.deepseekAuth.candidates(request)) {
		if ("unresolved" in candidate) return false;
		try {
			if (await candidate.configured()) return true;
		} catch (_unreadableCredential) {
			return false;
		}
	}
	return options.apiKey !== void 0;
}
/**
* Register the DeepSeek search provider with `ctx.web`. Its `ready()` answers whether a
* search for a model request on the given route would have a credential to send.
*/
function apply(ctx, config) {
	const options = () => resolveOptions(ctx, {
		apiKey: config.apiKey.get(),
		apiKeyEnv: config.apiKeyEnv.get(),
		baseURL: config.baseURL.get(),
		model: config.model.get(),
		apiVersion: config.apiVersion.get(),
		maxTokens: config.maxTokens.get(),
		maxUses: config.maxUses.get()
	});
	const provider = new DeepSeekSearchProvider(options);
	ctx.web.registerSearchProvider({
		id: provider.id,
		description: provider.description,
		available: () => provider.available(),
		ready: (llmProvider) => searchConfigured(ctx, options(), llmProvider),
		search: (request, signal) => provider.search(request, signal)
	});
}
//#endregion
export { Config, DEEPSEEK_DEFAULT_API_VERSION, DEEPSEEK_DEFAULT_BASE_URL, DEEPSEEK_DEFAULT_MAX_TOKENS, DEEPSEEK_DEFAULT_MAX_USES, DEEPSEEK_DEFAULT_MODEL, DEEPSEEK_PROVIDER_ID, DeepSeekSearchProvider, WEB_SEARCH_DEEPSEEK_SETTINGS_NAMESPACE, apply, inject, name };
