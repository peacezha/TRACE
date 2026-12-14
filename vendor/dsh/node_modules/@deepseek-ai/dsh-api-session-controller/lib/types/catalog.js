import { RemoteError } from '@deepseek-ai/dsh-typert-protocol';
/**
 * Check a GUI selection against the current available provider catalog.
 * @param ctx - Host LLM registry.
 * @param selection - stored or explicitly requested selection.
 * @returns whether the exact model is currently advertised as available.
 */
export async function modelAvailable(ctx, selection) {
    try {
        return await ctx.llm.isModelInCatalog(selection.provider, selection.model);
    }
    catch (error) {
        throw new RemoteError('session/model-unavailable', error instanceof Error ? error.message : String(error), { provider: selection.provider, model: selection.model });
    }
}
//# sourceMappingURL=catalog.js.map