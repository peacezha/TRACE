import type { ConverterOptions } from './index.ts';
/** Paths use the same installed Node API and precompiled engine as createConverter. */
export interface RuntimeInfo {
    readonly version: string;
    readonly backend: 'native' | 'wasm';
    /**
     * Whether the selected engine offers native preview through openDocument; independent of GPU availability.
     * Linux engines convert and render only.
     */
    readonly nativePreview: boolean;
    readonly cliPath: string;
    readonly nodeApiPath: string;
}
/**
 * Inspect installed engine metadata without starting, downloading, or building an engine.
 * @param options - The options of a later createConverter call, validated the same way; only `resolveEnginePackage`
 * affects discovery, so both select the same engine.
 * @returns Public entry paths, Node API version, and selected backend.
 * @throws TypeError or RangeError for options createConverter would reject.
 * @throws ConversionError when the installed engine is unavailable or invalid.
 */
export declare function discoverRuntime(options?: ConverterOptions): Promise<RuntimeInfo>;
//# sourceMappingURL=runtime.d.ts.map