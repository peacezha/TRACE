/** Browser, operating-system and device details read from explicit User-Agent tokens. */
interface BrowserUserAgentInfo {
    readonly platform?: string;
    readonly browserName?: string;
    readonly browserVersion?: string;
    readonly osVersion?: string;
    readonly osBuild?: string;
    readonly formFactor?: 'desktop' | 'mobile' | 'tablet' | 'tv' | 'xr';
    readonly model?: string;
}
/**
 * Omit generic and reduced-UA model placeholders while preserving disclosed model codes.
 * @param model - a browser-disclosed or UA-extracted model.
 * @returns a nonempty model or undefined when it does not identify a model.
 */
export declare function readBrowserModel(model: string | undefined): string | undefined;
/**
 * Read only explicit UA tokens; omitted fields cannot be recovered reliably from this string.
 * @param userAgent - the browser's UA string.
 * @returns browser identity, OS and device categories or model codes when present.
 */
export declare function readBrowserUserAgent(userAgent: string): BrowserUserAgentInfo;
export {};
//# sourceMappingURL=browser-user-agent.d.ts.map