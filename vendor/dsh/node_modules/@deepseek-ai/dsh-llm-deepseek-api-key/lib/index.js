import { APP_IDENTITY, INVALID_CREDENTIAL_CODE, LlmError } from "@deepseek-ai/dsh-llm";
import { DeepSeekAuthError } from "@deepseek-ai/dsh-deepseek-auth";
import { launchEnvironmentOf } from "@deepseek-ai/dsh-launch-environment";
import { PUBLIC_BASE_URL, catalogModelInfo, createModelListingCache, deepSeekConfigFields, isBuiltInCatalog, modelListingConfigFields, modelListingURL, plainOptions, refuseListedModel, registerDeepSeekProvider, resolveAdapterOptions, resolveListedCatalog, resolveListingTiming } from "@deepseek-ai/dsh-llm-deepseek";
import z from "@deepseek-ai/schemastery";
import { credentialRef } from "@deepseek-ai/dsh-credentials";
//#region lib/types/config.js
/** Origin of the official API, the only endpoint whose `/models` listing this route follows. */
const OFFICIAL_ORIGIN = new URL(PUBLIC_BASE_URL).origin;
const Config = z.object({
	...deepSeekConfigFields,
	...modelListingConfigFields,
	apiKeyEnv: z.string().role("credential-ref").default("DEEPSEEK_API_KEY").volatile()
});
/** Read one validated provider configuration.
* @param config - live plugin configuration.
* @returns detached resolver inputs.
*/
function plainOptions$1(config) {
	return {
		...plainOptions(config),
		apiKeyEnv: config.apiKeyEnv.get()
	};
}
/** Resolve API-key, listing, and protocol settings together.
* @param config - raw deployment settings.
* @param environment - application launch environment.
* @returns validated endpoint facts, the matching credential reference, and the listing the catalog follows.
*/
function resolveAdapterOptions$1(config, environment) {
	const { modelsTimeoutMs: _timeout, modelsMaxAgeMs: _maxAge, apiKeyEnv, ...messages } = config;
	const timing = resolveListingTiming(config, "llm-deepseek-api-key");
	const connection = resolveAdapterOptions(messages, environment);
	const listed = new URL(connection.baseURL).origin === OFFICIAL_ORIGIN && isBuiltInCatalog(connection.models);
	return {
		...connection,
		apiKeyEnv: credentialRef(apiKeyEnv ?? "DEEPSEEK_API_KEY"),
		...listed ? { listing: {
			url: modelListingURL(connection.baseURL),
			...timing
		} } : {}
	};
}
//#endregion
//#region lib/types/index.js
const name = "llm-deepseek-api-key";
const inject = ["llm", "deepseekAuth"];
const PROVIDER = "deepseek-official";
/** Console tag of listing diagnostics; product profiles mount no console exporter for `ctx.logger`. */
const LOG_TAG = "[llm-deepseek-api-key]";
function apply(ctx, config) {
	/** Settings namespace of this mount, which the provider directory lists and credential diagnostics name. */
	const settingsNs = ctx.fiber.entry?.options.id ?? "llm-deepseek-api-key";
	const options = () => resolveAdapterOptions$1(plainOptions$1(config), launchEnvironmentOf(ctx));
	options();
	ctx.effect(() => ctx.deepseekAuth.connect("api-key", PROVIDER, () => {
		const connection = options();
		return {
			baseURL: connection.baseURL,
			reference: connection.apiKeyEnv,
			owner: settingsNs
		};
	}), "llm-deepseek-api-key: API-key deployment");
	/**
	* The key `ctx.deepseekAuth` releases for `endpoint` from one configuration generation, in the header Messages
	* expects; `undefined` when none is configured or `endpoint` is outside the route's deployment. An unusable key fails
	* as this route's `INVALID_CREDENTIAL`; store failures propagate.
	*/
	const resolveAuth = async (connection, endpoint) => {
		try {
			return await ctx.deepseekAuth.authorize({
				consumer: settingsNs,
				accepts: ["api-key"],
				billing: "api-key",
				destination: { url: endpoint },
				connections: { "api-key": {
					baseURL: connection.baseURL,
					reference: connection.apiKeyEnv
				} },
				apiKeyHeaders: ["x-api-key"]
			});
		} catch (error) {
			if (error instanceof DeepSeekAuthError && error.code === "INVALID_CREDENTIAL") throw new LlmError(error.message, INVALID_CREDENTIAL_CODE, { cause: error });
			throw error;
		}
	};
	const missingCredential = (connection) => new LlmError(`llm-deepseek: no API key for provider route "${PROVIDER}"; store ${connection.apiKeyEnv} through the credentials service (the web Models page writes it), or export ${connection.apiKeyEnv} in the launching environment`, "MISSING_CREDENTIAL");
	const listings = createModelListingCache(ctx, name, PROVIDER, {
		settings: () => options().listing,
		credential: async (url) => (await resolveAuth(options(), url))?.headers
	});
	let reportedListing;
	/** Resolve the catalog, reporting each listing's hidden entries and dropped badges once. */
	const connectionOf = (connection, view) => {
		if (view === void 0) return {
			...connection,
			offered: connection.models,
			refusals: /* @__PURE__ */ new Map(),
			badges: /* @__PURE__ */ new Map()
		};
		const catalog = resolveListedCatalog({
			listing: view.listing?.entries,
			supported: connection.models,
			overrides: {},
			routeMaxTokens: connection.maxTokens,
			clientVersion: APP_IDENTITY.version
		});
		if (view.listing !== reportedListing) {
			reportedListing = view.listing;
			for (const problem of catalog.problems) console.warn(LOG_TAG, problem);
		}
		return {
			...connection,
			models: catalog.resolution,
			offered: catalog.offered,
			refusals: catalog.refusals,
			badges: catalog.badges
		};
	};
	ctx.llm.registerConfigurableProviders([{
		provider: PROVIDER,
		displayName: "DeepSeek API",
		settingsNs,
		settingsPath: []
	}]);
	registerDeepSeekProvider(ctx, PROVIDER, {
		providerName: "DeepSeek API",
		options: () => {
			const connection = options();
			return connectionOf(connection, connection.listing === void 0 ? void 0 : listings.current());
		},
		connect: async (signal) => {
			const connection = options();
			if (connection.listing === void 0) return connectionOf(connection, void 0);
			let view;
			try {
				view = await listings.view(connection.listing, signal);
			} catch (error) {
				if (signal?.aborted === true) throw error;
				return connectionOf(connection, void 0);
			}
			return connectionOf(connection, view);
		},
		resolveAuth,
		missingCredential,
		admit: (connection, model) => {
			refuseListedModel(model, connection.refusals.get(model));
		},
		discoverModels: async (provider) => {
			const connection = options();
			if (connection.listing === void 0) {
				if (await resolveAuth(connection, connection.baseURL) === void 0) return [];
				return connection.models.map((model) => catalogModelInfo(provider, model));
			}
			const view = await listings.view(connection.listing);
			if (!view.authenticated) return [];
			const { offered, badges } = connectionOf(connection, view);
			return offered.map((model) => catalogModelInfo(provider, model, badges.get(model.id)));
		}
	});
	let following = options().listing !== void 0;
	ctx.on("loader/volatile-update", () => {
		let next;
		try {
			next = options().listing !== void 0;
		} catch (_rejectedConfiguration) {
			return;
		}
		if (next !== following) listings.invalidate();
		following = next;
	});
}
//#endregion
export { Config, apply, inject, name };
