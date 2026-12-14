import type { OAuthCredential } from "../auth/types.ts";
import type { ClassifierModel, ImageModel, Model, ThinkingLevelMap } from "../types.ts";
export declare const DEFAULT_RADIUS_GATEWAY = "https://radius.pi.dev";
export type RadiusGatewayModel = {
    id: string;
    name: string;
    reasoning: boolean;
    thinkingLevelMap?: ThinkingLevelMap;
    input: ("text" | "image")[];
    cost: Model<"pi-messages">["cost"];
    contextWindow: number;
    maxTokens: number;
};
export type RadiusGatewayClassifierModel = {
    id: string;
    name: string;
    input: ("text" | "image")[];
    cost: ClassifierModel<"pi-decision">["cost"];
    contextWindow: number;
};
export type RadiusGatewayImageModel = {
    id: string;
    name: string;
    input: ("text" | "image")[];
    output: ("text" | "image")[];
    cost: ImageModel<"pi-image">["cost"];
};
export type RadiusGatewayConfig = {
    baseUrl: string;
    models: RadiusGatewayModel[];
    decision?: RadiusGatewayClassifierModel[];
    images?: RadiusGatewayImageModel[];
};
export type RadiusOAuthCredential = OAuthCredential & {
    gatewayConfig?: RadiusGatewayConfig;
};
export declare function normalizeRadiusGatewayUrl(value: string): string;
export declare function getRadiusCredentialConfig(credential: OAuthCredential | undefined): RadiusGatewayConfig | undefined;
export declare function getRadiusModelsFromConfig(providerId: string, config: RadiusGatewayConfig): Model<"pi-messages">[];
export declare function getRadiusClassifierModelsFromConfig(providerId: string, config: RadiusGatewayConfig): ClassifierModel<"pi-decision">[];
export declare function getRadiusImageModelsFromConfig(providerId: string, config: RadiusGatewayConfig): ImageModel<"pi-image">[];
export declare function getRadiusAllModelsFromConfig(providerId: string, config: RadiusGatewayConfig): (Model<"pi-messages"> | ClassifierModel<"pi-decision"> | ImageModel<"pi-image">)[];
export declare function getRadiusModels(providerId: string, credential: OAuthCredential | undefined): Model<"pi-messages">[];
export declare function loadRadiusGatewayConfig(gateway: string, apiKey?: string, signal?: AbortSignal): Promise<RadiusGatewayConfig>;
//# sourceMappingURL=radius-config.d.ts.map