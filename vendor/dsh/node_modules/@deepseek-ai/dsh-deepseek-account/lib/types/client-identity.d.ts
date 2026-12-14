/** Client platform and version headers for DeepSeek account requests. */
/**
 * Identify a native Desktop client. Non-Desktop callers add their own default.
 * @param platform - operating system supplied by the Desktop composition; null for other compositions.
 * @returns the native client platform header, or an empty record outside Desktop.
 */
export declare function desktopClientHeaders(platform: 'darwin' | 'win32' | 'linux' | null): Record<string, string>;
/**
 * Build the platform and version headers shared by Platform and account token requests.
 * @param platform - operating system supplied by the Desktop composition; null reports web.
 * @param version - version of the caller issuing the request.
 * @returns the two client identity headers.
 */
export declare function clientIdentityHeaders(platform: 'darwin' | 'win32' | 'linux' | null, version: string): Record<string, string>;
//# sourceMappingURL=client-identity.d.ts.map