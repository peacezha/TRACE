/**
 * Plugins contribute top-level fields and `x-deepseek-harness-` headers to official
 * DeepSeek requests. The adapter prepares and accepts the body fields together.
 * @module @deepseek-ai/dsh-deepseek-llm-api-extensions
 */
import { Context, Service } from '@deepseek-ai/cordis';
import type { DeepSeekLlmApiExtensionMap, DeepSeekLlmApiExtensionProvider, DeepSeekLlmApiExtensionRequest, DeepSeekLlmApiHeaderMap, DeepSeekLlmApiHeaderProvider, DeepSeekLlmApiHeaderRequest, PreparedDeepSeekLlmApiExtensions } from './types.ts';
export type * from './types.ts';
declare module '@deepseek-ai/cordis' {
    interface Context {
        deepseekLlmApiExtensions: DeepSeekLlmApiExtensionRegistry;
    }
}
/** Registry of independently owned top-level fields and request headers for official DeepSeek requests. */
export declare class DeepSeekLlmApiExtensionRegistry extends Service {
    private readonly providers;
    /** Fields whose preparation failure was already logged; later failures stay silent. */
    private readonly warnedFields;
    private readonly headerProviders;
    /** Headers whose omission was already logged; later omissions stay silent. */
    private readonly warnedHeaders;
    constructor(ctx: Context);
    /**
     * Register the sole provider of one top-level request field. Registration is effect-scoped.
     * @param field - declaration-merged field owned by the provider.
     * @param provider - request-time field preparation and optional acceptance behavior.
     * @returns disposer that releases the field.
     */
    register<K extends keyof DeepSeekLlmApiExtensionMap>(field: K, provider: DeepSeekLlmApiExtensionProvider<DeepSeekLlmApiExtensionMap[K]>): () => Promise<void>;
    /**
     * Prepare every currently registered field from one immutable base request.
     * A provider whose preparation throws, or whose value cannot be cloned, is omitted
     * from this request; the first such failure per field is logged. Only cancellation rejects. Field values are cloned
     * and frozen; providers retain no mutable alias to the outgoing request.
     * @param request - exact serialized request facts before extension fields.
     * @returns detached fields and their idempotent joint acceptance transaction.
     */
    prepare(request: DeepSeekLlmApiExtensionRequest): Promise<PreparedDeepSeekLlmApiExtensions>;
    /**
     * Register the sole provider of one request header for the calling fiber.
     * The adapter reserves its user-id, session-id, and compact headers.
     * @param name - declaration-merged lowercase `x-deepseek-harness-` header of hyphen-separated ASCII letters and digits.
     * @param provider - synchronous request-time value computation.
     * @returns disposer that releases the header.
     */
    registerHeader<K extends keyof DeepSeekLlmApiHeaderMap>(name: K, provider: DeepSeekLlmApiHeaderProvider<DeepSeekLlmApiHeaderMap[K]>): () => Promise<void>;
    /**
     * Compute every currently registered header for one model request. A provider that
     * returns `undefined` contributes nothing. A provider that throws, or returns a value
     * other than non-empty printable ASCII without leading or trailing whitespace, is
     * omitted from this request; the first such omission per header is logged.
     * @param request - request identity and auxiliary purpose.
     * @returns frozen header names and values to add to the HTTP request.
     */
    headers(request: DeepSeekLlmApiHeaderRequest): Readonly<Record<string, string>>;
    private warnHeader;
}
export default DeepSeekLlmApiExtensionRegistry;
//# sourceMappingURL=index.d.ts.map