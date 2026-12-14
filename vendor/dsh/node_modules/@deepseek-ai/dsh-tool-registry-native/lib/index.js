import { NativeToolRegistry } from "@deepseek-ai/dsh-tools/pipeline";
//#region lib/types/index.js
/** Cordis plugin name. */
const name = "native-tool-registry";
/** Tool registration and scoped dispatch. */
const inject = ["tools"];
/**
* Install a native root in the mounting scope; it offers every tool that scope's Agents see.
* The root keeps the registrations it received after unloading, so accepted batches settle their calls.
* @param ctx - context owning the root selection and its lifetime.
*/
function apply(ctx) {
	ctx.tools.setRoot(new NativeToolRegistry());
}
//#endregion
export { NativeToolRegistry, apply, inject, name };
