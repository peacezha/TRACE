/** Session model validation against the currently advertised provider catalog. */
import type { Context } from '@deepseek-ai/cordis';
import type { ModelSelection } from './types.ts';
/**
 * Check a GUI selection against the current available provider catalog.
 * @param ctx - Host LLM registry.
 * @param selection - stored or explicitly requested selection.
 * @returns whether the exact model is currently advertised as available.
 */
export declare function modelAvailable(ctx: Context, selection: ModelSelection): Promise<boolean>;
//# sourceMappingURL=catalog.d.ts.map