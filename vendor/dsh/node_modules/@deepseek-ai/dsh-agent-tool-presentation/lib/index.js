import z from "@deepseek-ai/schemastery";
import * as NativeToolRegistry from "@deepseek-ai/dsh-tool-registry-native";
import * as PtcToolRegistry from "@deepseek-ai/dsh-tool-registry-ptc";
//#region lib/types/index.js
/**
* Select built-in tool execution for every Agent in the mounting scope.
* @module
* @deprecated Mount @deepseek-ai/dsh-tool-registry-native or @deepseek-ai/dsh-tool-registry-ptc directly.
*/
/** Cordis plugin name. */
const name = "tool-presentation";
/**
* Native selection does not require a program runtime; the PTC child waits
* for its runtime before installing a root registry in this scope.
*/
const inject = ["tools"];
/**
* Runtime schema.
* @deprecated Select the native or PTC root registry plugin directly instead of configuring a mode.
*/
const Config = z.object({ mode: z.union(["native", "ptc"]).required() });
/**
* Declare the tool presentation for every agent this composition covers.
* @param ctx - the mounting composition's scope context (a preset's standing scope).
* @param config - the selected presentation.
* @deprecated Mount @deepseek-ai/dsh-tool-registry-native or @deepseek-ai/dsh-tool-registry-ptc directly.
*/
function apply(ctx, config) {
	ctx.plugin(config.mode === "native" ? NativeToolRegistry : PtcToolRegistry);
}
//#endregion
export { Config, apply, inject, name };
