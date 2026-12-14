import Schema from "@deepseek-ai/schemastery";
//#region lib/types/index.js
/** Initial polling interval synced to the browser; the upper bound is the browser timer limit. */
const Config = Schema.object({ notificationPollIntervalMs: Schema.natural().min(1).max(2147483647).default(6e5).volatile() });
/**
* Register the browser plugin without Host behavior; the Loader validates the entry's Config, and the browser face
* receives its volatile fields.
* @param _ctx - Host context; unused.
* @param _config - validated Config; unused on the Host.
*/
function apply(_ctx, _config) {}
//#endregion
export { Config, apply };
