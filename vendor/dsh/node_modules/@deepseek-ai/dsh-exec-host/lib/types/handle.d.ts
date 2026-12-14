/** Provider-owned identifiers for registered execution hosts. */
import { type Branded } from '@deepseek-ai/dsh-brand';
/** Stable provider-owned registry key; display names do not identify an execution host. */
export type ExecHostHandle = Branded<'ExecHostHandle'>;
/**
 * Admit a non-empty provider identifier without interpreting its format.
 * @param value - stable identifier chosen by the provider.
 * @returns the branded registry key.
 */
export declare function ExecHostHandle(value: string): ExecHostHandle;
//# sourceMappingURL=handle.d.ts.map