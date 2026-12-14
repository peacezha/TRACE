import type { AssistantImages, ImageApi, ImageContent, ImageModel, Usage } from "../types.ts";
export declare function failImageResult(output: AssistantImages, message: string): AssistantImages;
export declare function finiteNonNegative(value: unknown): number;
export declare function parseOpenRouterError(value: unknown): string | undefined;
export declare function parseDataUrl(value: string): ImageContent | undefined;
export declare function parseOpenRouterImageUsage(value: unknown, model: ImageModel<ImageApi>, options?: {
    allowDirectCostWithoutByok?: boolean;
}): Usage | undefined;
//# sourceMappingURL=openrouter-images-shared.d.ts.map