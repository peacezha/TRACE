import z from "@deepseek-ai/schemastery";
//#region lib/types/defaults.js
/** Office cache limits a Config without `office` keys resolves to. */
const OFFICE_DEFAULTS = Object.freeze({
	maxCachedEntries: 8,
	maxCachedBytes: 64 * 1024 * 1024,
	maxPending: 8,
	maxReaders: 32
});
/** Spreadsheet parser limits a Config without `excel` keys resolves to. */
const EXCEL_DEFAULTS = Object.freeze({
	maxBytes: 16 * 1024 * 1024,
	maxCells: 25e4,
	timeoutMs: 15e3
});
//#endregion
//#region lib/types/index.js
/** Deployment limits synced to the browser, which applies them when the plugin activates. */
const Config = z.object({
	office: z.object({
		maxCachedEntries: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(OFFICE_DEFAULTS.maxCachedEntries),
		maxCachedBytes: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(OFFICE_DEFAULTS.maxCachedBytes),
		maxPending: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(OFFICE_DEFAULTS.maxPending),
		maxReaders: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(OFFICE_DEFAULTS.maxReaders)
	}).default({}).volatile(),
	excel: z.object({
		maxBytes: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(EXCEL_DEFAULTS.maxBytes),
		maxCells: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(EXCEL_DEFAULTS.maxCells),
		timeoutMs: z.natural().min(1).max(2147483647).default(EXCEL_DEFAULTS.timeoutMs)
	}).default({}).volatile(),
	newFilePreview: z.boolean().default(false).volatile()
});
/**
* Register the browser plugin without Host behavior; the Loader validates the entry's Config, and the browser face
* receives its volatile fields.
* @param _ctx - Host context; unused.
* @param _config - validated Config; unused on the Host.
*/
function apply(_ctx, _config) {}
//#endregion
export { Config, apply };
