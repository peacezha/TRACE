import type { ImagesContext, ImagesFunction, ImagesOptions, ImagesOutputContent, Usage } from "../types.ts";
export interface PiImageOptions extends ImagesOptions {
    /** Optional session identifier for gateway correlation/analytics. */
    sessionId?: string;
}
/** Wire request body sent by `pi-image` to `POST <baseUrl>/image`. */
export type PiImageRequest = {
    model: string;
    context: ImagesContext;
    options?: {
        aspectRatio?: string;
        size?: string;
        sessionId?: string;
        metadata?: Record<string, unknown>;
    };
};
/** Wire response body returned by a `pi-image` backend on `200 OK`. */
export type PiImageResponse = {
    output: ImagesOutputContent[];
    usage?: Usage;
    responseId?: string;
};
/** Image generation through pi's canonical `POST <baseUrl>/image` protocol. */
export declare const generateImages: ImagesFunction<PiImageOptions>;
//# sourceMappingURL=pi-image.d.ts.map