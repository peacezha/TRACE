/** Registry whose entries are model-callable tools. @module */
import type { ScopeKey } from '@deepseek-ai/dsh-scope';
import type { ToolDefinition } from './contracts.ts';
import type { ToolRegistry } from './registry.ts';
/**
 * Registry whose entries are its registrations plus the entries of the
 * registries it includes. Each entry is a model-callable tool; as a root, it
 * offers every registration its scope sees.
 */
export declare class NativeToolRegistry implements ToolRegistry {
    private readonly entries;
    /** @param label - registry name used in duplicate and cycle diagnostics. */
    constructor(label?: string);
    register(tool: ToolDefinition): () => void;
    include(registry: Pick<ToolRegistry, 'get' | 'getAll'>): () => void;
    get(name: string, scope?: ScopeKey): ToolDefinition | undefined;
    getAll(scope?: ScopeKey): readonly ToolDefinition[];
}
//# sourceMappingURL=native-registry.d.ts.map