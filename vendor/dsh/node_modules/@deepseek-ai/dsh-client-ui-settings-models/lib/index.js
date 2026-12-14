import z from "@deepseek-ai/schemastery";
//#region lib/types/index.js
/** Credential-onboarding choice synced to the browser. */
const Config = z.object({ credentialOnboarding: z.boolean().default(true).volatile() });
/**
* Register the browser plugin without Host behavior; the Loader validates the entry's Config, and the browser face
* receives its volatile fields.
* @param _ctx - Host context; unused.
* @param _config - validated Config; unused on the Host.
*/
function apply(_ctx, _config) {}
//#endregion
export { Config, apply };
