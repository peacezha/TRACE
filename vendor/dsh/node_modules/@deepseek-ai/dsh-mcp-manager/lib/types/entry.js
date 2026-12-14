/**
 * The fields of one managed server and the schema that resolves their defaults. The manager resolves every
 * `servers` entry and every registration through the schema, and the server row builds its `Config` from the
 * schema's fields.
 *
 * @module
 */
import z from '@deepseek-ai/schemastery';
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout';
/**
 * Schema of {@link McpManagedServerEntry}. `oauth` and `reconnect` pass through unresolved: the MCP client host
 * owns their fields, defaults, and bounds, and validates them with the rest of the client configuration.
 */
export const ServerEntrySchema = z.object({
    oauth: z.any(),
    transport: z.union(['stdio', 'streamable-http']).required(),
    command: z.string().default(''),
    args: z.array(String).default([]),
    env: z.dict(String).default({}),
    cwd: z.string().default(''),
    url: z.string().default(''),
    headers: z.dict(String).default({}),
    enabled: z.boolean().default(true),
    toolCallTimeoutMs: z.number(),
    startupTimeoutMs: z.number().min(1).max(MAX_TIMER_DELAY_MS).default(30_000),
    closeTimeoutMs: z.number().min(1).max(MAX_TIMER_DELAY_MS),
    reconnect: z.any(),
    toolLoading: z.union(['eager', 'on-demand']).default('eager'),
});
//# sourceMappingURL=entry.js.map