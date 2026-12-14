import { ToolContextUnavailableError, defineTool } from "@deepseek-ai/dsh-tools";
//#region lib/types/present.js
/**
* Render a provider directory or one exact query.
* @param args - Optional query target.
* @returns replay-safe generic call presentation.
*/
function presentInspectCall(args) {
	return {
		card: "generic",
		kind: "read",
		title: args.query === void 0 ? "List Cordis Inspect Providers" : `Query Cordis ${args.query.platform} ${args.query.provider}.${args.query.method}`
	};
}
//#endregion
//#region lib/types/index.js
const name = "tool-cordis";
const inject = ["tools", "cordisInspect"];
function requireAgent(exec) {
	if (exec.agent === void 0) throw new ToolContextUnavailableError("Cordis inspection requires an Agent-backed session");
	return exec.agent;
}
/** Register runtime inspection over the Host providers that the Cordis host runner registers once per process.
* @param ctx Agent-scoped registration context.
*/
function apply(ctx) {
	ctx.tools.register(defineTool({
		name: "cordis_inspect",
		host: "independent",
		description: "Inspect runtime APIs before writing or configuring plugins. Omit query to discover providers, methods, and input schemas; then query an exact entry from that directory. Read-only: cannot invoke business Service methods or modify the runtime. Client queries require a connected page.",
		parameters: { query: {
			type: "object",
			additionalProperties: false,
			properties: {
				platform: {
					type: "string",
					required: true,
					enum: ["host", "client"],
					description: "Provider platform."
				},
				provider: {
					type: "string",
					required: true,
					description: "Provider ID from the directory."
				},
				method: {
					type: "string",
					required: true,
					description: "Method name from the directory."
				},
				input: {
					type: "json",
					description: "Arguments matching the method's input schema."
				}
			}
		} },
		output: {
			schema: { type: "json" },
			render: (_args, value) => [{
				type: "text",
				text: JSON.stringify(value, null, 2)
			}]
		},
		isConcurrencySafe: () => true,
		async execute({ query }, exec) {
			if (query === void 0) return { providers: ctx.cordisInspect.list() };
			const data = await ctx.cordisInspect.query(query.platform, query.provider, query.method, query.input, requireAgent(exec), exec.signal);
			return {
				platform: query.platform,
				provider: query.provider,
				method: query.method,
				data
			};
		},
		presentCall: presentInspectCall
	}));
}
//#endregion
export { apply, inject, name };
