import z from "@deepseek-ai/schemastery";
import { MAX_TIMER_DELAY_MS } from "@deepseek-ai/dsh-timeout";
//#region lib/types/entry.js
/**
* The fields of one managed server and the schema that resolves their defaults. The manager resolves every
* `servers` entry and every registration through the schema, and the server row builds its `Config` from the
* schema's fields.
*
* @module
*/
/**
* Schema of {@link McpManagedServerEntry}. `oauth` and `reconnect` pass through unresolved: the MCP client host
* owns their fields, defaults, and bounds, and validates them with the rest of the client configuration.
*/
const ServerEntrySchema = z.object({
	oauth: z.any(),
	transport: z.union(["stdio", "streamable-http"]).required(),
	command: z.string().default(""),
	args: z.array(String).default([]),
	env: z.dict(String).default({}),
	cwd: z.string().default(""),
	url: z.string().default(""),
	headers: z.dict(String).default({}),
	enabled: z.boolean().default(true),
	toolCallTimeoutMs: z.number(),
	startupTimeoutMs: z.number().min(1).max(MAX_TIMER_DELAY_MS).default(3e4),
	closeTimeoutMs: z.number().min(1).max(MAX_TIMER_DELAY_MS),
	reconnect: z.any(),
	toolLoading: z.union(["eager", "on-demand"]).default("eager")
});
//#endregion
//#region lib/types/server-row.js
/**
* One managed MCP server as its own plugin row, beside the entries of the manager row's `servers` dictionary. The
* row registers its server with the manager for the row's lifetime, so a composition layer adds, edits, switches
* off, or removes one server without restating the others: a bundle patch, a profile patch, a `--patch` overlay.
*
* ```yaml
* - id: mcp-server-docs
*   name: '@deepseek-ai/dsh-mcp-manager/server'
*   config:
*     serverName: docs
*     transport: streamable-http
*     url: https://mcp.example.com/mcp
* ```
*
* The row's `disabled` field switches the server off: the Loader unloads the row, and the manager unmounts the
* server and withdraws its tools. An edited row restarts alone, and an invalid row fails alone. A row whose
* `serverName` a `servers` entry or another registration already holds fails, and the earlier declaration keeps
* serving. The row's schema refuses a config that sets `enabled`.
*
* Function plugin (named exports, no default export).
*
* @module @deepseek-ai/dsh-mcp-manager/server
*/
const name = "mcp-manager-server";
const inject = ["mcpManager"];
/**
* The fields of a row: `serverName` beside the fields of one `servers` entry. `enabled` accepts no value: a
* registration is enabled while it exists, so an `enabled: false` copied from a `servers` entry would start the server.
*/
const rowFields = {
	serverName: z.string().required(),
	...ServerEntrySchema.dict,
	enabled: z.never().description("Not accepted on a server row. Switch the server off with the row's \"disabled\" field.")
};
/** Schema for {@link Config}. */
const Config = z.object(rowFields);
/**
* Register this row's server with the manager for the row's lifetime.
* @param ctx - the row's plugin context; its disposal removes the server.
* @param config - the row's resolved config.
* @throws when the manager refuses the registration.
*/
function apply(ctx, config) {
	const { serverName, ...entry } = config;
	ctx.mcpManager.register(serverName, entry);
}
//#endregion
export { Config, apply, inject, name };
