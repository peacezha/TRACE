import { Service } from "@deepseek-ai/cordis";
//#region lib/types/index.js
/**
* Service Definition for the Host `ctx.sharedTexture` capability seam: an exclusive claim that submits GPU-backed
* frames from a Host process to its presentation host.
* @module @deepseek-ai/dsh-shared-texture
*/
/**
* Abstract Host shared-texture service registered as `ctx.sharedTexture`. Subclasses own exclusive-claim concurrency
* control and the underlying native transport.
*/
var SharedTexture = class extends Service {
	constructor(ctx) {
		super(ctx, "sharedTexture");
	}
};
/**
* Host Loader entry, which does nothing: the Loader mounts this package only to deliver its Client half, and the
* presentation host, such as Desktop Host, provides the Host `ctx.sharedTexture` by subclassing {@link SharedTexture}.
*/
function apply() {}
//#endregion
export { SharedTexture, apply };
