import z from "@deepseek-ai/schemastery";
//#region lib/types/index.js
/** Live preparation budget synced to the browser. */
const Config = z.object({ resolutionTimeoutMs: z.natural().min(1).default(1e3).volatile() });
/**
* Register the browser plugin without Host behavior; the Loader validates the entry's Config, and the browser face
* receives its volatile fields.
* @param _ctx - Host context; unused.
* @param _config - validated Config; unused on the Host.
*/
function apply(_ctx, _config) {}
//#endregion
export { Config, apply };
