/**
 * One pi-ai provider route as its own plugin row, for a composition layer that adds a route without restating
 * the `providers` dict of the `llm-pi-ai` adapter row: a deployment's home patch, a `--patch` overlay, a bundle.
 * The row's config is the route key in `provider` and the route's profile fields beside it; the row registers
 * them with the adapter row, which serves the route. A catalog route needs only its credential; a route pi-ai
 * does not ship declares its protocol, endpoint, and models.
 *
 * ```yaml
 * - id: llm-pi-ai-team-gateway
 *   name: '@deepseek-ai/dsh-llm-pi-ai/provider'
 *   config:
 *     provider: team-gateway
 *     displayName: Team Gateway
 *     apiKeyEnv: TEAM_GATEWAY_API_KEY
 *     api: openai-completions
 *     baseURL: https://gateway.team.example/v1
 *     models:
 *       - id: team-large
 *         contextWindow: 65536
 *         maxTokens: 4096
 * ```
 *
 * A row and the adapter row's dict, or several rows, may name one route; the declaration that comes last in the
 * composed entry list is the one in effect, and the dict takes the position of the adapter's row.
 *
 * @module @deepseek-ai/dsh-llm-pi-ai/provider
 */
import type { Context } from '@deepseek-ai/cordis';
import type { ProviderRowConfig } from './config.ts';
export declare const name = "llm-pi-ai-provider";
export declare const inject: string[];
export declare const Config: import("@deepseek-ai/schemastery").default<Schemastery.ObjectS<NoInfer<{
    provider: import("@deepseek-ai/schemastery").default<string, string, "defined">;
}>>, Schemastery.ObjectT<NoInfer<{
    provider: import("@deepseek-ai/schemastery").default<string, string, "defined">;
}>>, "plain">;
/** Register this row's provider route and keep it current with the row's config. */
export declare function apply(ctx: Context, config: ProviderRowConfig): void;
//# sourceMappingURL=provider-row.d.ts.map