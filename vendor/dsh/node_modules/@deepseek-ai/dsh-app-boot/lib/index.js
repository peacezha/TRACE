import { createRequire, isBuiltin } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import fs, { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { inspect, parseEnv } from "node:util";
import { Context, Service } from "@deepseek-ai/cordis";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep, win32 } from "node:path";
import Loader, { EntryGroup, EntryTree, EntryValidationError, ModuleLoader, formatIssues, isJsExpr, relocate, validateOptions } from "@deepseek-ai/cordis-plugin-loader";
import { access, constants, mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { setTimeout as setTimeout$1 } from "node:timers/promises";
import Group from "@deepseek-ai/cordis-plugin-group";
import { dshHomePath, dshPath, resolveDshHome } from "@deepseek-ai/dsh-home-paths";
import { createLaunchEnvironmentSnapshot } from "@deepseek-ai/dsh-launch-environment";
import { INSTALLATION_OWNED_PROFILE_TUPLES, PROFILE_TEMPLATES, RETIRED_BUNDLES } from "@deepseek-ai/dsh-official-bundles";
import { isWsl } from "@deepseek-ai/dsh-native-command";
import semver, { parse } from "semver";
import { withFileLock, writeFileAtomic } from "@deepseek-ai/dsh-atomic-write";
import { getEnvironmentData, setEnvironmentData } from "node:worker_threads";
import { imports } from "resolve.exports";
//#region \0rolldown/runtime.js
var __commonJSMin = (cb, mod) => () => (mod || (cb((mod = { exports: {} }).exports, mod), cb = null), mod.exports);
var __require = /* @__PURE__ */ createRequire(import.meta.url);
//#endregion
//#region lib/types/startup-diagnostics.js
/** Configuration-free snapshots captured before a failed startup disposes its plugins. */
function stateName(state) {
	return {
		0: "pending",
		1: "loading",
		2: "active",
		3: "failed",
		4: "disposed",
		5: "unloading"
	}[state];
}
function pluginState(ctx, entry) {
	let state;
	try {
		state = entry.disabled ? "disabled" : entry.fiber === void 0 ? "failed" : stateName(entry.fiber.state);
	} catch (_error) {
		state = "failed";
	}
	let version = "unknown";
	const source = entry.parent.tree.ctx.baseUrl;
	try {
		if (source !== void 0) version = ctx.get("pluginPackages")?.packageOf(entry.options.name, source)?.version ?? "unknown";
	} catch (_error) {}
	const fiber = entry.fiber;
	return {
		id: entry.id,
		module: entry.options.name,
		version,
		state,
		source: source ?? "unknown",
		missing: state === "pending" && fiber !== void 0 ? Object.keys(fiber.inject).filter((name) => fiber.ctx.get(name) === void 0) : []
	};
}
/**
* Capture Loader state and registered service ownership before teardown.
* Providers that never registered cannot be inferred from their package names.
* @param ctx - Live application context with its Loader still mounted.
* @returns At most 256 plugin rows and 256 missing-service observations, with omission counts.
*/
function captureStartupComposition(ctx) {
	const rows = [...ctx.loader.entries()].map((entry) => ({
		entry,
		state: pluginState(ctx, entry)
	}));
	rows.sort((a, b) => Number(a.state.state === "active") - Number(b.state.state === "active"));
	const services = [];
	let omittedServices = 0;
	const store = ctx.reflect.store;
	for (const { entry, state } of rows) {
		const fiber = entry.fiber;
		if (fiber === void 0) continue;
		for (const service of state.missing) {
			if (services.length === 256) {
				omittedServices++;
				continue;
			}
			const scope = fiber.ctx[Context.isolate][service];
			const providers = [];
			for (const key of Object.getOwnPropertySymbols(store)) {
				const impl = store[key];
				if (impl?.name !== service) continue;
				providers.push({
					entry: impl.ctx.fiber.entry?.id ?? "unknown",
					state: stateName(impl.ctx.fiber.state),
					visibility: key === scope ? "same-scope" : "other-scope"
				});
			}
			services.push({
				consumer: state.id,
				service,
				providers
			});
		}
	}
	return {
		plugins: rows.slice(0, 256).map((row) => row.state),
		services,
		omittedPlugins: Math.max(0, rows.length - 256),
		omittedServices
	};
}
//#endregion
//#region ../../../vendor/cosmokit/src/misc.ts
/** Return true when a value is `null` or `undefined`. */
function isNullable(value) {
	return value === null || value === void 0;
}
/** Omit selected keys from a shallow object copy. */
function omit(source, keys) {
	if (!keys) return { ...source };
	const result = { ...source };
	for (const key of keys) Reflect.deleteProperty(result, key);
	return result;
}
//#endregion
//#region ../../../vendor/cosmokit/src/volatile.ts
/** Shared config references used by schema validators and plugin runtimes. */
const write = Symbol.for("cosmokit.volatile.write");
/**
* Identify references across ESM/CJS copies of the shared library.
* @param value - a parsed config value.
* @returns whether the value implements the shared reference protocol.
*/
function isVolatile(value) {
	return typeof value === "object" && value !== null && write in value;
}
//#endregion
//#region ../../../vendor/cosmokit/src/types.ts
/** Test values using `instanceof` with a `toStringTag` fallback. */
function is(type, value) {
	if (arguments.length === 1) return (value) => is(type, value);
	return type in globalThis && value instanceof globalThis[type] || Object.prototype.toString.call(value).slice(8, -1) === type;
}
function isArrayBufferLike(value) {
	return is("ArrayBuffer", value) || is("SharedArrayBuffer", value);
}
function isArrayBufferSource(value) {
	return isArrayBufferLike(value) || ArrayBuffer.isView(value);
}
let Binary;
(function(_Binary) {
	_Binary.is = isArrayBufferLike;
	_Binary.isSource = isArrayBufferSource;
	function fromSource(source) {
		if (ArrayBuffer.isView(source)) return source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength);
		else return source;
	}
	_Binary.fromSource = fromSource;
	function toBase64(source) {
		source = fromSource(source);
		if (typeof Buffer !== "undefined") return Buffer.from(source).toString("base64");
		let binary = "";
		const bytes = new Uint8Array(source);
		for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
		return btoa(binary);
	}
	_Binary.toBase64 = toBase64;
	function fromBase64(source) {
		if (typeof Buffer !== "undefined") return fromSource(Buffer.from(source, "base64"));
		return Uint8Array.from(atob(source), (c) => c.charCodeAt(0));
	}
	_Binary.fromBase64 = fromBase64;
	function toHex(source) {
		source = fromSource(source);
		if (typeof Buffer !== "undefined") return Buffer.from(source).toString("hex");
		return Array.from(new Uint8Array(source), (byte) => byte.toString(16).padStart(2, "0")).join("");
	}
	_Binary.toHex = toHex;
	function fromHex(source) {
		if (typeof Buffer !== "undefined") return fromSource(Buffer.from(source, "hex"));
		const hex = source.length % 2 === 0 ? source : source.slice(0, source.length - 1);
		const buffer = [];
		for (let i = 0; i < hex.length; i += 2) buffer.push(parseInt(`${hex[i]}${hex[i + 1]}`, 16));
		return Uint8Array.from(buffer).buffer;
	}
	_Binary.fromHex = fromHex;
})(Binary || (Binary = {}));
Binary.fromBase64;
Binary.toBase64;
Binary.fromHex;
Binary.toHex;
/**
* Compare values recursively, treating two volatile references as equal regardless of value.
* Strict comparison distinguishes null/undefined, treats opaque objects by identity,
* compares URLs by normalized href, treats array holes as undefined, and considers distinct cyclic structures unequal.
* @param a - first value.
* @param b - second value.
* @param strict - whether to require strict data equality outside volatile references.
* @returns whether the values compare equal.
*/
function deepEqual(a, b, strict) {
	const ancestors = /* @__PURE__ */ new Set();
	function compare(a, b) {
		if (a === b) return true;
		if (isVolatile(a) || isVolatile(b)) return isVolatile(a) && isVolatile(b);
		if (!strict && isNullable(a) && isNullable(b)) return true;
		if (typeof a !== typeof b || typeof a !== "object" || !a || !b) return false;
		if (ancestors.has(a)) return false;
		function check(test, then) {
			return test(a) ? test(b) ? then(a, b) : false : test(b) ? false : void 0;
		}
		ancestors.add(a);
		try {
			return check(Array.isArray, (a, b) => {
				if (a.length !== b.length) return false;
				for (let index = 0; index < a.length; index++) if (!compare(a[index], b[index])) return false;
				return true;
			}) ?? check(is("Date"), (a, b) => a.valueOf() === b.valueOf()) ?? check(is("URL"), (a, b) => a.href === b.href) ?? check(is("RegExp"), (a, b) => a.source === b.source && a.flags === b.flags) ?? check(isArrayBufferLike, (a, b) => {
				if (a.byteLength !== b.byteLength) return false;
				const viewA = new Uint8Array(a);
				const viewB = new Uint8Array(b);
				for (let i = 0; i < viewA.length; i++) if (viewA[i] !== viewB[i]) return false;
				return true;
			}) ?? ((!strict || [a, b].every((value) => Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) && Object.keys({
				...a,
				...b
			}).every((key) => compare(a[key], b[key])));
		} finally {
			ancestors.delete(a);
		}
	}
	return compare(a, b);
}
//#endregion
//#region ../../../vendor/cosmokit/src/time.ts
let Time;
(function(_Time) {
	_Time.millisecond = 1;
	const second = _Time.second = 1e3;
	const minute = _Time.minute = second * 60;
	const hour = _Time.hour = minute * 60;
	const day = _Time.day = hour * 24;
	const week = _Time.week = day * 7;
	let timezoneOffset = (/* @__PURE__ */ new Date()).getTimezoneOffset();
	function setTimezoneOffset(offset) {
		timezoneOffset = offset;
	}
	_Time.setTimezoneOffset = setTimezoneOffset;
	function getTimezoneOffset() {
		return timezoneOffset;
	}
	_Time.getTimezoneOffset = getTimezoneOffset;
	function getDateNumber(date = /* @__PURE__ */ new Date(), offset) {
		if (typeof date === "number") date = new Date(date);
		if (offset === void 0) offset = timezoneOffset;
		return Math.floor((date.valueOf() / minute - offset) / 1440);
	}
	_Time.getDateNumber = getDateNumber;
	function fromDateNumber(value, offset) {
		const date = new Date(value * day);
		if (offset === void 0) offset = timezoneOffset;
		return new Date(+date + offset * minute);
	}
	_Time.fromDateNumber = fromDateNumber;
	const numeric = /\d+(?:\.\d+)?/.source;
	const timeRegExp = new RegExp(`^${[
		"w(?:eek(?:s)?)?",
		"d(?:ay(?:s)?)?",
		"h(?:our(?:s)?)?",
		"m(?:in(?:ute)?(?:s)?)?",
		"s(?:ec(?:ond)?(?:s)?)?"
	].map((unit) => `(${numeric}${unit})?`).join("")}$`);
	function parseTime(source) {
		const capture = timeRegExp.exec(source);
		if (!capture) return 0;
		return (parseFloat(capture[1]) * week || 0) + (parseFloat(capture[2]) * day || 0) + (parseFloat(capture[3]) * hour || 0) + (parseFloat(capture[4]) * minute || 0) + (parseFloat(capture[5]) * second || 0);
	}
	_Time.parseTime = parseTime;
	function parseDate(date) {
		const parsed = parseTime(date);
		if (parsed) date = Date.now() + parsed;
		else if (/^\d{1,2}(:\d{1,2}){1,2}$/.test(date)) date = `${(/* @__PURE__ */ new Date()).toLocaleDateString()}-${date}`;
		else if (/^\d{1,2}-\d{1,2}-\d{1,2}(:\d{1,2}){1,2}$/.test(date)) date = `${(/* @__PURE__ */ new Date()).getFullYear()}-${date}`;
		return date ? new Date(date) : /* @__PURE__ */ new Date();
	}
	_Time.parseDate = parseDate;
	function format(ms) {
		const abs = Math.abs(ms);
		if (abs >= day - hour / 2) return Math.round(ms / day) + "d";
		else if (abs >= hour - minute / 2) return Math.round(ms / hour) + "h";
		else if (abs >= minute - second / 2) return Math.round(ms / minute) + "m";
		else if (abs >= second) return Math.round(ms / second) + "s";
		return ms + "ms";
	}
	_Time.format = format;
	function toDigits(source, length = 2) {
		return source.toString().padStart(length, "0");
	}
	_Time.toDigits = toDigits;
	function template(template, time = /* @__PURE__ */ new Date()) {
		return template.replace("yyyy", time.getFullYear().toString()).replace("yy", time.getFullYear().toString().slice(2)).replace("MM", toDigits(time.getMonth() + 1)).replace("dd", toDigits(time.getDate())).replace("hh", toDigits(time.getHours())).replace("mm", toDigits(time.getMinutes())).replace("ss", toDigits(time.getSeconds())).replace("SSS", toDigits(time.getMilliseconds(), 3));
	}
	_Time.template = template;
})(Time || (Time = {}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/nodes/identity.js
var require_identity = /* @__PURE__ */ __commonJSMin(((exports) => {
	const ALIAS = Symbol.for("yaml.alias");
	const DOC = Symbol.for("yaml.document");
	const MAP = Symbol.for("yaml.map");
	const PAIR = Symbol.for("yaml.pair");
	const SCALAR = Symbol.for("yaml.scalar");
	const SEQ = Symbol.for("yaml.seq");
	const NODE_TYPE = Symbol.for("yaml.node.type");
	const isAlias = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === ALIAS;
	const isDocument = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === DOC;
	const isMap = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === MAP;
	const isPair = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === PAIR;
	const isScalar = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === SCALAR;
	const isSeq = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === SEQ;
	function isCollection(node) {
		if (node && typeof node === "object") switch (node[NODE_TYPE]) {
			case MAP:
			case SEQ: return true;
		}
		return false;
	}
	function isNode(node) {
		if (node && typeof node === "object") switch (node[NODE_TYPE]) {
			case ALIAS:
			case MAP:
			case SCALAR:
			case SEQ: return true;
		}
		return false;
	}
	const hasAnchor = (node) => (isScalar(node) || isCollection(node)) && !!node.anchor;
	exports.ALIAS = ALIAS;
	exports.DOC = DOC;
	exports.MAP = MAP;
	exports.NODE_TYPE = NODE_TYPE;
	exports.PAIR = PAIR;
	exports.SCALAR = SCALAR;
	exports.SEQ = SEQ;
	exports.hasAnchor = hasAnchor;
	exports.isAlias = isAlias;
	exports.isCollection = isCollection;
	exports.isDocument = isDocument;
	exports.isMap = isMap;
	exports.isNode = isNode;
	exports.isPair = isPair;
	exports.isScalar = isScalar;
	exports.isSeq = isSeq;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/visit.js
var require_visit = /* @__PURE__ */ __commonJSMin(((exports) => {
	var identity = require_identity();
	const BREAK = Symbol("break visit");
	const SKIP = Symbol("skip children");
	const REMOVE = Symbol("remove node");
	/**
	* Apply a visitor to an AST node or document.
	*
	* Walks through the tree (depth-first) starting from `node`, calling a
	* `visitor` function with three arguments:
	*   - `key`: For sequence values and map `Pair`, the node's index in the
	*     collection. Within a `Pair`, `'key'` or `'value'`, correspondingly.
	*     `null` for the root node.
	*   - `node`: The current node.
	*   - `path`: The ancestry of the current node.
	*
	* The return value of the visitor may be used to control the traversal:
	*   - `undefined` (default): Do nothing and continue
	*   - `visit.SKIP`: Do not visit the children of this node, continue with next
	*     sibling
	*   - `visit.BREAK`: Terminate traversal completely
	*   - `visit.REMOVE`: Remove the current node, then continue with the next one
	*   - `Node`: Replace the current node, then continue by visiting it
	*   - `number`: While iterating the items of a sequence or map, set the index
	*     of the next step. This is useful especially if the index of the current
	*     node has changed.
	*
	* If `visitor` is a single function, it will be called with all values
	* encountered in the tree, including e.g. `null` values. Alternatively,
	* separate visitor functions may be defined for each `Map`, `Pair`, `Seq`,
	* `Alias` and `Scalar` node. To define the same visitor function for more than
	* one node type, use the `Collection` (map and seq), `Value` (map, seq & scalar)
	* and `Node` (alias, map, seq & scalar) targets. Of all these, only the most
	* specific defined one will be used for each node.
	*/
	function visit(node, visitor) {
		const visitor_ = initVisitor(visitor);
		if (identity.isDocument(node)) {
			if (visit_(null, node.contents, visitor_, Object.freeze([node])) === REMOVE) node.contents = null;
		} else visit_(null, node, visitor_, Object.freeze([]));
	}
	/** Terminate visit traversal completely */
	visit.BREAK = BREAK;
	/** Do not visit the children of the current node */
	visit.SKIP = SKIP;
	/** Remove the current node */
	visit.REMOVE = REMOVE;
	function visit_(key, node, visitor, path) {
		const ctrl = callVisitor(key, node, visitor, path);
		if (identity.isNode(ctrl) || identity.isPair(ctrl)) {
			replaceNode(key, path, ctrl);
			return visit_(key, ctrl, visitor, path);
		}
		if (typeof ctrl !== "symbol") {
			if (identity.isCollection(node)) {
				path = Object.freeze(path.concat(node));
				for (let i = 0; i < node.items.length; ++i) {
					const ci = visit_(i, node.items[i], visitor, path);
					if (typeof ci === "number") i = ci - 1;
					else if (ci === BREAK) return BREAK;
					else if (ci === REMOVE) {
						node.items.splice(i, 1);
						i -= 1;
					}
				}
			} else if (identity.isPair(node)) {
				path = Object.freeze(path.concat(node));
				const ck = visit_("key", node.key, visitor, path);
				if (ck === BREAK) return BREAK;
				else if (ck === REMOVE) node.key = null;
				const cv = visit_("value", node.value, visitor, path);
				if (cv === BREAK) return BREAK;
				else if (cv === REMOVE) node.value = null;
			}
		}
		return ctrl;
	}
	/**
	* Apply an async visitor to an AST node or document.
	*
	* Walks through the tree (depth-first) starting from `node`, calling a
	* `visitor` function with three arguments:
	*   - `key`: For sequence values and map `Pair`, the node's index in the
	*     collection. Within a `Pair`, `'key'` or `'value'`, correspondingly.
	*     `null` for the root node.
	*   - `node`: The current node.
	*   - `path`: The ancestry of the current node.
	*
	* The return value of the visitor may be used to control the traversal:
	*   - `Promise`: Must resolve to one of the following values
	*   - `undefined` (default): Do nothing and continue
	*   - `visit.SKIP`: Do not visit the children of this node, continue with next
	*     sibling
	*   - `visit.BREAK`: Terminate traversal completely
	*   - `visit.REMOVE`: Remove the current node, then continue with the next one
	*   - `Node`: Replace the current node, then continue by visiting it
	*   - `number`: While iterating the items of a sequence or map, set the index
	*     of the next step. This is useful especially if the index of the current
	*     node has changed.
	*
	* If `visitor` is a single function, it will be called with all values
	* encountered in the tree, including e.g. `null` values. Alternatively,
	* separate visitor functions may be defined for each `Map`, `Pair`, `Seq`,
	* `Alias` and `Scalar` node. To define the same visitor function for more than
	* one node type, use the `Collection` (map and seq), `Value` (map, seq & scalar)
	* and `Node` (alias, map, seq & scalar) targets. Of all these, only the most
	* specific defined one will be used for each node.
	*/
	async function visitAsync(node, visitor) {
		const visitor_ = initVisitor(visitor);
		if (identity.isDocument(node)) {
			if (await visitAsync_(null, node.contents, visitor_, Object.freeze([node])) === REMOVE) node.contents = null;
		} else await visitAsync_(null, node, visitor_, Object.freeze([]));
	}
	/** Terminate visit traversal completely */
	visitAsync.BREAK = BREAK;
	/** Do not visit the children of the current node */
	visitAsync.SKIP = SKIP;
	/** Remove the current node */
	visitAsync.REMOVE = REMOVE;
	async function visitAsync_(key, node, visitor, path) {
		const ctrl = await callVisitor(key, node, visitor, path);
		if (identity.isNode(ctrl) || identity.isPair(ctrl)) {
			replaceNode(key, path, ctrl);
			return visitAsync_(key, ctrl, visitor, path);
		}
		if (typeof ctrl !== "symbol") {
			if (identity.isCollection(node)) {
				path = Object.freeze(path.concat(node));
				for (let i = 0; i < node.items.length; ++i) {
					const ci = await visitAsync_(i, node.items[i], visitor, path);
					if (typeof ci === "number") i = ci - 1;
					else if (ci === BREAK) return BREAK;
					else if (ci === REMOVE) {
						node.items.splice(i, 1);
						i -= 1;
					}
				}
			} else if (identity.isPair(node)) {
				path = Object.freeze(path.concat(node));
				const ck = await visitAsync_("key", node.key, visitor, path);
				if (ck === BREAK) return BREAK;
				else if (ck === REMOVE) node.key = null;
				const cv = await visitAsync_("value", node.value, visitor, path);
				if (cv === BREAK) return BREAK;
				else if (cv === REMOVE) node.value = null;
			}
		}
		return ctrl;
	}
	function initVisitor(visitor) {
		if (typeof visitor === "object" && (visitor.Collection || visitor.Node || visitor.Value)) return Object.assign({
			Alias: visitor.Node,
			Map: visitor.Node,
			Scalar: visitor.Node,
			Seq: visitor.Node
		}, visitor.Value && {
			Map: visitor.Value,
			Scalar: visitor.Value,
			Seq: visitor.Value
		}, visitor.Collection && {
			Map: visitor.Collection,
			Seq: visitor.Collection
		}, visitor);
		return visitor;
	}
	function callVisitor(key, node, visitor, path) {
		if (typeof visitor === "function") return visitor(key, node, path);
		if (identity.isMap(node)) return visitor.Map?.(key, node, path);
		if (identity.isSeq(node)) return visitor.Seq?.(key, node, path);
		if (identity.isPair(node)) return visitor.Pair?.(key, node, path);
		if (identity.isScalar(node)) return visitor.Scalar?.(key, node, path);
		if (identity.isAlias(node)) return visitor.Alias?.(key, node, path);
	}
	function replaceNode(key, path, node) {
		const parent = path[path.length - 1];
		if (identity.isCollection(parent)) parent.items[key] = node;
		else if (identity.isPair(parent)) if (key === "key") parent.key = node;
		else parent.value = node;
		else if (identity.isDocument(parent)) parent.contents = node;
		else {
			const pt = identity.isAlias(parent) ? "alias" : "scalar";
			throw new Error(`Cannot replace node with ${pt} parent`);
		}
	}
	exports.visit = visit;
	exports.visitAsync = visitAsync;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/doc/directives.js
var require_directives = /* @__PURE__ */ __commonJSMin(((exports) => {
	var identity = require_identity();
	var visit = require_visit();
	const escapeChars = {
		"!": "%21",
		",": "%2C",
		"[": "%5B",
		"]": "%5D",
		"{": "%7B",
		"}": "%7D"
	};
	const escapeTagName = (tn) => tn.replace(/[!,[\]{}]/g, (ch) => escapeChars[ch]);
	var Directives = class Directives {
		constructor(yaml, tags) {
			/**
			* The directives-end/doc-start marker `---`. If `null`, a marker may still be
			* included in the document's stringified representation.
			*/
			this.docStart = null;
			/** The doc-end marker `...`.  */
			this.docEnd = false;
			this.yaml = Object.assign({}, Directives.defaultYaml, yaml);
			this.tags = Object.assign({}, Directives.defaultTags, tags);
		}
		clone() {
			const copy = new Directives(this.yaml, this.tags);
			copy.docStart = this.docStart;
			return copy;
		}
		/**
		* During parsing, get a Directives instance for the current document and
		* update the stream state according to the current version's spec.
		*/
		atDocument() {
			const res = new Directives(this.yaml, this.tags);
			switch (this.yaml.version) {
				case "1.1":
					this.atNextDocument = true;
					break;
				case "1.2":
					this.atNextDocument = false;
					this.yaml = {
						explicit: Directives.defaultYaml.explicit,
						version: "1.2"
					};
					this.tags = Object.assign({}, Directives.defaultTags);
					break;
			}
			return res;
		}
		/**
		* @param onError - May be called even if the action was successful
		* @returns `true` on success
		*/
		add(line, onError) {
			if (this.atNextDocument) {
				this.yaml = {
					explicit: Directives.defaultYaml.explicit,
					version: "1.1"
				};
				this.tags = Object.assign({}, Directives.defaultTags);
				this.atNextDocument = false;
			}
			const parts = line.trim().split(/[ \t]+/);
			const name = parts.shift();
			switch (name) {
				case "%TAG": {
					if (parts.length !== 2) {
						onError(0, "%TAG directive should contain exactly two parts");
						if (parts.length < 2) return false;
					}
					const [handle, prefix] = parts;
					this.tags[handle] = prefix;
					return true;
				}
				case "%YAML": {
					this.yaml.explicit = true;
					if (parts.length !== 1) {
						onError(0, "%YAML directive should contain exactly one part");
						return false;
					}
					const [version] = parts;
					if (version === "1.1" || version === "1.2") {
						this.yaml.version = version;
						return true;
					} else {
						const isValid = /^\d+\.\d+$/.test(version);
						onError(6, `Unsupported YAML version ${version}`, isValid);
						return false;
					}
				}
				default:
					onError(0, `Unknown directive ${name}`, true);
					return false;
			}
		}
		/**
		* Resolves a tag, matching handles to those defined in %TAG directives.
		*
		* @returns Resolved tag, which may also be the non-specific tag `'!'` or a
		*   `'!local'` tag, or `null` if unresolvable.
		*/
		tagName(source, onError) {
			if (source === "!") return "!";
			if (source[0] !== "!") {
				onError(`Not a valid tag: ${source}`);
				return null;
			}
			if (source[1] === "<") {
				const verbatim = source.slice(2, -1);
				if (verbatim === "!" || verbatim === "!!") {
					onError(`Verbatim tags aren't resolved, so ${source} is invalid.`);
					return null;
				}
				if (source[source.length - 1] !== ">") onError("Verbatim tags must end with a >");
				return verbatim;
			}
			const [, handle, suffix] = source.match(/^(.*!)([^!]*)$/s);
			if (!suffix) onError(`The ${source} tag has no suffix`);
			const prefix = this.tags[handle];
			if (prefix) try {
				return prefix + decodeURIComponent(suffix);
			} catch (error) {
				onError(String(error));
				return null;
			}
			if (handle === "!") return source;
			onError(`Could not resolve tag: ${source}`);
			return null;
		}
		/**
		* Given a fully resolved tag, returns its printable string form,
		* taking into account current tag prefixes and defaults.
		*/
		tagString(tag) {
			for (const [handle, prefix] of Object.entries(this.tags)) if (tag.startsWith(prefix)) return handle + escapeTagName(tag.substring(prefix.length));
			return tag[0] === "!" ? tag : `!<${tag}>`;
		}
		toString(doc) {
			const lines = this.yaml.explicit ? [`%YAML ${this.yaml.version || "1.2"}`] : [];
			const tagEntries = Object.entries(this.tags);
			let tagNames;
			if (doc && tagEntries.length > 0 && identity.isNode(doc.contents)) {
				const tags = {};
				visit.visit(doc.contents, (_key, node) => {
					if (identity.isNode(node) && node.tag) tags[node.tag] = true;
				});
				tagNames = Object.keys(tags);
			} else tagNames = [];
			for (const [handle, prefix] of tagEntries) {
				if (handle === "!!" && prefix === "tag:yaml.org,2002:") continue;
				if (!doc || tagNames.some((tn) => tn.startsWith(prefix))) lines.push(`%TAG ${handle} ${prefix}`);
			}
			return lines.join("\n");
		}
	};
	Directives.defaultYaml = {
		explicit: false,
		version: "1.2"
	};
	Directives.defaultTags = { "!!": "tag:yaml.org,2002:" };
	exports.Directives = Directives;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/doc/anchors.js
var require_anchors = /* @__PURE__ */ __commonJSMin(((exports) => {
	var identity = require_identity();
	var visit = require_visit();
	/**
	* Verify that the input string is a valid anchor.
	*
	* Will throw on errors.
	*/
	function anchorIsValid(anchor) {
		if (/[\x00-\x19\s,[\]{}]/.test(anchor)) {
			const msg = `Anchor must not contain whitespace or control characters: ${JSON.stringify(anchor)}`;
			throw new Error(msg);
		}
		return true;
	}
	function anchorNames(root) {
		const anchors = /* @__PURE__ */ new Set();
		visit.visit(root, { Value(_key, node) {
			if (node.anchor) anchors.add(node.anchor);
		} });
		return anchors;
	}
	/** Find a new anchor name with the given `prefix` and a one-indexed suffix. */
	function findNewAnchor(prefix, exclude) {
		for (let i = 1;; ++i) {
			const name = `${prefix}${i}`;
			if (!exclude.has(name)) return name;
		}
	}
	function createNodeAnchors(doc, prefix) {
		const aliasObjects = [];
		const sourceObjects = /* @__PURE__ */ new Map();
		let prevAnchors = null;
		return {
			onAnchor: (source) => {
				aliasObjects.push(source);
				prevAnchors ?? (prevAnchors = anchorNames(doc));
				const anchor = findNewAnchor(prefix, prevAnchors);
				prevAnchors.add(anchor);
				return anchor;
			},
			/**
			* With circular references, the source node is only resolved after all
			* of its child nodes are. This is why anchors are set only after all of
			* the nodes have been created.
			*/
			setAnchors: () => {
				for (const source of aliasObjects) {
					const ref = sourceObjects.get(source);
					if (typeof ref === "object" && ref.anchor && (identity.isScalar(ref.node) || identity.isCollection(ref.node))) ref.node.anchor = ref.anchor;
					else {
						const error = /* @__PURE__ */ new Error("Failed to resolve repeated object (this should not happen)");
						error.source = source;
						throw error;
					}
				}
			},
			sourceObjects
		};
	}
	exports.anchorIsValid = anchorIsValid;
	exports.anchorNames = anchorNames;
	exports.createNodeAnchors = createNodeAnchors;
	exports.findNewAnchor = findNewAnchor;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/doc/applyReviver.js
var require_applyReviver = /* @__PURE__ */ __commonJSMin(((exports) => {
	/**
	* Applies the JSON.parse reviver algorithm as defined in the ECMA-262 spec,
	* in section 24.5.1.1 "Runtime Semantics: InternalizeJSONProperty" of the
	* 2021 edition: https://tc39.es/ecma262/#sec-json.parse
	*
	* Includes extensions for handling Map and Set objects.
	*/
	function applyReviver(reviver, obj, key, val) {
		if (val && typeof val === "object") if (Array.isArray(val)) for (let i = 0, len = val.length; i < len; ++i) {
			const v0 = val[i];
			const v1 = applyReviver(reviver, val, String(i), v0);
			if (v1 === void 0) delete val[i];
			else if (v1 !== v0) val[i] = v1;
		}
		else if (val instanceof Map) for (const k of Array.from(val.keys())) {
			const v0 = val.get(k);
			const v1 = applyReviver(reviver, val, k, v0);
			if (v1 === void 0) val.delete(k);
			else if (v1 !== v0) val.set(k, v1);
		}
		else if (val instanceof Set) for (const v0 of Array.from(val)) {
			const v1 = applyReviver(reviver, val, v0, v0);
			if (v1 === void 0) val.delete(v0);
			else if (v1 !== v0) {
				val.delete(v0);
				val.add(v1);
			}
		}
		else for (const [k, v0] of Object.entries(val)) {
			const v1 = applyReviver(reviver, val, k, v0);
			if (v1 === void 0) delete val[k];
			else if (v1 !== v0) val[k] = v1;
		}
		return reviver.call(obj, key, val);
	}
	exports.applyReviver = applyReviver;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/nodes/toJS.js
var require_toJS = /* @__PURE__ */ __commonJSMin(((exports) => {
	var identity = require_identity();
	/**
	* Recursively convert any node or its contents to native JavaScript
	*
	* @param value - The input value
	* @param arg - If `value` defines a `toJSON()` method, use this
	*   as its first argument
	* @param ctx - Conversion context, originally set in Document#toJS(). If
	*   `{ keep: true }` is not set, output should be suitable for JSON
	*   stringification.
	*/
	function toJS(value, arg, ctx) {
		if (Array.isArray(value)) return value.map((v, i) => toJS(v, String(i), ctx));
		if (value && typeof value.toJSON === "function") {
			if (!ctx || !identity.hasAnchor(value)) return value.toJSON(arg, ctx);
			const data = {
				aliasCount: 0,
				count: 1,
				res: void 0
			};
			ctx.anchors.set(value, data);
			ctx.onCreate = (res) => {
				data.res = res;
				delete ctx.onCreate;
			};
			const res = value.toJSON(arg, ctx);
			if (ctx.onCreate) ctx.onCreate(res);
			return res;
		}
		if (typeof value === "bigint" && !ctx?.keep) return Number(value);
		return value;
	}
	exports.toJS = toJS;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/nodes/Node.js
var require_Node = /* @__PURE__ */ __commonJSMin(((exports) => {
	var applyReviver = require_applyReviver();
	var identity = require_identity();
	var toJS = require_toJS();
	var NodeBase = class {
		constructor(type) {
			Object.defineProperty(this, identity.NODE_TYPE, { value: type });
		}
		/** Create a copy of this node.  */
		clone() {
			const copy = Object.create(Object.getPrototypeOf(this), Object.getOwnPropertyDescriptors(this));
			if (this.range) copy.range = this.range.slice();
			return copy;
		}
		/** A plain JavaScript representation of this node. */
		toJS(doc, { mapAsMap, maxAliasCount, onAnchor, reviver } = {}) {
			if (!identity.isDocument(doc)) throw new TypeError("A document argument is required");
			const ctx = {
				anchors: /* @__PURE__ */ new Map(),
				doc,
				keep: true,
				mapAsMap: mapAsMap === true,
				mapKeyWarned: false,
				maxAliasCount: typeof maxAliasCount === "number" ? maxAliasCount : 100
			};
			const res = toJS.toJS(this, "", ctx);
			if (typeof onAnchor === "function") for (const { count, res } of ctx.anchors.values()) onAnchor(res, count);
			return typeof reviver === "function" ? applyReviver.applyReviver(reviver, { "": res }, "", res) : res;
		}
	};
	exports.NodeBase = NodeBase;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/nodes/Alias.js
var require_Alias = /* @__PURE__ */ __commonJSMin(((exports) => {
	var anchors = require_anchors();
	var visit = require_visit();
	var identity = require_identity();
	var Node = require_Node();
	var toJS = require_toJS();
	var Alias = class extends Node.NodeBase {
		constructor(source) {
			super(identity.ALIAS);
			this.source = source;
			Object.defineProperty(this, "tag", { set() {
				throw new Error("Alias nodes cannot have tags");
			} });
		}
		/**
		* Resolve the value of this alias within `doc`, finding the last
		* instance of the `source` anchor before this node.
		*/
		resolve(doc, ctx) {
			if (ctx?.maxAliasCount === 0) throw new ReferenceError("Alias resolution is disabled");
			let nodes;
			if (ctx?.aliasResolveCache) nodes = ctx.aliasResolveCache;
			else {
				nodes = [];
				visit.visit(doc, { Node: (_key, node) => {
					if (identity.isAlias(node) || identity.hasAnchor(node)) nodes.push(node);
				} });
				if (ctx) ctx.aliasResolveCache = nodes;
			}
			let found = void 0;
			for (const node of nodes) {
				if (node === this) break;
				if (node.anchor === this.source) found = node;
			}
			return found;
		}
		toJSON(_arg, ctx) {
			if (!ctx) return { source: this.source };
			const { anchors, doc, maxAliasCount } = ctx;
			const source = this.resolve(doc, ctx);
			if (!source) {
				const msg = `Unresolved alias (the anchor must be set before the alias): ${this.source}`;
				throw new ReferenceError(msg);
			}
			let data = anchors.get(source);
			if (!data) {
				toJS.toJS(source, null, ctx);
				data = anchors.get(source);
			}
			/* istanbul ignore if */
			if (data?.res === void 0) throw new ReferenceError("This should not happen: Alias anchor was not resolved?");
			if (maxAliasCount >= 0) {
				data.count += 1;
				if (data.aliasCount === 0) data.aliasCount = getAliasCount(doc, source, anchors);
				if (data.count * data.aliasCount > maxAliasCount) throw new ReferenceError("Excessive alias count indicates a resource exhaustion attack");
			}
			return data.res;
		}
		toString(ctx, _onComment, _onChompKeep) {
			const src = `*${this.source}`;
			if (ctx) {
				anchors.anchorIsValid(this.source);
				if (ctx.options.verifyAliasOrder && !ctx.anchors.has(this.source)) {
					const msg = `Unresolved alias (the anchor must be set before the alias): ${this.source}`;
					throw new Error(msg);
				}
				if (ctx.implicitKey) return `${src} `;
			}
			return src;
		}
	};
	function getAliasCount(doc, node, anchors) {
		if (identity.isAlias(node)) {
			const source = node.resolve(doc);
			const anchor = anchors && source && anchors.get(source);
			return anchor ? anchor.count * anchor.aliasCount : 0;
		} else if (identity.isCollection(node)) {
			let count = 0;
			for (const item of node.items) {
				const c = getAliasCount(doc, item, anchors);
				if (c > count) count = c;
			}
			return count;
		} else if (identity.isPair(node)) {
			const kc = getAliasCount(doc, node.key, anchors);
			const vc = getAliasCount(doc, node.value, anchors);
			return Math.max(kc, vc);
		}
		return 1;
	}
	exports.Alias = Alias;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/nodes/Scalar.js
var require_Scalar = /* @__PURE__ */ __commonJSMin(((exports) => {
	var identity = require_identity();
	var Node = require_Node();
	var toJS = require_toJS();
	const isScalarValue = (value) => !value || typeof value !== "function" && typeof value !== "object";
	var Scalar = class extends Node.NodeBase {
		constructor(value) {
			super(identity.SCALAR);
			this.value = value;
		}
		toJSON(arg, ctx) {
			return ctx?.keep ? this.value : toJS.toJS(this.value, arg, ctx);
		}
		toString() {
			return String(this.value);
		}
	};
	Scalar.BLOCK_FOLDED = "BLOCK_FOLDED";
	Scalar.BLOCK_LITERAL = "BLOCK_LITERAL";
	Scalar.PLAIN = "PLAIN";
	Scalar.QUOTE_DOUBLE = "QUOTE_DOUBLE";
	Scalar.QUOTE_SINGLE = "QUOTE_SINGLE";
	exports.Scalar = Scalar;
	exports.isScalarValue = isScalarValue;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/doc/createNode.js
var require_createNode = /* @__PURE__ */ __commonJSMin(((exports) => {
	var Alias = require_Alias();
	var identity = require_identity();
	var Scalar = require_Scalar();
	const defaultTagPrefix = "tag:yaml.org,2002:";
	function findTagObject(value, tagName, tags) {
		if (tagName) {
			const match = tags.filter((t) => t.tag === tagName);
			const tagObj = match.find((t) => !t.format) ?? match[0];
			if (!tagObj) throw new Error(`Tag ${tagName} not found`);
			return tagObj;
		}
		return tags.find((t) => t.identify?.(value) && !t.format);
	}
	function createNode(value, tagName, ctx) {
		if (identity.isDocument(value)) value = value.contents;
		if (identity.isNode(value)) return value;
		if (identity.isPair(value)) {
			const map = ctx.schema[identity.MAP].createNode?.(ctx.schema, null, ctx);
			map.items.push(value);
			return map;
		}
		if (value instanceof String || value instanceof Number || value instanceof Boolean || typeof BigInt !== "undefined" && value instanceof BigInt) value = value.valueOf();
		const { aliasDuplicateObjects, onAnchor, onTagObj, schema, sourceObjects } = ctx;
		let ref = void 0;
		if (aliasDuplicateObjects && value && typeof value === "object") {
			ref = sourceObjects.get(value);
			if (ref) {
				ref.anchor ?? (ref.anchor = onAnchor(value));
				return new Alias.Alias(ref.anchor);
			} else {
				ref = {
					anchor: null,
					node: null
				};
				sourceObjects.set(value, ref);
			}
		}
		if (tagName?.startsWith("!!")) tagName = defaultTagPrefix + tagName.slice(2);
		let tagObj = findTagObject(value, tagName, schema.tags);
		if (!tagObj) {
			if (value && typeof value.toJSON === "function") value = value.toJSON();
			if (!value || typeof value !== "object") {
				const node = new Scalar.Scalar(value);
				if (ref) ref.node = node;
				return node;
			}
			tagObj = value instanceof Map ? schema[identity.MAP] : Symbol.iterator in Object(value) ? schema[identity.SEQ] : schema[identity.MAP];
		}
		if (onTagObj) {
			onTagObj(tagObj);
			delete ctx.onTagObj;
		}
		const node = tagObj?.createNode ? tagObj.createNode(ctx.schema, value, ctx) : typeof tagObj?.nodeClass?.from === "function" ? tagObj.nodeClass.from(ctx.schema, value, ctx) : new Scalar.Scalar(value);
		if (tagName) node.tag = tagName;
		else if (!tagObj.default) node.tag = tagObj.tag;
		if (ref) ref.node = node;
		return node;
	}
	exports.createNode = createNode;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/nodes/Collection.js
var require_Collection = /* @__PURE__ */ __commonJSMin(((exports) => {
	var createNode = require_createNode();
	var identity = require_identity();
	var Node = require_Node();
	function collectionFromPath(schema, path, value) {
		let v = value;
		for (let i = path.length - 1; i >= 0; --i) {
			const k = path[i];
			if (typeof k === "number" && Number.isInteger(k) && k >= 0) {
				const a = [];
				a[k] = v;
				v = a;
			} else v = new Map([[k, v]]);
		}
		return createNode.createNode(v, void 0, {
			aliasDuplicateObjects: false,
			keepUndefined: false,
			onAnchor: () => {
				throw new Error("This should not happen, please report a bug.");
			},
			schema,
			sourceObjects: /* @__PURE__ */ new Map()
		});
	}
	const isEmptyPath = (path) => path == null || typeof path === "object" && !!path[Symbol.iterator]().next().done;
	var Collection = class extends Node.NodeBase {
		constructor(type, schema) {
			super(type);
			Object.defineProperty(this, "schema", {
				value: schema,
				configurable: true,
				enumerable: false,
				writable: true
			});
		}
		/**
		* Create a copy of this collection.
		*
		* @param schema - If defined, overwrites the original's schema
		*/
		clone(schema) {
			const copy = Object.create(Object.getPrototypeOf(this), Object.getOwnPropertyDescriptors(this));
			if (schema) copy.schema = schema;
			copy.items = copy.items.map((it) => identity.isNode(it) || identity.isPair(it) ? it.clone(schema) : it);
			if (this.range) copy.range = this.range.slice();
			return copy;
		}
		/**
		* Adds a value to the collection. For `!!map` and `!!omap` the value must
		* be a Pair instance or a `{ key, value }` object, which may not have a key
		* that already exists in the map.
		*/
		addIn(path, value) {
			if (isEmptyPath(path)) this.add(value);
			else {
				const [key, ...rest] = path;
				const node = this.get(key, true);
				if (identity.isCollection(node)) node.addIn(rest, value);
				else if (node === void 0 && this.schema) this.set(key, collectionFromPath(this.schema, rest, value));
				else throw new Error(`Expected YAML collection at ${key}. Remaining path: ${rest}`);
			}
		}
		/**
		* Removes a value from the collection.
		* @returns `true` if the item was found and removed.
		*/
		deleteIn(path) {
			const [key, ...rest] = path;
			if (rest.length === 0) return this.delete(key);
			const node = this.get(key, true);
			if (identity.isCollection(node)) return node.deleteIn(rest);
			else throw new Error(`Expected YAML collection at ${key}. Remaining path: ${rest}`);
		}
		/**
		* Returns item at `key`, or `undefined` if not found. By default unwraps
		* scalar values from their surrounding node; to disable set `keepScalar` to
		* `true` (collections are always returned intact).
		*/
		getIn(path, keepScalar) {
			const [key, ...rest] = path;
			const node = this.get(key, true);
			if (rest.length === 0) return !keepScalar && identity.isScalar(node) ? node.value : node;
			else return identity.isCollection(node) ? node.getIn(rest, keepScalar) : void 0;
		}
		hasAllNullValues(allowScalar) {
			return this.items.every((node) => {
				if (!identity.isPair(node)) return false;
				const n = node.value;
				return n == null || allowScalar && identity.isScalar(n) && n.value == null && !n.commentBefore && !n.comment && !n.tag;
			});
		}
		/**
		* Checks if the collection includes a value with the key `key`.
		*/
		hasIn(path) {
			const [key, ...rest] = path;
			if (rest.length === 0) return this.has(key);
			const node = this.get(key, true);
			return identity.isCollection(node) ? node.hasIn(rest) : false;
		}
		/**
		* Sets a value in this collection. For `!!set`, `value` needs to be a
		* boolean to add/remove the item from the set.
		*/
		setIn(path, value) {
			const [key, ...rest] = path;
			if (rest.length === 0) this.set(key, value);
			else {
				const node = this.get(key, true);
				if (identity.isCollection(node)) node.setIn(rest, value);
				else if (node === void 0 && this.schema) this.set(key, collectionFromPath(this.schema, rest, value));
				else throw new Error(`Expected YAML collection at ${key}. Remaining path: ${rest}`);
			}
		}
	};
	exports.Collection = Collection;
	exports.collectionFromPath = collectionFromPath;
	exports.isEmptyPath = isEmptyPath;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/stringify/stringifyComment.js
var require_stringifyComment = /* @__PURE__ */ __commonJSMin(((exports) => {
	/**
	* Stringifies a comment.
	*
	* Empty comment lines are left empty,
	* lines consisting of a single space are replaced by `#`,
	* and all other lines are prefixed with a `#`.
	*/
	const stringifyComment = (str) => str.replace(/^(?!$)(?: $)?/gm, "#");
	function indentComment(comment, indent) {
		if (/^\n+$/.test(comment)) return comment.substring(1);
		return indent ? comment.replace(/^(?! *$)/gm, indent) : comment;
	}
	const lineComment = (str, indent, comment) => str.endsWith("\n") ? indentComment(comment, indent) : comment.includes("\n") ? "\n" + indentComment(comment, indent) : (str.endsWith(" ") ? "" : " ") + comment;
	exports.indentComment = indentComment;
	exports.lineComment = lineComment;
	exports.stringifyComment = stringifyComment;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/stringify/foldFlowLines.js
var require_foldFlowLines = /* @__PURE__ */ __commonJSMin(((exports) => {
	const FOLD_FLOW = "flow";
	const FOLD_BLOCK = "block";
	const FOLD_QUOTED = "quoted";
	/**
	* Tries to keep input at up to `lineWidth` characters, splitting only on spaces
	* not followed by newlines or spaces unless `mode` is `'quoted'`. Lines are
	* terminated with `\n` and started with `indent`.
	*/
	function foldFlowLines(text, indent, mode = "flow", { indentAtStart, lineWidth = 80, minContentWidth = 20, onFold, onOverflow } = {}) {
		if (!lineWidth || lineWidth < 0) return text;
		if (lineWidth < minContentWidth) minContentWidth = 0;
		const endStep = Math.max(1 + minContentWidth, 1 + lineWidth - indent.length);
		if (text.length <= endStep) return text;
		const folds = [];
		const escapedFolds = {};
		let end = lineWidth - indent.length;
		if (typeof indentAtStart === "number") if (indentAtStart > lineWidth - Math.max(2, minContentWidth)) folds.push(0);
		else end = lineWidth - indentAtStart;
		let split = void 0;
		let prev = void 0;
		let overflow = false;
		let i = -1;
		let escStart = -1;
		let escEnd = -1;
		if (mode === FOLD_BLOCK) {
			i = consumeMoreIndentedLines(text, i, indent.length);
			if (i !== -1) end = i + endStep;
		}
		for (let ch; ch = text[i += 1];) {
			if (mode === FOLD_QUOTED && ch === "\\") {
				escStart = i;
				switch (text[i + 1]) {
					case "x":
						i += 3;
						break;
					case "u":
						i += 5;
						break;
					case "U":
						i += 9;
						break;
					default: i += 1;
				}
				escEnd = i;
			}
			if (ch === "\n") {
				if (mode === FOLD_BLOCK) i = consumeMoreIndentedLines(text, i, indent.length);
				end = i + indent.length + endStep;
				split = void 0;
			} else {
				if (ch === " " && prev && prev !== " " && prev !== "\n" && prev !== "	") {
					const next = text[i + 1];
					if (next && next !== " " && next !== "\n" && next !== "	") split = i;
				}
				if (i >= end) if (split) {
					folds.push(split);
					end = split + endStep;
					split = void 0;
				} else if (mode === FOLD_QUOTED) {
					while (prev === " " || prev === "	") {
						prev = ch;
						ch = text[i += 1];
						overflow = true;
					}
					const j = i > escEnd + 1 ? i - 2 : escStart - 1;
					if (escapedFolds[j]) return text;
					folds.push(j);
					escapedFolds[j] = true;
					end = j + endStep;
					split = void 0;
				} else overflow = true;
			}
			prev = ch;
		}
		if (overflow && onOverflow) onOverflow();
		if (folds.length === 0) return text;
		if (onFold) onFold();
		let res = text.slice(0, folds[0]);
		for (let i = 0; i < folds.length; ++i) {
			const fold = folds[i];
			const end = folds[i + 1] || text.length;
			if (fold === 0) res = `\n${indent}${text.slice(0, end)}`;
			else {
				if (mode === FOLD_QUOTED && escapedFolds[fold]) res += `${text[fold]}\\`;
				res += `\n${indent}${text.slice(fold + 1, end)}`;
			}
		}
		return res;
	}
	/**
	* Presumes `i + 1` is at the start of a line
	* @returns index of last newline in more-indented block
	*/
	function consumeMoreIndentedLines(text, i, indent) {
		let end = i;
		let start = i + 1;
		let ch = text[start];
		while (ch === " " || ch === "	") if (i < start + indent) ch = text[++i];
		else {
			do
				ch = text[++i];
			while (ch && ch !== "\n");
			end = i;
			start = i + 1;
			ch = text[start];
		}
		return end;
	}
	exports.FOLD_BLOCK = FOLD_BLOCK;
	exports.FOLD_FLOW = FOLD_FLOW;
	exports.FOLD_QUOTED = FOLD_QUOTED;
	exports.foldFlowLines = foldFlowLines;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/stringify/stringifyString.js
var require_stringifyString = /* @__PURE__ */ __commonJSMin(((exports) => {
	var Scalar = require_Scalar();
	var foldFlowLines = require_foldFlowLines();
	const getFoldOptions = (ctx, isBlock) => ({
		indentAtStart: isBlock ? ctx.indent.length : ctx.indentAtStart,
		lineWidth: ctx.options.lineWidth,
		minContentWidth: ctx.options.minContentWidth
	});
	const containsDocumentMarker = (str) => /^(%|---|\.\.\.)/m.test(str);
	function lineLengthOverLimit(str, lineWidth, indentLength) {
		if (!lineWidth || lineWidth < 0) return false;
		const limit = lineWidth - indentLength;
		const strLen = str.length;
		if (strLen <= limit) return false;
		for (let i = 0, start = 0; i < strLen; ++i) if (str[i] === "\n") {
			if (i - start > limit) return true;
			start = i + 1;
			if (strLen - start <= limit) return false;
		}
		return true;
	}
	function doubleQuotedString(value, ctx) {
		const json = JSON.stringify(value);
		if (ctx.options.doubleQuotedAsJSON) return json;
		const { implicitKey } = ctx;
		const minMultiLineLength = ctx.options.doubleQuotedMinMultiLineLength;
		const indent = ctx.indent || (containsDocumentMarker(value) ? "  " : "");
		let str = "";
		let start = 0;
		for (let i = 0, ch = json[i]; ch; ch = json[++i]) {
			if (ch === " " && json[i + 1] === "\\" && json[i + 2] === "n") {
				str += json.slice(start, i) + "\\ ";
				i += 1;
				start = i;
				ch = "\\";
			}
			if (ch === "\\") switch (json[i + 1]) {
				case "u":
					{
						str += json.slice(start, i);
						const code = json.substr(i + 2, 4);
						switch (code) {
							case "0000":
								str += "\\0";
								break;
							case "0007":
								str += "\\a";
								break;
							case "000b":
								str += "\\v";
								break;
							case "001b":
								str += "\\e";
								break;
							case "0085":
								str += "\\N";
								break;
							case "00a0":
								str += "\\_";
								break;
							case "2028":
								str += "\\L";
								break;
							case "2029":
								str += "\\P";
								break;
							default: if (code.substr(0, 2) === "00") str += "\\x" + code.substr(2);
							else str += json.substr(i, 6);
						}
						i += 5;
						start = i + 1;
					}
					break;
				case "n":
					if (implicitKey || json[i + 2] === "\"" || json.length < minMultiLineLength) i += 1;
					else {
						str += json.slice(start, i) + "\n\n";
						while (json[i + 2] === "\\" && json[i + 3] === "n" && json[i + 4] !== "\"") {
							str += "\n";
							i += 2;
						}
						str += indent;
						if (json[i + 2] === " ") str += "\\";
						i += 1;
						start = i + 1;
					}
					break;
				default: i += 1;
			}
		}
		str = start ? str + json.slice(start) : json;
		return implicitKey ? str : foldFlowLines.foldFlowLines(str, indent, foldFlowLines.FOLD_QUOTED, getFoldOptions(ctx, false));
	}
	function singleQuotedString(value, ctx) {
		if (ctx.options.singleQuote === false || ctx.implicitKey && value.includes("\n") || /[ \t]\n|\n[ \t]/.test(value)) return doubleQuotedString(value, ctx);
		const indent = ctx.indent || (containsDocumentMarker(value) ? "  " : "");
		const res = "'" + value.replace(/'/g, "''").replace(/\n+/g, `$&\n${indent}`) + "'";
		return ctx.implicitKey ? res : foldFlowLines.foldFlowLines(res, indent, foldFlowLines.FOLD_FLOW, getFoldOptions(ctx, false));
	}
	function quotedString(value, ctx) {
		const { singleQuote } = ctx.options;
		let qs;
		if (singleQuote === false) qs = doubleQuotedString;
		else {
			const hasDouble = value.includes("\"");
			const hasSingle = value.includes("'");
			if (hasDouble && !hasSingle) qs = singleQuotedString;
			else if (hasSingle && !hasDouble) qs = doubleQuotedString;
			else qs = singleQuote ? singleQuotedString : doubleQuotedString;
		}
		return qs(value, ctx);
	}
	let blockEndNewlines;
	try {
		blockEndNewlines = /* @__PURE__ */ new RegExp("(^|(?<!\n))\n+(?!\n|$)", "g");
	} catch {
		blockEndNewlines = /\n+(?!\n|$)/g;
	}
	function blockString({ comment, type, value }, ctx, onComment, onChompKeep) {
		const { blockQuote, commentString, lineWidth } = ctx.options;
		if (!blockQuote || /\n[\t ]+$/.test(value)) return quotedString(value, ctx);
		const indent = ctx.indent || (ctx.forceBlockIndent || containsDocumentMarker(value) ? "  " : "");
		const literal = blockQuote === "literal" ? true : blockQuote === "folded" || type === Scalar.Scalar.BLOCK_FOLDED ? false : type === Scalar.Scalar.BLOCK_LITERAL ? true : !lineLengthOverLimit(value, lineWidth, indent.length);
		if (!value) return literal ? "|\n" : ">\n";
		let chomp;
		let endStart;
		for (endStart = value.length; endStart > 0; --endStart) {
			const ch = value[endStart - 1];
			if (ch !== "\n" && ch !== "	" && ch !== " ") break;
		}
		let end = value.substring(endStart);
		const endNlPos = end.indexOf("\n");
		if (endNlPos === -1) chomp = "-";
		else if (value === end || endNlPos !== end.length - 1) {
			chomp = "+";
			if (onChompKeep) onChompKeep();
		} else chomp = "";
		if (end) {
			value = value.slice(0, -end.length);
			if (end[end.length - 1] === "\n") end = end.slice(0, -1);
			end = end.replace(blockEndNewlines, `$&${indent}`);
		}
		let startWithSpace = false;
		let startEnd;
		let startNlPos = -1;
		for (startEnd = 0; startEnd < value.length; ++startEnd) {
			const ch = value[startEnd];
			if (ch === " ") startWithSpace = true;
			else if (ch === "\n") startNlPos = startEnd;
			else break;
		}
		let start = value.substring(0, startNlPos < startEnd ? startNlPos + 1 : startEnd);
		if (start) {
			value = value.substring(start.length);
			start = start.replace(/\n+/g, `$&${indent}`);
		}
		let header = (startWithSpace ? indent ? "2" : "1" : "") + chomp;
		if (comment) {
			header += " " + commentString(comment.replace(/ ?[\r\n]+/g, " "));
			if (onComment) onComment();
		}
		if (!literal) {
			const foldedValue = value.replace(/\n+/g, "\n$&").replace(/(?:^|\n)([\t ].*)(?:([\n\t ]*)\n(?![\n\t ]))?/g, "$1$2").replace(/\n+/g, `$&${indent}`);
			let literalFallback = false;
			const foldOptions = getFoldOptions(ctx, true);
			if (blockQuote !== "folded" && type !== Scalar.Scalar.BLOCK_FOLDED) foldOptions.onOverflow = () => {
				literalFallback = true;
			};
			const body = foldFlowLines.foldFlowLines(`${start}${foldedValue}${end}`, indent, foldFlowLines.FOLD_BLOCK, foldOptions);
			if (!literalFallback) return `>${header}\n${indent}${body}`;
		}
		value = value.replace(/\n+/g, `$&${indent}`);
		return `|${header}\n${indent}${start}${value}${end}`;
	}
	function plainString(item, ctx, onComment, onChompKeep) {
		const { type, value } = item;
		const { actualString, implicitKey, indent, indentStep, inFlow } = ctx;
		if (implicitKey && value.includes("\n") || inFlow && /[[\]{},]/.test(value)) return quotedString(value, ctx);
		if (/^[\n\t ,[\]{}#&*!|>'"%@`]|^[?-]$|^[?-][ \t]|[\n:][ \t]|[ \t]\n|[\n\t ]#|[\n\t :]$/.test(value)) return implicitKey || inFlow || !value.includes("\n") ? quotedString(value, ctx) : blockString(item, ctx, onComment, onChompKeep);
		if (!implicitKey && !inFlow && type !== Scalar.Scalar.PLAIN && value.includes("\n")) return blockString(item, ctx, onComment, onChompKeep);
		if (containsDocumentMarker(value)) {
			if (indent === "") {
				ctx.forceBlockIndent = true;
				return blockString(item, ctx, onComment, onChompKeep);
			} else if (implicitKey && indent === indentStep) return quotedString(value, ctx);
		}
		const str = value.replace(/\n+/g, `$&\n${indent}`);
		if (actualString) {
			const test = (tag) => tag.default && tag.tag !== "tag:yaml.org,2002:str" && tag.test?.test(str);
			const { compat, tags } = ctx.doc.schema;
			if (tags.some(test) || compat?.some(test)) return quotedString(value, ctx);
		}
		return implicitKey ? str : foldFlowLines.foldFlowLines(str, indent, foldFlowLines.FOLD_FLOW, getFoldOptions(ctx, false));
	}
	function stringifyString(item, ctx, onComment, onChompKeep) {
		const { implicitKey, inFlow } = ctx;
		const ss = typeof item.value === "string" ? item : Object.assign({}, item, { value: String(item.value) });
		let { type } = item;
		if (type !== Scalar.Scalar.QUOTE_DOUBLE) {
			if (/[\x00-\x08\x0b-\x1f\x7f-\x9f\u{D800}-\u{DFFF}]/u.test(ss.value)) type = Scalar.Scalar.QUOTE_DOUBLE;
		}
		const _stringify = (_type) => {
			switch (_type) {
				case Scalar.Scalar.BLOCK_FOLDED:
				case Scalar.Scalar.BLOCK_LITERAL: return implicitKey || inFlow ? quotedString(ss.value, ctx) : blockString(ss, ctx, onComment, onChompKeep);
				case Scalar.Scalar.QUOTE_DOUBLE: return doubleQuotedString(ss.value, ctx);
				case Scalar.Scalar.QUOTE_SINGLE: return singleQuotedString(ss.value, ctx);
				case Scalar.Scalar.PLAIN: return plainString(ss, ctx, onComment, onChompKeep);
				default: return null;
			}
		};
		let res = _stringify(type);
		if (res === null) {
			const { defaultKeyType, defaultStringType } = ctx.options;
			const t = implicitKey && defaultKeyType || defaultStringType;
			res = _stringify(t);
			if (res === null) throw new Error(`Unsupported default string type ${t}`);
		}
		return res;
	}
	exports.stringifyString = stringifyString;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/stringify/stringify.js
var require_stringify = /* @__PURE__ */ __commonJSMin(((exports) => {
	var anchors = require_anchors();
	var identity = require_identity();
	var stringifyComment = require_stringifyComment();
	var stringifyString = require_stringifyString();
	function createStringifyContext(doc, options) {
		const opt = Object.assign({
			blockQuote: true,
			commentString: stringifyComment.stringifyComment,
			defaultKeyType: null,
			defaultStringType: "PLAIN",
			directives: null,
			doubleQuotedAsJSON: false,
			doubleQuotedMinMultiLineLength: 40,
			falseStr: "false",
			flowCollectionPadding: true,
			indentSeq: true,
			lineWidth: 80,
			minContentWidth: 20,
			nullStr: "null",
			simpleKeys: false,
			singleQuote: null,
			trailingComma: false,
			trueStr: "true",
			verifyAliasOrder: true
		}, doc.schema.toStringOptions, options);
		let inFlow;
		switch (opt.collectionStyle) {
			case "block":
				inFlow = false;
				break;
			case "flow":
				inFlow = true;
				break;
			default: inFlow = null;
		}
		return {
			anchors: /* @__PURE__ */ new Set(),
			doc,
			flowCollectionPadding: opt.flowCollectionPadding ? " " : "",
			indent: "",
			indentStep: typeof opt.indent === "number" ? " ".repeat(opt.indent) : "  ",
			inFlow,
			options: opt
		};
	}
	function getTagObject(tags, item) {
		if (item.tag) {
			const match = tags.filter((t) => t.tag === item.tag);
			if (match.length > 0) return match.find((t) => t.format === item.format) ?? match[0];
		}
		let tagObj = void 0;
		let obj;
		if (identity.isScalar(item)) {
			obj = item.value;
			let match = tags.filter((t) => t.identify?.(obj));
			if (match.length > 1) {
				const testMatch = match.filter((t) => t.test);
				if (testMatch.length > 0) match = testMatch;
			}
			tagObj = match.find((t) => t.format === item.format) ?? match.find((t) => !t.format);
		} else {
			obj = item;
			tagObj = tags.find((t) => t.nodeClass && obj instanceof t.nodeClass);
		}
		if (!tagObj) {
			const name = obj?.constructor?.name ?? (obj === null ? "null" : typeof obj);
			throw new Error(`Tag not resolved for ${name} value`);
		}
		return tagObj;
	}
	function stringifyProps(node, tagObj, { anchors: anchors$1, doc }) {
		if (!doc.directives) return "";
		const props = [];
		const anchor = (identity.isScalar(node) || identity.isCollection(node)) && node.anchor;
		if (anchor && anchors.anchorIsValid(anchor)) {
			anchors$1.add(anchor);
			props.push(`&${anchor}`);
		}
		const tag = node.tag ?? (tagObj.default ? null : tagObj.tag);
		if (tag) props.push(doc.directives.tagString(tag));
		return props.join(" ");
	}
	function stringify(item, ctx, onComment, onChompKeep) {
		if (identity.isPair(item)) return item.toString(ctx, onComment, onChompKeep);
		if (identity.isAlias(item)) {
			if (ctx.doc.directives) return item.toString(ctx);
			if (ctx.resolvedAliases?.has(item)) throw new TypeError(`Cannot stringify circular structure without alias nodes`);
			else {
				if (ctx.resolvedAliases) ctx.resolvedAliases.add(item);
				else ctx.resolvedAliases = new Set([item]);
				item = item.resolve(ctx.doc);
			}
		}
		let tagObj = void 0;
		const node = identity.isNode(item) ? item : ctx.doc.createNode(item, { onTagObj: (o) => tagObj = o });
		tagObj ?? (tagObj = getTagObject(ctx.doc.schema.tags, node));
		const props = stringifyProps(node, tagObj, ctx);
		if (props.length > 0) ctx.indentAtStart = (ctx.indentAtStart ?? 0) + props.length + 1;
		const str = typeof tagObj.stringify === "function" ? tagObj.stringify(node, ctx, onComment, onChompKeep) : identity.isScalar(node) ? stringifyString.stringifyString(node, ctx, onComment, onChompKeep) : node.toString(ctx, onComment, onChompKeep);
		if (!props) return str;
		return identity.isScalar(node) || str[0] === "{" || str[0] === "[" ? `${props} ${str}` : `${props}\n${ctx.indent}${str}`;
	}
	exports.createStringifyContext = createStringifyContext;
	exports.stringify = stringify;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/stringify/stringifyPair.js
var require_stringifyPair = /* @__PURE__ */ __commonJSMin(((exports) => {
	var identity = require_identity();
	var Scalar = require_Scalar();
	var stringify = require_stringify();
	var stringifyComment = require_stringifyComment();
	function stringifyPair({ key, value }, ctx, onComment, onChompKeep) {
		const { allNullValues, doc, indent, indentStep, options: { commentString, indentSeq, simpleKeys } } = ctx;
		let keyComment = identity.isNode(key) && key.comment || null;
		if (simpleKeys) {
			if (keyComment) throw new Error("With simple keys, key nodes cannot have comments");
			if (identity.isCollection(key) || !identity.isNode(key) && typeof key === "object") throw new Error("With simple keys, collection cannot be used as a key value");
		}
		let explicitKey = !simpleKeys && (!key || keyComment && value == null && !ctx.inFlow || identity.isCollection(key) || (identity.isScalar(key) ? key.type === Scalar.Scalar.BLOCK_FOLDED || key.type === Scalar.Scalar.BLOCK_LITERAL : typeof key === "object"));
		ctx = Object.assign({}, ctx, {
			allNullValues: false,
			implicitKey: !explicitKey && (simpleKeys || !allNullValues),
			indent: indent + indentStep
		});
		let keyCommentDone = false;
		let chompKeep = false;
		let str = stringify.stringify(key, ctx, () => keyCommentDone = true, () => chompKeep = true);
		if (!explicitKey && !ctx.inFlow && str.length > 1024) {
			if (simpleKeys) throw new Error("With simple keys, single line scalar must not span more than 1024 characters");
			explicitKey = true;
		}
		if (ctx.inFlow) {
			if (allNullValues || value == null) {
				if (keyCommentDone && onComment) onComment();
				return str === "" ? "?" : explicitKey ? `? ${str}` : str;
			}
		} else if (allNullValues && !simpleKeys || value == null && explicitKey) {
			str = `? ${str}`;
			if (keyComment && !keyCommentDone) str += stringifyComment.lineComment(str, ctx.indent, commentString(keyComment));
			else if (chompKeep && onChompKeep) onChompKeep();
			return str;
		}
		if (keyCommentDone) keyComment = null;
		if (explicitKey) {
			if (keyComment) str += stringifyComment.lineComment(str, ctx.indent, commentString(keyComment));
			str = `? ${str}\n${indent}:`;
		} else {
			str = `${str}:`;
			if (keyComment) str += stringifyComment.lineComment(str, ctx.indent, commentString(keyComment));
		}
		let vsb, vcb, valueComment;
		if (identity.isNode(value)) {
			vsb = !!value.spaceBefore;
			vcb = value.commentBefore;
			valueComment = value.comment;
		} else {
			vsb = false;
			vcb = null;
			valueComment = null;
			if (value && typeof value === "object") value = doc.createNode(value);
		}
		ctx.implicitKey = false;
		if (!explicitKey && !keyComment && identity.isScalar(value)) ctx.indentAtStart = str.length + 1;
		chompKeep = false;
		if (!indentSeq && indentStep.length >= 2 && !ctx.inFlow && !explicitKey && identity.isSeq(value) && !value.flow && !value.tag && !value.anchor) ctx.indent = ctx.indent.substring(2);
		let valueCommentDone = false;
		const valueStr = stringify.stringify(value, ctx, () => valueCommentDone = true, () => chompKeep = true);
		let ws = " ";
		if (keyComment || vsb || vcb) {
			ws = vsb ? "\n" : "";
			if (vcb) {
				const cs = commentString(vcb);
				ws += `\n${stringifyComment.indentComment(cs, ctx.indent)}`;
			}
			if (valueStr === "" && !ctx.inFlow) {
				if (ws === "\n" && valueComment) ws = "\n\n";
			} else ws += `\n${ctx.indent}`;
		} else if (!explicitKey && identity.isCollection(value)) {
			const vs0 = valueStr[0];
			const nl0 = valueStr.indexOf("\n");
			const hasNewline = nl0 !== -1;
			const flow = ctx.inFlow ?? value.flow ?? value.items.length === 0;
			if (hasNewline || !flow) {
				let hasPropsLine = false;
				if (hasNewline && (vs0 === "&" || vs0 === "!")) {
					let sp0 = valueStr.indexOf(" ");
					if (vs0 === "&" && sp0 !== -1 && sp0 < nl0 && valueStr[sp0 + 1] === "!") sp0 = valueStr.indexOf(" ", sp0 + 1);
					if (sp0 === -1 || nl0 < sp0) hasPropsLine = true;
				}
				if (!hasPropsLine) ws = `\n${ctx.indent}`;
			}
		} else if (valueStr === "" || valueStr[0] === "\n") ws = "";
		str += ws + valueStr;
		if (ctx.inFlow) {
			if (valueCommentDone && onComment) onComment();
		} else if (valueComment && !valueCommentDone) str += stringifyComment.lineComment(str, ctx.indent, commentString(valueComment));
		else if (chompKeep && onChompKeep) onChompKeep();
		return str;
	}
	exports.stringifyPair = stringifyPair;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/log.js
var require_log = /* @__PURE__ */ __commonJSMin(((exports) => {
	var node_process$2 = __require("process");
	function debug(logLevel, ...messages) {
		if (logLevel === "debug") console.log(...messages);
	}
	function warn(logLevel, warning) {
		if (logLevel === "debug" || logLevel === "warn") if (typeof node_process$2.emitWarning === "function") node_process$2.emitWarning(warning);
		else console.warn(warning);
	}
	exports.debug = debug;
	exports.warn = warn;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/schema/yaml-1.1/merge.js
var require_merge = /* @__PURE__ */ __commonJSMin(((exports) => {
	var identity = require_identity();
	var Scalar = require_Scalar();
	const MERGE_KEY = "<<";
	const merge = {
		identify: (value) => value === MERGE_KEY || typeof value === "symbol" && value.description === MERGE_KEY,
		default: "key",
		tag: "tag:yaml.org,2002:merge",
		test: /^<<$/,
		resolve: () => Object.assign(new Scalar.Scalar(Symbol(MERGE_KEY)), { addToJSMap: addMergeToJSMap }),
		stringify: () => MERGE_KEY
	};
	const isMergeKey = (ctx, key) => (merge.identify(key) || identity.isScalar(key) && (!key.type || key.type === Scalar.Scalar.PLAIN) && merge.identify(key.value)) && ctx?.doc.schema.tags.some((tag) => tag.tag === merge.tag && tag.default);
	function addMergeToJSMap(ctx, map, value) {
		const source = resolveAliasValue(ctx, value);
		if (identity.isSeq(source)) for (const it of source.items) mergeValue(ctx, map, it);
		else if (Array.isArray(source)) for (const it of source) mergeValue(ctx, map, it);
		else mergeValue(ctx, map, source);
	}
	function mergeValue(ctx, map, value) {
		const source = resolveAliasValue(ctx, value);
		if (!identity.isMap(source)) throw new Error("Merge sources must be maps or map aliases");
		const srcMap = source.toJSON(null, ctx, Map);
		for (const [key, value] of srcMap) if (map instanceof Map) {
			if (!map.has(key)) map.set(key, value);
		} else if (map instanceof Set) map.add(key);
		else if (!Object.prototype.hasOwnProperty.call(map, key)) Object.defineProperty(map, key, {
			value,
			writable: true,
			enumerable: true,
			configurable: true
		});
		return map;
	}
	function resolveAliasValue(ctx, value) {
		return ctx && identity.isAlias(value) ? value.resolve(ctx.doc, ctx) : value;
	}
	exports.addMergeToJSMap = addMergeToJSMap;
	exports.isMergeKey = isMergeKey;
	exports.merge = merge;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/nodes/addPairToJSMap.js
var require_addPairToJSMap = /* @__PURE__ */ __commonJSMin(((exports) => {
	var log = require_log();
	var merge = require_merge();
	var stringify = require_stringify();
	var identity = require_identity();
	var toJS = require_toJS();
	function addPairToJSMap(ctx, map, { key, value }) {
		if (identity.isNode(key) && key.addToJSMap) key.addToJSMap(ctx, map, value);
		else if (merge.isMergeKey(ctx, key)) merge.addMergeToJSMap(ctx, map, value);
		else {
			const jsKey = toJS.toJS(key, "", ctx);
			if (map instanceof Map) map.set(jsKey, toJS.toJS(value, jsKey, ctx));
			else if (map instanceof Set) map.add(jsKey);
			else {
				const stringKey = stringifyKey(key, jsKey, ctx);
				const jsValue = toJS.toJS(value, stringKey, ctx);
				if (stringKey in map) Object.defineProperty(map, stringKey, {
					value: jsValue,
					writable: true,
					enumerable: true,
					configurable: true
				});
				else map[stringKey] = jsValue;
			}
		}
		return map;
	}
	function stringifyKey(key, jsKey, ctx) {
		if (jsKey === null) return "";
		if (typeof jsKey !== "object") return String(jsKey);
		if (identity.isNode(key) && ctx?.doc) {
			const strCtx = stringify.createStringifyContext(ctx.doc, {});
			strCtx.anchors = /* @__PURE__ */ new Set();
			for (const node of ctx.anchors.keys()) strCtx.anchors.add(node.anchor);
			strCtx.inFlow = true;
			strCtx.inStringifyKey = true;
			const strKey = key.toString(strCtx);
			if (!ctx.mapKeyWarned) {
				let jsonStr = JSON.stringify(strKey);
				if (jsonStr.length > 40) jsonStr = jsonStr.substring(0, 36) + "...\"";
				log.warn(ctx.doc.options.logLevel, `Keys with collection values will be stringified due to JS Object restrictions: ${jsonStr}. Set mapAsMap: true to use object keys.`);
				ctx.mapKeyWarned = true;
			}
			return strKey;
		}
		return JSON.stringify(jsKey);
	}
	exports.addPairToJSMap = addPairToJSMap;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/nodes/Pair.js
var require_Pair = /* @__PURE__ */ __commonJSMin(((exports) => {
	var createNode = require_createNode();
	var stringifyPair = require_stringifyPair();
	var addPairToJSMap = require_addPairToJSMap();
	var identity = require_identity();
	function createPair(key, value, ctx) {
		return new Pair(createNode.createNode(key, void 0, ctx), createNode.createNode(value, void 0, ctx));
	}
	var Pair = class Pair {
		constructor(key, value = null) {
			Object.defineProperty(this, identity.NODE_TYPE, { value: identity.PAIR });
			this.key = key;
			this.value = value;
		}
		clone(schema) {
			let { key, value } = this;
			if (identity.isNode(key)) key = key.clone(schema);
			if (identity.isNode(value)) value = value.clone(schema);
			return new Pair(key, value);
		}
		toJSON(_, ctx) {
			const pair = ctx?.mapAsMap ? /* @__PURE__ */ new Map() : {};
			return addPairToJSMap.addPairToJSMap(ctx, pair, this);
		}
		toString(ctx, onComment, onChompKeep) {
			return ctx?.doc ? stringifyPair.stringifyPair(this, ctx, onComment, onChompKeep) : JSON.stringify(this);
		}
	};
	exports.Pair = Pair;
	exports.createPair = createPair;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/stringify/stringifyCollection.js
var require_stringifyCollection = /* @__PURE__ */ __commonJSMin(((exports) => {
	var identity = require_identity();
	var stringify = require_stringify();
	var stringifyComment = require_stringifyComment();
	function stringifyCollection(collection, ctx, options) {
		return (ctx.inFlow ?? collection.flow ? stringifyFlowCollection : stringifyBlockCollection)(collection, ctx, options);
	}
	function stringifyBlockCollection({ comment, items }, ctx, { blockItemPrefix, flowChars, itemIndent, onChompKeep, onComment }) {
		const { indent, options: { commentString } } = ctx;
		const itemCtx = Object.assign({}, ctx, {
			indent: itemIndent,
			type: null
		});
		let chompKeep = false;
		const lines = [];
		for (let i = 0; i < items.length; ++i) {
			const item = items[i];
			let comment = null;
			if (identity.isNode(item)) {
				if (!chompKeep && item.spaceBefore) lines.push("");
				addCommentBefore(ctx, lines, item.commentBefore, chompKeep);
				if (item.comment) comment = item.comment;
			} else if (identity.isPair(item)) {
				const ik = identity.isNode(item.key) ? item.key : null;
				if (ik) {
					if (!chompKeep && ik.spaceBefore) lines.push("");
					addCommentBefore(ctx, lines, ik.commentBefore, chompKeep);
				}
			}
			chompKeep = false;
			let str = stringify.stringify(item, itemCtx, () => comment = null, () => chompKeep = true);
			if (comment) str += stringifyComment.lineComment(str, itemIndent, commentString(comment));
			if (chompKeep && comment) chompKeep = false;
			lines.push(blockItemPrefix + str);
		}
		let str;
		if (lines.length === 0) str = flowChars.start + flowChars.end;
		else {
			str = lines[0];
			for (let i = 1; i < lines.length; ++i) {
				const line = lines[i];
				str += line ? `\n${indent}${line}` : "\n";
			}
		}
		if (comment) {
			str += "\n" + stringifyComment.indentComment(commentString(comment), indent);
			if (onComment) onComment();
		} else if (chompKeep && onChompKeep) onChompKeep();
		return str;
	}
	function stringifyFlowCollection({ items }, ctx, { flowChars, itemIndent }) {
		const { indent, indentStep, flowCollectionPadding: fcPadding, options: { commentString } } = ctx;
		itemIndent += indentStep;
		const itemCtx = Object.assign({}, ctx, {
			indent: itemIndent,
			inFlow: true,
			type: null
		});
		let reqNewline = false;
		let linesAtValue = 0;
		const lines = [];
		for (let i = 0; i < items.length; ++i) {
			const item = items[i];
			let comment = null;
			if (identity.isNode(item)) {
				if (item.spaceBefore) lines.push("");
				addCommentBefore(ctx, lines, item.commentBefore, false);
				if (item.comment) comment = item.comment;
			} else if (identity.isPair(item)) {
				const ik = identity.isNode(item.key) ? item.key : null;
				if (ik) {
					if (ik.spaceBefore) lines.push("");
					addCommentBefore(ctx, lines, ik.commentBefore, false);
					if (ik.comment) reqNewline = true;
				}
				const iv = identity.isNode(item.value) ? item.value : null;
				if (iv) {
					if (iv.comment) comment = iv.comment;
					if (iv.commentBefore) reqNewline = true;
				} else if (item.value == null && ik?.comment) comment = ik.comment;
			}
			if (comment) reqNewline = true;
			let str = stringify.stringify(item, itemCtx, () => comment = null);
			reqNewline || (reqNewline = lines.length > linesAtValue || str.includes("\n"));
			if (i < items.length - 1) str += ",";
			else if (ctx.options.trailingComma) {
				if (ctx.options.lineWidth > 0) reqNewline || (reqNewline = lines.reduce((sum, line) => sum + line.length + 2, 2) + (str.length + 2) > ctx.options.lineWidth);
				if (reqNewline) str += ",";
			}
			if (comment) str += stringifyComment.lineComment(str, itemIndent, commentString(comment));
			lines.push(str);
			linesAtValue = lines.length;
		}
		const { start, end } = flowChars;
		if (lines.length === 0) return start + end;
		else {
			if (!reqNewline) {
				const len = lines.reduce((sum, line) => sum + line.length + 2, 2);
				reqNewline = ctx.options.lineWidth > 0 && len > ctx.options.lineWidth;
			}
			if (reqNewline) {
				let str = start;
				for (const line of lines) str += line ? `\n${indentStep}${indent}${line}` : "\n";
				return `${str}\n${indent}${end}`;
			} else return `${start}${fcPadding}${lines.join(" ")}${fcPadding}${end}`;
		}
	}
	function addCommentBefore({ indent, options: { commentString } }, lines, comment, chompKeep) {
		if (comment && chompKeep) comment = comment.replace(/^\n+/, "");
		if (comment) {
			const ic = stringifyComment.indentComment(commentString(comment), indent);
			lines.push(ic.trimStart());
		}
	}
	exports.stringifyCollection = stringifyCollection;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/nodes/YAMLMap.js
var require_YAMLMap = /* @__PURE__ */ __commonJSMin(((exports) => {
	var stringifyCollection = require_stringifyCollection();
	var addPairToJSMap = require_addPairToJSMap();
	var Collection = require_Collection();
	var identity = require_identity();
	var Pair = require_Pair();
	var Scalar = require_Scalar();
	function findPair(items, key) {
		const k = identity.isScalar(key) ? key.value : key;
		for (const it of items) if (identity.isPair(it)) {
			if (it.key === key || it.key === k) return it;
			if (identity.isScalar(it.key) && it.key.value === k) return it;
		}
	}
	var YAMLMap = class extends Collection.Collection {
		static get tagName() {
			return "tag:yaml.org,2002:map";
		}
		constructor(schema) {
			super(identity.MAP, schema);
			this.items = [];
		}
		/**
		* A generic collection parsing method that can be extended
		* to other node classes that inherit from YAMLMap
		*/
		static from(schema, obj, ctx) {
			const { keepUndefined, replacer } = ctx;
			const map = new this(schema);
			const add = (key, value) => {
				if (typeof replacer === "function") value = replacer.call(obj, key, value);
				else if (Array.isArray(replacer) && !replacer.includes(key)) return;
				if (value !== void 0 || keepUndefined) map.items.push(Pair.createPair(key, value, ctx));
			};
			if (obj instanceof Map) for (const [key, value] of obj) add(key, value);
			else if (obj && typeof obj === "object") for (const key of Object.keys(obj)) add(key, obj[key]);
			if (typeof schema.sortMapEntries === "function") map.items.sort(schema.sortMapEntries);
			return map;
		}
		/**
		* Adds a value to the collection.
		*
		* @param overwrite - If not set `true`, using a key that is already in the
		*   collection will throw. Otherwise, overwrites the previous value.
		*/
		add(pair, overwrite) {
			let _pair;
			if (identity.isPair(pair)) _pair = pair;
			else if (!pair || typeof pair !== "object" || !("key" in pair)) _pair = new Pair.Pair(pair, pair?.value);
			else _pair = new Pair.Pair(pair.key, pair.value);
			const prev = findPair(this.items, _pair.key);
			const sortEntries = this.schema?.sortMapEntries;
			if (prev) {
				if (!overwrite) throw new Error(`Key ${_pair.key} already set`);
				if (identity.isScalar(prev.value) && Scalar.isScalarValue(_pair.value)) prev.value.value = _pair.value;
				else prev.value = _pair.value;
			} else if (sortEntries) {
				const i = this.items.findIndex((item) => sortEntries(_pair, item) < 0);
				if (i === -1) this.items.push(_pair);
				else this.items.splice(i, 0, _pair);
			} else this.items.push(_pair);
		}
		delete(key) {
			const it = findPair(this.items, key);
			if (!it) return false;
			return this.items.splice(this.items.indexOf(it), 1).length > 0;
		}
		get(key, keepScalar) {
			const node = findPair(this.items, key)?.value;
			return (!keepScalar && identity.isScalar(node) ? node.value : node) ?? void 0;
		}
		has(key) {
			return !!findPair(this.items, key);
		}
		set(key, value) {
			this.add(new Pair.Pair(key, value), true);
		}
		/**
		* @param ctx - Conversion context, originally set in Document#toJS()
		* @param {Class} Type - If set, forces the returned collection type
		* @returns Instance of Type, Map, or Object
		*/
		toJSON(_, ctx, Type) {
			const map = Type ? new Type() : ctx?.mapAsMap ? /* @__PURE__ */ new Map() : {};
			if (ctx?.onCreate) ctx.onCreate(map);
			for (const item of this.items) addPairToJSMap.addPairToJSMap(ctx, map, item);
			return map;
		}
		toString(ctx, onComment, onChompKeep) {
			if (!ctx) return JSON.stringify(this);
			for (const item of this.items) if (!identity.isPair(item)) throw new Error(`Map items must all be pairs; found ${JSON.stringify(item)} instead`);
			if (!ctx.allNullValues && this.hasAllNullValues(false)) ctx = Object.assign({}, ctx, { allNullValues: true });
			return stringifyCollection.stringifyCollection(this, ctx, {
				blockItemPrefix: "",
				flowChars: {
					start: "{",
					end: "}"
				},
				itemIndent: ctx.indent || "",
				onChompKeep,
				onComment
			});
		}
	};
	exports.YAMLMap = YAMLMap;
	exports.findPair = findPair;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/schema/common/map.js
var require_map = /* @__PURE__ */ __commonJSMin(((exports) => {
	var identity = require_identity();
	var YAMLMap = require_YAMLMap();
	exports.map = {
		collection: "map",
		default: true,
		nodeClass: YAMLMap.YAMLMap,
		tag: "tag:yaml.org,2002:map",
		resolve(map, onError) {
			if (!identity.isMap(map)) onError("Expected a mapping for this tag");
			return map;
		},
		createNode: (schema, obj, ctx) => YAMLMap.YAMLMap.from(schema, obj, ctx)
	};
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/nodes/YAMLSeq.js
var require_YAMLSeq = /* @__PURE__ */ __commonJSMin(((exports) => {
	var createNode = require_createNode();
	var stringifyCollection = require_stringifyCollection();
	var Collection = require_Collection();
	var identity = require_identity();
	var Scalar = require_Scalar();
	var toJS = require_toJS();
	var YAMLSeq = class extends Collection.Collection {
		static get tagName() {
			return "tag:yaml.org,2002:seq";
		}
		constructor(schema) {
			super(identity.SEQ, schema);
			this.items = [];
		}
		add(value) {
			this.items.push(value);
		}
		/**
		* Removes a value from the collection.
		*
		* `key` must contain a representation of an integer for this to succeed.
		* It may be wrapped in a `Scalar`.
		*
		* @returns `true` if the item was found and removed.
		*/
		delete(key) {
			const idx = asItemIndex(key);
			if (typeof idx !== "number") return false;
			return this.items.splice(idx, 1).length > 0;
		}
		get(key, keepScalar) {
			const idx = asItemIndex(key);
			if (typeof idx !== "number") return void 0;
			const it = this.items[idx];
			return !keepScalar && identity.isScalar(it) ? it.value : it;
		}
		/**
		* Checks if the collection includes a value with the key `key`.
		*
		* `key` must contain a representation of an integer for this to succeed.
		* It may be wrapped in a `Scalar`.
		*/
		has(key) {
			const idx = asItemIndex(key);
			return typeof idx === "number" && idx < this.items.length;
		}
		/**
		* Sets a value in this collection. For `!!set`, `value` needs to be a
		* boolean to add/remove the item from the set.
		*
		* If `key` does not contain a representation of an integer, this will throw.
		* It may be wrapped in a `Scalar`.
		*/
		set(key, value) {
			const idx = asItemIndex(key);
			if (typeof idx !== "number") throw new Error(`Expected a valid index, not ${key}.`);
			const prev = this.items[idx];
			if (identity.isScalar(prev) && Scalar.isScalarValue(value)) prev.value = value;
			else this.items[idx] = value;
		}
		toJSON(_, ctx) {
			const seq = [];
			if (ctx?.onCreate) ctx.onCreate(seq);
			let i = 0;
			for (const item of this.items) seq.push(toJS.toJS(item, String(i++), ctx));
			return seq;
		}
		toString(ctx, onComment, onChompKeep) {
			if (!ctx) return JSON.stringify(this);
			return stringifyCollection.stringifyCollection(this, ctx, {
				blockItemPrefix: "- ",
				flowChars: {
					start: "[",
					end: "]"
				},
				itemIndent: (ctx.indent || "") + "  ",
				onChompKeep,
				onComment
			});
		}
		static from(schema, obj, ctx) {
			const { replacer } = ctx;
			const seq = new this(schema);
			if (obj && Symbol.iterator in Object(obj)) {
				let i = 0;
				for (let it of obj) {
					if (typeof replacer === "function") {
						const key = obj instanceof Set ? it : String(i++);
						it = replacer.call(obj, key, it);
					}
					seq.items.push(createNode.createNode(it, void 0, ctx));
				}
			}
			return seq;
		}
	};
	function asItemIndex(key) {
		let idx = identity.isScalar(key) ? key.value : key;
		if (idx && typeof idx === "string") idx = Number(idx);
		return typeof idx === "number" && Number.isInteger(idx) && idx >= 0 ? idx : null;
	}
	exports.YAMLSeq = YAMLSeq;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/schema/common/seq.js
var require_seq = /* @__PURE__ */ __commonJSMin(((exports) => {
	var identity = require_identity();
	var YAMLSeq = require_YAMLSeq();
	exports.seq = {
		collection: "seq",
		default: true,
		nodeClass: YAMLSeq.YAMLSeq,
		tag: "tag:yaml.org,2002:seq",
		resolve(seq, onError) {
			if (!identity.isSeq(seq)) onError("Expected a sequence for this tag");
			return seq;
		},
		createNode: (schema, obj, ctx) => YAMLSeq.YAMLSeq.from(schema, obj, ctx)
	};
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/schema/common/string.js
var require_string = /* @__PURE__ */ __commonJSMin(((exports) => {
	var stringifyString = require_stringifyString();
	exports.string = {
		identify: (value) => typeof value === "string",
		default: true,
		tag: "tag:yaml.org,2002:str",
		resolve: (str) => str,
		stringify(item, ctx, onComment, onChompKeep) {
			ctx = Object.assign({ actualString: true }, ctx);
			return stringifyString.stringifyString(item, ctx, onComment, onChompKeep);
		}
	};
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/schema/common/null.js
var require_null = /* @__PURE__ */ __commonJSMin(((exports) => {
	var Scalar = require_Scalar();
	const nullTag = {
		identify: (value) => value == null,
		createNode: () => new Scalar.Scalar(null),
		default: true,
		tag: "tag:yaml.org,2002:null",
		test: /^(?:~|[Nn]ull|NULL)?$/,
		resolve: () => new Scalar.Scalar(null),
		stringify: ({ source }, ctx) => typeof source === "string" && nullTag.test.test(source) ? source : ctx.options.nullStr
	};
	exports.nullTag = nullTag;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/schema/core/bool.js
var require_bool$1 = /* @__PURE__ */ __commonJSMin(((exports) => {
	var Scalar = require_Scalar();
	const boolTag = {
		identify: (value) => typeof value === "boolean",
		default: true,
		tag: "tag:yaml.org,2002:bool",
		test: /^(?:[Tt]rue|TRUE|[Ff]alse|FALSE)$/,
		resolve: (str) => new Scalar.Scalar(str[0] === "t" || str[0] === "T"),
		stringify({ source, value }, ctx) {
			if (source && boolTag.test.test(source)) {
				if (value === (source[0] === "t" || source[0] === "T")) return source;
			}
			return value ? ctx.options.trueStr : ctx.options.falseStr;
		}
	};
	exports.boolTag = boolTag;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/stringify/stringifyNumber.js
var require_stringifyNumber = /* @__PURE__ */ __commonJSMin(((exports) => {
	function stringifyNumber({ format, minFractionDigits, tag, value }) {
		if (typeof value === "bigint") return String(value);
		const num = typeof value === "number" ? value : Number(value);
		if (!isFinite(num)) return isNaN(num) ? ".nan" : num < 0 ? "-.inf" : ".inf";
		let n = Object.is(value, -0) ? "-0" : JSON.stringify(value);
		if (!format && minFractionDigits && (!tag || tag === "tag:yaml.org,2002:float") && /^-?\d/.test(n) && !n.includes("e")) {
			let i = n.indexOf(".");
			if (i < 0) {
				i = n.length;
				n += ".";
			}
			let d = minFractionDigits - (n.length - i - 1);
			while (d-- > 0) n += "0";
		}
		return n;
	}
	exports.stringifyNumber = stringifyNumber;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/schema/core/float.js
var require_float$1 = /* @__PURE__ */ __commonJSMin(((exports) => {
	var Scalar = require_Scalar();
	var stringifyNumber = require_stringifyNumber();
	const floatNaN = {
		identify: (value) => typeof value === "number",
		default: true,
		tag: "tag:yaml.org,2002:float",
		test: /^(?:[-+]?\.(?:inf|Inf|INF)|\.nan|\.NaN|\.NAN)$/,
		resolve: (str) => str.slice(-3).toLowerCase() === "nan" ? NaN : str[0] === "-" ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY,
		stringify: stringifyNumber.stringifyNumber
	};
	const floatExp = {
		identify: (value) => typeof value === "number",
		default: true,
		tag: "tag:yaml.org,2002:float",
		format: "EXP",
		test: /^[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)[eE][-+]?[0-9]+$/,
		resolve: (str) => parseFloat(str),
		stringify(node) {
			const num = Number(node.value);
			return isFinite(num) ? num.toExponential() : stringifyNumber.stringifyNumber(node);
		}
	};
	exports.float = {
		identify: (value) => typeof value === "number",
		default: true,
		tag: "tag:yaml.org,2002:float",
		test: /^[-+]?(?:\.[0-9]+|[0-9]+\.[0-9]*)$/,
		resolve(str) {
			const node = new Scalar.Scalar(parseFloat(str));
			const dot = str.indexOf(".");
			if (dot !== -1 && str[str.length - 1] === "0") node.minFractionDigits = str.length - dot - 1;
			return node;
		},
		stringify: stringifyNumber.stringifyNumber
	};
	exports.floatExp = floatExp;
	exports.floatNaN = floatNaN;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/schema/core/int.js
var require_int$1 = /* @__PURE__ */ __commonJSMin(((exports) => {
	var stringifyNumber = require_stringifyNumber();
	const intIdentify = (value) => typeof value === "bigint" || Number.isInteger(value);
	const intResolve = (str, offset, radix, { intAsBigInt }) => intAsBigInt ? BigInt(str) : parseInt(str.substring(offset), radix);
	function intStringify(node, radix, prefix) {
		const { value } = node;
		if (intIdentify(value) && value >= 0) return prefix + value.toString(radix);
		return stringifyNumber.stringifyNumber(node);
	}
	const intOct = {
		identify: (value) => intIdentify(value) && value >= 0,
		default: true,
		tag: "tag:yaml.org,2002:int",
		format: "OCT",
		test: /^0o[0-7]+$/,
		resolve: (str, _onError, opt) => intResolve(str, 2, 8, opt),
		stringify: (node) => intStringify(node, 8, "0o")
	};
	const int = {
		identify: intIdentify,
		default: true,
		tag: "tag:yaml.org,2002:int",
		test: /^[-+]?[0-9]+$/,
		resolve: (str, _onError, opt) => intResolve(str, 0, 10, opt),
		stringify: stringifyNumber.stringifyNumber
	};
	const intHex = {
		identify: (value) => intIdentify(value) && value >= 0,
		default: true,
		tag: "tag:yaml.org,2002:int",
		format: "HEX",
		test: /^0x[0-9a-fA-F]+$/,
		resolve: (str, _onError, opt) => intResolve(str, 2, 16, opt),
		stringify: (node) => intStringify(node, 16, "0x")
	};
	exports.int = int;
	exports.intHex = intHex;
	exports.intOct = intOct;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/schema/core/schema.js
var require_schema$2 = /* @__PURE__ */ __commonJSMin(((exports) => {
	var map = require_map();
	var _null = require_null();
	var seq = require_seq();
	var string = require_string();
	var bool = require_bool$1();
	var float = require_float$1();
	var int = require_int$1();
	exports.schema = [
		map.map,
		seq.seq,
		string.string,
		_null.nullTag,
		bool.boolTag,
		int.intOct,
		int.int,
		int.intHex,
		float.floatNaN,
		float.floatExp,
		float.float
	];
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/schema/json/schema.js
var require_schema$1 = /* @__PURE__ */ __commonJSMin(((exports) => {
	var Scalar = require_Scalar();
	var map = require_map();
	var seq = require_seq();
	function intIdentify(value) {
		return typeof value === "bigint" || Number.isInteger(value);
	}
	const stringifyJSON = ({ value }) => JSON.stringify(value);
	const jsonScalars = [
		{
			identify: (value) => typeof value === "string",
			default: true,
			tag: "tag:yaml.org,2002:str",
			resolve: (str) => str,
			stringify: stringifyJSON
		},
		{
			identify: (value) => value == null,
			createNode: () => new Scalar.Scalar(null),
			default: true,
			tag: "tag:yaml.org,2002:null",
			test: /^null$/,
			resolve: () => null,
			stringify: stringifyJSON
		},
		{
			identify: (value) => typeof value === "boolean",
			default: true,
			tag: "tag:yaml.org,2002:bool",
			test: /^true$|^false$/,
			resolve: (str) => str === "true",
			stringify: stringifyJSON
		},
		{
			identify: intIdentify,
			default: true,
			tag: "tag:yaml.org,2002:int",
			test: /^-?(?:0|[1-9][0-9]*)$/,
			resolve: (str, _onError, { intAsBigInt }) => intAsBigInt ? BigInt(str) : parseInt(str, 10),
			stringify: ({ value }) => intIdentify(value) ? value.toString() : JSON.stringify(value)
		},
		{
			identify: (value) => typeof value === "number",
			default: true,
			tag: "tag:yaml.org,2002:float",
			test: /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]*)?(?:[eE][-+]?[0-9]+)?$/,
			resolve: (str) => parseFloat(str),
			stringify: stringifyJSON
		}
	];
	exports.schema = [map.map, seq.seq].concat(jsonScalars, {
		default: true,
		tag: "",
		test: /^/,
		resolve(str, onError) {
			onError(`Unresolved plain scalar ${JSON.stringify(str)}`);
			return str;
		}
	});
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/schema/yaml-1.1/binary.js
var require_binary = /* @__PURE__ */ __commonJSMin(((exports) => {
	var node_buffer = __require("buffer");
	var Scalar = require_Scalar();
	var stringifyString = require_stringifyString();
	exports.binary = {
		identify: (value) => value instanceof Uint8Array,
		default: false,
		tag: "tag:yaml.org,2002:binary",
		/**
		* Returns a Buffer in node and an Uint8Array in browsers
		*
		* To use the resulting buffer as an image, you'll want to do something like:
		*
		*   const blob = new Blob([buffer], { type: 'image/jpeg' })
		*   document.querySelector('#photo').src = URL.createObjectURL(blob)
		*/
		resolve(src, onError) {
			if (typeof node_buffer.Buffer === "function") return node_buffer.Buffer.from(src, "base64");
			else if (typeof atob === "function") {
				const str = atob(src.replace(/[\n\r]/g, ""));
				const buffer = new Uint8Array(str.length);
				for (let i = 0; i < str.length; ++i) buffer[i] = str.charCodeAt(i);
				return buffer;
			} else {
				onError("This environment does not support reading binary tags; either Buffer or atob is required");
				return src;
			}
		},
		stringify({ comment, type, value }, ctx, onComment, onChompKeep) {
			if (!value) return "";
			const buf = value;
			let str;
			if (typeof node_buffer.Buffer === "function") str = buf instanceof node_buffer.Buffer ? buf.toString("base64") : node_buffer.Buffer.from(buf.buffer).toString("base64");
			else if (typeof btoa === "function") {
				let s = "";
				for (let i = 0; i < buf.length; ++i) s += String.fromCharCode(buf[i]);
				str = btoa(s);
			} else throw new Error("This environment does not support writing binary tags; either Buffer or btoa is required");
			type ?? (type = Scalar.Scalar.BLOCK_LITERAL);
			if (type !== Scalar.Scalar.QUOTE_DOUBLE) {
				const lineWidth = Math.max(ctx.options.lineWidth - ctx.indent.length, ctx.options.minContentWidth);
				const n = Math.ceil(str.length / lineWidth);
				const lines = new Array(n);
				for (let i = 0, o = 0; i < n; ++i, o += lineWidth) lines[i] = str.substr(o, lineWidth);
				str = lines.join(type === Scalar.Scalar.BLOCK_LITERAL ? "\n" : " ");
			}
			return stringifyString.stringifyString({
				comment,
				type,
				value: str
			}, ctx, onComment, onChompKeep);
		}
	};
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/schema/yaml-1.1/pairs.js
var require_pairs = /* @__PURE__ */ __commonJSMin(((exports) => {
	var identity = require_identity();
	var Pair = require_Pair();
	var Scalar = require_Scalar();
	var YAMLSeq = require_YAMLSeq();
	function resolvePairs(seq, onError) {
		if (identity.isSeq(seq)) for (let i = 0; i < seq.items.length; ++i) {
			let item = seq.items[i];
			if (identity.isPair(item)) continue;
			else if (identity.isMap(item)) {
				if (item.items.length > 1) onError("Each pair must have its own sequence indicator");
				const pair = item.items[0] || new Pair.Pair(new Scalar.Scalar(null));
				if (item.commentBefore) pair.key.commentBefore = pair.key.commentBefore ? `${item.commentBefore}\n${pair.key.commentBefore}` : item.commentBefore;
				if (item.comment) {
					const cn = pair.value ?? pair.key;
					cn.comment = cn.comment ? `${item.comment}\n${cn.comment}` : item.comment;
				}
				item = pair;
			}
			seq.items[i] = identity.isPair(item) ? item : new Pair.Pair(item);
		}
		else onError("Expected a sequence for this tag");
		return seq;
	}
	function createPairs(schema, iterable, ctx) {
		const { replacer } = ctx;
		const pairs = new YAMLSeq.YAMLSeq(schema);
		pairs.tag = "tag:yaml.org,2002:pairs";
		let i = 0;
		if (iterable && Symbol.iterator in Object(iterable)) for (let it of iterable) {
			if (typeof replacer === "function") it = replacer.call(iterable, String(i++), it);
			let key, value;
			if (Array.isArray(it)) if (it.length === 2) {
				key = it[0];
				value = it[1];
			} else throw new TypeError(`Expected [key, value] tuple: ${it}`);
			else if (it && it instanceof Object) {
				const keys = Object.keys(it);
				if (keys.length === 1) {
					key = keys[0];
					value = it[key];
				} else throw new TypeError(`Expected tuple with one key, not ${keys.length} keys`);
			} else key = it;
			pairs.items.push(Pair.createPair(key, value, ctx));
		}
		return pairs;
	}
	const pairs = {
		collection: "seq",
		default: false,
		tag: "tag:yaml.org,2002:pairs",
		resolve: resolvePairs,
		createNode: createPairs
	};
	exports.createPairs = createPairs;
	exports.pairs = pairs;
	exports.resolvePairs = resolvePairs;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/schema/yaml-1.1/omap.js
var require_omap = /* @__PURE__ */ __commonJSMin(((exports) => {
	var identity = require_identity();
	var toJS = require_toJS();
	var YAMLMap = require_YAMLMap();
	var YAMLSeq = require_YAMLSeq();
	var pairs = require_pairs();
	var YAMLOMap = class YAMLOMap extends YAMLSeq.YAMLSeq {
		constructor() {
			super();
			this.add = YAMLMap.YAMLMap.prototype.add.bind(this);
			this.delete = YAMLMap.YAMLMap.prototype.delete.bind(this);
			this.get = YAMLMap.YAMLMap.prototype.get.bind(this);
			this.has = YAMLMap.YAMLMap.prototype.has.bind(this);
			this.set = YAMLMap.YAMLMap.prototype.set.bind(this);
			this.tag = YAMLOMap.tag;
		}
		/**
		* If `ctx` is given, the return type is actually `Map<unknown, unknown>`,
		* but TypeScript won't allow widening the signature of a child method.
		*/
		toJSON(_, ctx) {
			if (!ctx) return super.toJSON(_);
			const map = /* @__PURE__ */ new Map();
			if (ctx?.onCreate) ctx.onCreate(map);
			for (const pair of this.items) {
				let key, value;
				if (identity.isPair(pair)) {
					key = toJS.toJS(pair.key, "", ctx);
					value = toJS.toJS(pair.value, key, ctx);
				} else key = toJS.toJS(pair, "", ctx);
				if (map.has(key)) throw new Error("Ordered maps must not include duplicate keys");
				map.set(key, value);
			}
			return map;
		}
		static from(schema, iterable, ctx) {
			const pairs$1 = pairs.createPairs(schema, iterable, ctx);
			const omap = new this();
			omap.items = pairs$1.items;
			return omap;
		}
	};
	YAMLOMap.tag = "tag:yaml.org,2002:omap";
	const omap = {
		collection: "seq",
		identify: (value) => value instanceof Map,
		nodeClass: YAMLOMap,
		default: false,
		tag: "tag:yaml.org,2002:omap",
		resolve(seq, onError) {
			const pairs$1 = pairs.resolvePairs(seq, onError);
			const seenKeys = [];
			for (const { key } of pairs$1.items) if (identity.isScalar(key)) if (seenKeys.includes(key.value)) onError(`Ordered maps must not include duplicate keys: ${key.value}`);
			else seenKeys.push(key.value);
			return Object.assign(new YAMLOMap(), pairs$1);
		},
		createNode: (schema, iterable, ctx) => YAMLOMap.from(schema, iterable, ctx)
	};
	exports.YAMLOMap = YAMLOMap;
	exports.omap = omap;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/schema/yaml-1.1/bool.js
var require_bool = /* @__PURE__ */ __commonJSMin(((exports) => {
	var Scalar = require_Scalar();
	function boolStringify({ value, source }, ctx) {
		if (source && (value ? trueTag : falseTag).test.test(source)) return source;
		return value ? ctx.options.trueStr : ctx.options.falseStr;
	}
	const trueTag = {
		identify: (value) => value === true,
		default: true,
		tag: "tag:yaml.org,2002:bool",
		test: /^(?:Y|y|[Yy]es|YES|[Tt]rue|TRUE|[Oo]n|ON)$/,
		resolve: () => new Scalar.Scalar(true),
		stringify: boolStringify
	};
	const falseTag = {
		identify: (value) => value === false,
		default: true,
		tag: "tag:yaml.org,2002:bool",
		test: /^(?:N|n|[Nn]o|NO|[Ff]alse|FALSE|[Oo]ff|OFF)$/,
		resolve: () => new Scalar.Scalar(false),
		stringify: boolStringify
	};
	exports.falseTag = falseTag;
	exports.trueTag = trueTag;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/schema/yaml-1.1/float.js
var require_float = /* @__PURE__ */ __commonJSMin(((exports) => {
	var Scalar = require_Scalar();
	var stringifyNumber = require_stringifyNumber();
	const floatNaN = {
		identify: (value) => typeof value === "number",
		default: true,
		tag: "tag:yaml.org,2002:float",
		test: /^(?:[-+]?\.(?:inf|Inf|INF)|\.nan|\.NaN|\.NAN)$/,
		resolve: (str) => str.slice(-3).toLowerCase() === "nan" ? NaN : str[0] === "-" ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY,
		stringify: stringifyNumber.stringifyNumber
	};
	const floatExp = {
		identify: (value) => typeof value === "number",
		default: true,
		tag: "tag:yaml.org,2002:float",
		format: "EXP",
		test: /^[-+]?(?:[0-9][0-9_]*)?(?:\.[0-9_]*)?[eE][-+]?[0-9]+$/,
		resolve: (str) => parseFloat(str.replace(/_/g, "")),
		stringify(node) {
			const num = Number(node.value);
			return isFinite(num) ? num.toExponential() : stringifyNumber.stringifyNumber(node);
		}
	};
	exports.float = {
		identify: (value) => typeof value === "number",
		default: true,
		tag: "tag:yaml.org,2002:float",
		test: /^[-+]?(?:[0-9][0-9_]*)?\.[0-9_]*$/,
		resolve(str) {
			const node = new Scalar.Scalar(parseFloat(str.replace(/_/g, "")));
			const dot = str.indexOf(".");
			if (dot !== -1) {
				const f = str.substring(dot + 1).replace(/_/g, "");
				if (f[f.length - 1] === "0") node.minFractionDigits = f.length;
			}
			return node;
		},
		stringify: stringifyNumber.stringifyNumber
	};
	exports.floatExp = floatExp;
	exports.floatNaN = floatNaN;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/schema/yaml-1.1/int.js
var require_int = /* @__PURE__ */ __commonJSMin(((exports) => {
	var stringifyNumber = require_stringifyNumber();
	const intIdentify = (value) => typeof value === "bigint" || Number.isInteger(value);
	function intResolve(str, offset, radix, { intAsBigInt }) {
		const sign = str[0];
		if (sign === "-" || sign === "+") offset += 1;
		str = str.substring(offset).replace(/_/g, "");
		if (intAsBigInt) {
			switch (radix) {
				case 2:
					str = `0b${str}`;
					break;
				case 8:
					str = `0o${str}`;
					break;
				case 16:
					str = `0x${str}`;
					break;
			}
			const n = BigInt(str);
			return sign === "-" ? BigInt(-1) * n : n;
		}
		const n = parseInt(str, radix);
		return sign === "-" ? -1 * n : n;
	}
	function intStringify(node, radix, prefix) {
		const { value } = node;
		if (intIdentify(value)) {
			const str = value.toString(radix);
			return value < 0 ? "-" + prefix + str.substr(1) : prefix + str;
		}
		return stringifyNumber.stringifyNumber(node);
	}
	const intBin = {
		identify: intIdentify,
		default: true,
		tag: "tag:yaml.org,2002:int",
		format: "BIN",
		test: /^[-+]?0b[0-1_]+$/,
		resolve: (str, _onError, opt) => intResolve(str, 2, 2, opt),
		stringify: (node) => intStringify(node, 2, "0b")
	};
	const intOct = {
		identify: intIdentify,
		default: true,
		tag: "tag:yaml.org,2002:int",
		format: "OCT",
		test: /^[-+]?0[0-7_]+$/,
		resolve: (str, _onError, opt) => intResolve(str, 1, 8, opt),
		stringify: (node) => intStringify(node, 8, "0")
	};
	const int = {
		identify: intIdentify,
		default: true,
		tag: "tag:yaml.org,2002:int",
		test: /^[-+]?[0-9][0-9_]*$/,
		resolve: (str, _onError, opt) => intResolve(str, 0, 10, opt),
		stringify: stringifyNumber.stringifyNumber
	};
	const intHex = {
		identify: intIdentify,
		default: true,
		tag: "tag:yaml.org,2002:int",
		format: "HEX",
		test: /^[-+]?0x[0-9a-fA-F_]+$/,
		resolve: (str, _onError, opt) => intResolve(str, 2, 16, opt),
		stringify: (node) => intStringify(node, 16, "0x")
	};
	exports.int = int;
	exports.intBin = intBin;
	exports.intHex = intHex;
	exports.intOct = intOct;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/schema/yaml-1.1/set.js
var require_set = /* @__PURE__ */ __commonJSMin(((exports) => {
	var identity = require_identity();
	var Pair = require_Pair();
	var YAMLMap = require_YAMLMap();
	var YAMLSet = class YAMLSet extends YAMLMap.YAMLMap {
		constructor(schema) {
			super(schema);
			this.tag = YAMLSet.tag;
		}
		add(key) {
			let pair;
			if (identity.isPair(key)) pair = key;
			else if (key && typeof key === "object" && "key" in key && "value" in key && key.value === null) pair = new Pair.Pair(key.key, null);
			else pair = new Pair.Pair(key, null);
			if (!YAMLMap.findPair(this.items, pair.key)) this.items.push(pair);
		}
		/**
		* If `keepPair` is `true`, returns the Pair matching `key`.
		* Otherwise, returns the value of that Pair's key.
		*/
		get(key, keepPair) {
			const pair = YAMLMap.findPair(this.items, key);
			return !keepPair && identity.isPair(pair) ? identity.isScalar(pair.key) ? pair.key.value : pair.key : pair;
		}
		set(key, value) {
			if (typeof value !== "boolean") throw new Error(`Expected boolean value for set(key, value) in a YAML set, not ${typeof value}`);
			const prev = YAMLMap.findPair(this.items, key);
			if (prev && !value) this.items.splice(this.items.indexOf(prev), 1);
			else if (!prev && value) this.items.push(new Pair.Pair(key));
		}
		toJSON(_, ctx) {
			return super.toJSON(_, ctx, Set);
		}
		toString(ctx, onComment, onChompKeep) {
			if (!ctx) return JSON.stringify(this);
			if (this.hasAllNullValues(true)) return super.toString(Object.assign({}, ctx, { allNullValues: true }), onComment, onChompKeep);
			else throw new Error("Set items must all have null values");
		}
		static from(schema, iterable, ctx) {
			const { replacer } = ctx;
			const set = new this(schema);
			if (iterable && Symbol.iterator in Object(iterable)) for (let value of iterable) {
				if (typeof replacer === "function") value = replacer.call(iterable, value, value);
				set.items.push(Pair.createPair(value, null, ctx));
			}
			return set;
		}
	};
	YAMLSet.tag = "tag:yaml.org,2002:set";
	const set = {
		collection: "map",
		identify: (value) => value instanceof Set,
		nodeClass: YAMLSet,
		default: false,
		tag: "tag:yaml.org,2002:set",
		createNode: (schema, iterable, ctx) => YAMLSet.from(schema, iterable, ctx),
		resolve(map, onError) {
			if (identity.isMap(map)) if (map.hasAllNullValues(true)) return Object.assign(new YAMLSet(), map);
			else onError("Set items must all have null values");
			else onError("Expected a mapping for this tag");
			return map;
		}
	};
	exports.YAMLSet = YAMLSet;
	exports.set = set;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/schema/yaml-1.1/timestamp.js
var require_timestamp = /* @__PURE__ */ __commonJSMin(((exports) => {
	var stringifyNumber = require_stringifyNumber();
	/** Internal types handle bigint as number, because TS can't figure it out. */
	function parseSexagesimal(str, asBigInt) {
		const sign = str[0];
		const parts = sign === "-" || sign === "+" ? str.substring(1) : str;
		const num = (n) => asBigInt ? BigInt(n) : Number(n);
		const res = parts.replace(/_/g, "").split(":").reduce((res, p) => res * num(60) + num(p), num(0));
		return sign === "-" ? num(-1) * res : res;
	}
	/**
	* hhhh:mm:ss.sss
	*
	* Internal types handle bigint as number, because TS can't figure it out.
	*/
	function stringifySexagesimal(node) {
		let { value } = node;
		let num = (n) => n;
		if (typeof value === "bigint") num = (n) => BigInt(n);
		else if (isNaN(value) || !isFinite(value)) return stringifyNumber.stringifyNumber(node);
		let sign = "";
		if (value < 0) {
			sign = "-";
			value *= num(-1);
		}
		const _60 = num(60);
		const parts = [value % _60];
		if (value < 60) parts.unshift(0);
		else {
			value = (value - parts[0]) / _60;
			parts.unshift(value % _60);
			if (value >= 60) {
				value = (value - parts[0]) / _60;
				parts.unshift(value);
			}
		}
		return sign + parts.map((n) => String(n).padStart(2, "0")).join(":").replace(/000000\d*$/, "");
	}
	const intTime = {
		identify: (value) => typeof value === "bigint" || Number.isInteger(value),
		default: true,
		tag: "tag:yaml.org,2002:int",
		format: "TIME",
		test: /^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+$/,
		resolve: (str, _onError, { intAsBigInt }) => parseSexagesimal(str, intAsBigInt),
		stringify: stringifySexagesimal
	};
	const floatTime = {
		identify: (value) => typeof value === "number",
		default: true,
		tag: "tag:yaml.org,2002:float",
		format: "TIME",
		test: /^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\.[0-9_]*$/,
		resolve: (str) => parseSexagesimal(str, false),
		stringify: stringifySexagesimal
	};
	const timestamp = {
		identify: (value) => value instanceof Date,
		default: true,
		tag: "tag:yaml.org,2002:timestamp",
		test: RegExp("^([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})(?:(?:t|T|[ \\t]+)([0-9]{1,2}):([0-9]{1,2}):([0-9]{1,2}(\\.[0-9]+)?)(?:[ \\t]*(Z|[-+][012]?[0-9](?::[0-9]{2})?))?)?$"),
		resolve(str) {
			const match = str.match(timestamp.test);
			if (!match) throw new Error("!!timestamp expects a date, starting with yyyy-mm-dd");
			const [, year, month, day, hour, minute, second] = match.map(Number);
			const millisec = match[7] ? Number((match[7] + "00").substr(1, 3)) : 0;
			let date = Date.UTC(year, month - 1, day, hour || 0, minute || 0, second || 0, millisec);
			const tz = match[8];
			if (tz && tz !== "Z") {
				let d = parseSexagesimal(tz, false);
				if (Math.abs(d) < 30) d *= 60;
				date -= 6e4 * d;
			}
			return new Date(date);
		},
		stringify: ({ value }) => value?.toISOString().replace(/(T00:00:00)?\.000Z$/, "") ?? ""
	};
	exports.floatTime = floatTime;
	exports.intTime = intTime;
	exports.timestamp = timestamp;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/schema/yaml-1.1/schema.js
var require_schema = /* @__PURE__ */ __commonJSMin(((exports) => {
	var map = require_map();
	var _null = require_null();
	var seq = require_seq();
	var string = require_string();
	var binary = require_binary();
	var bool = require_bool();
	var float = require_float();
	var int = require_int();
	var merge = require_merge();
	var omap = require_omap();
	var pairs = require_pairs();
	var set = require_set();
	var timestamp = require_timestamp();
	exports.schema = [
		map.map,
		seq.seq,
		string.string,
		_null.nullTag,
		bool.trueTag,
		bool.falseTag,
		int.intBin,
		int.intOct,
		int.int,
		int.intHex,
		float.floatNaN,
		float.floatExp,
		float.float,
		binary.binary,
		merge.merge,
		omap.omap,
		pairs.pairs,
		set.set,
		timestamp.intTime,
		timestamp.floatTime,
		timestamp.timestamp
	];
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/schema/tags.js
var require_tags = /* @__PURE__ */ __commonJSMin(((exports) => {
	var map = require_map();
	var _null = require_null();
	var seq = require_seq();
	var string = require_string();
	var bool = require_bool$1();
	var float = require_float$1();
	var int = require_int$1();
	var schema = require_schema$2();
	var schema$1 = require_schema$1();
	var binary = require_binary();
	var merge = require_merge();
	var omap = require_omap();
	var pairs = require_pairs();
	var schema$2 = require_schema();
	var set = require_set();
	var timestamp = require_timestamp();
	const schemas = new Map([
		["core", schema.schema],
		["failsafe", [
			map.map,
			seq.seq,
			string.string
		]],
		["json", schema$1.schema],
		["yaml11", schema$2.schema],
		["yaml-1.1", schema$2.schema]
	]);
	const tagsByName = {
		binary: binary.binary,
		bool: bool.boolTag,
		float: float.float,
		floatExp: float.floatExp,
		floatNaN: float.floatNaN,
		floatTime: timestamp.floatTime,
		int: int.int,
		intHex: int.intHex,
		intOct: int.intOct,
		intTime: timestamp.intTime,
		map: map.map,
		merge: merge.merge,
		null: _null.nullTag,
		omap: omap.omap,
		pairs: pairs.pairs,
		seq: seq.seq,
		set: set.set,
		timestamp: timestamp.timestamp
	};
	const coreKnownTags = {
		"tag:yaml.org,2002:binary": binary.binary,
		"tag:yaml.org,2002:merge": merge.merge,
		"tag:yaml.org,2002:omap": omap.omap,
		"tag:yaml.org,2002:pairs": pairs.pairs,
		"tag:yaml.org,2002:set": set.set,
		"tag:yaml.org,2002:timestamp": timestamp.timestamp
	};
	function getTags(customTags, schemaName, addMergeTag) {
		const schemaTags = schemas.get(schemaName);
		if (schemaTags && !customTags) return addMergeTag && !schemaTags.includes(merge.merge) ? schemaTags.concat(merge.merge) : schemaTags.slice();
		let tags = schemaTags;
		if (!tags) if (Array.isArray(customTags)) tags = [];
		else {
			const keys = Array.from(schemas.keys()).filter((key) => key !== "yaml11").map((key) => JSON.stringify(key)).join(", ");
			throw new Error(`Unknown schema "${schemaName}"; use one of ${keys} or define customTags array`);
		}
		if (Array.isArray(customTags)) for (const tag of customTags) tags = tags.concat(tag);
		else if (typeof customTags === "function") tags = customTags(tags.slice());
		if (addMergeTag) tags = tags.concat(merge.merge);
		return tags.reduce((tags, tag) => {
			const tagObj = typeof tag === "string" ? tagsByName[tag] : tag;
			if (!tagObj) {
				const tagName = JSON.stringify(tag);
				const keys = Object.keys(tagsByName).map((key) => JSON.stringify(key)).join(", ");
				throw new Error(`Unknown custom tag ${tagName}; use one of ${keys}`);
			}
			if (!tags.includes(tagObj)) tags.push(tagObj);
			return tags;
		}, []);
	}
	exports.coreKnownTags = coreKnownTags;
	exports.getTags = getTags;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/schema/Schema.js
var require_Schema = /* @__PURE__ */ __commonJSMin(((exports) => {
	var identity = require_identity();
	var map = require_map();
	var seq = require_seq();
	var string = require_string();
	var tags = require_tags();
	const sortMapEntriesByKey = (a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
	exports.Schema = class Schema {
		constructor({ compat, customTags, merge, resolveKnownTags, schema, sortMapEntries, toStringDefaults }) {
			this.compat = Array.isArray(compat) ? tags.getTags(compat, "compat") : compat ? tags.getTags(null, compat) : null;
			this.name = typeof schema === "string" && schema || "core";
			this.knownTags = resolveKnownTags ? tags.coreKnownTags : {};
			this.tags = tags.getTags(customTags, this.name, merge);
			this.toStringOptions = toStringDefaults ?? null;
			Object.defineProperty(this, identity.MAP, { value: map.map });
			Object.defineProperty(this, identity.SCALAR, { value: string.string });
			Object.defineProperty(this, identity.SEQ, { value: seq.seq });
			this.sortMapEntries = typeof sortMapEntries === "function" ? sortMapEntries : sortMapEntries === true ? sortMapEntriesByKey : null;
		}
		clone() {
			const copy = Object.create(Schema.prototype, Object.getOwnPropertyDescriptors(this));
			copy.tags = this.tags.slice();
			return copy;
		}
	};
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/stringify/stringifyDocument.js
var require_stringifyDocument = /* @__PURE__ */ __commonJSMin(((exports) => {
	var identity = require_identity();
	var stringify = require_stringify();
	var stringifyComment = require_stringifyComment();
	function stringifyDocument(doc, options) {
		const lines = [];
		let hasDirectives = options.directives === true;
		if (options.directives !== false && doc.directives) {
			const dir = doc.directives.toString(doc);
			if (dir) {
				lines.push(dir);
				hasDirectives = true;
			} else if (doc.directives.docStart) hasDirectives = true;
		}
		if (hasDirectives) lines.push("---");
		const ctx = stringify.createStringifyContext(doc, options);
		const { commentString } = ctx.options;
		if (doc.commentBefore) {
			if (lines.length !== 1) lines.unshift("");
			const cs = commentString(doc.commentBefore);
			lines.unshift(stringifyComment.indentComment(cs, ""));
		}
		let chompKeep = false;
		let contentComment = null;
		if (doc.contents) {
			if (identity.isNode(doc.contents)) {
				if (doc.contents.spaceBefore && hasDirectives) lines.push("");
				if (doc.contents.commentBefore) {
					const cs = commentString(doc.contents.commentBefore);
					lines.push(stringifyComment.indentComment(cs, ""));
				}
				ctx.forceBlockIndent = !!doc.comment;
				contentComment = doc.contents.comment;
			}
			const onChompKeep = contentComment ? void 0 : () => chompKeep = true;
			let body = stringify.stringify(doc.contents, ctx, () => contentComment = null, onChompKeep);
			if (contentComment) body += stringifyComment.lineComment(body, "", commentString(contentComment));
			if ((body[0] === "|" || body[0] === ">") && lines[lines.length - 1] === "---") lines[lines.length - 1] = `--- ${body}`;
			else lines.push(body);
		} else lines.push(stringify.stringify(doc.contents, ctx));
		if (doc.directives?.docEnd) if (doc.comment) {
			const cs = commentString(doc.comment);
			if (cs.includes("\n")) {
				lines.push("...");
				lines.push(stringifyComment.indentComment(cs, ""));
			} else lines.push(`... ${cs}`);
		} else lines.push("...");
		else {
			let dc = doc.comment;
			if (dc && chompKeep) dc = dc.replace(/^\n+/, "");
			if (dc) {
				if ((!chompKeep || contentComment) && lines[lines.length - 1] !== "") lines.push("");
				lines.push(stringifyComment.indentComment(commentString(dc), ""));
			}
		}
		return lines.join("\n") + "\n";
	}
	exports.stringifyDocument = stringifyDocument;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/doc/Document.js
var require_Document = /* @__PURE__ */ __commonJSMin(((exports) => {
	var Alias = require_Alias();
	var Collection = require_Collection();
	var identity = require_identity();
	var Pair = require_Pair();
	var toJS = require_toJS();
	var Schema = require_Schema();
	var stringifyDocument = require_stringifyDocument();
	var anchors = require_anchors();
	var applyReviver = require_applyReviver();
	var createNode = require_createNode();
	var directives = require_directives();
	var Document = class Document {
		constructor(value, replacer, options) {
			/** A comment before this Document */
			this.commentBefore = null;
			/** A comment immediately after this Document */
			this.comment = null;
			/** Errors encountered during parsing. */
			this.errors = [];
			/** Warnings encountered during parsing. */
			this.warnings = [];
			Object.defineProperty(this, identity.NODE_TYPE, { value: identity.DOC });
			let _replacer = null;
			if (typeof replacer === "function" || Array.isArray(replacer)) _replacer = replacer;
			else if (options === void 0 && replacer) {
				options = replacer;
				replacer = void 0;
			}
			const opt = Object.assign({
				intAsBigInt: false,
				keepSourceTokens: false,
				logLevel: "warn",
				prettyErrors: true,
				strict: true,
				stringKeys: false,
				uniqueKeys: true,
				version: "1.2"
			}, options);
			this.options = opt;
			let { version } = opt;
			if (options?._directives) {
				this.directives = options._directives.atDocument();
				if (this.directives.yaml.explicit) version = this.directives.yaml.version;
			} else this.directives = new directives.Directives({ version });
			this.setSchema(version, options);
			this.contents = value === void 0 ? null : this.createNode(value, _replacer, options);
		}
		/**
		* Create a deep copy of this Document and its contents.
		*
		* Custom Node values that inherit from `Object` still refer to their original instances.
		*/
		clone() {
			const copy = Object.create(Document.prototype, { [identity.NODE_TYPE]: { value: identity.DOC } });
			copy.commentBefore = this.commentBefore;
			copy.comment = this.comment;
			copy.errors = this.errors.slice();
			copy.warnings = this.warnings.slice();
			copy.options = Object.assign({}, this.options);
			if (this.directives) copy.directives = this.directives.clone();
			copy.schema = this.schema.clone();
			copy.contents = identity.isNode(this.contents) ? this.contents.clone(copy.schema) : this.contents;
			if (this.range) copy.range = this.range.slice();
			return copy;
		}
		/** Adds a value to the document. */
		add(value) {
			if (assertCollection(this.contents)) this.contents.add(value);
		}
		/** Adds a value to the document. */
		addIn(path, value) {
			if (assertCollection(this.contents)) this.contents.addIn(path, value);
		}
		/**
		* Create a new `Alias` node, ensuring that the target `node` has the required anchor.
		*
		* If `node` already has an anchor, `name` is ignored.
		* Otherwise, the `node.anchor` value will be set to `name`,
		* or if an anchor with that name is already present in the document,
		* `name` will be used as a prefix for a new unique anchor.
		* If `name` is undefined, the generated anchor will use 'a' as a prefix.
		*/
		createAlias(node, name) {
			if (!node.anchor) {
				const prev = anchors.anchorNames(this);
				node.anchor = !name || prev.has(name) ? anchors.findNewAnchor(name || "a", prev) : name;
			}
			return new Alias.Alias(node.anchor);
		}
		createNode(value, replacer, options) {
			let _replacer = void 0;
			if (typeof replacer === "function") {
				value = replacer.call({ "": value }, "", value);
				_replacer = replacer;
			} else if (Array.isArray(replacer)) {
				const keyToStr = (v) => typeof v === "number" || v instanceof String || v instanceof Number;
				const asStr = replacer.filter(keyToStr).map(String);
				if (asStr.length > 0) replacer = replacer.concat(asStr);
				_replacer = replacer;
			} else if (options === void 0 && replacer) {
				options = replacer;
				replacer = void 0;
			}
			const { aliasDuplicateObjects, anchorPrefix, flow, keepUndefined, onTagObj, tag } = options ?? {};
			const { onAnchor, setAnchors, sourceObjects } = anchors.createNodeAnchors(this, anchorPrefix || "a");
			const ctx = {
				aliasDuplicateObjects: aliasDuplicateObjects ?? true,
				keepUndefined: keepUndefined ?? false,
				onAnchor,
				onTagObj,
				replacer: _replacer,
				schema: this.schema,
				sourceObjects
			};
			const node = createNode.createNode(value, tag, ctx);
			if (flow && identity.isCollection(node)) node.flow = true;
			setAnchors();
			return node;
		}
		/**
		* Convert a key and a value into a `Pair` using the current schema,
		* recursively wrapping all values as `Scalar` or `Collection` nodes.
		*/
		createPair(key, value, options = {}) {
			const k = this.createNode(key, null, options);
			const v = this.createNode(value, null, options);
			return new Pair.Pair(k, v);
		}
		/**
		* Removes a value from the document.
		* @returns `true` if the item was found and removed.
		*/
		delete(key) {
			return assertCollection(this.contents) ? this.contents.delete(key) : false;
		}
		/**
		* Removes a value from the document.
		* @returns `true` if the item was found and removed.
		*/
		deleteIn(path) {
			if (Collection.isEmptyPath(path)) {
				if (this.contents == null) return false;
				this.contents = null;
				return true;
			}
			return assertCollection(this.contents) ? this.contents.deleteIn(path) : false;
		}
		/**
		* Returns item at `key`, or `undefined` if not found. By default unwraps
		* scalar values from their surrounding node; to disable set `keepScalar` to
		* `true` (collections are always returned intact).
		*/
		get(key, keepScalar) {
			return identity.isCollection(this.contents) ? this.contents.get(key, keepScalar) : void 0;
		}
		/**
		* Returns item at `path`, or `undefined` if not found. By default unwraps
		* scalar values from their surrounding node; to disable set `keepScalar` to
		* `true` (collections are always returned intact).
		*/
		getIn(path, keepScalar) {
			if (Collection.isEmptyPath(path)) return !keepScalar && identity.isScalar(this.contents) ? this.contents.value : this.contents;
			return identity.isCollection(this.contents) ? this.contents.getIn(path, keepScalar) : void 0;
		}
		/**
		* Checks if the document includes a value with the key `key`.
		*/
		has(key) {
			return identity.isCollection(this.contents) ? this.contents.has(key) : false;
		}
		/**
		* Checks if the document includes a value at `path`.
		*/
		hasIn(path) {
			if (Collection.isEmptyPath(path)) return this.contents !== void 0;
			return identity.isCollection(this.contents) ? this.contents.hasIn(path) : false;
		}
		/**
		* Sets a value in this document. For `!!set`, `value` needs to be a
		* boolean to add/remove the item from the set.
		*/
		set(key, value) {
			if (this.contents == null) this.contents = Collection.collectionFromPath(this.schema, [key], value);
			else if (assertCollection(this.contents)) this.contents.set(key, value);
		}
		/**
		* Sets a value in this document. For `!!set`, `value` needs to be a
		* boolean to add/remove the item from the set.
		*/
		setIn(path, value) {
			if (Collection.isEmptyPath(path)) this.contents = value;
			else if (this.contents == null) this.contents = Collection.collectionFromPath(this.schema, Array.from(path), value);
			else if (assertCollection(this.contents)) this.contents.setIn(path, value);
		}
		/**
		* Change the YAML version and schema used by the document.
		* A `null` version disables support for directives, explicit tags, anchors, and aliases.
		* It also requires the `schema` option to be given as a `Schema` instance value.
		*
		* Overrides all previously set schema options.
		*/
		setSchema(version, options = {}) {
			if (typeof version === "number") version = String(version);
			let opt;
			switch (version) {
				case "1.1":
					if (this.directives) this.directives.yaml.version = "1.1";
					else this.directives = new directives.Directives({ version: "1.1" });
					opt = {
						resolveKnownTags: false,
						schema: "yaml-1.1"
					};
					break;
				case "1.2":
				case "next":
					if (this.directives) this.directives.yaml.version = version;
					else this.directives = new directives.Directives({ version });
					opt = {
						resolveKnownTags: true,
						schema: "core"
					};
					break;
				case null:
					if (this.directives) delete this.directives;
					opt = null;
					break;
				default: {
					const sv = JSON.stringify(version);
					throw new Error(`Expected '1.1', '1.2' or null as first argument, but found: ${sv}`);
				}
			}
			if (options.schema instanceof Object) this.schema = options.schema;
			else if (opt) this.schema = new Schema.Schema(Object.assign(opt, options));
			else throw new Error(`With a null YAML version, the { schema: Schema } option is required`);
		}
		toJS({ json, jsonArg, mapAsMap, maxAliasCount, onAnchor, reviver } = {}) {
			const ctx = {
				anchors: /* @__PURE__ */ new Map(),
				doc: this,
				keep: !json,
				mapAsMap: mapAsMap === true,
				mapKeyWarned: false,
				maxAliasCount: typeof maxAliasCount === "number" ? maxAliasCount : 100
			};
			const res = toJS.toJS(this.contents, jsonArg ?? "", ctx);
			if (typeof onAnchor === "function") for (const { count, res } of ctx.anchors.values()) onAnchor(res, count);
			return typeof reviver === "function" ? applyReviver.applyReviver(reviver, { "": res }, "", res) : res;
		}
		/**
		* A JSON representation of the document `contents`.
		*
		* @param jsonArg Used by `JSON.stringify` to indicate the array index or
		*   property name.
		*/
		toJSON(jsonArg, onAnchor) {
			return this.toJS({
				json: true,
				jsonArg,
				mapAsMap: false,
				onAnchor
			});
		}
		/** A YAML representation of the document. */
		toString(options = {}) {
			if (this.errors.length > 0) throw new Error("Document with errors cannot be stringified");
			if ("indent" in options && (!Number.isInteger(options.indent) || Number(options.indent) <= 0)) {
				const s = JSON.stringify(options.indent);
				throw new Error(`"indent" option must be a positive integer, not ${s}`);
			}
			return stringifyDocument.stringifyDocument(this, options);
		}
	};
	function assertCollection(contents) {
		if (identity.isCollection(contents)) return true;
		throw new Error("Expected a YAML collection as document contents");
	}
	exports.Document = Document;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/errors.js
var require_errors = /* @__PURE__ */ __commonJSMin(((exports) => {
	var YAMLError = class extends Error {
		constructor(name, pos, code, message) {
			super();
			this.name = name;
			this.code = code;
			this.message = message;
			this.pos = pos;
		}
	};
	var YAMLParseError = class extends YAMLError {
		constructor(pos, code, message) {
			super("YAMLParseError", pos, code, message);
		}
	};
	var YAMLWarning = class extends YAMLError {
		constructor(pos, code, message) {
			super("YAMLWarning", pos, code, message);
		}
	};
	const prettifyError = (src, lc) => (error) => {
		if (error.pos[0] === -1) return;
		error.linePos = error.pos.map((pos) => lc.linePos(pos));
		const { line, col } = error.linePos[0];
		error.message += ` at line ${line}, column ${col}`;
		let ci = col - 1;
		let lineStr = src.substring(lc.lineStarts[line - 1], lc.lineStarts[line]).replace(/[\n\r]+$/, "");
		if (ci >= 60 && lineStr.length > 80) {
			const trimStart = Math.min(ci - 39, lineStr.length - 79);
			lineStr = "…" + lineStr.substring(trimStart);
			ci -= trimStart - 1;
		}
		if (lineStr.length > 80) lineStr = lineStr.substring(0, 79) + "…";
		if (line > 1 && /^ *$/.test(lineStr.substring(0, ci))) {
			let prev = src.substring(lc.lineStarts[line - 2], lc.lineStarts[line - 1]);
			if (prev.length > 80) prev = prev.substring(0, 79) + "…\n";
			lineStr = prev + lineStr;
		}
		if (/[^ ]/.test(lineStr)) {
			let count = 1;
			const end = error.linePos[1];
			if (end?.line === line && end.col > col) count = Math.max(1, Math.min(end.col - col, 80 - ci));
			const pointer = " ".repeat(ci) + "^".repeat(count);
			error.message += `:\n\n${lineStr}\n${pointer}\n`;
		}
	};
	exports.YAMLError = YAMLError;
	exports.YAMLParseError = YAMLParseError;
	exports.YAMLWarning = YAMLWarning;
	exports.prettifyError = prettifyError;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/compose/resolve-props.js
var require_resolve_props = /* @__PURE__ */ __commonJSMin(((exports) => {
	function resolveProps(tokens, { flow, indicator, next, offset, onError, parentIndent, startOnNewline }) {
		let spaceBefore = false;
		let atNewline = startOnNewline;
		let hasSpace = startOnNewline;
		let comment = "";
		let commentSep = "";
		let hasNewline = false;
		let reqSpace = false;
		let tab = null;
		let anchor = null;
		let tag = null;
		let newlineAfterProp = null;
		let comma = null;
		let found = null;
		let start = null;
		for (const token of tokens) {
			if (reqSpace) {
				if (token.type !== "space" && token.type !== "newline" && token.type !== "comma") onError(token.offset, "MISSING_CHAR", "Tags and anchors must be separated from the next token by white space");
				reqSpace = false;
			}
			if (tab) {
				if (atNewline && token.type !== "comment" && token.type !== "newline") onError(tab, "TAB_AS_INDENT", "Tabs are not allowed as indentation");
				tab = null;
			}
			switch (token.type) {
				case "space":
					if (!flow && (indicator !== "doc-start" || next?.type !== "flow-collection") && token.source.includes("	")) tab = token;
					hasSpace = true;
					break;
				case "comment": {
					if (!hasSpace) onError(token, "MISSING_CHAR", "Comments must be separated from other tokens by white space characters");
					const cb = token.source.substring(1) || " ";
					if (!comment) comment = cb;
					else comment += commentSep + cb;
					commentSep = "";
					atNewline = false;
					break;
				}
				case "newline":
					if (atNewline) {
						if (comment) comment += token.source;
						else if (!found || indicator !== "seq-item-ind") spaceBefore = true;
					} else commentSep += token.source;
					atNewline = true;
					hasNewline = true;
					if (anchor || tag) newlineAfterProp = token;
					hasSpace = true;
					break;
				case "anchor":
					if (anchor) onError(token, "MULTIPLE_ANCHORS", "A node can have at most one anchor");
					if (token.source.endsWith(":")) onError(token.offset + token.source.length - 1, "BAD_ALIAS", "Anchor ending in : is ambiguous", true);
					anchor = token;
					start ?? (start = token.offset);
					atNewline = false;
					hasSpace = false;
					reqSpace = true;
					break;
				case "tag":
					if (tag) onError(token, "MULTIPLE_TAGS", "A node can have at most one tag");
					tag = token;
					start ?? (start = token.offset);
					atNewline = false;
					hasSpace = false;
					reqSpace = true;
					break;
				case indicator:
					if (anchor || tag) onError(token, "BAD_PROP_ORDER", `Anchors and tags must be after the ${token.source} indicator`);
					if (found) onError(token, "UNEXPECTED_TOKEN", `Unexpected ${token.source} in ${flow ?? "collection"}`);
					found = token;
					atNewline = indicator === "seq-item-ind" || indicator === "explicit-key-ind";
					hasSpace = false;
					break;
				case "comma": if (flow) {
					if (comma) onError(token, "UNEXPECTED_TOKEN", `Unexpected , in ${flow}`);
					comma = token;
					atNewline = false;
					hasSpace = false;
					break;
				}
				default:
					onError(token, "UNEXPECTED_TOKEN", `Unexpected ${token.type} token`);
					atNewline = false;
					hasSpace = false;
			}
		}
		const last = tokens[tokens.length - 1];
		const end = last ? last.offset + last.source.length : offset;
		if (reqSpace && next && next.type !== "space" && next.type !== "newline" && next.type !== "comma" && (next.type !== "scalar" || next.source !== "")) onError(next.offset, "MISSING_CHAR", "Tags and anchors must be separated from the next token by white space");
		if (tab && (atNewline && tab.indent <= parentIndent || next?.type === "block-map" || next?.type === "block-seq")) onError(tab, "TAB_AS_INDENT", "Tabs are not allowed as indentation");
		return {
			comma,
			found,
			spaceBefore,
			comment,
			hasNewline,
			anchor,
			tag,
			newlineAfterProp,
			end,
			start: start ?? end
		};
	}
	exports.resolveProps = resolveProps;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/compose/util-contains-newline.js
var require_util_contains_newline = /* @__PURE__ */ __commonJSMin(((exports) => {
	function containsNewline(key) {
		if (!key) return null;
		switch (key.type) {
			case "alias":
			case "scalar":
			case "double-quoted-scalar":
			case "single-quoted-scalar":
				if (key.source.includes("\n")) return true;
				if (key.end) {
					for (const st of key.end) if (st.type === "newline") return true;
				}
				return false;
			case "flow-collection":
				for (const it of key.items) {
					for (const st of it.start) if (st.type === "newline") return true;
					if (it.sep) {
						for (const st of it.sep) if (st.type === "newline") return true;
					}
					if (containsNewline(it.key) || containsNewline(it.value)) return true;
				}
				return false;
			default: return true;
		}
	}
	exports.containsNewline = containsNewline;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/compose/util-flow-indent-check.js
var require_util_flow_indent_check = /* @__PURE__ */ __commonJSMin(((exports) => {
	var utilContainsNewline = require_util_contains_newline();
	function flowIndentCheck(indent, fc, onError) {
		if (fc?.type === "flow-collection") {
			const end = fc.end[0];
			if (end.indent === indent && (end.source === "]" || end.source === "}") && utilContainsNewline.containsNewline(fc)) onError(end, "BAD_INDENT", "Flow end indicator should be more indented than parent", true);
		}
	}
	exports.flowIndentCheck = flowIndentCheck;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/compose/util-map-includes.js
var require_util_map_includes = /* @__PURE__ */ __commonJSMin(((exports) => {
	var identity = require_identity();
	function mapIncludes(ctx, items, search) {
		const { uniqueKeys } = ctx.options;
		if (uniqueKeys === false) return false;
		const isEqual = typeof uniqueKeys === "function" ? uniqueKeys : (a, b) => a === b || identity.isScalar(a) && identity.isScalar(b) && a.value === b.value;
		return items.some((pair) => isEqual(pair.key, search));
	}
	exports.mapIncludes = mapIncludes;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/compose/resolve-block-map.js
var require_resolve_block_map = /* @__PURE__ */ __commonJSMin(((exports) => {
	var Pair = require_Pair();
	var YAMLMap = require_YAMLMap();
	var resolveProps = require_resolve_props();
	var utilContainsNewline = require_util_contains_newline();
	var utilFlowIndentCheck = require_util_flow_indent_check();
	var utilMapIncludes = require_util_map_includes();
	const startColMsg = "All mapping items must start at the same column";
	function resolveBlockMap({ composeNode, composeEmptyNode }, ctx, bm, onError, tag) {
		const map = new ((tag?.nodeClass) ?? YAMLMap.YAMLMap)(ctx.schema);
		if (ctx.atRoot) ctx.atRoot = false;
		let offset = bm.offset;
		let commentEnd = null;
		for (const collItem of bm.items) {
			const { start, key, sep, value } = collItem;
			const keyProps = resolveProps.resolveProps(start, {
				indicator: "explicit-key-ind",
				next: key ?? sep?.[0],
				offset,
				onError,
				parentIndent: bm.indent,
				startOnNewline: true
			});
			const implicitKey = !keyProps.found;
			if (implicitKey) {
				if (key) {
					if (key.type === "block-seq") onError(offset, "BLOCK_AS_IMPLICIT_KEY", "A block sequence may not be used as an implicit map key");
					else if ("indent" in key && key.indent !== bm.indent) onError(offset, "BAD_INDENT", startColMsg);
				}
				if (!keyProps.anchor && !keyProps.tag && !sep) {
					commentEnd = keyProps.end;
					if (keyProps.comment) if (map.comment) map.comment += "\n" + keyProps.comment;
					else map.comment = keyProps.comment;
					continue;
				}
				if (keyProps.newlineAfterProp || utilContainsNewline.containsNewline(key)) onError(key ?? start[start.length - 1], "MULTILINE_IMPLICIT_KEY", "Implicit keys need to be on a single line");
			} else if (keyProps.found?.indent !== bm.indent) onError(offset, "BAD_INDENT", startColMsg);
			ctx.atKey = true;
			const keyStart = keyProps.end;
			const keyNode = key ? composeNode(ctx, key, keyProps, onError) : composeEmptyNode(ctx, keyStart, start, null, keyProps, onError);
			if (ctx.schema.compat) utilFlowIndentCheck.flowIndentCheck(bm.indent, key, onError);
			ctx.atKey = false;
			if (utilMapIncludes.mapIncludes(ctx, map.items, keyNode)) onError(keyStart, "DUPLICATE_KEY", "Map keys must be unique");
			const valueProps = resolveProps.resolveProps(sep ?? [], {
				indicator: "map-value-ind",
				next: value,
				offset: keyNode.range[2],
				onError,
				parentIndent: bm.indent,
				startOnNewline: !key || key.type === "block-scalar"
			});
			offset = valueProps.end;
			if (valueProps.found) {
				if (implicitKey) {
					if (value?.type === "block-map" && !valueProps.hasNewline) onError(offset, "BLOCK_AS_IMPLICIT_KEY", "Nested mappings are not allowed in compact mappings");
					if (ctx.options.strict && keyProps.start < valueProps.found.offset - 1024) onError(keyNode.range, "KEY_OVER_1024_CHARS", "The : indicator must be at most 1024 chars after the start of an implicit block mapping key");
				}
				const valueNode = value ? composeNode(ctx, value, valueProps, onError) : composeEmptyNode(ctx, offset, sep, null, valueProps, onError);
				if (ctx.schema.compat) utilFlowIndentCheck.flowIndentCheck(bm.indent, value, onError);
				offset = valueNode.range[2];
				const pair = new Pair.Pair(keyNode, valueNode);
				if (ctx.options.keepSourceTokens) pair.srcToken = collItem;
				map.items.push(pair);
			} else {
				if (implicitKey) onError(keyNode.range, "MISSING_CHAR", "Implicit map keys need to be followed by map values");
				if (valueProps.comment) if (keyNode.comment) keyNode.comment += "\n" + valueProps.comment;
				else keyNode.comment = valueProps.comment;
				const pair = new Pair.Pair(keyNode);
				if (ctx.options.keepSourceTokens) pair.srcToken = collItem;
				map.items.push(pair);
			}
		}
		if (commentEnd && commentEnd < offset) onError(commentEnd, "IMPOSSIBLE", "Map comment with trailing content");
		map.range = [
			bm.offset,
			offset,
			commentEnd ?? offset
		];
		return map;
	}
	exports.resolveBlockMap = resolveBlockMap;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/compose/resolve-block-seq.js
var require_resolve_block_seq = /* @__PURE__ */ __commonJSMin(((exports) => {
	var YAMLSeq = require_YAMLSeq();
	var resolveProps = require_resolve_props();
	var utilFlowIndentCheck = require_util_flow_indent_check();
	function resolveBlockSeq({ composeNode, composeEmptyNode }, ctx, bs, onError, tag) {
		const seq = new ((tag?.nodeClass) ?? YAMLSeq.YAMLSeq)(ctx.schema);
		if (ctx.atRoot) ctx.atRoot = false;
		if (ctx.atKey) ctx.atKey = false;
		let offset = bs.offset;
		let commentEnd = null;
		for (const { start, value } of bs.items) {
			const props = resolveProps.resolveProps(start, {
				indicator: "seq-item-ind",
				next: value,
				offset,
				onError,
				parentIndent: bs.indent,
				startOnNewline: true
			});
			if (!props.found) if (props.anchor || props.tag || value) if (value?.type === "block-seq") onError(props.end, "BAD_INDENT", "All sequence items must start at the same column");
			else onError(offset, "MISSING_CHAR", "Sequence item without - indicator");
			else {
				commentEnd = props.end;
				if (props.comment) seq.comment = props.comment;
				continue;
			}
			const node = value ? composeNode(ctx, value, props, onError) : composeEmptyNode(ctx, props.end, start, null, props, onError);
			if (ctx.schema.compat) utilFlowIndentCheck.flowIndentCheck(bs.indent, value, onError);
			offset = node.range[2];
			seq.items.push(node);
		}
		seq.range = [
			bs.offset,
			offset,
			commentEnd ?? offset
		];
		return seq;
	}
	exports.resolveBlockSeq = resolveBlockSeq;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/compose/resolve-end.js
var require_resolve_end = /* @__PURE__ */ __commonJSMin(((exports) => {
	function resolveEnd(end, offset, reqSpace, onError) {
		let comment = "";
		if (end) {
			let hasSpace = false;
			let sep = "";
			for (const token of end) {
				const { source, type } = token;
				switch (type) {
					case "space":
						hasSpace = true;
						break;
					case "comment": {
						if (reqSpace && !hasSpace) onError(token, "MISSING_CHAR", "Comments must be separated from other tokens by white space characters");
						const cb = source.substring(1) || " ";
						if (!comment) comment = cb;
						else comment += sep + cb;
						sep = "";
						break;
					}
					case "newline":
						if (comment) sep += source;
						hasSpace = true;
						break;
					default: onError(token, "UNEXPECTED_TOKEN", `Unexpected ${type} at node end`);
				}
				offset += source.length;
			}
		}
		return {
			comment,
			offset
		};
	}
	exports.resolveEnd = resolveEnd;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/compose/resolve-flow-collection.js
var require_resolve_flow_collection = /* @__PURE__ */ __commonJSMin(((exports) => {
	var identity = require_identity();
	var Pair = require_Pair();
	var YAMLMap = require_YAMLMap();
	var YAMLSeq = require_YAMLSeq();
	var resolveEnd = require_resolve_end();
	var resolveProps = require_resolve_props();
	var utilContainsNewline = require_util_contains_newline();
	var utilMapIncludes = require_util_map_includes();
	const blockMsg = "Block collections are not allowed within flow collections";
	const isBlock = (token) => token && (token.type === "block-map" || token.type === "block-seq");
	function resolveFlowCollection({ composeNode, composeEmptyNode }, ctx, fc, onError, tag) {
		const isMap = fc.start.source === "{";
		const fcName = isMap ? "flow map" : "flow sequence";
		const coll = new ((tag?.nodeClass) ?? (isMap ? YAMLMap.YAMLMap : YAMLSeq.YAMLSeq))(ctx.schema);
		coll.flow = true;
		const atRoot = ctx.atRoot;
		if (atRoot) ctx.atRoot = false;
		if (ctx.atKey) ctx.atKey = false;
		let offset = fc.offset + fc.start.source.length;
		for (let i = 0; i < fc.items.length; ++i) {
			const collItem = fc.items[i];
			const { start, key, sep, value } = collItem;
			const props = resolveProps.resolveProps(start, {
				flow: fcName,
				indicator: "explicit-key-ind",
				next: key ?? sep?.[0],
				offset,
				onError,
				parentIndent: fc.indent,
				startOnNewline: false
			});
			if (!props.found) {
				if (!props.anchor && !props.tag && !sep && !value) {
					if (i === 0 && props.comma) onError(props.comma, "UNEXPECTED_TOKEN", `Unexpected , in ${fcName}`);
					else if (i < fc.items.length - 1) onError(props.start, "UNEXPECTED_TOKEN", `Unexpected empty item in ${fcName}`);
					if (props.comment) if (coll.comment) coll.comment += "\n" + props.comment;
					else coll.comment = props.comment;
					offset = props.end;
					continue;
				}
				if (!isMap && ctx.options.strict && utilContainsNewline.containsNewline(key)) onError(key, "MULTILINE_IMPLICIT_KEY", "Implicit keys of flow sequence pairs need to be on a single line");
			}
			if (i === 0) {
				if (props.comma) onError(props.comma, "UNEXPECTED_TOKEN", `Unexpected , in ${fcName}`);
			} else {
				if (!props.comma) onError(props.start, "MISSING_CHAR", `Missing , between ${fcName} items`);
				if (props.comment) {
					let prevItemComment = "";
					loop: for (const st of start) switch (st.type) {
						case "comma":
						case "space": break;
						case "comment":
							prevItemComment = st.source.substring(1);
							break loop;
						default: break loop;
					}
					if (prevItemComment) {
						let prev = coll.items[coll.items.length - 1];
						if (identity.isPair(prev)) prev = prev.value ?? prev.key;
						if (prev.comment) prev.comment += "\n" + prevItemComment;
						else prev.comment = prevItemComment;
						props.comment = props.comment.substring(prevItemComment.length + 1);
					}
				}
			}
			if (!isMap && !sep && !props.found) {
				const valueNode = value ? composeNode(ctx, value, props, onError) : composeEmptyNode(ctx, props.end, sep, null, props, onError);
				coll.items.push(valueNode);
				offset = valueNode.range[2];
				if (isBlock(value)) onError(valueNode.range, "BLOCK_IN_FLOW", blockMsg);
			} else {
				ctx.atKey = true;
				const keyStart = props.end;
				const keyNode = key ? composeNode(ctx, key, props, onError) : composeEmptyNode(ctx, keyStart, start, null, props, onError);
				if (isBlock(key)) onError(keyNode.range, "BLOCK_IN_FLOW", blockMsg);
				ctx.atKey = false;
				const valueProps = resolveProps.resolveProps(sep ?? [], {
					flow: fcName,
					indicator: "map-value-ind",
					next: value,
					offset: keyNode.range[2],
					onError,
					parentIndent: fc.indent,
					startOnNewline: false
				});
				if (valueProps.found) {
					if (!isMap && !props.found && ctx.options.strict) {
						if (sep) for (const st of sep) {
							if (st === valueProps.found) break;
							if (st.type === "newline") {
								onError(st, "MULTILINE_IMPLICIT_KEY", "Implicit keys of flow sequence pairs need to be on a single line");
								break;
							}
						}
						if (props.start < valueProps.found.offset - 1024) onError(valueProps.found, "KEY_OVER_1024_CHARS", "The : indicator must be at most 1024 chars after the start of an implicit flow sequence key");
					}
				} else if (value) if ("source" in value && value.source?.[0] === ":") onError(value, "MISSING_CHAR", `Missing space after : in ${fcName}`);
				else onError(valueProps.start, "MISSING_CHAR", `Missing , or : between ${fcName} items`);
				const valueNode = value ? composeNode(ctx, value, valueProps, onError) : valueProps.found ? composeEmptyNode(ctx, valueProps.end, sep, null, valueProps, onError) : null;
				if (valueNode) {
					if (isBlock(value)) onError(valueNode.range, "BLOCK_IN_FLOW", blockMsg);
				} else if (valueProps.comment) if (keyNode.comment) keyNode.comment += "\n" + valueProps.comment;
				else keyNode.comment = valueProps.comment;
				const pair = new Pair.Pair(keyNode, valueNode);
				if (ctx.options.keepSourceTokens) pair.srcToken = collItem;
				if (isMap) {
					const map = coll;
					if (utilMapIncludes.mapIncludes(ctx, map.items, keyNode)) onError(keyStart, "DUPLICATE_KEY", "Map keys must be unique");
					map.items.push(pair);
				} else {
					const map = new YAMLMap.YAMLMap(ctx.schema);
					map.flow = true;
					map.items.push(pair);
					const endRange = (valueNode ?? keyNode).range;
					map.range = [
						keyNode.range[0],
						endRange[1],
						endRange[2]
					];
					coll.items.push(map);
				}
				offset = valueNode ? valueNode.range[2] : valueProps.end;
			}
		}
		const expectedEnd = isMap ? "}" : "]";
		const [ce, ...ee] = fc.end;
		let cePos = offset;
		if (ce?.source === expectedEnd) cePos = ce.offset + ce.source.length;
		else {
			const name = fcName[0].toUpperCase() + fcName.substring(1);
			const msg = atRoot ? `${name} must end with a ${expectedEnd}` : `${name} in block collection must be sufficiently indented and end with a ${expectedEnd}`;
			onError(offset, atRoot ? "MISSING_CHAR" : "BAD_INDENT", msg);
			if (ce && ce.source.length !== 1) ee.unshift(ce);
		}
		if (ee.length > 0) {
			const end = resolveEnd.resolveEnd(ee, cePos, ctx.options.strict, onError);
			if (end.comment) if (coll.comment) coll.comment += "\n" + end.comment;
			else coll.comment = end.comment;
			coll.range = [
				fc.offset,
				cePos,
				end.offset
			];
		} else coll.range = [
			fc.offset,
			cePos,
			cePos
		];
		return coll;
	}
	exports.resolveFlowCollection = resolveFlowCollection;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/compose/compose-collection.js
var require_compose_collection = /* @__PURE__ */ __commonJSMin(((exports) => {
	var identity = require_identity();
	var Scalar = require_Scalar();
	var YAMLMap = require_YAMLMap();
	var YAMLSeq = require_YAMLSeq();
	var resolveBlockMap = require_resolve_block_map();
	var resolveBlockSeq = require_resolve_block_seq();
	var resolveFlowCollection = require_resolve_flow_collection();
	function resolveCollection(CN, ctx, token, onError, tagName, tag) {
		const coll = token.type === "block-map" ? resolveBlockMap.resolveBlockMap(CN, ctx, token, onError, tag) : token.type === "block-seq" ? resolveBlockSeq.resolveBlockSeq(CN, ctx, token, onError, tag) : resolveFlowCollection.resolveFlowCollection(CN, ctx, token, onError, tag);
		const Coll = coll.constructor;
		if (tagName === "!" || tagName === Coll.tagName) {
			coll.tag = Coll.tagName;
			return coll;
		}
		if (tagName) coll.tag = tagName;
		return coll;
	}
	function composeCollection(CN, ctx, token, props, onError) {
		const tagToken = props.tag;
		const tagName = !tagToken ? null : ctx.directives.tagName(tagToken.source, (msg) => onError(tagToken, "TAG_RESOLVE_FAILED", msg));
		if (token.type === "block-seq") {
			const { anchor, newlineAfterProp: nl } = props;
			const lastProp = anchor && tagToken ? anchor.offset > tagToken.offset ? anchor : tagToken : anchor ?? tagToken;
			if (lastProp && (!nl || nl.offset < lastProp.offset)) onError(lastProp, "MISSING_CHAR", "Missing newline after block sequence props");
		}
		const expType = token.type === "block-map" ? "map" : token.type === "block-seq" ? "seq" : token.start.source === "{" ? "map" : "seq";
		if (!tagToken || !tagName || tagName === "!" || tagName === YAMLMap.YAMLMap.tagName && expType === "map" || tagName === YAMLSeq.YAMLSeq.tagName && expType === "seq") return resolveCollection(CN, ctx, token, onError, tagName);
		let tag = ctx.schema.tags.find((t) => t.tag === tagName && t.collection === expType);
		if (!tag) {
			const kt = ctx.schema.knownTags[tagName];
			if (kt?.collection === expType) {
				ctx.schema.tags.push(Object.assign({}, kt, { default: false }));
				tag = kt;
			} else {
				if (kt) onError(tagToken, "BAD_COLLECTION_TYPE", `${kt.tag} used for ${expType} collection, but expects ${kt.collection ?? "scalar"}`, true);
				else onError(tagToken, "TAG_RESOLVE_FAILED", `Unresolved tag: ${tagName}`, true);
				return resolveCollection(CN, ctx, token, onError, tagName);
			}
		}
		const coll = resolveCollection(CN, ctx, token, onError, tagName, tag);
		const res = tag.resolve?.(coll, (msg) => onError(tagToken, "TAG_RESOLVE_FAILED", msg), ctx.options) ?? coll;
		const node = identity.isNode(res) ? res : new Scalar.Scalar(res);
		node.range = coll.range;
		node.tag = tagName;
		if (tag?.format) node.format = tag.format;
		return node;
	}
	exports.composeCollection = composeCollection;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/compose/resolve-block-scalar.js
var require_resolve_block_scalar = /* @__PURE__ */ __commonJSMin(((exports) => {
	var Scalar = require_Scalar();
	function resolveBlockScalar(ctx, scalar, onError) {
		const start = scalar.offset;
		const header = parseBlockScalarHeader(scalar, ctx.options.strict, onError);
		if (!header) return {
			value: "",
			type: null,
			comment: "",
			range: [
				start,
				start,
				start
			]
		};
		const type = header.mode === ">" ? Scalar.Scalar.BLOCK_FOLDED : Scalar.Scalar.BLOCK_LITERAL;
		const lines = scalar.source ? splitLines(scalar.source) : [];
		let chompStart = lines.length;
		for (let i = lines.length - 1; i >= 0; --i) {
			const content = lines[i][1];
			if (content === "" || content === "\r") chompStart = i;
			else break;
		}
		if (chompStart === 0) {
			const value = header.chomp === "+" && lines.length > 0 ? "\n".repeat(Math.max(1, lines.length - 1)) : "";
			let end = start + header.length;
			if (scalar.source) end += scalar.source.length;
			return {
				value,
				type,
				comment: header.comment,
				range: [
					start,
					end,
					end
				]
			};
		}
		let trimIndent = scalar.indent + header.indent;
		let offset = scalar.offset + header.length;
		let contentStart = 0;
		for (let i = 0; i < chompStart; ++i) {
			const [indent, content] = lines[i];
			if (content === "" || content === "\r") {
				if (header.indent === 0 && indent.length > trimIndent) trimIndent = indent.length;
			} else {
				if (indent.length < trimIndent) onError(offset + indent.length, "MISSING_CHAR", "Block scalars with more-indented leading empty lines must use an explicit indentation indicator");
				if (header.indent === 0) trimIndent = indent.length;
				contentStart = i;
				if (trimIndent === 0 && !ctx.atRoot) onError(offset, "BAD_INDENT", "Block scalar values in collections must be indented");
				break;
			}
			offset += indent.length + content.length + 1;
		}
		for (let i = lines.length - 1; i >= chompStart; --i) if (lines[i][0].length > trimIndent) chompStart = i + 1;
		let value = "";
		let sep = "";
		let prevMoreIndented = false;
		for (let i = 0; i < contentStart; ++i) value += lines[i][0].slice(trimIndent) + "\n";
		for (let i = contentStart; i < chompStart; ++i) {
			let [indent, content] = lines[i];
			offset += indent.length + content.length + 1;
			const crlf = content[content.length - 1] === "\r";
			if (crlf) content = content.slice(0, -1);
			/* istanbul ignore if already caught in lexer */
			if (content && indent.length < trimIndent) {
				const message = `Block scalar lines must not be less indented than their ${header.indent ? "explicit indentation indicator" : "first line"}`;
				onError(offset - content.length - (crlf ? 2 : 1), "BAD_INDENT", message);
				indent = "";
			}
			if (type === Scalar.Scalar.BLOCK_LITERAL) {
				value += sep + indent.slice(trimIndent) + content;
				sep = "\n";
			} else if (indent.length > trimIndent || content[0] === "	") {
				if (sep === " ") sep = "\n";
				else if (!prevMoreIndented && sep === "\n") sep = "\n\n";
				value += sep + indent.slice(trimIndent) + content;
				sep = "\n";
				prevMoreIndented = true;
			} else if (content === "") if (sep === "\n") value += "\n";
			else sep = "\n";
			else {
				value += sep + content;
				sep = " ";
				prevMoreIndented = false;
			}
		}
		switch (header.chomp) {
			case "-": break;
			case "+":
				for (let i = chompStart; i < lines.length; ++i) value += "\n" + lines[i][0].slice(trimIndent);
				if (value[value.length - 1] !== "\n") value += "\n";
				break;
			default: value += "\n";
		}
		const end = start + header.length + scalar.source.length;
		return {
			value,
			type,
			comment: header.comment,
			range: [
				start,
				end,
				end
			]
		};
	}
	function parseBlockScalarHeader({ offset, props }, strict, onError) {
		/* istanbul ignore if should not happen */
		if (props[0].type !== "block-scalar-header") {
			onError(props[0], "IMPOSSIBLE", "Block scalar header not found");
			return null;
		}
		const { source } = props[0];
		const mode = source[0];
		let indent = 0;
		let chomp = "";
		let error = -1;
		for (let i = 1; i < source.length; ++i) {
			const ch = source[i];
			if (!chomp && (ch === "-" || ch === "+")) chomp = ch;
			else {
				const n = Number(ch);
				if (!indent && n) indent = n;
				else if (error === -1) error = offset + i;
			}
		}
		if (error !== -1) onError(error, "UNEXPECTED_TOKEN", `Block scalar header includes extra characters: ${source}`);
		let hasSpace = false;
		let comment = "";
		let length = source.length;
		for (let i = 1; i < props.length; ++i) {
			const token = props[i];
			switch (token.type) {
				case "space": hasSpace = true;
				case "newline":
					length += token.source.length;
					break;
				case "comment":
					if (strict && !hasSpace) onError(token, "MISSING_CHAR", "Comments must be separated from other tokens by white space characters");
					length += token.source.length;
					comment = token.source.substring(1);
					break;
				case "error":
					onError(token, "UNEXPECTED_TOKEN", token.message);
					length += token.source.length;
					break;
				/* istanbul ignore next should not happen */
				default: {
					onError(token, "UNEXPECTED_TOKEN", `Unexpected token in block scalar header: ${token.type}`);
					const ts = token.source;
					if (ts && typeof ts === "string") length += ts.length;
				}
			}
		}
		return {
			mode,
			indent,
			chomp,
			comment,
			length
		};
	}
	/** @returns Array of lines split up as `[indent, content]` */
	function splitLines(source) {
		const split = source.split(/\n( *)/);
		const first = split[0];
		const m = first.match(/^( *)/);
		const lines = [m?.[1] ? [m[1], first.slice(m[1].length)] : ["", first]];
		for (let i = 1; i < split.length; i += 2) lines.push([split[i], split[i + 1]]);
		return lines;
	}
	exports.resolveBlockScalar = resolveBlockScalar;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/compose/resolve-flow-scalar.js
var require_resolve_flow_scalar = /* @__PURE__ */ __commonJSMin(((exports) => {
	var Scalar = require_Scalar();
	var resolveEnd = require_resolve_end();
	function resolveFlowScalar(scalar, strict, onError) {
		const { offset, type, source, end } = scalar;
		let _type;
		let value;
		const _onError = (rel, code, msg) => onError(offset + rel, code, msg);
		switch (type) {
			case "scalar":
				_type = Scalar.Scalar.PLAIN;
				value = plainValue(source, _onError);
				break;
			case "single-quoted-scalar":
				_type = Scalar.Scalar.QUOTE_SINGLE;
				value = singleQuotedValue(source, _onError);
				break;
			case "double-quoted-scalar":
				_type = Scalar.Scalar.QUOTE_DOUBLE;
				value = doubleQuotedValue(source, _onError);
				break;
			/* istanbul ignore next should not happen */
			default:
				onError(scalar, "UNEXPECTED_TOKEN", `Expected a flow scalar value, but found: ${type}`);
				return {
					value: "",
					type: null,
					comment: "",
					range: [
						offset,
						offset + source.length,
						offset + source.length
					]
				};
		}
		const valueEnd = offset + source.length;
		const re = resolveEnd.resolveEnd(end, valueEnd, strict, onError);
		return {
			value,
			type: _type,
			comment: re.comment,
			range: [
				offset,
				valueEnd,
				re.offset
			]
		};
	}
	function plainValue(source, onError) {
		let badChar = "";
		switch (source[0]) {
			/* istanbul ignore next should not happen */
			case "	":
				badChar = "a tab character";
				break;
			case ",":
				badChar = "flow indicator character ,";
				break;
			case "%":
				badChar = "directive indicator character %";
				break;
			case "|":
			case ">":
				badChar = `block scalar indicator ${source[0]}`;
				break;
			case "@":
			case "`":
				badChar = `reserved character ${source[0]}`;
				break;
		}
		if (badChar) onError(0, "BAD_SCALAR_START", `Plain value cannot start with ${badChar}`);
		return foldLines(source);
	}
	function singleQuotedValue(source, onError) {
		if (source[source.length - 1] !== "'" || source.length === 1) onError(source.length, "MISSING_CHAR", "Missing closing 'quote");
		return foldLines(source.slice(1, -1)).replace(/''/g, "'");
	}
	function foldLines(source) {
		/**
		* The negative lookbehind here and in the `re` RegExp is to
		* prevent causing a polynomial search time in certain cases.
		*
		* The try-catch is for Safari, which doesn't support this yet:
		* https://caniuse.com/js-regexp-lookbehind
		*/
		let first, line;
		try {
			first = /* @__PURE__ */ new RegExp("(.*?)(?<![ 	])[ 	]*\r?\n", "sy");
			line = /* @__PURE__ */ new RegExp("[ 	]*(.*?)(?:(?<![ 	])[ 	]*)?\r?\n", "sy");
		} catch {
			first = /(.*?)[ \t]*\r?\n/sy;
			line = /[ \t]*(.*?)[ \t]*\r?\n/sy;
		}
		let match = first.exec(source);
		if (!match) return source;
		let res = match[1];
		let sep = " ";
		let pos = first.lastIndex;
		line.lastIndex = pos;
		while (match = line.exec(source)) {
			if (match[1] === "") if (sep === "\n") res += sep;
			else sep = "\n";
			else {
				res += sep + match[1];
				sep = " ";
			}
			pos = line.lastIndex;
		}
		const last = /[ \t]*(.*)/sy;
		last.lastIndex = pos;
		match = last.exec(source);
		return res + sep + (match?.[1] ?? "");
	}
	function doubleQuotedValue(source, onError) {
		let res = "";
		for (let i = 1; i < source.length - 1; ++i) {
			const ch = source[i];
			if (ch === "\r" && source[i + 1] === "\n") continue;
			if (ch === "\n") {
				const { fold, offset } = foldNewline(source, i);
				res += fold;
				i = offset;
			} else if (ch === "\\") {
				let next = source[++i];
				const cc = escapeCodes[next];
				if (cc) res += cc;
				else if (next === "\n") {
					next = source[i + 1];
					while (next === " " || next === "	") next = source[++i + 1];
				} else if (next === "\r" && source[i + 1] === "\n") {
					next = source[++i + 1];
					while (next === " " || next === "	") next = source[++i + 1];
				} else if (next === "x" || next === "u" || next === "U") {
					const length = next === "x" ? 2 : next === "u" ? 4 : 8;
					res += parseCharCode(source, i + 1, length, onError);
					i += length;
				} else {
					const raw = source.substr(i - 1, 2);
					onError(i - 1, "BAD_DQ_ESCAPE", `Invalid escape sequence ${raw}`);
					res += raw;
				}
			} else if (ch === " " || ch === "	") {
				const wsStart = i;
				let next = source[i + 1];
				while (next === " " || next === "	") next = source[++i + 1];
				if (next !== "\n" && !(next === "\r" && source[i + 2] === "\n")) res += i > wsStart ? source.slice(wsStart, i + 1) : ch;
			} else res += ch;
		}
		if (source[source.length - 1] !== "\"" || source.length === 1) onError(source.length, "MISSING_CHAR", "Missing closing \"quote");
		return res;
	}
	/**
	* Fold a single newline into a space, multiple newlines to N - 1 newlines.
	* Presumes `source[offset] === '\n'`
	*/
	function foldNewline(source, offset) {
		let fold = "";
		let ch = source[offset + 1];
		while (ch === " " || ch === "	" || ch === "\n" || ch === "\r") {
			if (ch === "\r" && source[offset + 2] !== "\n") break;
			if (ch === "\n") fold += "\n";
			offset += 1;
			ch = source[offset + 1];
		}
		if (!fold) fold = " ";
		return {
			fold,
			offset
		};
	}
	const escapeCodes = {
		"0": "\0",
		a: "\x07",
		b: "\b",
		e: "\x1B",
		f: "\f",
		n: "\n",
		r: "\r",
		t: "	",
		v: "\v",
		N: "",
		_: "\xA0",
		L: "\u2028",
		P: "\u2029",
		" ": " ",
		"\"": "\"",
		"/": "/",
		"\\": "\\",
		"	": "	"
	};
	function parseCharCode(source, offset, length, onError) {
		const cc = source.substr(offset, length);
		const code = cc.length === length && /^[0-9a-fA-F]+$/.test(cc) ? parseInt(cc, 16) : NaN;
		try {
			return String.fromCodePoint(code);
		} catch {
			const raw = source.substr(offset - 2, length + 2);
			onError(offset - 2, "BAD_DQ_ESCAPE", `Invalid escape sequence ${raw}`);
			return raw;
		}
	}
	exports.resolveFlowScalar = resolveFlowScalar;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/compose/compose-scalar.js
var require_compose_scalar = /* @__PURE__ */ __commonJSMin(((exports) => {
	var identity = require_identity();
	var Scalar = require_Scalar();
	var resolveBlockScalar = require_resolve_block_scalar();
	var resolveFlowScalar = require_resolve_flow_scalar();
	function composeScalar(ctx, token, tagToken, onError) {
		const { value, type, comment, range } = token.type === "block-scalar" ? resolveBlockScalar.resolveBlockScalar(ctx, token, onError) : resolveFlowScalar.resolveFlowScalar(token, ctx.options.strict, onError);
		const tagName = tagToken ? ctx.directives.tagName(tagToken.source, (msg) => onError(tagToken, "TAG_RESOLVE_FAILED", msg)) : null;
		let tag;
		if (ctx.options.stringKeys && ctx.atKey) tag = ctx.schema[identity.SCALAR];
		else if (tagName) tag = findScalarTagByName(ctx.schema, value, tagName, tagToken, onError);
		else if (token.type === "scalar") tag = findScalarTagByTest(ctx, value, token, onError);
		else tag = ctx.schema[identity.SCALAR];
		let scalar;
		try {
			const res = tag.resolve(value, (msg) => onError(tagToken ?? token, "TAG_RESOLVE_FAILED", msg), ctx.options);
			scalar = identity.isScalar(res) ? res : new Scalar.Scalar(res);
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error);
			onError(tagToken ?? token, "TAG_RESOLVE_FAILED", msg);
			scalar = new Scalar.Scalar(value);
		}
		scalar.range = range;
		scalar.source = value;
		if (type) scalar.type = type;
		if (tagName) scalar.tag = tagName;
		if (tag.format) scalar.format = tag.format;
		if (comment) scalar.comment = comment;
		return scalar;
	}
	function findScalarTagByName(schema, value, tagName, tagToken, onError) {
		if (tagName === "!") return schema[identity.SCALAR];
		const matchWithTest = [];
		for (const tag of schema.tags) if (!tag.collection && tag.tag === tagName) if (tag.default && tag.test) matchWithTest.push(tag);
		else return tag;
		for (const tag of matchWithTest) if (tag.test?.test(value)) return tag;
		const kt = schema.knownTags[tagName];
		if (kt && !kt.collection) {
			schema.tags.push(Object.assign({}, kt, {
				default: false,
				test: void 0
			}));
			return kt;
		}
		onError(tagToken, "TAG_RESOLVE_FAILED", `Unresolved tag: ${tagName}`, tagName !== "tag:yaml.org,2002:str");
		return schema[identity.SCALAR];
	}
	function findScalarTagByTest({ atKey, directives, schema }, value, token, onError) {
		const tag = schema.tags.find((tag) => (tag.default === true || atKey && tag.default === "key") && tag.test?.test(value)) || schema[identity.SCALAR];
		if (schema.compat) {
			const compat = schema.compat.find((tag) => tag.default && tag.test?.test(value)) ?? schema[identity.SCALAR];
			if (tag.tag !== compat.tag) onError(token, "TAG_RESOLVE_FAILED", `Value may be parsed as either ${directives.tagString(tag.tag)} or ${directives.tagString(compat.tag)}`, true);
		}
		return tag;
	}
	exports.composeScalar = composeScalar;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/compose/util-empty-scalar-position.js
var require_util_empty_scalar_position = /* @__PURE__ */ __commonJSMin(((exports) => {
	function emptyScalarPosition(offset, before, pos) {
		if (before) {
			pos ?? (pos = before.length);
			for (let i = pos - 1; i >= 0; --i) {
				let st = before[i];
				switch (st.type) {
					case "space":
					case "comment":
					case "newline":
						offset -= st.source.length;
						continue;
				}
				st = before[++i];
				while (st?.type === "space") {
					offset += st.source.length;
					st = before[++i];
				}
				break;
			}
		}
		return offset;
	}
	exports.emptyScalarPosition = emptyScalarPosition;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/compose/compose-node.js
var require_compose_node = /* @__PURE__ */ __commonJSMin(((exports) => {
	var Alias = require_Alias();
	var identity = require_identity();
	var composeCollection = require_compose_collection();
	var composeScalar = require_compose_scalar();
	var resolveEnd = require_resolve_end();
	var utilEmptyScalarPosition = require_util_empty_scalar_position();
	const CN = {
		composeNode,
		composeEmptyNode
	};
	function composeNode(ctx, token, props, onError) {
		const atKey = ctx.atKey;
		const { spaceBefore, comment, anchor, tag } = props;
		let node;
		let isSrcToken = true;
		switch (token.type) {
			case "alias":
				node = composeAlias(ctx, token, onError);
				if (anchor || tag) onError(token, "ALIAS_PROPS", "An alias node must not specify any properties");
				break;
			case "scalar":
			case "single-quoted-scalar":
			case "double-quoted-scalar":
			case "block-scalar":
				node = composeScalar.composeScalar(ctx, token, tag, onError);
				if (anchor) node.anchor = anchor.source.substring(1);
				break;
			case "block-map":
			case "block-seq":
			case "flow-collection":
				try {
					node = composeCollection.composeCollection(CN, ctx, token, props, onError);
					if (anchor) node.anchor = anchor.source.substring(1);
				} catch (error) {
					onError(token, "RESOURCE_EXHAUSTION", error instanceof Error ? error.message : String(error));
				}
				break;
			default:
				onError(token, "UNEXPECTED_TOKEN", token.type === "error" ? token.message : `Unsupported token (type: ${token.type})`);
				isSrcToken = false;
		}
		node ?? (node = composeEmptyNode(ctx, token.offset, void 0, null, props, onError));
		if (anchor && node.anchor === "") onError(anchor, "BAD_ALIAS", "Anchor cannot be an empty string");
		if (atKey && ctx.options.stringKeys && (!identity.isScalar(node) || typeof node.value !== "string" || node.tag && node.tag !== "tag:yaml.org,2002:str")) onError(tag ?? token, "NON_STRING_KEY", "With stringKeys, all keys must be strings");
		if (spaceBefore) node.spaceBefore = true;
		if (comment) if (token.type === "scalar" && token.source === "") node.comment = comment;
		else node.commentBefore = comment;
		if (ctx.options.keepSourceTokens && isSrcToken) node.srcToken = token;
		return node;
	}
	function composeEmptyNode(ctx, offset, before, pos, { spaceBefore, comment, anchor, tag, end }, onError) {
		const token = {
			type: "scalar",
			offset: utilEmptyScalarPosition.emptyScalarPosition(offset, before, pos),
			indent: -1,
			source: ""
		};
		const node = composeScalar.composeScalar(ctx, token, tag, onError);
		if (anchor) {
			node.anchor = anchor.source.substring(1);
			if (node.anchor === "") onError(anchor, "BAD_ALIAS", "Anchor cannot be an empty string");
		}
		if (spaceBefore) node.spaceBefore = true;
		if (comment) {
			node.comment = comment;
			node.range[2] = end;
		}
		return node;
	}
	function composeAlias({ options }, { offset, source, end }, onError) {
		const alias = new Alias.Alias(source.substring(1));
		if (alias.source === "") onError(offset, "BAD_ALIAS", "Alias cannot be an empty string");
		if (alias.source.endsWith(":")) onError(offset + source.length - 1, "BAD_ALIAS", "Alias ending in : is ambiguous", true);
		const valueEnd = offset + source.length;
		const re = resolveEnd.resolveEnd(end, valueEnd, options.strict, onError);
		alias.range = [
			offset,
			valueEnd,
			re.offset
		];
		if (re.comment) alias.comment = re.comment;
		return alias;
	}
	exports.composeEmptyNode = composeEmptyNode;
	exports.composeNode = composeNode;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/compose/compose-doc.js
var require_compose_doc = /* @__PURE__ */ __commonJSMin(((exports) => {
	var Document = require_Document();
	var composeNode = require_compose_node();
	var resolveEnd = require_resolve_end();
	var resolveProps = require_resolve_props();
	function composeDoc(options, directives, { offset, start, value, end }, onError) {
		const opts = Object.assign({ _directives: directives }, options);
		const doc = new Document.Document(void 0, opts);
		const ctx = {
			atKey: false,
			atRoot: true,
			directives: doc.directives,
			options: doc.options,
			schema: doc.schema
		};
		const props = resolveProps.resolveProps(start, {
			indicator: "doc-start",
			next: value ?? end?.[0],
			offset,
			onError,
			parentIndent: 0,
			startOnNewline: true
		});
		if (props.found) {
			doc.directives.docStart = true;
			if (value && (value.type === "block-map" || value.type === "block-seq") && !props.hasNewline) onError(props.end, "MISSING_CHAR", "Block collection cannot start on same line with directives-end marker");
		}
		doc.contents = value ? composeNode.composeNode(ctx, value, props, onError) : composeNode.composeEmptyNode(ctx, props.end, start, null, props, onError);
		const contentEnd = doc.contents.range[2];
		const re = resolveEnd.resolveEnd(end, contentEnd, false, onError);
		if (re.comment) doc.comment = re.comment;
		doc.range = [
			offset,
			contentEnd,
			re.offset
		];
		return doc;
	}
	exports.composeDoc = composeDoc;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/compose/composer.js
var require_composer = /* @__PURE__ */ __commonJSMin(((exports) => {
	var node_process$1 = __require("process");
	var directives = require_directives();
	var Document = require_Document();
	var errors = require_errors();
	var identity = require_identity();
	var composeDoc = require_compose_doc();
	var resolveEnd = require_resolve_end();
	function getErrorPos(src) {
		if (typeof src === "number") return [src, src + 1];
		if (Array.isArray(src)) return src.length === 2 ? src : [src[0], src[1]];
		const { offset, source } = src;
		return [offset, offset + (typeof source === "string" ? source.length : 1)];
	}
	function parsePrelude(prelude) {
		let comment = "";
		let atComment = false;
		let afterEmptyLine = false;
		for (let i = 0; i < prelude.length; ++i) {
			const source = prelude[i];
			switch (source[0]) {
				case "#":
					comment += (comment === "" ? "" : afterEmptyLine ? "\n\n" : "\n") + (source.substring(1) || " ");
					atComment = true;
					afterEmptyLine = false;
					break;
				case "%":
					if (prelude[i + 1]?.[0] !== "#") i += 1;
					atComment = false;
					break;
				default:
					if (!atComment) afterEmptyLine = true;
					atComment = false;
			}
		}
		return {
			comment,
			afterEmptyLine
		};
	}
	/**
	* Compose a stream of CST nodes into a stream of YAML Documents.
	*
	* ```ts
	* import { Composer, Parser } from 'yaml'
	*
	* const src: string = ...
	* const tokens = new Parser().parse(src)
	* const docs = new Composer().compose(tokens)
	* ```
	*/
	var Composer = class {
		constructor(options = {}) {
			this.doc = null;
			this.atDirectives = false;
			this.prelude = [];
			this.errors = [];
			this.warnings = [];
			this.onError = (source, code, message, warning) => {
				const pos = getErrorPos(source);
				if (warning) this.warnings.push(new errors.YAMLWarning(pos, code, message));
				else this.errors.push(new errors.YAMLParseError(pos, code, message));
			};
			this.directives = new directives.Directives({ version: options.version || "1.2" });
			this.options = options;
		}
		decorate(doc, afterDoc) {
			const { comment, afterEmptyLine } = parsePrelude(this.prelude);
			if (comment) {
				const dc = doc.contents;
				if (afterDoc) doc.comment = doc.comment ? `${doc.comment}\n${comment}` : comment;
				else if (afterEmptyLine || doc.directives.docStart || !dc) doc.commentBefore = comment;
				else if (identity.isCollection(dc) && !dc.flow && dc.items.length > 0) {
					let it = dc.items[0];
					if (identity.isPair(it)) it = it.key;
					const cb = it.commentBefore;
					it.commentBefore = cb ? `${comment}\n${cb}` : comment;
				} else {
					const cb = dc.commentBefore;
					dc.commentBefore = cb ? `${comment}\n${cb}` : comment;
				}
			}
			if (afterDoc) {
				for (let i = 0; i < this.errors.length; ++i) doc.errors.push(this.errors[i]);
				for (let i = 0; i < this.warnings.length; ++i) doc.warnings.push(this.warnings[i]);
			} else {
				doc.errors = this.errors;
				doc.warnings = this.warnings;
			}
			this.prelude = [];
			this.errors = [];
			this.warnings = [];
		}
		/**
		* Current stream status information.
		*
		* Mostly useful at the end of input for an empty stream.
		*/
		streamInfo() {
			return {
				comment: parsePrelude(this.prelude).comment,
				directives: this.directives,
				errors: this.errors,
				warnings: this.warnings
			};
		}
		/**
		* Compose tokens into documents.
		*
		* @param forceDoc - If the stream contains no document, still emit a final document including any comments and directives that would be applied to a subsequent document.
		* @param endOffset - Should be set if `forceDoc` is also set, to set the document range end and to indicate errors correctly.
		*/
		*compose(tokens, forceDoc = false, endOffset = -1) {
			for (const token of tokens) yield* this.next(token);
			yield* this.end(forceDoc, endOffset);
		}
		/** Advance the composer by one CST token. */
		*next(token) {
			if (node_process$1.env.LOG_STREAM) console.dir(token, { depth: null });
			switch (token.type) {
				case "directive":
					this.directives.add(token.source, (offset, message, warning) => {
						const pos = getErrorPos(token);
						pos[0] += offset;
						this.onError(pos, "BAD_DIRECTIVE", message, warning);
					});
					this.prelude.push(token.source);
					this.atDirectives = true;
					break;
				case "document": {
					const doc = composeDoc.composeDoc(this.options, this.directives, token, this.onError);
					if (this.atDirectives && !doc.directives.docStart) this.onError(token, "MISSING_CHAR", "Missing directives-end/doc-start indicator line");
					this.decorate(doc, false);
					if (this.doc) yield this.doc;
					this.doc = doc;
					this.atDirectives = false;
					break;
				}
				case "byte-order-mark":
				case "space": break;
				case "comment":
				case "newline":
					this.prelude.push(token.source);
					break;
				case "error": {
					const msg = token.source ? `${token.message}: ${JSON.stringify(token.source)}` : token.message;
					const error = new errors.YAMLParseError(getErrorPos(token), "UNEXPECTED_TOKEN", msg);
					if (this.atDirectives || !this.doc) this.errors.push(error);
					else this.doc.errors.push(error);
					break;
				}
				case "doc-end": {
					if (!this.doc) {
						this.errors.push(new errors.YAMLParseError(getErrorPos(token), "UNEXPECTED_TOKEN", "Unexpected doc-end without preceding document"));
						break;
					}
					this.doc.directives.docEnd = true;
					const end = resolveEnd.resolveEnd(token.end, token.offset + token.source.length, this.doc.options.strict, this.onError);
					this.decorate(this.doc, true);
					if (end.comment) {
						const dc = this.doc.comment;
						this.doc.comment = dc ? `${dc}\n${end.comment}` : end.comment;
					}
					this.doc.range[2] = end.offset;
					break;
				}
				default: this.errors.push(new errors.YAMLParseError(getErrorPos(token), "UNEXPECTED_TOKEN", `Unsupported token ${token.type}`));
			}
		}
		/**
		* Call at end of input to yield any remaining document.
		*
		* @param forceDoc - If the stream contains no document, still emit a final document including any comments and directives that would be applied to a subsequent document.
		* @param endOffset - Should be set if `forceDoc` is also set, to set the document range end and to indicate errors correctly.
		*/
		*end(forceDoc = false, endOffset = -1) {
			if (this.doc) {
				this.decorate(this.doc, true);
				yield this.doc;
				this.doc = null;
			} else if (forceDoc) {
				const opts = Object.assign({ _directives: this.directives }, this.options);
				const doc = new Document.Document(void 0, opts);
				if (this.atDirectives) this.onError(endOffset, "MISSING_CHAR", "Missing directives-end indicator line");
				doc.range = [
					0,
					endOffset,
					endOffset
				];
				this.decorate(doc, false);
				yield doc;
			}
		}
	};
	exports.Composer = Composer;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/parse/cst-scalar.js
var require_cst_scalar = /* @__PURE__ */ __commonJSMin(((exports) => {
	var resolveBlockScalar = require_resolve_block_scalar();
	var resolveFlowScalar = require_resolve_flow_scalar();
	var errors = require_errors();
	var stringifyString = require_stringifyString();
	function resolveAsScalar(token, strict = true, onError) {
		if (token) {
			const _onError = (pos, code, message) => {
				const offset = typeof pos === "number" ? pos : Array.isArray(pos) ? pos[0] : pos.offset;
				if (onError) onError(offset, code, message);
				else throw new errors.YAMLParseError([offset, offset + 1], code, message);
			};
			switch (token.type) {
				case "scalar":
				case "single-quoted-scalar":
				case "double-quoted-scalar": return resolveFlowScalar.resolveFlowScalar(token, strict, _onError);
				case "block-scalar": return resolveBlockScalar.resolveBlockScalar({ options: { strict } }, token, _onError);
			}
		}
		return null;
	}
	/**
	* Create a new scalar token with `value`
	*
	* Values that represent an actual string but may be parsed as a different type should use a `type` other than `'PLAIN'`,
	* as this function does not support any schema operations and won't check for such conflicts.
	*
	* @param value The string representation of the value, which will have its content properly indented.
	* @param context.end Comments and whitespace after the end of the value, or after the block scalar header. If undefined, a newline will be added.
	* @param context.implicitKey Being within an implicit key may affect the resolved type of the token's value.
	* @param context.indent The indent level of the token.
	* @param context.inFlow Is this scalar within a flow collection? This may affect the resolved type of the token's value.
	* @param context.offset The offset position of the token.
	* @param context.type The preferred type of the scalar token. If undefined, the previous type of the `token` will be used, defaulting to `'PLAIN'`.
	*/
	function createScalarToken(value, context) {
		const { implicitKey = false, indent, inFlow = false, offset = -1, type = "PLAIN" } = context;
		const source = stringifyString.stringifyString({
			type,
			value
		}, {
			implicitKey,
			indent: indent > 0 ? " ".repeat(indent) : "",
			inFlow,
			options: {
				blockQuote: true,
				lineWidth: -1
			}
		});
		const end = context.end ?? [{
			type: "newline",
			offset: -1,
			indent,
			source: "\n"
		}];
		switch (source[0]) {
			case "|":
			case ">": {
				const he = source.indexOf("\n");
				const head = source.substring(0, he);
				const body = source.substring(he + 1) + "\n";
				const props = [{
					type: "block-scalar-header",
					offset,
					indent,
					source: head
				}];
				if (!addEndtoBlockProps(props, end)) props.push({
					type: "newline",
					offset: -1,
					indent,
					source: "\n"
				});
				return {
					type: "block-scalar",
					offset,
					indent,
					props,
					source: body
				};
			}
			case "\"": return {
				type: "double-quoted-scalar",
				offset,
				indent,
				source,
				end
			};
			case "'": return {
				type: "single-quoted-scalar",
				offset,
				indent,
				source,
				end
			};
			default: return {
				type: "scalar",
				offset,
				indent,
				source,
				end
			};
		}
	}
	/**
	* Set the value of `token` to the given string `value`, overwriting any previous contents and type that it may have.
	*
	* Best efforts are made to retain any comments previously associated with the `token`,
	* though all contents within a collection's `items` will be overwritten.
	*
	* Values that represent an actual string but may be parsed as a different type should use a `type` other than `'PLAIN'`,
	* as this function does not support any schema operations and won't check for such conflicts.
	*
	* @param token Any token. If it does not include an `indent` value, the value will be stringified as if it were an implicit key.
	* @param value The string representation of the value, which will have its content properly indented.
	* @param context.afterKey In most cases, values after a key should have an additional level of indentation.
	* @param context.implicitKey Being within an implicit key may affect the resolved type of the token's value.
	* @param context.inFlow Being within a flow collection may affect the resolved type of the token's value.
	* @param context.type The preferred type of the scalar token. If undefined, the previous type of the `token` will be used, defaulting to `'PLAIN'`.
	*/
	function setScalarValue(token, value, context = {}) {
		let { afterKey = false, implicitKey = false, inFlow = false, type } = context;
		let indent = "indent" in token ? token.indent : null;
		if (afterKey && typeof indent === "number") indent += 2;
		if (!type) switch (token.type) {
			case "single-quoted-scalar":
				type = "QUOTE_SINGLE";
				break;
			case "double-quoted-scalar":
				type = "QUOTE_DOUBLE";
				break;
			case "block-scalar": {
				const header = token.props[0];
				if (header.type !== "block-scalar-header") throw new Error("Invalid block scalar header");
				type = header.source[0] === ">" ? "BLOCK_FOLDED" : "BLOCK_LITERAL";
				break;
			}
			default: type = "PLAIN";
		}
		const source = stringifyString.stringifyString({
			type,
			value
		}, {
			implicitKey: implicitKey || indent === null,
			indent: indent !== null && indent > 0 ? " ".repeat(indent) : "",
			inFlow,
			options: {
				blockQuote: true,
				lineWidth: -1
			}
		});
		switch (source[0]) {
			case "|":
			case ">":
				setBlockScalarValue(token, source);
				break;
			case "\"":
				setFlowScalarValue(token, source, "double-quoted-scalar");
				break;
			case "'":
				setFlowScalarValue(token, source, "single-quoted-scalar");
				break;
			default: setFlowScalarValue(token, source, "scalar");
		}
	}
	function setBlockScalarValue(token, source) {
		const he = source.indexOf("\n");
		const head = source.substring(0, he);
		const body = source.substring(he + 1) + "\n";
		if (token.type === "block-scalar") {
			const header = token.props[0];
			if (header.type !== "block-scalar-header") throw new Error("Invalid block scalar header");
			header.source = head;
			token.source = body;
		} else {
			const { offset } = token;
			const indent = "indent" in token ? token.indent : -1;
			const props = [{
				type: "block-scalar-header",
				offset,
				indent,
				source: head
			}];
			if (!addEndtoBlockProps(props, "end" in token ? token.end : void 0)) props.push({
				type: "newline",
				offset: -1,
				indent,
				source: "\n"
			});
			for (const key of Object.keys(token)) if (key !== "type" && key !== "offset") delete token[key];
			Object.assign(token, {
				type: "block-scalar",
				indent,
				props,
				source: body
			});
		}
	}
	/** @returns `true` if last token is a newline */
	function addEndtoBlockProps(props, end) {
		if (end) for (const st of end) switch (st.type) {
			case "space":
			case "comment":
				props.push(st);
				break;
			case "newline":
				props.push(st);
				return true;
		}
		return false;
	}
	function setFlowScalarValue(token, source, type) {
		switch (token.type) {
			case "scalar":
			case "double-quoted-scalar":
			case "single-quoted-scalar":
				token.type = type;
				token.source = source;
				break;
			case "block-scalar": {
				const end = token.props.slice(1);
				let oa = source.length;
				if (token.props[0].type === "block-scalar-header") oa -= token.props[0].source.length;
				for (const tok of end) tok.offset += oa;
				delete token.props;
				Object.assign(token, {
					type,
					source,
					end
				});
				break;
			}
			case "block-map":
			case "block-seq": {
				const nl = {
					type: "newline",
					offset: token.offset + source.length,
					indent: token.indent,
					source: "\n"
				};
				delete token.items;
				Object.assign(token, {
					type,
					source,
					end: [nl]
				});
				break;
			}
			default: {
				const indent = "indent" in token ? token.indent : -1;
				const end = "end" in token && Array.isArray(token.end) ? token.end.filter((st) => st.type === "space" || st.type === "comment" || st.type === "newline") : [];
				for (const key of Object.keys(token)) if (key !== "type" && key !== "offset") delete token[key];
				Object.assign(token, {
					type,
					indent,
					source,
					end
				});
			}
		}
	}
	exports.createScalarToken = createScalarToken;
	exports.resolveAsScalar = resolveAsScalar;
	exports.setScalarValue = setScalarValue;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/parse/cst-stringify.js
var require_cst_stringify = /* @__PURE__ */ __commonJSMin(((exports) => {
	/**
	* Stringify a CST document, token, or collection item
	*
	* Fair warning: This applies no validation whatsoever, and
	* simply concatenates the sources in their logical order.
	*/
	const stringify = (cst) => "type" in cst ? stringifyToken(cst) : stringifyItem(cst);
	function stringifyToken(token) {
		switch (token.type) {
			case "block-scalar": {
				let res = "";
				for (const tok of token.props) res += stringifyToken(tok);
				return res + token.source;
			}
			case "block-map":
			case "block-seq": {
				let res = "";
				for (const item of token.items) res += stringifyItem(item);
				return res;
			}
			case "flow-collection": {
				let res = token.start.source;
				for (const item of token.items) res += stringifyItem(item);
				for (const st of token.end) res += st.source;
				return res;
			}
			case "document": {
				let res = stringifyItem(token);
				if (token.end) for (const st of token.end) res += st.source;
				return res;
			}
			default: {
				let res = token.source;
				if ("end" in token && token.end) for (const st of token.end) res += st.source;
				return res;
			}
		}
	}
	function stringifyItem({ start, key, sep, value }) {
		let res = "";
		for (const st of start) res += st.source;
		if (key) res += stringifyToken(key);
		if (sep) for (const st of sep) res += st.source;
		if (value) res += stringifyToken(value);
		return res;
	}
	exports.stringify = stringify;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/parse/cst-visit.js
var require_cst_visit = /* @__PURE__ */ __commonJSMin(((exports) => {
	const BREAK = Symbol("break visit");
	const SKIP = Symbol("skip children");
	const REMOVE = Symbol("remove item");
	/**
	* Apply a visitor to a CST document or item.
	*
	* Walks through the tree (depth-first) starting from the root, calling a
	* `visitor` function with two arguments when entering each item:
	*   - `item`: The current item, which included the following members:
	*     - `start: SourceToken[]` – Source tokens before the key or value,
	*       possibly including its anchor or tag.
	*     - `key?: Token | null` – Set for pair values. May then be `null`, if
	*       the key before the `:` separator is empty.
	*     - `sep?: SourceToken[]` – Source tokens between the key and the value,
	*       which should include the `:` map value indicator if `value` is set.
	*     - `value?: Token` – The value of a sequence item, or of a map pair.
	*   - `path`: The steps from the root to the current node, as an array of
	*     `['key' | 'value', number]` tuples.
	*
	* The return value of the visitor may be used to control the traversal:
	*   - `undefined` (default): Do nothing and continue
	*   - `visit.SKIP`: Do not visit the children of this token, continue with
	*      next sibling
	*   - `visit.BREAK`: Terminate traversal completely
	*   - `visit.REMOVE`: Remove the current item, then continue with the next one
	*   - `number`: Set the index of the next step. This is useful especially if
	*     the index of the current token has changed.
	*   - `function`: Define the next visitor for this item. After the original
	*     visitor is called on item entry, next visitors are called after handling
	*     a non-empty `key` and when exiting the item.
	*/
	function visit(cst, visitor) {
		if ("type" in cst && cst.type === "document") cst = {
			start: cst.start,
			value: cst.value
		};
		_visit(Object.freeze([]), cst, visitor);
	}
	/** Terminate visit traversal completely */
	visit.BREAK = BREAK;
	/** Do not visit the children of the current item */
	visit.SKIP = SKIP;
	/** Remove the current item */
	visit.REMOVE = REMOVE;
	/** Find the item at `path` from `cst` as the root */
	visit.itemAtPath = (cst, path) => {
		let item = cst;
		for (const [field, index] of path) {
			const tok = item?.[field];
			if (tok && "items" in tok) item = tok.items[index];
			else return void 0;
		}
		return item;
	};
	/**
	* Get the immediate parent collection of the item at `path` from `cst` as the root.
	*
	* Throws an error if the collection is not found, which should never happen if the item itself exists.
	*/
	visit.parentCollection = (cst, path) => {
		const parent = visit.itemAtPath(cst, path.slice(0, -1));
		const field = path[path.length - 1][0];
		const coll = parent?.[field];
		if (coll && "items" in coll) return coll;
		throw new Error("Parent collection not found");
	};
	function _visit(path, item, visitor) {
		let ctrl = visitor(item, path);
		if (typeof ctrl === "symbol") return ctrl;
		for (const field of ["key", "value"]) {
			const token = item[field];
			if (token && "items" in token) {
				for (let i = 0; i < token.items.length; ++i) {
					const ci = _visit(Object.freeze(path.concat([[field, i]])), token.items[i], visitor);
					if (typeof ci === "number") i = ci - 1;
					else if (ci === BREAK) return BREAK;
					else if (ci === REMOVE) {
						token.items.splice(i, 1);
						i -= 1;
					}
				}
				if (typeof ctrl === "function" && field === "key") ctrl = ctrl(item, path);
			}
		}
		return typeof ctrl === "function" ? ctrl(item, path) : ctrl;
	}
	exports.visit = visit;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/parse/cst.js
var require_cst = /* @__PURE__ */ __commonJSMin(((exports) => {
	var cstScalar = require_cst_scalar();
	var cstStringify = require_cst_stringify();
	var cstVisit = require_cst_visit();
	/** The byte order mark */
	const BOM = "﻿";
	/** Start of doc-mode */
	const DOCUMENT = "";
	/** Unexpected end of flow-mode */
	const FLOW_END = "";
	/** Next token is a scalar value */
	const SCALAR = "";
	/** @returns `true` if `token` is a flow or block collection */
	const isCollection = (token) => !!token && "items" in token;
	/** @returns `true` if `token` is a flow or block scalar; not an alias */
	const isScalar = (token) => !!token && (token.type === "scalar" || token.type === "single-quoted-scalar" || token.type === "double-quoted-scalar" || token.type === "block-scalar");
	/* istanbul ignore next */
	/** Get a printable representation of a lexer token */
	function prettyToken(token) {
		switch (token) {
			case BOM: return "<BOM>";
			case DOCUMENT: return "<DOC>";
			case FLOW_END: return "<FLOW_END>";
			case SCALAR: return "<SCALAR>";
			default: return JSON.stringify(token);
		}
	}
	/** Identify the type of a lexer token. May return `null` for unknown tokens. */
	function tokenType(source) {
		switch (source) {
			case BOM: return "byte-order-mark";
			case DOCUMENT: return "doc-mode";
			case FLOW_END: return "flow-error-end";
			case SCALAR: return "scalar";
			case "---": return "doc-start";
			case "...": return "doc-end";
			case "":
			case "\n":
			case "\r\n": return "newline";
			case "-": return "seq-item-ind";
			case "?": return "explicit-key-ind";
			case ":": return "map-value-ind";
			case "{": return "flow-map-start";
			case "}": return "flow-map-end";
			case "[": return "flow-seq-start";
			case "]": return "flow-seq-end";
			case ",": return "comma";
		}
		switch (source[0]) {
			case " ":
			case "	": return "space";
			case "#": return "comment";
			case "%": return "directive-line";
			case "*": return "alias";
			case "&": return "anchor";
			case "!": return "tag";
			case "'": return "single-quoted-scalar";
			case "\"": return "double-quoted-scalar";
			case "|":
			case ">": return "block-scalar-header";
		}
		return null;
	}
	exports.createScalarToken = cstScalar.createScalarToken;
	exports.resolveAsScalar = cstScalar.resolveAsScalar;
	exports.setScalarValue = cstScalar.setScalarValue;
	exports.stringify = cstStringify.stringify;
	exports.visit = cstVisit.visit;
	exports.BOM = BOM;
	exports.DOCUMENT = DOCUMENT;
	exports.FLOW_END = FLOW_END;
	exports.SCALAR = SCALAR;
	exports.isCollection = isCollection;
	exports.isScalar = isScalar;
	exports.prettyToken = prettyToken;
	exports.tokenType = tokenType;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/parse/lexer.js
var require_lexer = /* @__PURE__ */ __commonJSMin(((exports) => {
	var cst = require_cst();
	function isEmpty(ch) {
		switch (ch) {
			case void 0:
			case " ":
			case "\n":
			case "\r":
			case "	": return true;
			default: return false;
		}
	}
	const hexDigits = /* @__PURE__ */ new Set("0123456789ABCDEFabcdef");
	const tagChars = /* @__PURE__ */ new Set("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-#;/?:@&=+$_.!~*'()");
	const flowIndicatorChars = /* @__PURE__ */ new Set(",[]{}");
	const invalidAnchorChars = /* @__PURE__ */ new Set(" ,[]{}\n\r	");
	const isNotAnchorChar = (ch) => !ch || invalidAnchorChars.has(ch);
	/**
	* Splits an input string into lexical tokens, i.e. smaller strings that are
	* easily identifiable by `tokens.tokenType()`.
	*
	* Lexing starts always in a "stream" context. Incomplete input may be buffered
	* until a complete token can be emitted.
	*
	* In addition to slices of the original input, the following control characters
	* may also be emitted:
	*
	* - `\x02` (Start of Text): A document starts with the next token
	* - `\x18` (Cancel): Unexpected end of flow-mode (indicates an error)
	* - `\x1f` (Unit Separator): Next token is a scalar value
	* - `\u{FEFF}` (Byte order mark): Emitted separately outside documents
	*/
	var Lexer = class {
		constructor() {
			/**
			* Flag indicating whether the end of the current buffer marks the end of
			* all input
			*/
			this.atEnd = false;
			/**
			* Explicit indent set in block scalar header, as an offset from the current
			* minimum indent, so e.g. set to 1 from a header `|2+`. Set to -1 if not
			* explicitly set.
			*/
			this.blockScalarIndent = -1;
			/**
			* Block scalars that include a + (keep) chomping indicator in their header
			* include trailing empty lines, which are otherwise excluded from the
			* scalar's contents.
			*/
			this.blockScalarKeep = false;
			/** Current input */
			this.buffer = "";
			/**
			* Flag noting whether the map value indicator : can immediately follow this
			* node within a flow context.
			*/
			this.flowKey = false;
			/** Count of surrounding flow collection levels. */
			this.flowLevel = 0;
			/**
			* Minimum level of indentation required for next lines to be parsed as a
			* part of the current scalar value.
			*/
			this.indentNext = 0;
			/** Indentation level of the current line. */
			this.indentValue = 0;
			/** Position of the next \n character. */
			this.lineEndPos = null;
			/** Stores the state of the lexer if reaching the end of incpomplete input */
			this.next = null;
			/** A pointer to `buffer`; the current position of the lexer. */
			this.pos = 0;
		}
		/**
		* Generate YAML tokens from the `source` string. If `incomplete`,
		* a part of the last line may be left as a buffer for the next call.
		*
		* @returns A generator of lexical tokens
		*/
		*lex(source, incomplete = false) {
			if (source) {
				if (typeof source !== "string") throw TypeError("source is not a string");
				this.buffer = this.buffer ? this.buffer + source : source;
				this.lineEndPos = null;
			}
			this.atEnd = !incomplete;
			let next = this.next ?? "stream";
			while (next && (incomplete || this.hasChars(1))) next = yield* this.parseNext(next);
		}
		atLineEnd() {
			let i = this.pos;
			let ch = this.buffer[i];
			while (ch === " " || ch === "	") ch = this.buffer[++i];
			if (!ch || ch === "#" || ch === "\n") return true;
			if (ch === "\r") return this.buffer[i + 1] === "\n";
			return false;
		}
		charAt(n) {
			return this.buffer[this.pos + n];
		}
		continueScalar(offset) {
			let ch = this.buffer[offset];
			if (this.indentNext > 0) {
				let indent = 0;
				while (ch === " ") ch = this.buffer[++indent + offset];
				if (ch === "\r") {
					const next = this.buffer[indent + offset + 1];
					if (next === "\n" || !next && !this.atEnd) return offset + indent + 1;
				}
				return ch === "\n" || indent >= this.indentNext || !ch && !this.atEnd ? offset + indent : -1;
			}
			if (ch === "-" || ch === ".") {
				const dt = this.buffer.substr(offset, 3);
				if ((dt === "---" || dt === "...") && isEmpty(this.buffer[offset + 3])) return -1;
			}
			return offset;
		}
		getLine() {
			let end = this.lineEndPos;
			if (typeof end !== "number" || end !== -1 && end < this.pos) {
				end = this.buffer.indexOf("\n", this.pos);
				this.lineEndPos = end;
			}
			if (end === -1) return this.atEnd ? this.buffer.substring(this.pos) : null;
			if (this.buffer[end - 1] === "\r") end -= 1;
			return this.buffer.substring(this.pos, end);
		}
		hasChars(n) {
			return this.pos + n <= this.buffer.length;
		}
		setNext(state) {
			this.buffer = this.buffer.substring(this.pos);
			this.pos = 0;
			this.lineEndPos = null;
			this.next = state;
			return null;
		}
		peek(n) {
			return this.buffer.substr(this.pos, n);
		}
		*parseNext(next) {
			switch (next) {
				case "stream": return yield* this.parseStream();
				case "line-start": return yield* this.parseLineStart();
				case "block-start": return yield* this.parseBlockStart();
				case "doc": return yield* this.parseDocument();
				case "flow": return yield* this.parseFlowCollection();
				case "quoted-scalar": return yield* this.parseQuotedScalar();
				case "block-scalar": return yield* this.parseBlockScalar();
				case "plain-scalar": return yield* this.parsePlainScalar();
			}
		}
		*parseStream() {
			let line = this.getLine();
			if (line === null) return this.setNext("stream");
			if (line[0] === cst.BOM) {
				yield* this.pushCount(1);
				line = line.substring(1);
			}
			if (line[0] === "%") {
				let dirEnd = line.length;
				let cs = line.indexOf("#");
				while (cs !== -1) {
					const ch = line[cs - 1];
					if (ch === " " || ch === "	") {
						dirEnd = cs - 1;
						break;
					} else cs = line.indexOf("#", cs + 1);
				}
				while (true) {
					const ch = line[dirEnd - 1];
					if (ch === " " || ch === "	") dirEnd -= 1;
					else break;
				}
				const n = (yield* this.pushCount(dirEnd)) + (yield* this.pushSpaces(true));
				yield* this.pushCount(line.length - n);
				this.pushNewline();
				return "stream";
			}
			if (this.atLineEnd()) {
				const sp = yield* this.pushSpaces(true);
				yield* this.pushCount(line.length - sp);
				yield* this.pushNewline();
				return "stream";
			}
			yield cst.DOCUMENT;
			return yield* this.parseLineStart();
		}
		*parseLineStart() {
			const ch = this.charAt(0);
			if (!ch && !this.atEnd) return this.setNext("line-start");
			if (ch === "-" || ch === ".") {
				if (!this.atEnd && !this.hasChars(4)) return this.setNext("line-start");
				const s = this.peek(3);
				if ((s === "---" || s === "...") && isEmpty(this.charAt(3))) {
					yield* this.pushCount(3);
					this.indentValue = 0;
					this.indentNext = 0;
					return s === "---" ? "doc" : "stream";
				}
			}
			this.indentValue = yield* this.pushSpaces(false);
			if (this.indentNext > this.indentValue && !isEmpty(this.charAt(1))) this.indentNext = this.indentValue;
			return yield* this.parseBlockStart();
		}
		*parseBlockStart() {
			const [ch0, ch1] = this.peek(2);
			if (!ch1 && !this.atEnd) return this.setNext("block-start");
			if ((ch0 === "-" || ch0 === "?" || ch0 === ":") && isEmpty(ch1)) {
				const n = (yield* this.pushCount(1)) + (yield* this.pushSpaces(true));
				this.indentNext = this.indentValue + 1;
				this.indentValue += n;
				return "block-start";
			}
			return "doc";
		}
		*parseDocument() {
			yield* this.pushSpaces(true);
			const line = this.getLine();
			if (line === null) return this.setNext("doc");
			let n = yield* this.pushIndicators();
			switch (line[n]) {
				case "#": yield* this.pushCount(line.length - n);
				case void 0:
					yield* this.pushNewline();
					return yield* this.parseLineStart();
				case "{":
				case "[":
					yield* this.pushCount(1);
					this.flowKey = false;
					this.flowLevel = 1;
					return "flow";
				case "}":
				case "]":
					yield* this.pushCount(1);
					return "doc";
				case "*":
					yield* this.pushUntil(isNotAnchorChar);
					return "doc";
				case "\"":
				case "'": return yield* this.parseQuotedScalar();
				case "|":
				case ">":
					n += yield* this.parseBlockScalarHeader();
					n += yield* this.pushSpaces(true);
					yield* this.pushCount(line.length - n);
					yield* this.pushNewline();
					return yield* this.parseBlockScalar();
				default: return yield* this.parsePlainScalar();
			}
		}
		*parseFlowCollection() {
			let nl, sp;
			let indent = -1;
			do {
				nl = yield* this.pushNewline();
				if (nl > 0) {
					sp = yield* this.pushSpaces(false);
					this.indentValue = indent = sp;
				} else sp = 0;
				sp += yield* this.pushSpaces(true);
			} while (nl + sp > 0);
			const line = this.getLine();
			if (line === null) return this.setNext("flow");
			if (indent !== -1 && indent < this.indentNext && line[0] !== "#" || indent === 0 && (line.startsWith("---") || line.startsWith("...")) && isEmpty(line[3])) {
				if (!(indent === this.indentNext - 1 && this.flowLevel === 1 && (line[0] === "]" || line[0] === "}"))) {
					this.flowLevel = 0;
					yield cst.FLOW_END;
					return yield* this.parseLineStart();
				}
			}
			let n = 0;
			while (line[n] === ",") {
				n += yield* this.pushCount(1);
				n += yield* this.pushSpaces(true);
				this.flowKey = false;
			}
			n += yield* this.pushIndicators();
			switch (line[n]) {
				case void 0: return "flow";
				case "#":
					yield* this.pushCount(line.length - n);
					return "flow";
				case "{":
				case "[":
					yield* this.pushCount(1);
					this.flowKey = false;
					this.flowLevel += 1;
					return "flow";
				case "}":
				case "]":
					yield* this.pushCount(1);
					this.flowKey = true;
					this.flowLevel -= 1;
					return this.flowLevel ? "flow" : "doc";
				case "*":
					yield* this.pushUntil(isNotAnchorChar);
					return "flow";
				case "\"":
				case "'":
					this.flowKey = true;
					return yield* this.parseQuotedScalar();
				case ":": {
					const next = this.charAt(1);
					if (this.flowKey || isEmpty(next) || next === ",") {
						this.flowKey = false;
						yield* this.pushCount(1);
						yield* this.pushSpaces(true);
						return "flow";
					}
				}
				default:
					this.flowKey = false;
					return yield* this.parsePlainScalar();
			}
		}
		*parseQuotedScalar() {
			const quote = this.charAt(0);
			let end = this.buffer.indexOf(quote, this.pos + 1);
			if (quote === "'") while (end !== -1 && this.buffer[end + 1] === "'") end = this.buffer.indexOf("'", end + 2);
			else while (end !== -1) {
				let n = 0;
				while (this.buffer[end - 1 - n] === "\\") n += 1;
				if (n % 2 === 0) break;
				end = this.buffer.indexOf("\"", end + 1);
			}
			const qb = this.buffer.substring(0, end);
			let nl = qb.indexOf("\n", this.pos);
			if (nl !== -1) {
				while (nl !== -1) {
					const cs = this.continueScalar(nl + 1);
					if (cs === -1) break;
					nl = qb.indexOf("\n", cs);
				}
				if (nl !== -1) end = nl - (qb[nl - 1] === "\r" ? 2 : 1);
			}
			if (end === -1) {
				if (!this.atEnd) return this.setNext("quoted-scalar");
				end = this.buffer.length;
			}
			yield* this.pushToIndex(end + 1, false);
			return this.flowLevel ? "flow" : "doc";
		}
		*parseBlockScalarHeader() {
			this.blockScalarIndent = -1;
			this.blockScalarKeep = false;
			let i = this.pos;
			while (true) {
				const ch = this.buffer[++i];
				if (ch === "+") this.blockScalarKeep = true;
				else if (ch > "0" && ch <= "9") this.blockScalarIndent = Number(ch) - 1;
				else if (ch !== "-") break;
			}
			return yield* this.pushUntil((ch) => isEmpty(ch) || ch === "#");
		}
		*parseBlockScalar() {
			let nl = this.pos - 1;
			let indent = 0;
			let ch;
			loop: for (let i = this.pos; ch = this.buffer[i]; ++i) switch (ch) {
				case " ":
					indent += 1;
					break;
				case "\n":
					nl = i;
					indent = 0;
					break;
				case "\r": {
					const next = this.buffer[i + 1];
					if (!next && !this.atEnd) return this.setNext("block-scalar");
					if (next === "\n") break;
				}
				default: break loop;
			}
			if (!ch && !this.atEnd) return this.setNext("block-scalar");
			if (indent >= this.indentNext) {
				if (this.blockScalarIndent === -1) this.indentNext = indent;
				else this.indentNext = this.blockScalarIndent + (this.indentNext === 0 ? 1 : this.indentNext);
				do {
					const cs = this.continueScalar(nl + 1);
					if (cs === -1) break;
					nl = this.buffer.indexOf("\n", cs);
				} while (nl !== -1);
				if (nl === -1) {
					if (!this.atEnd) return this.setNext("block-scalar");
					nl = this.buffer.length;
				}
			}
			let i = nl + 1;
			ch = this.buffer[i];
			while (ch === " ") ch = this.buffer[++i];
			if (ch === "	") {
				while (ch === "	" || ch === " " || ch === "\r" || ch === "\n") ch = this.buffer[++i];
				nl = i - 1;
			} else if (!this.blockScalarKeep) do {
				let i = nl - 1;
				let ch = this.buffer[i];
				if (ch === "\r") ch = this.buffer[--i];
				const lastChar = i;
				while (ch === " ") ch = this.buffer[--i];
				if (ch === "\n" && i >= this.pos && i + 1 + indent > lastChar) nl = i;
				else break;
			} while (true);
			yield cst.SCALAR;
			yield* this.pushToIndex(nl + 1, true);
			return yield* this.parseLineStart();
		}
		*parsePlainScalar() {
			const inFlow = this.flowLevel > 0;
			let end = this.pos - 1;
			let i = this.pos - 1;
			let ch;
			while (ch = this.buffer[++i]) if (ch === ":") {
				const next = this.buffer[i + 1];
				if (isEmpty(next) || inFlow && flowIndicatorChars.has(next)) break;
				end = i;
			} else if (isEmpty(ch)) {
				let next = this.buffer[i + 1];
				if (ch === "\r") if (next === "\n") {
					i += 1;
					ch = "\n";
					next = this.buffer[i + 1];
				} else end = i;
				if (next === "#" || inFlow && flowIndicatorChars.has(next)) break;
				if (ch === "\n") {
					const cs = this.continueScalar(i + 1);
					if (cs === -1) break;
					i = Math.max(i, cs - 2);
				}
			} else {
				if (inFlow && flowIndicatorChars.has(ch)) break;
				end = i;
			}
			if (!ch && !this.atEnd) return this.setNext("plain-scalar");
			yield cst.SCALAR;
			yield* this.pushToIndex(end + 1, true);
			return inFlow ? "flow" : "doc";
		}
		*pushCount(n) {
			if (n > 0) {
				yield this.buffer.substr(this.pos, n);
				this.pos += n;
				return n;
			}
			return 0;
		}
		*pushToIndex(i, allowEmpty) {
			const s = this.buffer.slice(this.pos, i);
			if (s) {
				yield s;
				this.pos += s.length;
				return s.length;
			} else if (allowEmpty) yield "";
			return 0;
		}
		*pushIndicators() {
			let n = 0;
			loop: while (true) {
				switch (this.charAt(0)) {
					case "!":
						n += yield* this.pushTag();
						n += yield* this.pushSpaces(true);
						continue loop;
					case "&":
						n += yield* this.pushUntil(isNotAnchorChar);
						n += yield* this.pushSpaces(true);
						continue loop;
					case "-":
					case "?":
					case ":": {
						const inFlow = this.flowLevel > 0;
						const ch1 = this.charAt(1);
						if (isEmpty(ch1) || inFlow && flowIndicatorChars.has(ch1)) {
							if (!inFlow) this.indentNext = this.indentValue + 1;
							else if (this.flowKey) this.flowKey = false;
							n += yield* this.pushCount(1);
							n += yield* this.pushSpaces(true);
							continue loop;
						}
					}
				}
				break loop;
			}
			return n;
		}
		*pushTag() {
			if (this.charAt(1) === "<") {
				let i = this.pos + 2;
				let ch = this.buffer[i];
				while (!isEmpty(ch) && ch !== ">") ch = this.buffer[++i];
				return yield* this.pushToIndex(ch === ">" ? i + 1 : i, false);
			} else {
				let i = this.pos + 1;
				let ch = this.buffer[i];
				while (ch) if (tagChars.has(ch)) ch = this.buffer[++i];
				else if (ch === "%" && hexDigits.has(this.buffer[i + 1]) && hexDigits.has(this.buffer[i + 2])) ch = this.buffer[i += 3];
				else break;
				return yield* this.pushToIndex(i, false);
			}
		}
		*pushNewline() {
			const ch = this.buffer[this.pos];
			if (ch === "\n") return yield* this.pushCount(1);
			else if (ch === "\r" && this.charAt(1) === "\n") return yield* this.pushCount(2);
			else return 0;
		}
		*pushSpaces(allowTabs) {
			let i = this.pos - 1;
			let ch;
			do
				ch = this.buffer[++i];
			while (ch === " " || allowTabs && ch === "	");
			const n = i - this.pos;
			if (n > 0) {
				yield this.buffer.substr(this.pos, n);
				this.pos = i;
			}
			return n;
		}
		*pushUntil(test) {
			let i = this.pos;
			let ch = this.buffer[i];
			while (!test(ch)) ch = this.buffer[++i];
			return yield* this.pushToIndex(i, false);
		}
	};
	exports.Lexer = Lexer;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/parse/line-counter.js
var require_line_counter = /* @__PURE__ */ __commonJSMin(((exports) => {
	/**
	* Tracks newlines during parsing in order to provide an efficient API for
	* determining the one-indexed `{ line, col }` position for any offset
	* within the input.
	*/
	var LineCounter = class {
		constructor() {
			this.lineStarts = [];
			/**
			* Should be called in ascending order. Otherwise, call
			* `lineCounter.lineStarts.sort()` before calling `linePos()`.
			*/
			this.addNewLine = (offset) => this.lineStarts.push(offset);
			/**
			* Performs a binary search and returns the 1-indexed { line, col }
			* position of `offset`. If `line === 0`, `addNewLine` has never been
			* called or `offset` is before the first known newline.
			*/
			this.linePos = (offset) => {
				let low = 0;
				let high = this.lineStarts.length;
				while (low < high) {
					const mid = low + high >> 1;
					if (this.lineStarts[mid] < offset) low = mid + 1;
					else high = mid;
				}
				if (this.lineStarts[low] === offset) return {
					line: low + 1,
					col: 1
				};
				if (low === 0) return {
					line: 0,
					col: offset
				};
				const start = this.lineStarts[low - 1];
				return {
					line: low,
					col: offset - start + 1
				};
			};
		}
	};
	exports.LineCounter = LineCounter;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/parse/parser.js
var require_parser = /* @__PURE__ */ __commonJSMin(((exports) => {
	var node_process = __require("process");
	var cst = require_cst();
	var lexer = require_lexer();
	function includesToken(list, type) {
		for (let i = 0; i < list.length; ++i) if (list[i].type === type) return true;
		return false;
	}
	function findNonEmptyIndex(list) {
		for (let i = 0; i < list.length; ++i) switch (list[i].type) {
			case "space":
			case "comment":
			case "newline": break;
			default: return i;
		}
		return -1;
	}
	function isFlowToken(token) {
		switch (token?.type) {
			case "alias":
			case "scalar":
			case "single-quoted-scalar":
			case "double-quoted-scalar":
			case "flow-collection": return true;
			default: return false;
		}
	}
	function getPrevProps(parent) {
		switch (parent.type) {
			case "document": return parent.start;
			case "block-map": {
				const it = parent.items[parent.items.length - 1];
				return it.sep ?? it.start;
			}
			case "block-seq": return parent.items[parent.items.length - 1].start;
			/* istanbul ignore next should not happen */
			default: return [];
		}
	}
	/** Note: May modify input array */
	function getFirstKeyStartProps(prev) {
		if (prev.length === 0) return [];
		let i = prev.length;
		loop: while (--i >= 0) switch (prev[i].type) {
			case "doc-start":
			case "explicit-key-ind":
			case "map-value-ind":
			case "seq-item-ind":
			case "newline": break loop;
		}
		while (prev[++i]?.type === "space");
		return prev.splice(i, prev.length);
	}
	function arrayPushArray(target, source) {
		if (source.length < 1e5) Array.prototype.push.apply(target, source);
		else for (let i = 0; i < source.length; ++i) target.push(source[i]);
	}
	function fixFlowSeqItems(fc) {
		if (fc.start.type === "flow-seq-start") {
			for (const it of fc.items) if (it.sep && !it.value && !includesToken(it.start, "explicit-key-ind") && !includesToken(it.sep, "map-value-ind")) {
				if (it.key) it.value = it.key;
				delete it.key;
				if (isFlowToken(it.value)) if (it.value.end) arrayPushArray(it.value.end, it.sep);
				else it.value.end = it.sep;
				else arrayPushArray(it.start, it.sep);
				delete it.sep;
			}
		}
	}
	/**
	* A YAML concrete syntax tree (CST) parser
	*
	* ```ts
	* const src: string = ...
	* for (const token of new Parser().parse(src)) {
	*   // token: Token
	* }
	* ```
	*
	* To use the parser with a user-provided lexer:
	*
	* ```ts
	* function* parse(source: string, lexer: Lexer) {
	*   const parser = new Parser()
	*   for (const lexeme of lexer.lex(source))
	*     yield* parser.next(lexeme)
	*   yield* parser.end()
	* }
	*
	* const src: string = ...
	* const lexer = new Lexer()
	* for (const token of parse(src, lexer)) {
	*   // token: Token
	* }
	* ```
	*/
	var Parser = class {
		/**
		* @param onNewLine - If defined, called separately with the start position of
		*   each new line (in `parse()`, including the start of input).
		*/
		constructor(onNewLine) {
			/** If true, space and sequence indicators count as indentation */
			this.atNewLine = true;
			/** If true, next token is a scalar value */
			this.atScalar = false;
			/** Current indentation level */
			this.indent = 0;
			/** Current offset since the start of parsing */
			this.offset = 0;
			/** On the same line with a block map key */
			this.onKeyLine = false;
			/** Top indicates the node that's currently being built */
			this.stack = [];
			/** The source of the current token, set in parse() */
			this.source = "";
			/** The type of the current token, set in parse() */
			this.type = "";
			this.lexer = new lexer.Lexer();
			this.onNewLine = onNewLine;
		}
		/**
		* Parse `source` as a YAML stream.
		* If `incomplete`, a part of the last line may be left as a buffer for the next call.
		*
		* Errors are not thrown, but yielded as `{ type: 'error', message }` tokens.
		*
		* @returns A generator of tokens representing each directive, document, and other structure.
		*/
		*parse(source, incomplete = false) {
			if (this.onNewLine && this.offset === 0) this.onNewLine(0);
			for (const lexeme of this.lexer.lex(source, incomplete)) yield* this.next(lexeme);
			if (!incomplete) yield* this.end();
		}
		/**
		* Advance the parser by the `source` of one lexical token.
		*/
		*next(source) {
			this.source = source;
			if (node_process.env.LOG_TOKENS) console.log("|", cst.prettyToken(source));
			if (this.atScalar) {
				this.atScalar = false;
				yield* this.step();
				this.offset += source.length;
				return;
			}
			const type = cst.tokenType(source);
			if (!type) {
				const message = `Not a YAML token: ${source}`;
				yield* this.pop({
					type: "error",
					offset: this.offset,
					message,
					source
				});
				this.offset += source.length;
			} else if (type === "scalar") {
				this.atNewLine = false;
				this.atScalar = true;
				this.type = "scalar";
			} else {
				this.type = type;
				yield* this.step();
				switch (type) {
					case "newline":
						this.atNewLine = true;
						this.indent = 0;
						if (this.onNewLine) this.onNewLine(this.offset + source.length);
						break;
					case "space":
						if (this.atNewLine && source[0] === " ") this.indent += source.length;
						break;
					case "explicit-key-ind":
					case "map-value-ind":
					case "seq-item-ind":
						if (this.atNewLine) this.indent += source.length;
						break;
					case "doc-mode":
					case "flow-error-end": return;
					default: this.atNewLine = false;
				}
				this.offset += source.length;
			}
		}
		/** Call at end of input to push out any remaining constructions */
		*end() {
			while (this.stack.length > 0) yield* this.pop();
		}
		get sourceToken() {
			return {
				type: this.type,
				offset: this.offset,
				indent: this.indent,
				source: this.source
			};
		}
		*step() {
			const top = this.peek(1);
			if (this.type === "doc-end" && top?.type !== "doc-end") {
				while (this.stack.length > 0) yield* this.pop();
				this.stack.push({
					type: "doc-end",
					offset: this.offset,
					source: this.source
				});
				return;
			}
			if (!top) return yield* this.stream();
			switch (top.type) {
				case "document": return yield* this.document(top);
				case "alias":
				case "scalar":
				case "single-quoted-scalar":
				case "double-quoted-scalar": return yield* this.scalar(top);
				case "block-scalar": return yield* this.blockScalar(top);
				case "block-map": return yield* this.blockMap(top);
				case "block-seq": return yield* this.blockSequence(top);
				case "flow-collection": return yield* this.flowCollection(top);
				case "doc-end": return yield* this.documentEnd(top);
			}
			/* istanbul ignore next should not happen */
			yield* this.pop();
		}
		peek(n) {
			return this.stack[this.stack.length - n];
		}
		*pop(error) {
			const token = error ?? this.stack.pop();
			/* istanbul ignore if should not happen */
			if (!token) yield {
				type: "error",
				offset: this.offset,
				source: "",
				message: "Tried to pop an empty stack"
			};
			else if (this.stack.length === 0) yield token;
			else {
				const top = this.peek(1);
				if (token.type === "block-scalar") token.indent = "indent" in top ? top.indent : 0;
				else if (token.type === "flow-collection" && top.type === "document") token.indent = 0;
				if (token.type === "flow-collection") fixFlowSeqItems(token);
				switch (top.type) {
					case "document":
						top.value = token;
						break;
					case "block-scalar":
						top.props.push(token);
						break;
					case "block-map": {
						const it = top.items[top.items.length - 1];
						if (it.value) {
							top.items.push({
								start: [],
								key: token,
								sep: []
							});
							this.onKeyLine = true;
							return;
						} else if (it.sep) it.value = token;
						else {
							Object.assign(it, {
								key: token,
								sep: []
							});
							this.onKeyLine = !it.explicitKey;
							return;
						}
						break;
					}
					case "block-seq": {
						const it = top.items[top.items.length - 1];
						if (it.value) top.items.push({
							start: [],
							value: token
						});
						else it.value = token;
						break;
					}
					case "flow-collection": {
						const it = top.items[top.items.length - 1];
						if (!it || it.value) top.items.push({
							start: [],
							key: token,
							sep: []
						});
						else if (it.sep) it.value = token;
						else Object.assign(it, {
							key: token,
							sep: []
						});
						return;
					}
					/* istanbul ignore next should not happen */
					default:
						yield* this.pop();
						yield* this.pop(token);
				}
				if ((top.type === "document" || top.type === "block-map" || top.type === "block-seq") && (token.type === "block-map" || token.type === "block-seq")) {
					const last = token.items[token.items.length - 1];
					if (last && !last.sep && !last.value && last.start.length > 0 && findNonEmptyIndex(last.start) === -1 && (token.indent === 0 || last.start.every((st) => st.type !== "comment" || st.indent < token.indent))) {
						if (top.type === "document") top.end = last.start;
						else top.items.push({ start: last.start });
						token.items.splice(-1, 1);
					}
				}
			}
		}
		*stream() {
			switch (this.type) {
				case "directive-line":
					yield {
						type: "directive",
						offset: this.offset,
						source: this.source
					};
					return;
				case "byte-order-mark":
				case "space":
				case "comment":
				case "newline":
					yield this.sourceToken;
					return;
				case "doc-mode":
				case "doc-start": {
					const doc = {
						type: "document",
						offset: this.offset,
						start: []
					};
					if (this.type === "doc-start") doc.start.push(this.sourceToken);
					this.stack.push(doc);
					return;
				}
			}
			yield {
				type: "error",
				offset: this.offset,
				message: `Unexpected ${this.type} token in YAML stream`,
				source: this.source
			};
		}
		*document(doc) {
			if (doc.value) return yield* this.lineEnd(doc);
			switch (this.type) {
				case "doc-start":
					if (findNonEmptyIndex(doc.start) !== -1) {
						yield* this.pop();
						yield* this.step();
					} else doc.start.push(this.sourceToken);
					return;
				case "anchor":
				case "tag":
				case "space":
				case "comment":
				case "newline":
					doc.start.push(this.sourceToken);
					return;
			}
			const bv = this.startBlockValue(doc);
			if (bv) this.stack.push(bv);
			else yield {
				type: "error",
				offset: this.offset,
				message: `Unexpected ${this.type} token in YAML document`,
				source: this.source
			};
		}
		*scalar(scalar) {
			if (this.type === "map-value-ind") {
				const start = getFirstKeyStartProps(getPrevProps(this.peek(2)));
				let sep;
				if (scalar.end) {
					sep = scalar.end;
					sep.push(this.sourceToken);
					delete scalar.end;
				} else sep = [this.sourceToken];
				const map = {
					type: "block-map",
					offset: scalar.offset,
					indent: scalar.indent,
					items: [{
						start,
						key: scalar,
						sep
					}]
				};
				this.onKeyLine = true;
				this.stack[this.stack.length - 1] = map;
			} else yield* this.lineEnd(scalar);
		}
		*blockScalar(scalar) {
			switch (this.type) {
				case "space":
				case "comment":
				case "newline":
					scalar.props.push(this.sourceToken);
					return;
				case "scalar":
					scalar.source = this.source;
					this.atNewLine = true;
					this.indent = 0;
					if (this.onNewLine) {
						let nl = this.source.indexOf("\n") + 1;
						while (nl !== 0) {
							this.onNewLine(this.offset + nl);
							nl = this.source.indexOf("\n", nl) + 1;
						}
					}
					yield* this.pop();
					break;
				/* istanbul ignore next should not happen */
				default:
					yield* this.pop();
					yield* this.step();
			}
		}
		*blockMap(map) {
			const it = map.items[map.items.length - 1];
			switch (this.type) {
				case "newline":
					this.onKeyLine = false;
					if (it.value) {
						const end = "end" in it.value ? it.value.end : void 0;
						if ((Array.isArray(end) ? end[end.length - 1] : void 0)?.type === "comment") end?.push(this.sourceToken);
						else map.items.push({ start: [this.sourceToken] });
					} else if (it.sep) it.sep.push(this.sourceToken);
					else it.start.push(this.sourceToken);
					return;
				case "space":
				case "comment":
					if (it.value) map.items.push({ start: [this.sourceToken] });
					else if (it.sep) it.sep.push(this.sourceToken);
					else {
						if (this.atIndentedComment(it.start, map.indent)) {
							const end = map.items[map.items.length - 2]?.value?.end;
							if (Array.isArray(end)) {
								arrayPushArray(end, it.start);
								end.push(this.sourceToken);
								map.items.pop();
								return;
							}
						}
						it.start.push(this.sourceToken);
					}
					return;
			}
			if (this.indent >= map.indent) {
				const atMapIndent = !this.onKeyLine && this.indent === map.indent;
				const atNextItem = atMapIndent && (it.sep || it.explicitKey) && this.type !== "seq-item-ind";
				let start = [];
				if (atNextItem && it.sep && !it.value) {
					const nl = [];
					for (let i = 0; i < it.sep.length; ++i) {
						const st = it.sep[i];
						switch (st.type) {
							case "newline":
								nl.push(i);
								break;
							case "space": break;
							case "comment":
								if (st.indent > map.indent) nl.length = 0;
								break;
							default: nl.length = 0;
						}
					}
					if (nl.length >= 2) start = it.sep.splice(nl[1]);
				}
				switch (this.type) {
					case "anchor":
					case "tag":
						if (atNextItem || it.value) {
							start.push(this.sourceToken);
							map.items.push({ start });
							this.onKeyLine = true;
						} else if (it.sep) it.sep.push(this.sourceToken);
						else it.start.push(this.sourceToken);
						return;
					case "explicit-key-ind":
						if (!it.sep && !it.explicitKey) {
							it.start.push(this.sourceToken);
							it.explicitKey = true;
						} else if (atNextItem || it.value) {
							start.push(this.sourceToken);
							map.items.push({
								start,
								explicitKey: true
							});
						} else this.stack.push({
							type: "block-map",
							offset: this.offset,
							indent: this.indent,
							items: [{
								start: [this.sourceToken],
								explicitKey: true
							}]
						});
						this.onKeyLine = true;
						return;
					case "map-value-ind":
						if (it.explicitKey) if (!it.sep) if (includesToken(it.start, "newline")) Object.assign(it, {
							key: null,
							sep: [this.sourceToken]
						});
						else {
							const start = getFirstKeyStartProps(it.start);
							this.stack.push({
								type: "block-map",
								offset: this.offset,
								indent: this.indent,
								items: [{
									start,
									key: null,
									sep: [this.sourceToken]
								}]
							});
						}
						else if (it.value) map.items.push({
							start: [],
							key: null,
							sep: [this.sourceToken]
						});
						else if (includesToken(it.sep, "map-value-ind")) this.stack.push({
							type: "block-map",
							offset: this.offset,
							indent: this.indent,
							items: [{
								start,
								key: null,
								sep: [this.sourceToken]
							}]
						});
						else if (isFlowToken(it.key) && !includesToken(it.sep, "newline")) {
							const start = getFirstKeyStartProps(it.start);
							const key = it.key;
							const sep = it.sep;
							sep.push(this.sourceToken);
							delete it.key;
							delete it.sep;
							this.stack.push({
								type: "block-map",
								offset: this.offset,
								indent: this.indent,
								items: [{
									start,
									key,
									sep
								}]
							});
						} else if (start.length > 0) it.sep = it.sep.concat(start, this.sourceToken);
						else it.sep.push(this.sourceToken);
						else if (!it.sep) Object.assign(it, {
							key: null,
							sep: [this.sourceToken]
						});
						else if (it.value || atNextItem) map.items.push({
							start,
							key: null,
							sep: [this.sourceToken]
						});
						else if (includesToken(it.sep, "map-value-ind")) this.stack.push({
							type: "block-map",
							offset: this.offset,
							indent: this.indent,
							items: [{
								start: [],
								key: null,
								sep: [this.sourceToken]
							}]
						});
						else it.sep.push(this.sourceToken);
						this.onKeyLine = true;
						return;
					case "alias":
					case "scalar":
					case "single-quoted-scalar":
					case "double-quoted-scalar": {
						const fs = this.flowScalar(this.type);
						if (atNextItem || it.value) {
							map.items.push({
								start,
								key: fs,
								sep: []
							});
							this.onKeyLine = true;
						} else if (it.sep) this.stack.push(fs);
						else {
							Object.assign(it, {
								key: fs,
								sep: []
							});
							this.onKeyLine = true;
						}
						return;
					}
					default: {
						const bv = this.startBlockValue(map);
						if (bv) {
							if (bv.type === "block-seq") {
								if (!it.explicitKey && it.sep && !includesToken(it.sep, "newline")) {
									yield* this.pop({
										type: "error",
										offset: this.offset,
										message: "Unexpected block-seq-ind on same line with key",
										source: this.source
									});
									return;
								}
							} else if (atMapIndent) map.items.push({ start });
							this.stack.push(bv);
							return;
						}
					}
				}
			}
			yield* this.pop();
			yield* this.step();
		}
		*blockSequence(seq) {
			const it = seq.items[seq.items.length - 1];
			switch (this.type) {
				case "newline":
					if (it.value) {
						const end = "end" in it.value ? it.value.end : void 0;
						if ((Array.isArray(end) ? end[end.length - 1] : void 0)?.type === "comment") end?.push(this.sourceToken);
						else seq.items.push({ start: [this.sourceToken] });
					} else it.start.push(this.sourceToken);
					return;
				case "space":
				case "comment":
					if (it.value) seq.items.push({ start: [this.sourceToken] });
					else {
						if (this.atIndentedComment(it.start, seq.indent)) {
							const end = seq.items[seq.items.length - 2]?.value?.end;
							if (Array.isArray(end)) {
								arrayPushArray(end, it.start);
								end.push(this.sourceToken);
								seq.items.pop();
								return;
							}
						}
						it.start.push(this.sourceToken);
					}
					return;
				case "anchor":
				case "tag":
					if (it.value || this.indent <= seq.indent) break;
					it.start.push(this.sourceToken);
					return;
				case "seq-item-ind":
					if (this.indent !== seq.indent) break;
					if (it.value || includesToken(it.start, "seq-item-ind")) seq.items.push({ start: [this.sourceToken] });
					else it.start.push(this.sourceToken);
					return;
			}
			if (this.indent > seq.indent) {
				const bv = this.startBlockValue(seq);
				if (bv) {
					this.stack.push(bv);
					return;
				}
			}
			yield* this.pop();
			yield* this.step();
		}
		*flowCollection(fc) {
			const it = fc.items[fc.items.length - 1];
			if (this.type === "flow-error-end") {
				let top;
				do {
					yield* this.pop();
					top = this.peek(1);
				} while (top?.type === "flow-collection");
			} else if (fc.end.length === 0) {
				switch (this.type) {
					case "comma":
					case "explicit-key-ind":
						if (!it || it.sep) fc.items.push({ start: [this.sourceToken] });
						else it.start.push(this.sourceToken);
						return;
					case "map-value-ind":
						if (!it || it.value) fc.items.push({
							start: [],
							key: null,
							sep: [this.sourceToken]
						});
						else if (it.sep) it.sep.push(this.sourceToken);
						else Object.assign(it, {
							key: null,
							sep: [this.sourceToken]
						});
						return;
					case "space":
					case "comment":
					case "newline":
					case "anchor":
					case "tag":
						if (!it || it.value) fc.items.push({ start: [this.sourceToken] });
						else if (it.sep) it.sep.push(this.sourceToken);
						else it.start.push(this.sourceToken);
						return;
					case "alias":
					case "scalar":
					case "single-quoted-scalar":
					case "double-quoted-scalar": {
						const fs = this.flowScalar(this.type);
						if (!it || it.value) fc.items.push({
							start: [],
							key: fs,
							sep: []
						});
						else if (it.sep) this.stack.push(fs);
						else Object.assign(it, {
							key: fs,
							sep: []
						});
						return;
					}
					case "flow-map-end":
					case "flow-seq-end":
						fc.end.push(this.sourceToken);
						return;
				}
				const bv = this.startBlockValue(fc);
				/* istanbul ignore else should not happen */
				if (bv) this.stack.push(bv);
				else {
					yield* this.pop();
					yield* this.step();
				}
			} else {
				const parent = this.peek(2);
				if (parent.type === "block-map" && (this.type === "map-value-ind" && parent.indent === fc.indent || this.type === "newline" && !parent.items[parent.items.length - 1].sep)) {
					yield* this.pop();
					yield* this.step();
				} else if (this.type === "map-value-ind" && parent.type !== "flow-collection") {
					const start = getFirstKeyStartProps(getPrevProps(parent));
					fixFlowSeqItems(fc);
					const sep = fc.end.splice(1, fc.end.length);
					sep.push(this.sourceToken);
					const map = {
						type: "block-map",
						offset: fc.offset,
						indent: fc.indent,
						items: [{
							start,
							key: fc,
							sep
						}]
					};
					this.onKeyLine = true;
					this.stack[this.stack.length - 1] = map;
				} else yield* this.lineEnd(fc);
			}
		}
		flowScalar(type) {
			if (this.onNewLine) {
				let nl = this.source.indexOf("\n") + 1;
				while (nl !== 0) {
					this.onNewLine(this.offset + nl);
					nl = this.source.indexOf("\n", nl) + 1;
				}
			}
			return {
				type,
				offset: this.offset,
				indent: this.indent,
				source: this.source
			};
		}
		startBlockValue(parent) {
			switch (this.type) {
				case "alias":
				case "scalar":
				case "single-quoted-scalar":
				case "double-quoted-scalar": return this.flowScalar(this.type);
				case "block-scalar-header": return {
					type: "block-scalar",
					offset: this.offset,
					indent: this.indent,
					props: [this.sourceToken],
					source: ""
				};
				case "flow-map-start":
				case "flow-seq-start": return {
					type: "flow-collection",
					offset: this.offset,
					indent: this.indent,
					start: this.sourceToken,
					items: [],
					end: []
				};
				case "seq-item-ind": return {
					type: "block-seq",
					offset: this.offset,
					indent: this.indent,
					items: [{ start: [this.sourceToken] }]
				};
				case "explicit-key-ind": {
					this.onKeyLine = true;
					const start = getFirstKeyStartProps(getPrevProps(parent));
					start.push(this.sourceToken);
					return {
						type: "block-map",
						offset: this.offset,
						indent: this.indent,
						items: [{
							start,
							explicitKey: true
						}]
					};
				}
				case "map-value-ind": {
					this.onKeyLine = true;
					const start = getFirstKeyStartProps(getPrevProps(parent));
					return {
						type: "block-map",
						offset: this.offset,
						indent: this.indent,
						items: [{
							start,
							key: null,
							sep: [this.sourceToken]
						}]
					};
				}
			}
			return null;
		}
		atIndentedComment(start, indent) {
			if (this.type !== "comment") return false;
			if (this.indent <= indent) return false;
			return start.every((st) => st.type === "newline" || st.type === "space");
		}
		*documentEnd(docEnd) {
			if (this.type !== "doc-mode") {
				if (docEnd.end) docEnd.end.push(this.sourceToken);
				else docEnd.end = [this.sourceToken];
				if (this.type === "newline") yield* this.pop();
			}
		}
		*lineEnd(token) {
			switch (this.type) {
				case "comma":
				case "doc-start":
				case "doc-end":
				case "flow-seq-end":
				case "flow-map-end":
				case "map-value-ind":
					yield* this.pop();
					yield* this.step();
					break;
				case "newline": this.onKeyLine = false;
				default:
					if (token.end) token.end.push(this.sourceToken);
					else token.end = [this.sourceToken];
					if (this.type === "newline") yield* this.pop();
			}
		}
	};
	exports.Parser = Parser;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/public-api.js
var require_public_api = /* @__PURE__ */ __commonJSMin(((exports) => {
	var composer = require_composer();
	var Document = require_Document();
	var errors = require_errors();
	var log = require_log();
	var identity = require_identity();
	var lineCounter = require_line_counter();
	var parser = require_parser();
	function parseOptions(options) {
		const prettyErrors = options.prettyErrors !== false;
		return {
			lineCounter: options.lineCounter || prettyErrors && new lineCounter.LineCounter() || null,
			prettyErrors
		};
	}
	/**
	* Parse the input as a stream of YAML documents.
	*
	* Documents should be separated from each other by `...` or `---` marker lines.
	*
	* @returns If an empty `docs` array is returned, it will be of type
	*   EmptyStream and contain additional stream information. In
	*   TypeScript, you should use `'empty' in docs` as a type guard for it.
	*/
	function parseAllDocuments(source, options = {}) {
		const { lineCounter, prettyErrors } = parseOptions(options);
		const parser$1 = new parser.Parser(lineCounter?.addNewLine);
		const composer$1 = new composer.Composer(options);
		const docs = Array.from(composer$1.compose(parser$1.parse(source)));
		if (prettyErrors && lineCounter) for (const doc of docs) {
			doc.errors.forEach(errors.prettifyError(source, lineCounter));
			doc.warnings.forEach(errors.prettifyError(source, lineCounter));
		}
		if (docs.length > 0) return docs;
		return Object.assign([], { empty: true }, composer$1.streamInfo());
	}
	/** Parse an input string into a single YAML.Document */
	function parseDocument(source, options = {}) {
		const { lineCounter, prettyErrors } = parseOptions(options);
		const parser$1 = new parser.Parser(lineCounter?.addNewLine);
		const composer$1 = new composer.Composer(options);
		let doc = null;
		for (const _doc of composer$1.compose(parser$1.parse(source), true, source.length)) if (!doc) doc = _doc;
		else if (doc.options.logLevel !== "silent") {
			doc.errors.push(new errors.YAMLParseError(_doc.range.slice(0, 2), "MULTIPLE_DOCS", "Source contains multiple documents; please use YAML.parseAllDocuments()"));
			break;
		}
		if (prettyErrors && lineCounter) {
			doc.errors.forEach(errors.prettifyError(source, lineCounter));
			doc.warnings.forEach(errors.prettifyError(source, lineCounter));
		}
		return doc;
	}
	function parse(src, reviver, options) {
		let _reviver = void 0;
		if (typeof reviver === "function") _reviver = reviver;
		else if (options === void 0 && reviver && typeof reviver === "object") options = reviver;
		const doc = parseDocument(src, options);
		if (!doc) return null;
		doc.warnings.forEach((warning) => log.warn(doc.options.logLevel, warning));
		if (doc.errors.length > 0) if (doc.options.logLevel !== "silent") throw doc.errors[0];
		else doc.errors = [];
		return doc.toJS(Object.assign({ reviver: _reviver }, options));
	}
	function stringify(value, replacer, options) {
		let _replacer = null;
		if (typeof replacer === "function" || Array.isArray(replacer)) _replacer = replacer;
		else if (options === void 0 && replacer) options = replacer;
		if (typeof options === "string") options = options.length;
		if (typeof options === "number") {
			const indent = Math.round(options);
			options = indent < 1 ? void 0 : indent > 8 ? { indent: 8 } : { indent };
		}
		if (value === void 0) {
			const { keepUndefined } = options ?? replacer ?? {};
			if (!keepUndefined) return void 0;
		}
		if (identity.isDocument(value) && !_replacer) return value.toString(options);
		return new Document.Document(value, _replacer, options).toString(options);
	}
	exports.parse = parse;
	exports.parseAllDocuments = parseAllDocuments;
	exports.parseDocument = parseDocument;
	exports.stringify = stringify;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/index.js
var require_dist = /* @__PURE__ */ __commonJSMin(((exports) => {
	var composer = require_composer();
	var Document = require_Document();
	var Schema = require_Schema();
	var errors = require_errors();
	var Alias = require_Alias();
	var identity = require_identity();
	var Pair = require_Pair();
	var Scalar = require_Scalar();
	var YAMLMap = require_YAMLMap();
	var YAMLSeq = require_YAMLSeq();
	require_cst();
	var lexer = require_lexer();
	var lineCounter = require_line_counter();
	var parser = require_parser();
	var publicApi = require_public_api();
	var visit = require_visit();
	exports.Composer = composer.Composer;
	exports.Document = Document.Document;
	exports.Schema = Schema.Schema;
	exports.YAMLError = errors.YAMLError;
	exports.YAMLParseError = errors.YAMLParseError;
	exports.YAMLWarning = errors.YAMLWarning;
	exports.Alias = Alias.Alias;
	exports.isAlias = identity.isAlias;
	exports.isCollection = identity.isCollection;
	exports.isDocument = identity.isDocument;
	exports.isMap = identity.isMap;
	exports.isNode = identity.isNode;
	exports.isPair = identity.isPair;
	exports.isScalar = identity.isScalar;
	exports.isSeq = identity.isSeq;
	exports.Pair = Pair.Pair;
	exports.Scalar = Scalar.Scalar;
	exports.YAMLMap = YAMLMap.YAMLMap;
	exports.YAMLSeq = YAMLSeq.YAMLSeq;
	exports.Lexer = lexer.Lexer;
	exports.LineCounter = lineCounter.LineCounter;
	exports.Parser = parser.Parser;
	exports.parse = publicApi.parse;
	exports.parseAllDocuments = publicApi.parseAllDocuments;
	exports.parseDocument = publicApi.parseDocument;
	exports.stringify = publicApi.stringify;
	exports.visit = visit.visit;
	exports.visitAsync = visit.visitAsync;
}));
//#endregion
//#region ../../../node_modules/.pnpm/yaml@2.9.0/node_modules/yaml/dist/util.js
var require_util = /* @__PURE__ */ __commonJSMin(((exports) => {
	var createNode = require_createNode();
	var log = require_log();
	var Pair = require_Pair();
	var toJS = require_toJS();
	var YAMLMap = require_YAMLMap();
	var map = require_map();
	var seq = require_seq();
	var string = require_string();
	var foldFlowLines = require_foldFlowLines();
	var stringifyNumber = require_stringifyNumber();
	var stringifyString = require_stringifyString();
	exports.createNode = createNode.createNode;
	exports.debug = log.debug;
	exports.warn = log.warn;
	exports.createPair = Pair.createPair;
	exports.toJS = toJS.toJS;
	exports.findPair = YAMLMap.findPair;
	exports.mapTag = map.map;
	exports.seqTag = seq.seq;
	exports.stringTag = string.string;
	exports.foldFlowLines = foldFlowLines.foldFlowLines;
	exports.stringifyNumber = stringifyNumber.stringifyNumber;
	exports.stringifyString = stringifyString.stringifyString;
}));
//#endregion
//#region ../../../vendor/include/src/journal.ts
var import_dist = require_dist();
var import_util = require_util();
function diffOptions(legacy, options) {
	const changes = {};
	for (const key of new Set([...Object.keys(legacy), ...Object.keys(options)])) {
		if (key === "id") continue;
		if (deepEqual(legacy[key], options[key])) continue;
		changes[key] = options[key];
	}
	return changes;
}
/** Fold a later record into an earlier one for the same entry. */
function mergeRecords(older, newer) {
	if (!older) return newer;
	if (newer.kind === "remove") return older.kind === "upsert" && older.created ? void 0 : newer;
	if (older.kind === "remove") return {
		...newer,
		created: false
	};
	const relocated = newer.parent !== void 0;
	return {
		kind: "upsert",
		created: older.created,
		parent: relocated ? newer.parent : older.parent,
		position: relocated ? newer.position : older.position,
		changes: {
			...older.changes,
			...newer.changes
		}
	};
}
function merge(journal, id, record) {
	const merged = mergeRecords(journal.get(id), record);
	if (merged) journal.set(id, merged);
	else journal.delete(id);
}
function record$1(journal, change, parent) {
	const { id, options, legacy } = change;
	if (!options) return merge(journal, id, { kind: "remove" });
	const position = change.group.data.indexOf(options);
	if (!legacy) return merge(journal, id, {
		kind: "upsert",
		created: true,
		parent,
		position,
		changes: omit(options, ["id"])
	});
	merge(journal, id, {
		kind: "upsert",
		created: false,
		parent: change.from ? parent : void 0,
		position,
		changes: diffOptions(legacy, options)
	});
}
/** Index every entry (including nested group members) by id. */
function flatten(data, parent = null, result = /* @__PURE__ */ new Map()) {
	data.forEach((options, position) => {
		if (options.id) result.set(options.id, {
			parent,
			position,
			options,
			list: data
		});
		if (options.group && Array.isArray(options.config)) flatten(options.config, options.id ?? null, result);
	});
	return result;
}
function applyChanges(options, changes, filter) {
	for (const [key, value] of Object.entries(changes)) {
		if (filter && !filter(key)) continue;
		if (value === void 0) delete options[key];
		else options[key] = value;
	}
}
function detach(data, id) {
	const flat = flatten(data).get(id);
	if (!flat) return;
	flat.list.splice(flat.list.indexOf(flat.options), 1);
	return flat.options;
}
/**
* Insert `options` under `parent` (a group id, or `null` for the root) at
* `position`, clamped to the group's length. Returns false when the parent
* group does not exist.
*/
function place(data, options, parent, position) {
	let list = data;
	if (parent !== null) {
		const group = flatten(data).get(parent);
		if (!group?.options.group) return false;
		list = group.options.config ??= [];
	}
	list.splice(Math.min(position, list.length), 0, options);
	return true;
}
/**
* Overlay a journal onto `data` in place. `filter(id, key)` restricts which
* changes apply; `key` is `null` when asking about the entry as a whole
* (creation, removal, relocation).
*/
function applyJournal(data, journal, filter = () => true, warn = () => {}) {
	for (const [id, record] of journal) {
		if (!filter(id, null)) continue;
		if (record.kind === "remove") {
			detach(data, id);
			continue;
		}
		const flat = flatten(data).get(id);
		if (!flat) {
			const options = { id };
			applyChanges(options, record.changes, (key) => filter(id, key));
			const parent = record.parent ?? null;
			if (!place(data, options, parent, record.position)) warn("cannot place entry %C: group %C not found", id, parent);
			continue;
		}
		applyChanges(flat.options, record.changes, (key) => filter(id, key));
		if (record.parent !== void 0 && flat.parent !== record.parent) {
			detach(data, id);
			if (!place(data, flat.options, record.parent, record.position)) {
				warn("cannot move entry %C: group %C not found", id, record.parent);
				place(data, flat.options, flat.parent, flat.position);
			}
		}
	}
	return data;
}
/**
* Three-way reconciliation of a journal against a new file state. The file
* wins every conflict: conflicting keys are dropped from the journal so that
* the tree follows the file, and each drop is reported.
*
* `fileOwned(id, key)` scopes the check to what the file can actually express
* (patch-owned keys and patch-inserted entries live elsewhere).
*/
function reconcile(journal, base, theirs, fileOwned) {
	const conflicts = [];
	for (const [id, record] of journal) {
		if (!fileOwned(id, null)) continue;
		const b = base.get(id);
		const t = theirs.get(id);
		if (record.kind === "remove") {
			if (!t) journal.delete(id);
			else if (!b || !deepEqual(t.options, b.options)) {
				conflicts.push({
					id,
					reason: b ? "modified in file, removed at runtime" : "added in file, removed at runtime"
				});
				journal.delete(id);
			}
			continue;
		}
		if (!t) {
			if (b) {
				conflicts.push({
					id,
					reason: "removed in file, modified at runtime"
				});
				journal.delete(id);
			}
			continue;
		}
		if (record.created) record.created = false;
		for (const key of Object.keys(record.changes)) {
			if (!fileOwned(id, key)) continue;
			const bv = b?.options[key];
			const tv = t.options[key];
			if (deepEqual(bv, tv) || deepEqual(tv, record.changes[key])) continue;
			conflicts.push({
				id,
				reason: `key "${key}" modified both in file and at runtime`
			});
			delete record.changes[key];
		}
		if (record.parent !== void 0 && b && t.parent !== b.parent && t.parent !== record.parent) {
			conflicts.push({
				id,
				reason: "moved both in file and at runtime"
			});
			record.parent = void 0;
		}
		const moved = record.parent !== void 0 && record.parent !== t.parent;
		if (!Object.keys(record.changes).length && !moved) journal.delete(id);
	}
	return conflicts;
}
//#endregion
//#region ../../../vendor/include/src/patch.ts
function randomId(used) {
	let id;
	do
		id = Math.random().toString(16).slice(2, 10);
	while (used(id));
	return id;
}
/** Give every entry (nested groups included) an id, in place. */
function ensureIds(entries, used) {
	for (const entry of entries) {
		if (!entry.id) entry.id = randomId(used);
		if (entry.group && Array.isArray(entry.config)) ensureIds(entry.config, used);
	}
}
/** Runtime changes are routed back to an inserted entry by its id, so every insert needs one. */
function ensureInsertIds(patches, used) {
	for (const patch of patches ?? []) if (patch.insert) ensureIds(patch.insert, used);
}
const FILE = { type: "file" };
/** Where every entry and key of a patched tree comes from. */
var PatchIndex = class {
	owners;
	keys;
	constructor(owners, keys) {
		this.owners = owners;
		this.keys = keys;
	}
	/** Owner of the entry as a whole. */
	entry(id) {
		if (id === null) return FILE;
		return this.owners.get(id) ?? FILE;
	}
	/** Owner of one key of an entry. */
	key(id, key) {
		const index = this.keys.get(id)?.get(key);
		return index === void 0 ? this.entry(id) : {
			type: "patch",
			index
		};
	}
	fileOwned(id, key) {
		return (key === null ? this.entry(id) : this.key(id, key)).type === "file";
	}
};
/**
* Overlay `patches` onto a fresh clone of `data`. Entry lists from patches
* are cloned too, so the tree owns every entry it mounts. The index is built
* in the same pass, so a patch that does not apply owns nothing.
*/
function applyPatches(data, patches, warn = () => {}) {
	data = structuredClone(data);
	const entries = /* @__PURE__ */ new Map();
	const owners = /* @__PURE__ */ new Map();
	const keys = /* @__PURE__ */ new Map();
	const mount = (list, owner) => {
		for (const options of list) {
			if (options.id) {
				entries.set(options.id, options);
				owners.set(options.id, owner);
				keys.delete(options.id);
			}
			if (options.group && Array.isArray(options.config)) mount(options.config, owner);
		}
	};
	const unmount = (list) => {
		for (const options of list) {
			if (options.id) {
				entries.delete(options.id);
				owners.delete(options.id);
				keys.delete(options.id);
			}
			if (options.group && Array.isArray(options.config)) unmount(options.config);
		}
	};
	mount(data, FILE);
	patches?.forEach((patch, index) => {
		const { id, insert, name, ...overrides } = patch;
		const target = id ? entries.get(id) : void 0;
		if (insert) {
			if (id && !target) return warn("patch insert: entry %C not found", id);
			if (target && !target.group) return warn("patch insert: entry %C is not a group", id);
			const clone = structuredClone(insert);
			if (target) {
				if (!Array.isArray(target.config)) target.config = [];
				target.config.push(...clone);
			} else data.push(...clone);
			mount(clone, {
				type: "embedded",
				index,
				key: "insert"
			});
			return;
		}
		if (!id) return warn("patch: id is required for non-insert patches");
		if (!target) return warn("patch: entry %C not found", id);
		if (name && name !== target.name) return warn("patch: name mismatch for %C (expected %C, got %C), skipping", id, target.name, name);
		if ("config" in overrides && target.group && Array.isArray(target.config)) unmount(target.config);
		const overridden = keys.get(id) ?? /* @__PURE__ */ new Map();
		keys.set(id, overridden);
		for (const [key, value] of Object.entries(overrides)) {
			target[key] = value;
			overridden.set(key, index);
		}
		if ("config" in overrides && target.group && Array.isArray(target.config)) {
			ensureIds(target.config, (id) => entries.has(id));
			target.config = structuredClone(target.config);
			mount(target.config, {
				type: "embedded",
				index,
				key: "config"
			});
		}
	});
	return {
		data,
		index: new PatchIndex(owners, keys)
	};
}
/**
* Route a journal to its owners: file-owned changes are applied to `data`,
* patch-owned ones to `patches`. Both are mutated in place, so pass clones.
* Returns whether any patch changed.
*/
function routeJournal(journal, data, patches, warn) {
	let { index } = applyPatches(data, patches);
	let patched = false;
	const reindex = () => {
		index = applyPatches(data, patches).index;
	};
	const container = (owner) => {
		if (owner.type === "file") return {
			list: data,
			parent: null
		};
		const patch = patches[owner.index];
		return {
			list: patch[owner.key],
			parent: patch.id ?? null
		};
	};
	const children = (parent) => {
		const owner = index.key(parent, "config");
		if (owner.type === "file") return;
		if (owner.type === "patch") {
			const config = patches[owner.index].config;
			return Array.isArray(config) ? config : void 0;
		}
		const found = flatten(container(owner).list).get(parent);
		return found && (found.options.config ??= []);
	};
	const placeAt = (options, parent, position) => {
		const list = parent === null ? void 0 : children(parent);
		if (list) {
			list.splice(Math.min(position, list.length), 0, options);
			patched = true;
		} else if (!place(data, options, parent, position)) warn("cannot place entry %C: group %C not found", options.id, parent);
	};
	for (const [id, record] of journal) {
		const owner = index.entry(id);
		const { list, parent: base } = container(owner);
		const embedded = owner.type === "embedded";
		if (record.kind === "remove") {
			detach(list, id);
			patched ||= embedded;
			reindex();
			continue;
		}
		const current = flatten(list).get(id);
		if (!current) {
			const options = { id };
			applyChanges(options, record.changes);
			placeAt(options, record.parent ?? null, record.position);
			reindex();
			continue;
		}
		if (record.parent !== void 0 && (current.parent ?? base) !== record.parent) {
			detach(list, id);
			patched ||= embedded;
			applyChanges(current.options, record.changes);
			placeAt(current.options, record.parent, record.position);
			reindex();
			continue;
		}
		const patchChanges = {};
		applyChanges(current.options, record.changes, (key) => {
			const keyOwner = index.key(id, key);
			if (keyOwner.type !== "patch") return true;
			(patchChanges[keyOwner.index] ??= {})[key] = record.changes[key];
			return false;
		});
		patched ||= embedded;
		for (const [i, changes] of Object.entries(patchChanges)) {
			applyChanges(patches[i], changes);
			patched = true;
		}
	}
	return patched;
}
//#endregion
//#region ../../../vendor/include/src/index.ts
const driveLetter = /^[A-Za-z]:[\\/]/;
const yamlOptions = {
	schema: "core",
	customTags: [{
		tag: "tag:yaml.org,2002:js",
		identify: isJsExpr,
		resolve: (source) => ({ __jsExpr: source }),
		stringify: (item, ctx, onComment, onChompKeep) => {
			const scalar = new import_dist.Scalar(item.value.__jsExpr);
			return (0, import_util.stringifyString)(Object.assign(scalar, { type: item.type }), ctx, onComment, onChompKeep);
		}
	}]
};
/**
* Parse text in Include's YAML dialect: YAML 1.2 under the core schema, plus `!!js`. A `!!js` scalar becomes a
* child-owned JavaScript expression node that stays literal until its owning Loader entry evaluates it. Include
* reads its own file with the same options.
* @param content - YAML source text.
* @returns the parsed value, or `undefined` for an empty document.
* @throws the first parse error, or the first warning such as an unknown tag; {@link entryYamlErrorPosition} reads its location.
*/
function parseEntryYaml(content) {
	const lines = new import_dist.LineCounter();
	const document = (0, import_dist.parseDocument)(content, {
		...yamlOptions,
		lineCounter: lines
	});
	const [error] = [
		...document.errors,
		...document.warnings,
		...unresolvedAliases(document)
	];
	if (error) {
		error.linePos ??= [lines.linePos(error.pos[0]), lines.linePos(error.pos[1])];
		throw error;
	}
	return document.contents === null ? void 0 : document.toJS();
}
/**
* Serialize a value in Include's YAML dialect. JavaScript expression nodes are written as `!!js` scalars. The output
* never contains anchors or aliases: repeated object references are written out in full, and no option changes this.
* @param value - entry list, patch list, or entry fragment to serialize.
* @param options - output formatting.
* @returns YAML text ending with a newline.
*/
function stringifyEntryYaml(value, options = {}) {
	return (0, import_dist.stringify)(value, {
		...yamlOptions,
		singleQuote: true,
		aliasDuplicateObjects: false,
		lineWidth: options.lineWidth ?? 80
	});
}
/**
* Locate a parse error thrown by {@link parseEntryYaml}.
* @param error - any caught value; only a parse error thrown by {@link parseEntryYaml} yields a position.
* @returns the one-based line and column of the error, or `undefined` when the error carries no source location.
*/
function entryYamlErrorPosition(error) {
	if (!(error instanceof import_dist.YAMLError) || !error.linePos) return void 0;
	const [{ line, col }] = error.linePos;
	return {
		line,
		column: col
	};
}
const types = {
	".json": "application/json",
	".yaml": "application/yaml",
	".yml": "application/yaml"
};
function parseSyntax(content) {
	const lines = new import_dist.LineCounter();
	return {
		document: (0, import_dist.parseDocument)(content, {
			...yamlOptions,
			prettyErrors: false,
			lineCounter: lines
		}),
		lines
	};
}
/**
* The parser accepts an alias without a preceding anchor, which only fails in
* `toJS()` with an unlocated `ReferenceError`. Nodes are visited in document
* order, so an anchor is known exactly when it precedes the alias.
*/
function unresolvedAliases(document) {
	const anchors = /* @__PURE__ */ new Set();
	const unresolved = [];
	(0, import_dist.visit)(document, (_, node) => {
		if ((0, import_dist.isAlias)(node)) {
			if (!anchors.has(node.source)) unresolved.push(node);
		} else if ((0, import_dist.isNode)(node) && node.anchor) anchors.add(node.anchor);
	});
	return unresolved.map((node) => {
		const [start, end] = node.range;
		const message = anchors.has(node.source) ? `Alias *${node.source} must follow its anchor` : `Unresolved alias: *${node.source}`;
		return new import_dist.YAMLParseError([start, end], "BAD_ALIAS", message);
	});
}
const jsonPosition = /\s+at position (\d+)(?: \(line \d+ column \d+\))?$/;
var ConfigFileError = class extends Error {
	stage;
	issues;
	name = "ConfigFileError";
	constructor(stage, path, cause, issues = []) {
		super([`failed to ${stage} config file ${path}`, ...issues.map(({ message, location }) => {
			return `  - ${message} (at ${location.filename}:${location.line}:${location.column})`;
		})].join("\n"), { cause });
		this.stage = stage;
		this.issues = issues;
	}
};
/** The file changed under us between the pre-check and the rename. */
var StaleWriteError = class extends Error {
	name = "StaleWriteError";
};
function isENOENT(error) {
	return error?.code === "ENOENT";
}
const RENAME_RETRIES = 10;
const RENAME_BACKOFF = 20;
/**
* On Windows a rename over a file that another process holds open (typically
* an antivirus scanning what we just wrote) fails with one of these; the lock
* is normally gone within milliseconds. A bounded retry is cheap enough to
* apply on every platform.
*/
function isTransientRenameError(error) {
	const code = error?.code;
	return code === "EACCES" || code === "EPERM" || code === "EBUSY";
}
/** Index path of an entry in a nested entry list. */
function findEntry(entries, id) {
	for (const [index, options] of entries.entries()) {
		if (options.id === id) return [index];
		if (!options.group || !Array.isArray(options.config)) continue;
		const path = findEntry(options.config, id);
		if (path) return [
			index,
			"config",
			...path
		];
	}
}
function findInvalidEntries(entries, prefix = []) {
	return entries.flatMap((options, index) => {
		if (!options || typeof options !== "object" || Array.isArray(options)) return [[...prefix, index]];
		if (!options.group || !Array.isArray(options.config)) return [];
		return findInvalidEntries(options.config, [
			...prefix,
			index,
			"config"
		]);
	});
}
/**
* Range of the node at `path`, or of its deepest ancestor. A collection is
* represented by the key that holds it.
*/
function seek(document, path) {
	let node = document.contents;
	let anchor = (0, import_dist.isNode)(node) ? node.range : void 0;
	for (const key of path) {
		if ((0, import_dist.isAlias)(node)) node = node.resolve(document);
		if ((0, import_dist.isMap)(node)) {
			const pair = node.items.find((pair) => String((0, import_dist.isScalar)(pair.key) ? pair.key.value : pair.key) === String(key));
			if (!pair) break;
			node = pair.value;
			if ((0, import_dist.isNode)(pair.key)) anchor = pair.key.range;
		} else if ((0, import_dist.isSeq)(node)) {
			const item = node.items[key];
			if (!(0, import_dist.isNode)(item)) break;
			node = item;
			anchor = item.range;
		} else break;
	}
	return (0, import_dist.isScalar)(node) ? node.range : anchor;
}
var Include = class extends EntryTree {
	config;
	static inject = ["loader"];
	static [EntryGroup.key] = true;
	filename;
	type;
	/** The last file state we read or wrote. */
	cache;
	/** Tree-side changes that have not reached the file yet. */
	journal = /* @__PURE__ */ new Map();
	/** Where the entries of the applied tree come from. */
	index;
	/** Ids we assigned to entries the file leaves anonymous. */
	anonymous = /* @__PURE__ */ new Map();
	dirtyRead = false;
	dirtyWrite = false;
	_draining;
	/** Only the latest intended tree is ever applied; older ones are skipped. */
	_pendingTree;
	_applyTask;
	_disposed = false;
	_seq = 0;
	persistenceError;
	constructor(ctx, config) {
		super(ctx);
		this.config = config;
		this.enableLogs = config.enableLogs ?? ctx.fiber.entry?.parent.tree.enableLogs ?? false;
		this.filename = fileURLToPath(process.platform === "win32" && driveLetter.test(this.config.path) ? pathToFileURL(this.config.path) : new URL(this.config.path, this.ctx.baseUrl));
		const ext = extname(this.filename);
		if (!types[ext]) throw new Error(`extension "${ext}" not supported`);
		this.type = types[ext];
		this.ctx.baseUrl = new URL(".", pathToFileURL(this.filename)).href;
		ensureInsertIds(config.patches, (id) => !!this.store[id]);
		ctx.on("internal/update", (config, next) => {
			if (config.path !== this.config.path) return next();
			this.config = config;
			ensureInsertIds(config.patches, (id) => !!this.store[id]);
			this._scheduleApply();
			return this._applyTask;
		});
	}
	warn = (format, ...args) => {
		this.ctx[Context.root].logger?.("loader").warn(format, ...args);
	};
	async *[Service.init]() {
		try {
			await this._read();
		} catch (error) {
			if (!isENOENT(error instanceof ConfigFileError && error.stage === "read" ? error.cause : void 0)) throw error;
			if (!this.config.initial) throw new Error(`config file not found: ${this.filename}`);
			const initial = structuredClone(this.config.initial);
			ensureIds(initial, (id) => !!this.store[id]);
			await this._writeText(this.dump(initial));
			await this._read();
		}
		yield () => this.stop();
		await this._applyTask;
	}
	async stop() {
		this._disposed = true;
		this._pendingTree = void 0;
		if (this.journal.size) {
			this.dirtyWrite = true;
			this._drain();
		}
		try {
			await this.flush();
		} finally {
			this.root.stop();
		}
	}
	/**
	* Resolves once every pending read and write has been processed and the
	* tree reflects the outcome. Retries pending writes and rejects while changes remain unsaved.
	*/
	async flush() {
		if (this.journal.size && !this._draining) {
			this.dirtyWrite = true;
			this._drain();
		}
		while (this._draining || this._applyTask) {
			await this._draining;
			await this._applyTask;
		}
		if (this.journal.size) throw this.persistenceError ?? /* @__PURE__ */ new Error(`config file ${this.filename} has ${this.journal.size} unsaved change(s)`);
		this.persistenceError = void 0;
	}
	/** Re-read the file and reconcile the tree with it. */
	refresh() {
		this.dirtyRead = true;
		this._drain();
		return this.flush();
	}
	/** Called synchronously by the loader once a tree-side change is in place. */
	commit(change) {
		this.context.emit("loader/config-update");
		const parent = change.group === this.root ? null : change.group.ctx.fiber.entry.options.id;
		record$1(this.journal, change, parent);
		this.dirtyWrite = true;
		this._drain();
	}
	_drain() {
		if (this._draining) return;
		this._draining = this._loop().finally(() => {
			this._draining = void 0;
		});
	}
	async _loop() {
		while (this.dirtyRead || this.dirtyWrite) {
			if (this.dirtyRead) {
				this.dirtyRead = false;
				try {
					await this._read();
				} catch (error) {
					this.persistenceError = error;
					this.ctx.logger.warn(error);
					if (this.dirtyRead) continue;
					return;
				}
			}
			if (this.dirtyWrite) {
				this.dirtyWrite = false;
				try {
					await this._write();
				} catch (error) {
					this.persistenceError = error;
					this.ctx.logger.error(error);
				}
			}
		}
	}
	async _read() {
		let content;
		try {
			content = await readFile(this.filename, "utf8");
		} catch (error) {
			throw new ConfigFileError("read", this.filename, error);
		}
		if (content === this.cache?.content) return;
		let data;
		let syntax;
		if (this.type === "application/yaml") {
			syntax = parseSyntax(content);
			const { document, lines } = syntax;
			const errors = [
				...document.errors,
				...document.warnings,
				...unresolvedAliases(document)
			];
			if (errors.length) {
				const issues = errors.map((error) => ({
					message: error.message,
					location: this._locate(lines, error.pos[0])
				}));
				throw new ConfigFileError("parse", this.filename, void 0, issues);
			}
			data = document.toJS();
		} else try {
			data = JSON.parse(content);
		} catch (error) {
			const match = error instanceof SyntaxError && error.message.match(jsonPosition);
			if (!match) throw new ConfigFileError("parse", this.filename, error);
			const message = error.message.slice(0, match.index);
			const location = this._locate(parseSyntax(content).lines, +match[1]);
			throw new ConfigFileError("parse", this.filename, void 0, [{
				message,
				location
			}]);
		}
		if (!Array.isArray(data)) {
			const message = "config file must be a top-level array";
			const { document, lines } = syntax ?? parseSyntax(content);
			const range = document.contents?.range;
			if (!range) throw new ConfigFileError("validate", this.filename, /* @__PURE__ */ new TypeError(message));
			throw new ConfigFileError("validate", this.filename, void 0, [{
				message,
				location: this._locate(lines, range[0])
			}]);
		}
		const invalid = findInvalidEntries(data);
		if (invalid.length) {
			const { document, lines } = syntax ?? parseSyntax(content);
			const issues = invalid.map((path) => {
				const range = seek(document, path);
				return {
					message: "entry must be an object",
					location: this._locate(lines, range?.[0] ?? 0)
				};
			});
			throw new ConfigFileError("validate", this.filename, void 0, issues);
		}
		this._assignIds(data);
		if (this.cache) {
			const { index } = applyPatches(data, this.config.patches);
			const conflicts = reconcile(this.journal, flatten(this.cache.data), flatten(data), (id, key) => index.fileOwned(id, key));
			for (const { id, reason } of conflicts) this.ctx.logger.error("config conflict in %C: entry %C %s; file wins", this.filename, id, reason);
		}
		this.cache = {
			content,
			data,
			syntax
		};
		this._scheduleApply();
		if (this.journal.size) this.dirtyWrite = true;
	}
	async _write() {
		if (!this.cache || !this.journal.size) return;
		const current = await readFile(this.filename, "utf8").catch((error) => {
			if (isENOENT(error)) return void 0;
			throw error;
		});
		if (current === void 0) {
			this.ctx.logger.warn("config file %C is missing, %d pending change(s) kept in memory", this.filename, this.journal.size);
			return;
		}
		if (current !== this.cache.content) {
			this.dirtyRead = true;
			this.dirtyWrite = true;
			return;
		}
		const batch = this.journal;
		this.journal = /* @__PURE__ */ new Map();
		const restore = () => {
			for (const [id, record] of this.journal) merge(batch, id, record);
			this.journal = batch;
		};
		const data = structuredClone(this.cache.data);
		const patches = structuredClone(this.config.patches ?? []);
		if (routeJournal(batch, data, patches, this.warn)) {
			this.config = {
				...this.config,
				patches
			};
			if (this.ctx.fiber.entry) try {
				Promise.resolve(this.ctx.fiber.update(this.config)).catch((error) => {
					this.ctx.logger.error(error);
				});
			} catch (error) {
				this.ctx.logger.error(error);
			}
			else this.ctx.logger.warn("patches of %C changed at runtime but cannot be persisted", this.filename);
		}
		if (deepEqual(data, this.cache.data)) {
			this._scheduleApply();
			return;
		}
		const text = this.dump(data);
		try {
			await access(this.filename, constants.W_OK);
		} catch {
			restore();
			this.ctx.logger.warn("config file %C is read-only, %d pending change(s) kept in memory", this.filename, this.journal.size);
			return;
		}
		try {
			await this._writeText(text, this.cache.content);
		} catch (error) {
			restore();
			if (error instanceof StaleWriteError) {
				this.dirtyRead = true;
				this.dirtyWrite = true;
				return;
			}
			this.ctx.logger.warn("failed to write config file %C, %d pending change(s) kept in memory", this.filename, this.journal.size);
			throw error;
		}
		this.cache = {
			content: text,
			data
		};
		this._scheduleApply();
	}
	/**
	* Write through a temp file and a rename, so that no reader ever sees a
	* truncated file. When `expected` is given, the rename (and every retry of
	* it) only goes ahead while the file still holds that content.
	*/
	async _writeText(text, expected) {
		const tmp = join(dirname(this.filename), `.${basename(this.filename)}.${process.pid}.${this._seq++}.tmp`);
		try {
			await writeFile(tmp, text);
			for (let attempt = 0;; attempt++) {
				if (expected !== void 0) {
					if (await readFile(this.filename, "utf8").catch((error) => {
						if (isENOENT(error)) return void 0;
						throw error;
					}) !== expected) throw new StaleWriteError();
				}
				try {
					await rename(tmp, this.filename);
					return;
				} catch (error) {
					if (attempt >= RENAME_RETRIES || !isTransientRenameError(error)) throw error;
				}
				await setTimeout$1(RENAME_BACKOFF * (attempt + 1));
			}
		} catch (error) {
			await rm(tmp, { force: true }).catch(() => {});
			throw error;
		}
	}
	dump(data) {
		return this.type === "application/yaml" ? (0, import_dist.stringify)(data, {
			...yamlOptions,
			singleQuote: true
		}) : JSON.stringify(data, null, 2);
	}
	getLocation(id, path) {
		if (!this.cache || !this.index) return;
		const record = this.journal.get(id);
		if (record?.kind === "remove") return;
		if (path.length && record && String(path[0]) in record.changes) return;
		const owner = path.length ? this.index.key(id, String(path[0])) : this.index.entry(id);
		if (owner.type === "patch") return this.ctx.fiber.entry?.getLocation([
			"config",
			"patches",
			owner.index,
			...path
		]);
		else if (owner.type === "embedded") {
			const prefix = findEntry(this.config.patches[owner.index][owner.key], id);
			if (!prefix) return;
			return this.ctx.fiber.entry?.getLocation([
				"config",
				"patches",
				owner.index,
				owner.key,
				...prefix,
				...path
			]);
		}
		const prefix = findEntry(this.cache.data, id);
		if (!prefix) return;
		const { document, lines } = this.cache.syntax ??= parseSyntax(this.cache.content);
		const range = seek(document, [...prefix, ...path]);
		if (range) return this._locate(lines, range[0]);
	}
	_locate(lines, offset) {
		const { line, col } = lines.linePos(offset);
		return {
			filename: this.filename,
			line,
			column: col
		};
	}
	/**
	* Entries the file leaves anonymous get an id here, before the loader sees
	* them. One that looks exactly like an entry we named on the previous read
	* keeps that id, unless it is already explicitly owned, so editing a
	* neighbor does not restart it; anything else gets a fresh id. Assigned
	* ids stay in memory until the next write.
	*/
	_assignIds(data) {
		const used = /* @__PURE__ */ new Set();
		const collect = (entries) => {
			for (const options of entries) {
				if (options.id) used.add(options.id);
				if (options.group && Array.isArray(options.config)) collect(options.config);
			}
		};
		collect(data);
		for (const patch of this.config.patches ?? []) if (patch.insert) collect(patch.insert);
		const previous = this.anonymous;
		this.anonymous = /* @__PURE__ */ new Map();
		const assign = (entries, parent) => {
			for (const options of entries) {
				if (!options.id) {
					let id;
					for (const [candidate, info] of previous) {
						if (info.parent !== parent || used.has(candidate) || !deepEqual(info.options, options)) continue;
						id = candidate;
						previous.delete(candidate);
						break;
					}
					if (!id) do
						id = Math.random().toString(16).slice(2, 10);
					while (used.has(id) || this.store[id]);
					used.add(id);
					this.anonymous.set(id, {
						parent,
						options: structuredClone(options)
					});
					const rest = { ...options };
					for (const key of Object.keys(options)) delete options[key];
					Object.assign(options, { id }, rest);
				}
				if (options.group && Array.isArray(options.config)) assign(options.config, options.id);
			}
		};
		assign(data, null);
	}
	_scheduleApply() {
		if (this._disposed || !this.cache) return;
		const { data, index } = applyPatches(this.cache.data, this.config.patches, this.warn);
		this.index = index;
		this._pendingTree = applyJournal(data, this.journal, void 0, this.warn);
		this._applyTask ??= (async () => {
			try {
				while (this._pendingTree) {
					const tree = this._pendingTree;
					this._pendingTree = void 0;
					await this.root.update(tree);
				}
			} finally {
				this._applyTask = void 0;
			}
		})();
	}
};
//#endregion
//#region lib/types/bundle-platform.js
/** Host operating-system admission for optional bundle layers. */
const NODE_PLATFORMS = Object.freeze([
	"aix",
	"android",
	"darwin",
	"freebsd",
	"haiku",
	"linux",
	"openbsd",
	"sunos",
	"win32",
	"cygwin",
	"netbsd"
]);
/** A valid bundle declaration excludes the operating system running DSH. */
var UnsupportedBundlePlatformError = class extends Error {
	platforms;
	/**
	* @param platforms Node platform names or `wsl` supported by the bundle.
	* @param platform Operating system of the DSH Host.
	*/
	constructor(platforms, platform) {
		super(`Bundle supports Host platforms ${platforms.join(", ")}; the DSH Host is running ${platform}`);
		this.platforms = platforms;
		this.name = "UnsupportedBundlePlatformError";
	}
};
/**
* Validate package metadata and reject an unsupported Host before selecting or composing a bundle.
* @param platforms The optional `dsh.bundle.platforms` field read from package.json.
* @param platform Operating system of the DSH Host, from Node's `process.platform`.
* @param facts Environment and kernel facts used to admit `wsl` on a Linux Host.
* @throws When the declaration is malformed or excludes the Host; omission allows every platform.
*/
function assertBundlePlatform(platforms, platform, facts = {}) {
	if (platforms === void 0) return;
	if (!Array.isArray(platforms) || platforms.length === 0 || !platforms.every((value) => typeof value === "string" && (value === "wsl" || NODE_PLATFORMS.includes(value)))) throw new Error("dsh.bundle.platforms must be a nonempty list of Node platform names or wsl");
	if (!platforms.includes(platform) && !(platforms.includes("wsl") && isWsl({
		...facts,
		platform
	}))) throw new UnsupportedBundlePlatformError(platforms, platform);
}
//#endregion
//#region lib/types/plugin-compatibility.js
/** Evaluate plugin dsh requirements (`engines.dsh`, else dsh peers) without importing plugin code. */
function objectOf$1(value, field) {
	if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${field} must be an object`);
	return value;
}
function runtimeVersionOf(value) {
	if (typeof value !== "string" || semver.valid(value) === null) throw new Error(`Invalid dsh runtime version: ${JSON.stringify(value)}; expected a semantic version`);
	return value;
}
function identityField(manifest, field) {
	const value = Object.hasOwn(manifest, field) ? manifest[field] : void 0;
	if (typeof value !== "string" || value.trim() === "") throw new Error(`Plugin manifest ${field} must be a non-empty string when dsh requirements are unmet`);
	return value;
}
/**
* Read this app-boot package's version in both source and bundled installations.
* @returns the validated runtime semantic version, preserving its exact spelling.
* @throws if package.json cannot be read or its version is missing or invalid.
*/
function getDshRuntimeVersion() {
	const filename = fileURLToPath(new URL("../package.json", import.meta.url));
	const manifest = objectOf$1(JSON.parse(fs.readFileSync(filename, "utf8")), "app-boot package.json");
	return runtimeVersionOf(Object.hasOwn(manifest, "version") ? manifest.version : void 0);
}
function satisfies(runtimeVersion, range) {
	return range.trim() !== "" && semver.satisfies(runtimeVersion, range, { includePrerelease: true });
}
function unmetRequirements(fields, runtimeVersion) {
	const engines = Object.hasOwn(fields, "engines") ? objectOf$1(fields.engines, "Plugin manifest engines") : {};
	if (Object.hasOwn(engines, "dsh")) {
		const range = engines.dsh;
		if (typeof range !== "string") throw new Error("Plugin manifest engines.dsh must be a string");
		return satisfies(runtimeVersion, range) ? {} : { "engines.dsh": range };
	}
	if (!Object.hasOwn(fields, "peerDependencies")) return {};
	const dependencies = objectOf$1(fields.peerDependencies, "Plugin manifest peerDependencies");
	const unmet = {};
	for (const [name, range] of Object.entries(dependencies)) {
		if (typeof range !== "string") throw new Error(`Plugin manifest peerDependencies[${JSON.stringify(name)}] must be a string`);
		if (name !== "@deepseek-ai/dsh" && !name.startsWith("@deepseek-ai/dsh-")) continue;
		if (!satisfies(runtimeVersion, [
			"workspace:^",
			"workspace:~",
			"workspace:*"
		].includes(range) ? runtimeVersion : range)) unmet[name] = range;
	}
	return unmet;
}
/**
* Check the plugin's dsh requirements against the runtime. An own `engines.dsh` range decides alone and
* peerDependencies are ignored; otherwise every @deepseek-ai/dsh or @deepseek-ai/dsh-* peer must match.
* Prereleases participate in ranges. For peers only, workspace:^, workspace:~, and workspace:* refer to
* the current runtime; other empty or invalid ranges, including any workspace: `engines.dsh`, are unmet.
* @param manifest - parsed plugin package.json; inherited fields are ignored.
* @param exemptions - exact plugin name@version keys mapped to exact runtime versions.
* @param runtimeVersion - running dsh version, defaulting to this app-boot package.
* @returns unmet requirements and exemption status, or undefined when every requirement is met.
* @throws for malformed manifest engines or peer fields, invalid runtime versions, or missing identity on a mismatch.
*/
function evaluatePluginCompatibility(manifest, exemptions = {}, runtimeVersion = getDshRuntimeVersion()) {
	runtimeVersionOf(runtimeVersion);
	const fields = objectOf$1(manifest, "Plugin manifest");
	const requirements = unmetRequirements(fields, runtimeVersion);
	if (Object.keys(requirements).length === 0) return void 0;
	const name = identityField(fields, "name");
	const version = identityField(fields, "version");
	const key = `${name}@${version}`;
	return {
		name,
		version,
		runtimeVersion,
		requirements,
		exempted: (Object.hasOwn(exemptions, key) ? exemptions[key] : void 0)?.includes(runtimeVersion) === true
	};
}
/**
* Describe unmet requirements, their risk, and the exact-version remedy.
* Surfaces with their own grant mechanism or locale render the structured result themselves.
* @param issue - incompatible plugin/runtime result, including exempted mismatches.
* @returns an English diagnostic for logs and stderr.
*/
function pluginCompatibilityWarning(issue) {
	const key = `${issue.name}@${issue.version}`;
	return `Plugin ${key} is incompatible with dsh ${issue.runtimeVersion}: requirements ${JSON.stringify(issue.requirements)}. Running it may cause crashes or data loss. Update the plugin or install a plugin version compatible with this dsh runtime. To accept this risk explicitly, grant the exact-version exemption for ${key} on dsh ${issue.runtimeVersion} with \`dsh plugin allow-version\` or the plugin manager, then retry the installation or restart dsh. Exact-version exemption: ${issue.exempted ? "active" : "not active"}.`;
}
//#endregion
//#region lib/types/profile-compatibility.js
/** Profile-local compatibility permissions readable before any Cordis plugins load. */
/** Independent profile metadata; neither package manifests nor Cordis patches carry grants. */
const PROFILE_COMPATIBILITY_FILENAME = "compatibility.json";
/** Published and scoped npm package names, as npm accepts them in a manifest dependency key. */
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
/** Whether a decoded record accepts only exact DSH versions. */
function isVersionList(value) {
	return Array.isArray(value) && value.every((version) => typeof version === "string" && isExactPluginVersion(version));
}
/** Test whether an exemption names a canonical exact SemVer, including build metadata.
* @param value Version supplied by a manifest or user.
* @returns False for ranges, prefixes, whitespace, and malformed versions.
*/
function isExactPluginVersion(value) {
	const parsed = parse(value);
	return parsed !== null && value === `${parsed.version}${parsed.build.length === 0 ? "" : `+${parsed.build.join(".")}`}`;
}
/** Validate one explicit exemption without granting it.
* @param packageVersion Exact npm package-name@version, never an installation spec or range.
* @param runtimeVersion Exact DSH version, including prerelease and build metadata.
* @throws When either identity is not canonical.
*/
function validatePluginVersionExemption(packageVersion, runtimeVersion) {
	const separator = packageVersion.lastIndexOf("@");
	if (separator <= 0 || !PACKAGE_NAME.test(packageVersion.slice(0, separator)) || !isExactPluginVersion(packageVersion.slice(separator + 1)) || !isExactPluginVersion(runtimeVersion)) throw new Error("Version exemptions require an exact npm package-name@version and an exact DSH runtime version");
}
/** Read the profile's independent compatibility file without loading plugins.
* A missing file authorizes nothing. An unreadable or unparsable file authorizes nothing and is
* reported instead of failing, so a bad file can never make the profile unusable; rejected records
* are skipped while the remaining valid ones still apply.
* @param profileDir Absolute profile directory.
* @returns Accepted exemptions plus every problem found; no manifest fallback is used.
*/
function readProfileCompatibility(profileDir) {
	const filename = join(profileDir, PROFILE_COMPATIBILITY_FILENAME);
	const unreadable = (reason) => ({
		exemptions: {},
		warnings: [`${filename} ${reason}; treating the profile as having no exemptions`],
		rewritable: false
	});
	let text;
	try {
		text = readFileSync(filename, "utf8");
	} catch (error) {
		if (error.code === "ENOENT") return {
			exemptions: {},
			warnings: [],
			rewritable: true
		};
		return unreadable(`cannot be read (${String(error)})`);
	}
	let value;
	try {
		value = JSON.parse(text);
	} catch (error) {
		return unreadable(`is not valid JSON (${String(error)})`);
	}
	if (value === null || typeof value !== "object" || Array.isArray(value)) return unreadable("must map exact package@version keys to DSH version lists");
	const exemptions = {};
	const warnings = [];
	for (const [key, versions] of Object.entries(value)) {
		const separator = key.lastIndexOf("@");
		if (separator <= 0 || !PACKAGE_NAME.test(key.slice(0, separator)) || !isExactPluginVersion(key.slice(separator + 1))) {
			warnings.push(`${filename}: ${JSON.stringify(key)} is not an exact package-name@version key; the record is ignored`);
			continue;
		}
		if (!isVersionList(versions)) {
			warnings.push(`${filename}: ${key} must contain a list of exact DSH versions; the record is ignored`);
			continue;
		}
		exemptions[key] = versions;
	}
	return {
		exemptions,
		warnings,
		rewritable: warnings.length === 0
	};
}
/** Read only the accepted exemptions of a profile.
* @param profileDir Absolute profile directory.
* @returns Exact package-name@version keys mapped to their allowed DSH versions.
*/
function readProfileVersionExemptions(profileDir) {
	return readProfileCompatibility(profileDir).exemptions;
}
/** Persist one informed grant or revocation under the compatibility file's own lock.
* @param profileDir Profile directory; no package manifest is created or modified.
* @param packageVersion Exact manifest package-name@version.
* @param runtimeVersion Exact DSH version; grants must name the current runtime, revocations may name historical ones.
* @param enabled Whether to grant rather than revoke.
* @param acceptRisk Required true for grants after explicit acknowledgement of possible crashes or data loss.
* @returns After the atomic write. Existing plugin instances are not reloaded by this operation.
* @throws For invalid identities, missing consent, a stale runtime, or a file the reader rejected,
* which the user must repair by hand because rewriting it would discard their content.
*/
async function setProfileVersionExemption(profileDir, packageVersion, runtimeVersion, enabled, acceptRisk) {
	validatePluginVersionExemption(packageVersion, runtimeVersion);
	if (enabled && !acceptRisk) throw new Error("Incompatible plugins may cause crashes or data loss. To grant this exact-version exemption, explicitly acknowledge the risk with --accept-risk (acceptRisk: true).");
	const current = getDshRuntimeVersion();
	if (enabled && runtimeVersion !== current) throw new Error(`Cannot approve DSH ${runtimeVersion}: this application runs DSH ${current}. Use --dsh-version ${current}.`);
	await mkdir(profileDir, { recursive: true });
	const filename = join(profileDir, PROFILE_COMPATIBILITY_FILENAME);
	await withFileLock(filename, async () => {
		const current = readProfileCompatibility(profileDir);
		if (!current.rewritable) throw new Error(`${PROFILE_COMPATIBILITY_FILENAME} must be repaired before exemptions change:\n${current.warnings.join("\n")}`);
		const exemptions = current.exemptions;
		const versions = exemptions[packageVersion] ?? [];
		if (enabled) exemptions[packageVersion] = [...new Set([...versions, runtimeVersion])];
		else {
			const retained = versions.filter((version) => version !== runtimeVersion);
			if (retained.length) exemptions[packageVersion] = retained;
			else Reflect.deleteProperty(exemptions, packageVersion);
		}
		await writeFileAtomic(filename, JSON.stringify(exemptions, void 0, 2) + "\n", { mode: 384 });
	});
}
//#endregion
//#region lib/types/profile-resolution/legacy-links.js
/** Package directory and resource canonicalization through the active runtime carrier's filesystem. */
/**
* Return whether the process reads application modules from pkg's virtual filesystem.
* @returns whether pkg owns the module filesystem.
*/
function isPackagedExecutable() {
	return process.pkg !== void 0;
}
/**
* Resolve a directory through the active carrier's filesystem implementation.
* @param path - directory path to canonicalize.
* @returns the canonical directory path.
*/
function realModuleDirectory(path) {
	return isPackagedExecutable() ? realpathSync(path) : realpathSync.native(path);
}
/** Canonicalize a module resource, preserving physical file aliases.
* SEA archive files are symlink-free and support stat and reads, while their containing directories support realpath.
* @param path Existing module resource path.
* @returns Canonical resource path under the active carrier's filesystem.
* @throws When the resource or its directory cannot be inspected or resolved.
*/
function realModuleFile(path) {
	return !isPackagedExecutable() || lstatSync(path).isSymbolicLink() ? realpathSync(path) : join(realModuleDirectory(dirname(path)), basename(path));
}
//#endregion
//#region lib/types/profile-resolution/resolver.js
/** In-memory profile package routing for Node's default ESM and CommonJS loaders. */
const WORKER_RESOLUTION_KEY = "@deepseek-ai/dsh-app-boot/profile-resolution";
const EMPTY_ATTRIBUTES = Object.freeze({});
/** A successor resolution the running process cannot adopt, such as a retained mapping in another directory; it waits for a restart. */
var ResolutionRestartRequired = class extends Error {
	/** @param message Diagnostic naming the rejected changes. */
	constructor(message) {
		super(message);
		this.name = "ResolutionRestartRequired";
	}
};
/**
* Split a bare request into its package name without allocating path segments.
* @param request - module specifier to classify.
* @returns the bare package name, or undefined for non-package requests.
*/
function barePackageName(request) {
	if (!request || request[0] === "." || request[0] === "/" || request[0] === "\\" || request[0] === "#" || request.includes(":") || isBuiltin(request)) return;
	const first = request.indexOf("/");
	if (request[0] !== "@") return first < 0 ? request : request.slice(0, first);
	if (first < 0) return;
	const second = request.indexOf("/", first + 1);
	return second < 0 ? request : request.slice(0, second);
}
/** The JavaScript and native real paths of an existing directory; none for a directory that no longer exists. */
function realSpellings(path) {
	try {
		const native = Reflect.get(realpathSync, "native");
		return [realpathSync(path), ...typeof native === "function" ? [String(Reflect.apply(native, realpathSync, [path]))] : []];
	} catch (_error) {
		return [];
	}
}
function canonicalPath(path) {
	try {
		return realpathSync(path);
	} catch {
		return resolve(path);
	}
}
function prefixes(path) {
	const configured = resolve(path) + sep;
	const canonical = canonicalPath(path) + sep;
	return canonical === configured ? [configured] : [configured, canonical];
}
function compileResolution(resolution) {
	return {
		entries: new Map(resolution.entries.map((entry) => [entry.name, {
			...entry,
			realDir: canonicalPath(entry.packageDir)
		}])),
		bundlePlugins: new Map((resolution.bundlePlugins ?? []).map((plugin) => [plugin.name, plugin.bundleDir])),
		profilesDir: resolution.profilesDir,
		profileDir: resolution.profileDir,
		profilePaths: prefixes(resolution.profilesDir),
		profile: resolution.profileDir === void 0 ? [] : prefixes(resolution.profileDir),
		installationPaths: [...new Set(resolution.entries.filter((entry) => entry.scope === "installation").flatMap((entry) => prefixes(entry.packageDir)))],
		linkedPaths: resolution.linkedRoots.flatMap((root) => prefixes(root.realPath)),
		localPackageNames: new Set(resolution.localPackageNames),
		esmRoutes: /* @__PURE__ */ new Map(),
		cjsRoutes: /* @__PURE__ */ new Map()
	};
}
/**
* The interception layer of a profile is `<profileParent>/node_modules`: an entry occupies its name there, so its
* subpath misses continue above it, and a name without an entry continues at it.
*/
function computeProfileLayer(dir, active) {
	const profileParent = dirname(dir);
	return {
		kind: "profile",
		active,
		localPrefix: dir + sep,
		nativeAfter: join(profileParent, "package.json"),
		after: join(dirname(profileParent), "package.json")
	};
}
/** The interception layer of a module path: from its profile directory inside a profiles tree, or its linked root. */
function findInterceptionLayer(path, resolution) {
	const treeRoot = resolution.profilePaths.find((prefix) => path.startsWith(prefix));
	const activeProfile = resolution.profile.find((prefix) => path.startsWith(prefix));
	const dir = treeRoot !== void 0 ? profileChild(path, treeRoot) : activeProfile?.slice(0, -1);
	if (dir !== void 0) return computeProfileLayer(dir, activeProfile !== void 0);
	if (!startsWithin(path, resolution.linkedPaths)) return void 0;
	if (startsWithin(path, resolution.installationPaths)) return void 0;
	return { kind: "linked" };
}
/** Package names a directory's current manifest lists as peers; an unreadable manifest lists none. */
function readPeerNames(directory) {
	try {
		const peers = JSON.parse(readFileSync(join(directory, "package.json"), "utf8")).peerDependencies;
		return new Set(peers !== null && typeof peers === "object" ? Object.keys(peers) : []);
	} catch (_error) {
		return /* @__PURE__ */ new Set();
	}
}
function startsWithin(path, roots) {
	for (const root of roots) if (path.startsWith(root)) return true;
	return false;
}
/**
* The profile directory owning a module inside the profiles tree: the first path segment below the tree root.
* @param path - module path below `treePrefix`.
* @param treePrefix - profiles directory with a trailing separator.
* @returns the profile directory without a trailing separator.
*/
function profileChild(path, treePrefix) {
	const rest = path.slice(treePrefix.length);
	const end = rest.indexOf(sep);
	return treePrefix + (end < 0 ? rest : rest.slice(0, end));
}
function nativePackageDir(parent, name) {
	for (const searchPath of createRequire(parent).resolve.paths(name)) {
		const candidate = join(searchPath, name);
		if (existsSync(join(candidate, "package.json"))) return candidate;
	}
}
function localPackageCandidate(searchPath, name, flavor) {
	const candidate = join(searchPath, name);
	const stat = statSync(candidate, { throwIfNoEntry: false });
	return (flavor === "esm" ? stat?.isDirectory() === true : stat !== void 0 || [
		".js",
		".json",
		".node"
	].some((extension) => existsSync(candidate + extension))) ? candidate : void 0;
}
function selfReferenceName(parent) {
	let current = dirname(parent);
	while (true) {
		const manifestPath = join(current, "package.json");
		if (existsSync(manifestPath)) {
			let manifest;
			try {
				manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
			} catch (_error) {
				return null;
			}
			return typeof manifest.name === "string" && manifest.exports != null ? manifest.name : false;
		}
		/* v8 ignore next -- scoped module requests normally find an owning manifest before node_modules. */
		if (basename(current) === "node_modules") return false;
		const next = dirname(current);
		if (next === current) return false;
		current = next;
	}
}
function packageImportsTarget(parent, request, conditions) {
	let current = dirname(parent);
	while (true) {
		const manifestPath = join(current, "package.json");
		if (existsSync(manifestPath)) {
			let manifest;
			try {
				manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
			} catch (_error) {
				/* v8 ignore next -- native resolution cannot report MODULE_NOT_FOUND after an invalid scope manifest */
				return;
			}
			try {
				const target = imports(manifest, request, {
					conditions: [...conditions],
					unsafe: true
				})?.[0];
				return target !== void 0 && barePackageName(target) !== void 0 ? {
					specifier: target,
					parentURL: pathToFileURL(manifestPath).href
				} : void 0;
			} catch (_error) {
				/* v8 ignore next -- native resolution cannot report MODULE_NOT_FOUND before selecting a valid mapping */
				return;
			}
		}
		if (basename(current) === "node_modules") return void 0;
		const next = dirname(current);
		/* v8 ignore next -- a MODULE_NOT_FOUND package-import target always has an owning package scope */
		if (next === current) return void 0;
		current = next;
	}
}
function packageSearchPaths(entry, request, cjs) {
	const name = barePackageName(request);
	/* v8 ignore next -- interception routes are created only for bare package requests */
	if (name === void 0) return cjs._nodeModulePaths(dirname(entry.declarer));
	const suffix = sep + name.split("/").join(sep);
	return entry.packageDir.endsWith(suffix) ? [entry.packageDir.slice(0, -suffix.length)] : cjs._nodeModulePaths(dirname(entry.declarer));
}
function localCandidateOwnsResolution(candidate, resolved, request, name) {
	if (startsWithin(resolved, prefixes(candidate))) return true;
	if (sameResolution(candidate, resolved)) return true;
	if ([
		".js",
		".json",
		".node"
	].some((extension) => sameResolution(candidate + extension, resolved))) return true;
	/* v8 ignore next -- a bounded native lookup can escape a candidate only through its root legacy main */
	if (request !== name) return false;
	try {
		const manifest = JSON.parse(readFileSync(join(candidate, "package.json"), "utf8"));
		/* v8 ignore next -- a bounded native lookup outside the package directory requires a legacy main */
		if (typeof manifest.main !== "string") return false;
		return sameResolution(createRequire(join(candidate, "package.json")).resolve(resolve(candidate, manifest.main)), resolved);
	} catch (_error) {
		/* v8 ignore next -- this helper runs only after the same native resolution succeeded */
		return false;
	}
}
function isUnselectedPackageMiss(error) {
	const failure = error;
	return failure.code === "MODULE_NOT_FOUND" && failure.path === void 0;
}
function sameResolution(left, right) {
	if (left === right) return true;
	return canonicalPath(left) === canonicalPath(right);
}
/** A directory as given and in its JavaScript and native real paths, each with a trailing separator. */
function spellings(dir) {
	const result = new Set([dir + sep]);
	for (const real of realSpellings(dir)) result.add(real + sep);
	return [...result];
}
/**
* The previous real directories of packages that moved, each mapped to the current one. Node keeps the real path of
* every link it resolved through and never refreshes it, so a lookup through a link that now points elsewhere still
* selects a file below the target Node saw first; {@link MovedDirectories.relocate} selects the same file below the
* current target instead.
*/
var MovedDirectories = class {
	/** Previous directory to current directory, both with a trailing separator. */
	targets = /* @__PURE__ */ new Map();
	/**
	* Record that a package moved from one directory to another. Every spelling of the previous directory leads to the
	* current one. A directory that an earlier move led to the previous one now leads to the current one as well, since
	* Node still selects files below the earliest target.
	* @param from Previous real directory.
	* @param to Current real directory.
	*/
	record(from, to) {
		const previous = spellings(from);
		const current = to + sep;
		for (const [key, value] of this.targets) if (previous.includes(value)) this.targets.set(key, current);
		for (const key of previous) this.targets.set(key, current);
	}
	/**
	* Forget the previous directories that are current again, in any spelling, and records that lead to themselves.
	* @param current The real directories the published resolution maps.
	*/
	forget(current) {
		const active = /* @__PURE__ */ new Set();
		for (const dir of current) for (const spelling of spellings(dir)) active.add(spelling);
		for (const [key, value] of [...this.targets]) if (active.has(key) || key === value) this.targets.delete(key);
	}
	/**
	* The same file below the current directory when it exists, for a file below a previous directory that an importer
	* outside that directory selected. An importer inside the previous directory keeps its own package's files. The
	* innermost previous directory decides.
	* @param filename Selected file.
	* @param parent Importer path.
	* @returns The file to load.
	*/
	relocate(filename, parent) {
		let from = "";
		for (const dir of this.targets.keys()) if (filename.startsWith(dir) && dir.length > from.length) from = dir;
		if (from === "" || parent?.startsWith(from) === true) return filename;
		const relocated = this.targets.get(from) + filename.slice(from.length);
		return existsSync(relocated) ? relocated : filename;
	}
};
/** One mutable pointer to the immutable runtime resolution. */
var ResolutionRouter = class {
	nodeModulePaths;
	current;
	linkedTargets;
	moved = new MovedDirectories();
	constructor(resolution, nodeModulePaths) {
		this.nodeModulePaths = nodeModulePaths;
		this.current = compileResolution(resolution);
		this.linkedTargets = new Map(resolution.linkedRoots.map((root) => [root.name, root.realPath]));
	}
	replace(successor) {
		const entries = new Map(successor.entries.map((entry) => [entry.name, entry]));
		if (successor.profilesDir !== this.current.profilesDir || successor.profileDir !== this.current.profileDir) throw new Error("profile resolution: a successor cannot change its profile scope");
		const rejected = [];
		const moves = [];
		for (const [name, current] of this.current.entries) {
			const next = entries.get(name);
			if (next === void 0 && current.scope === "profile") continue;
			if (next !== void 0 && current.scope === "profile" && next.scope === "profile") {
				if (current.realDir === canonicalPath(next.packageDir)) continue;
				rejected.push(`profile resolution: replacing ${JSON.stringify(name)} requires a process restart`);
				continue;
			}
			if (next === void 0 || !sameResolution(current.packageDir, next.packageDir) || current.scope === "installation" && !sameResolution(current.declarer, next.declarer) || current.scope === "installation" && current.version !== next.version || current.scope !== next.scope) rejected.push(`profile resolution: replacing ${JSON.stringify(name)} requires a process restart`);
		}
		const localPackageNames = new Set(successor.localPackageNames);
		for (const name of localPackageNames) if (!this.current.localPackageNames.has(name) && this.current.entries.has(name)) rejected.push(`profile resolution: overriding ${JSON.stringify(name)} locally requires a process restart`);
		const targets = new Map(this.linkedTargets);
		for (const [name, previous] of this.linkedTargets) {
			const root = successor.linkedRoots.find((candidate) => candidate.name === name);
			const entry = entries.get(name);
			const target = root?.realPath ?? (entry?.scope === "profile" ? canonicalPath(entry.packageDir) : void 0);
			if (target === void 0 || sameResolution(previous, target)) continue;
			moves.push([previous, target]);
			targets.set(name, target);
		}
		if (rejected.length > 0) throw new ResolutionRestartRequired(rejected.join("; "));
		const next = compileResolution(successor);
		for (const { name, realPath } of successor.linkedRoots) targets.set(name, realPath);
		this.linkedTargets = targets;
		for (const [from, to] of moves) this.moved.record(from, to);
		const current = [];
		for (const entry of next.entries.values()) current.push(entry.realDir);
		for (const root of successor.linkedRoots) current.push(root.realPath);
		this.moved.forget(current);
		this.current = next;
	}
	/**
	* The file to load instead of one Node selected through a link that has moved since; see {@link MovedDirectories}.
	* @param filename Selected file.
	* @param parent Importer path.
	* @returns The file to load.
	*/
	relocate(filename, parent) {
		return this.moved.relocate(filename, parent);
	}
	/** Whether a module path has an interception layer: it lies in the profiles tree, the active profile, or a linked root. */
	hasInterceptionLayerForPath(path) {
		return findInterceptionLayer(path, this.current) !== void 0;
	}
	/** Whether an importer URL is scoped; the answer is memoized with the importer's routes. */
	hasInterceptionLayerForUrl(parentURL) {
		return this.getOrCreateParentRoutesForUrl(parentURL) !== false;
	}
	createParentRoutes(parent, resolution) {
		const layer = findInterceptionLayer(parent, resolution);
		return layer === void 0 ? void 0 : {
			parent,
			layer,
			requests: /* @__PURE__ */ new Map()
		};
	}
	getOrCreateParentRoutesForUrl(parentURL) {
		const resolution = this.current;
		let parentRoutes = resolution.esmRoutes.get(parentURL);
		if (parentRoutes !== void 0) return parentRoutes;
		let parent;
		try {
			parent = fileURLToPath(parentURL);
		} catch {
			parent = void 0;
		}
		parentRoutes = parent === void 0 ? false : this.createParentRoutes(parent, resolution) ?? false;
		resolution.esmRoutes.set(parentURL, parentRoutes);
		return parentRoutes;
	}
	routeScoped(request, parentRoutes, resolution, flavor, cjs) {
		const { parent, layer, requests } = parentRoutes;
		const memo = layer.kind === "profile" && (cjs === void 0 || cjs.cacheable);
		const name = barePackageName(request);
		if (name === void 0) return void 0;
		if (parentRoutes.selfReferenceName === void 0 || !memo) parentRoutes.selfReferenceName = selfReferenceName(parent);
		if (parentRoutes.selfReferenceName === name || parentRoutes.selfReferenceName === null) {
			const state = { route: { kind: "native" } };
			if (memo) requests.set(request, state);
			return state;
		}
		if (layer.kind === "linked") return this.routeLinked(request, name, parent, resolution, flavor, cjs);
		const target = resolution.entries.get(name);
		const candidates = [];
		const localSearchPaths = [];
		for (const searchPath of createRequire(parent).resolve.paths(name)) {
			if (!searchPath.startsWith(layer.localPrefix)) break;
			localSearchPaths.push(searchPath);
			const candidate = localPackageCandidate(searchPath, name, flavor);
			if (candidate !== void 0) candidates.push(candidate);
		}
		if (candidates.length > 0) if (cjs !== void 0) try {
			const resolved = cjs.resolveNative(localSearchPaths);
			const selected = candidates.find((candidate) => localCandidateOwnsResolution(candidate, resolved, request, name));
			if (selected !== void 0) {
				const state = {
					route: {
						kind: "native",
						packageDir: selected
					},
					packageDir: selected,
					cjs: resolved
				};
				if (memo) requests.set(request, state);
				return state;
			}
		} catch (error) {
			if (!isUnselectedPackageMiss(error)) throw error;
		}
		else {
			const selected = candidates[0];
			const state = {
				route: {
					kind: "native",
					packageDir: selected
				},
				packageDir: selected
			};
			requests.set(request, state);
			return state;
		}
		const route = target !== void 0 && (target.scope === "installation" || layer.active) ? {
			kind: "interception",
			entry: target,
			after: layer.after
		} : {
			kind: "native-after-interception",
			parent: layer.nativeAfter
		};
		const state = { route };
		if (route.kind === "interception" && memo) requests.set(request, state);
		return state;
	}
	routeLinked(request, name, parent, resolution, flavor, cjs) {
		const target = resolution.entries.get(name);
		if (target === void 0) return { route: { kind: "native" } };
		const ancestors = this.nodeModulePaths(dirname(parent));
		const ancestorSet = new Set(ancestors);
		const searchPaths = flavor === "esm" ? ancestors : createRequire(parent).resolve.paths(name);
		for (const searchPath of searchPaths) {
			const directory = dirname(searchPath);
			if (ancestorSet.has(searchPath) && readPeerNames(directory).has(name)) {
				const route = {
					kind: "interception",
					entry: target,
					after: join(dirname(directory), "package.json")
				};
				if (cjs === void 0) return { route };
				try {
					const resolved = cjs.resolveEntry(target, route.after);
					if (localCandidateOwnsResolution(target.packageDir, resolved, request, name)) return {
						route,
						packageDir: target.packageDir,
						cjs: resolved
					};
				} catch (error) {
					if (!isUnselectedPackageMiss(error)) throw error;
				}
				continue;
			}
			const candidate = localPackageCandidate(searchPath, name, flavor);
			if (candidate === void 0) continue;
			if (cjs === void 0) return {
				route: {
					kind: "native",
					packageDir: candidate
				},
				packageDir: candidate
			};
			try {
				const resolved = cjs.resolveNative([searchPath]);
				if (localCandidateOwnsResolution(candidate, resolved, request, name)) return {
					route: {
						kind: "native",
						packageDir: candidate
					},
					packageDir: candidate,
					cjs: resolved
				};
			} catch (error) {
				if (!isUnselectedPackageMiss(error)) throw error;
			}
		}
		return cjs === void 0 ? { route: { kind: "native" } } : {
			route: { kind: "native" },
			cjs: cjs.resolveNative([])
		};
	}
	routeLocalPackage(request, parentRoutes, resolution) {
		const name = barePackageName(request);
		const { layer } = parentRoutes;
		if (name === void 0 || layer.kind !== "profile" || !layer.active || !resolution.localPackageNames.has(name)) return void 0;
		const state = { route: { kind: "native" } };
		parentRoutes.requests.set(request, state);
		return state;
	}
	/**
	* Route a plugin row that the config tree requests to the bundle plugin of that name. The config tree's importer is
	* the active profile directory itself; a module file inside the profile, such as a package in its node_modules, is
	* another importer and keeps its own lookup.
	*/
	routeBundlePlugin(request, parentRoutes, resolution) {
		const name = barePackageName(request);
		const { layer, parent } = parentRoutes;
		if (name === void 0 || layer.kind !== "profile" || !resolution.profile.includes(parent)) return void 0;
		const bundleDir = resolution.bundlePlugins.get(name);
		if (bundleDir === void 0) return void 0;
		const bundle = join(canonicalPath(bundleDir), "package.json");
		const imported = this.routeUrl(request, pathToFileURL(bundle).href);
		const state = imported === void 0 || imported.route.kind === "native" ? { route: {
			kind: "native-after-interception",
			parent: bundle
		} } : imported;
		parentRoutes.requests.set(request, state);
		return state;
	}
	routeUrl(request, parentURL) {
		const resolution = this.current;
		const parentRoutes = this.getOrCreateParentRoutesForUrl(parentURL);
		if (parentRoutes === false) return void 0;
		const cached = parentRoutes.requests.get(request);
		if (cached !== void 0) return cached;
		const plugin = this.routeBundlePlugin(request, parentRoutes, resolution);
		if (plugin !== void 0) return plugin;
		const local = this.routeLocalPackage(request, parentRoutes, resolution);
		if (local !== void 0) return local;
		return this.routeScoped(request, parentRoutes, resolution, "esm");
	}
	routePath(request, parent, cjs) {
		const resolution = this.current;
		let parentRoutes = resolution.cjsRoutes.get(parent);
		if (parentRoutes === false) return void 0;
		const cached = cjs.cacheable ? parentRoutes?.requests.get(request) : void 0;
		if (cached !== void 0) return cached;
		if (parentRoutes === void 0) {
			parentRoutes = this.createParentRoutes(parent, resolution) ?? false;
			resolution.cjsRoutes.set(parent, parentRoutes);
			if (parentRoutes === false) return void 0;
		}
		return this.routeScoped(request, parentRoutes, resolution, "cjs", cjs);
	}
	packageDir(specifier, parentURL) {
		const name = barePackageName(specifier);
		if (name === void 0) return void 0;
		const state = this.routeUrl(name, parentURL);
		if (state?.route.kind === "interception") return state.route.entry.packageDir;
		if (state?.packageDir !== void 0) return state.packageDir;
		let parent;
		try {
			parent = state?.route.kind === "native-after-interception" ? state.route.parent : fileURLToPath(parentURL);
		} catch {
			return;
		}
		const found = nativePackageDir(parent, name);
		if (state !== void 0 && found !== void 0) state.packageDir = found;
		return found;
	}
};
function internalModules() {
	const addon = createRequire(import.meta.url)("node-addon-require-builtin");
	const esmModule = addon.requireBuiltin("internal/modules/esm/loader");
	const cjsModule = addon.requireBuiltin("internal/modules/cjs/loader");
	const cjsHelpers = addon.requireBuiltin("internal/modules/helpers");
	const esmUtils = addon.requireBuiltin("internal/modules/esm/utils");
	const esmResolve = addon.requireBuiltin("internal/modules/esm/resolve");
	const esm = esmModule.getOrInitializeCascadedLoader();
	const modern = "getOrCreateModuleJob" in esm;
	/* v8 ignore start -- the supported Node 24/26 matrix validates each available Internal interface */
	if (typeof esm.resolveSync !== "function" || typeof Reflect.get(esm, modern ? "getOrCreateModuleJob" : "getModuleJobForImport") !== "function" || !modern && typeof Reflect.get(esm, "resolve") !== "function" || typeof cjsModule.Module._resolveFilename !== "function" || typeof cjsHelpers.getCjsConditions !== "function" || typeof esmUtils.getDefaultConditions !== "function" || typeof esmResolve.defaultResolve !== "function") throw new Error("profile resolution: unsupported Node module loader");
	/* v8 ignore stop */
	return {
		esm,
		esmDefaultResolve: (specifier, context) => esmResolve.defaultResolve(specifier, context),
		esmConditions: esmUtils.getDefaultConditions(),
		cjs: cjsModule.Module,
		cjsConditions: cjsHelpers.getCjsConditions(),
		modern
	};
}
/**
* Replace a resolver error's message and the same text in its stack.
* Node's module-hooks thread serializes errors and returns the stack accessor as a read-only configurable
* data property, so a rejected stack assignment redefines the property value.
* @param error - resolver error to update in place.
* @param message - replacement message.
*/
function replaceErrorMessage(error, message) {
	const { message: originalMessage, stack } = error;
	error.message = message;
	/* v8 ignore next -- Node's resolver errors always carry a stack */
	if (stack === void 0) return;
	const replaced = stack.replace(originalMessage, message);
	if (!Reflect.set(error, "stack", replaced)) Object.defineProperty(error, "stack", { value: replaced });
}
function throwWithImporter(error, routedParent, parent) {
	const code = error.code;
	if (error instanceof Error && (code === "ERR_MODULE_NOT_FOUND" || code === "ERR_PACKAGE_PATH_NOT_EXPORTED")) {
		const routedPath = fileURLToPath(routedParent);
		const parentPath = fileURLToPath(parent);
		replaceErrorMessage(error, error.message.replaceAll(routedParent, parent).replaceAll(routedPath, parentPath));
	}
	throw error;
}
function throwWithoutCjsAnchor(error, anchor) {
	const resolved = error;
	const requireStack = resolved.requireStack;
	if (error instanceof Error && resolved.code === "MODULE_NOT_FOUND" && requireStack?.[0] !== void 0 && sameResolution(requireStack[0], anchor)) {
		const originalMessage = error.message;
		const originalBlock = `\nRequire stack:\n${requireStack.map((path) => `- ${path}`).join("\n")}`;
		const remaining = requireStack.slice(1);
		/* v8 ignore next -- routed calls always retain the original importing module */
		const replacement = remaining.length === 0 ? "" : `\nRequire stack:\n${remaining.map((path) => `- ${path}`).join("\n")}`;
		error.message = originalMessage.replace(originalBlock, replacement);
		resolved.requireStack = remaining;
		const stack = error.stack;
		/* v8 ignore next -- Node's resolver errors always carry a stack */
		if (stack !== void 0) error.stack = stack.replace(originalMessage, error.message);
	}
	throw error;
}
/**
* Install one runtime resolution as the interception on Node's default ESM and CommonJS resolvers.
* @param resolution - complete package table and profile scope.
* @returns an interception that publishes a successor or restores the native methods.
*/
function installRuntimeInterception(resolution) {
	const { esm, esmDefaultResolve, esmConditions, cjs, cjsConditions, modern } = internalModules();
	const router = new ResolutionRouter(resolution, (directory) => cjs._nodeModulePaths(directory));
	let delegatedEsm;
	const adaptEsm = (native) => {
		const adapted = (request, parent, attributes) => {
			const delegated = delegatedEsm;
			/* v8 ignore next -- reentry requires a separate synchronous Node hook; supported launches install none */
			if (delegated !== void 0 && delegated.parent === parent && delegated.request === request) return native(request, parent, attributes);
			if (parent === void 0 || !router.hasInterceptionLayerForUrl(parent)) return native(request, parent, attributes);
			const state = router.routeUrl(request, parent);
			if (state === void 0) {
				const target = request[0] === "#" ? packageImportsTarget(fileURLToPath(parent), request, esmConditions) : void 0;
				if (target === void 0) return native(request, parent, attributes);
				const restoreImporter = (error) => throwWithImporter(error, target.parentURL, parent);
				let expected;
				try {
					expected = adapted(target.specifier, target.parentURL, attributes);
					/* v8 ignore next -- the current loader resolves synchronously; the private interface also permits Promise results */
					if (expected instanceof Promise) expected = expected.catch(restoreImporter);
				} catch (error) {
					return restoreImporter(error);
				}
				return expected;
			}
			const cacheable = attributes === EMPTY_ATTRIBUTES || Object.keys(attributes).length === 0;
			if (cacheable && state.esm !== void 0) return state.esm;
			const route = state.route;
			if (route.kind === "native") {
				const result = native(request, parent, attributes);
				if (cacheable && !(result instanceof Promise)) state.esm = result;
				return result;
			}
			const routedParent = pathToFileURL(route.kind === "interception" ? route.entry.declarer : route.parent).href;
			const previous = delegatedEsm;
			delegatedEsm = {
				parent: routedParent,
				request
			};
			const restoreImporter = (error) => throwWithImporter(error, routedParent, parent);
			try {
				let result;
				try {
					result = native(request, routedParent, attributes);
				} catch (error) {
					return restoreImporter(error);
				}
				/* v8 ignore next -- the current loader resolves synchronously; the private interface also permits Promise results */
				if (result instanceof Promise) return result.catch(restoreImporter);
				if (cacheable) state.esm = result;
				return result;
			} finally {
				delegatedEsm = previous;
			}
		};
		const relocate = (result, parent) => {
			if (!result.url.startsWith("file:")) return result;
			const url = new URL(result.url);
			const filename = fileURLToPath(url);
			const relocated = router.relocate(filename, parent?.startsWith("file:") === true ? fileURLToPath(parent) : void 0);
			if (relocated === filename) return result;
			url.pathname = pathToFileURL(relocated).pathname;
			return {
				...result,
				url: url.href
			};
		};
		return (request, parent, attributes) => {
			const result = adapted(request, parent, attributes);
			/* v8 ignore next -- the current loader resolves synchronously; the private interface also permits Promise results */
			return result instanceof Promise ? result.then((resolved) => relocate(resolved, parent)) : relocate(result, parent);
		};
	};
	let restoreEsm;
	/* v8 ignore else -- supported Node releases use v2; the v1 adapter serves Node before 24.12, below the supported floor */
	if (modern) {
		const loader = esm;
		const original = Reflect.get(loader, "resolveSync");
		const resolveRequest = adaptEsm((request, parent, attributes) => original.call(loader, parent, {
			specifier: request,
			attributes
		}));
		const wrapped = (parent, request, ...rest) => rest.length ? Reflect.apply(original, loader, [
			parent,
			request,
			...rest
		]) : resolveRequest(request.specifier, parent, request.attributes ?? EMPTY_ATTRIBUTES);
		loader.resolveSync = wrapped;
		restoreEsm = () => {
			/* v8 ignore else -- interceptions are disposed in reverse installation order */
			if (loader.resolveSync === wrapped) loader.resolveSync = original;
		};
	} else {
		const loader = esm;
		const original = Reflect.get(loader, "resolve");
		const originalSync = Reflect.get(loader, "resolveSync");
		const resolveRequest = adaptEsm((request, parent, attributes) => original.call(loader, request, parent, attributes));
		const resolveRequestSync = adaptEsm((request, parent, attributes) => originalSync.call(loader, request, parent, attributes));
		const wrapped = (request, parent, attributes = EMPTY_ATTRIBUTES) => resolveRequest(request, parent, attributes);
		const wrappedSync = (request, parent, attributes = EMPTY_ATTRIBUTES) => resolveRequestSync(request, parent, attributes);
		loader.resolve = wrapped;
		loader.resolveSync = wrappedSync;
		restoreEsm = () => {
			if (loader.resolve === wrapped) loader.resolve = original;
			if (loader.resolveSync === wrappedSync) loader.resolveSync = originalSync;
		};
	}
	const originalFilename = Reflect.get(cjs, "_resolveFilename");
	let delegatedCjs = 0;
	const resolveRoutedCjs = (request, routed, parent, main, options) => {
		const anchor = routed.kind === "interception" ? routed.entry.declarer : routed.parent;
		const synthetic = new cjs(anchor);
		synthetic.parent = parent;
		synthetic.filename = anchor;
		synthetic.paths = routed.kind === "interception" ? packageSearchPaths(routed.entry, request, cjs) : cjs._nodeModulePaths(dirname(anchor));
		try {
			return originalFilename.call(cjs, request, synthetic, main, options);
		} catch (error) {
			return throwWithoutCjsAnchor(error, anchor);
		}
	};
	const resolveNativeCjs = (request, searchPaths, parent, parentFilename, main, conditions) => {
		const synthetic = new cjs(parentFilename);
		if (parent.parent !== void 0) synthetic.parent = parent.parent;
		synthetic.filename = parentFilename;
		synthetic.paths = [...searchPaths];
		const options = conditions === void 0 ? void 0 : { conditions };
		return originalFilename.call(cjs, request, synthetic, main, options);
	};
	const resolvePackageImportCjs = (target, conditions) => {
		const state = router.routeUrl(target.specifier, target.parentURL);
		const resolveFrom = (parentURL) => fileURLToPath(esmDefaultResolve(target.specifier, {
			parentURL,
			conditions: [...conditions]
		}).url);
		/* v8 ignore next -- the target manifest was found inside the established profile scope */
		if (state === void 0) return resolveFrom(target.parentURL);
		if (state.route.kind === "native") return resolveFrom(target.parentURL);
		const route = state.route;
		if (route.kind === "native-after-interception") return resolveFrom(pathToFileURL(route.parent).href);
		return resolveFrom(pathToFileURL(route.entry.declarer).href);
	};
	const wrappedFilename = (request, parent, main, options) => {
		if (delegatedCjs || !parent?.filename || options?.paths !== void 0) return originalFilename.call(cjs, request, parent, main, options);
		const parentFilename = parent.filename;
		const cacheable = options?.conditions === void 0;
		const routedOptions = options?.conditions === void 0 ? void 0 : { conditions: options.conditions };
		const state = router.routePath(request, parentFilename, {
			cacheable,
			resolveNative: (searchPaths) => resolveNativeCjs(request, searchPaths, parent, parentFilename, main, options?.conditions),
			resolveEntry: (entry, after) => {
				delegatedCjs++;
				try {
					return resolveRoutedCjs(request, {
						kind: "interception",
						entry,
						after
					}, parent, main, routedOptions);
				} finally {
					delegatedCjs--;
				}
			}
		});
		if (state === void 0) {
			const scoped = router.hasInterceptionLayerForPath(parentFilename);
			const conditions = options?.conditions ?? cjsConditions;
			const target = request[0] === "#" && scoped ? packageImportsTarget(parentFilename, request, conditions) : void 0;
			if (target === void 0) return originalFilename.call(cjs, request, parent, main, options);
			return resolvePackageImportCjs(target, conditions);
		}
		if (state.cjs !== void 0) return state.cjs;
		const route = state.route;
		if (route.kind === "native") {
			const result = originalFilename.call(cjs, request, parent, main, options);
			if (cacheable) state.cjs = result;
			return result;
		}
		delegatedCjs++;
		try {
			let expected;
			try {
				expected = resolveRoutedCjs(request, route, parent, main, routedOptions);
			} catch (error) {
				if (route.kind !== "interception" || !isUnselectedPackageMiss(error)) throw error;
				expected = resolveRoutedCjs(request, {
					kind: "native-after-interception",
					parent: route.after
				}, parent, main, routedOptions);
			}
			if (cacheable) state.cjs = expected;
			return expected;
		} finally {
			delegatedCjs--;
		}
	};
	const relocatedFilename = (request, parent, main, options) => {
		const filename = wrappedFilename(request, parent, main, options);
		return isAbsolute(filename) ? router.relocate(filename, parent?.filename ?? void 0) : filename;
	};
	cjs._resolveFilename = relocatedFilename;
	return {
		packageDir(specifier, parentURL) {
			return router.packageDir(specifier, parentURL);
		},
		replace(next) {
			router.replace(next);
		},
		dispose() {
			/* v8 ignore else -- interceptions are disposed in reverse installation order */
			if (cjs._resolveFilename === relocatedFilename) cjs._resolveFilename = originalFilename;
			restoreEsm();
		}
	};
}
/**
* Publish one runtime resolution for Harness-owned Workers.
* @param resolution - complete package table and profile scope.
* @returns a disposer restoring the previous thread environment data.
*/
function registerWorkerResolution(resolution) {
	const previous = getEnvironmentData(WORKER_RESOLUTION_KEY);
	setEnvironmentData(WORKER_RESOLUTION_KEY, { resolution });
	return () => {
		setEnvironmentData(WORKER_RESOLUTION_KEY, previous);
	};
}
//#endregion
//#region lib/types/profile.js
/**
* Profile discovery, initialization, and patch-layer composition for the
* `dsh --profile` launcher family.
*
* A profile is a directory under `$DSH_HOME/profiles/<name>` holding a
* `package.json` (out-of-tree plugin dependencies plus the profile manifest
* `dsh.profile` with its ordered `bundles` list) and a `cordis.patch.yml`
* (the user's own patch layer, applied after every bundle layer). Bundles are
* npm packages whose manifest declares
* `"dsh": { "bundle": { "patch": "./cordis.patch.yml" } }` (one file, or an
* ordered list of files); the tree is composed by applying each bundle's patch
* lists in `dsh.profile.bundles` order over an empty entry list, then the
* profile's own patches, then any launcher layers (`--patch` files and
* flag-derived patches).
*
* Module resolution is two-anchor by construction: a bundle name resolves
* first from the dsh installation (the launcher's own package), then from the
* profile directory. Pnpm-managed entries in the profile's `node_modules`
* resolve first. The runtime resolution supplies packages carried by the
* installation and selected bundles to Node's ESM and CommonJS resolvers.
* @module @deepseek-ai/dsh-app-boot/profile
*/
/** Directory under the Harness home holding every profile. */
const PROFILES_DIR = "profiles";
/** The user patch layer inside a profile directory (hot-reloaded on long-lived surfaces). */
const PROFILE_PATCH_FILENAME = "cordis.patch.yml";
/**
* The patch files a bundle declares, as written: one file for a string
* `patch`, the listed files in order for an array.
* @param bundle - the bundle's `dsh.bundle` declaration, as read from package.json.
* @returns the package-relative patch file paths in application order.
* @throws {Error} when `patch` is neither a string nor a list of strings.
*/
function bundlePatchFiles(bundle) {
	const declared = typeof bundle.patch === "string" ? [bundle.patch] : bundle.patch;
	if (!Array.isArray(declared) || !declared.every((file) => typeof file === "string")) throw new Error("dsh.bundle.patch must be a file path or a list of file paths");
	return declared;
}
/**
* Resolve a bundle declaration to its ordered absolute patch files.
* @param packageDir - absolute directory of the bundle package.
* @param bundle - the bundle's `dsh.bundle` declaration, as read from package.json.
* @returns the absolute patch file paths in application order.
* @throws {Error} when `patch` is neither a string nor a list of strings.
*/
function bundlePatchPaths(packageDir, bundle) {
	return bundlePatchFiles(bundle).map((file) => join(packageDir, file));
}
/**
* Print each skipped bundle once; loading never prints, so launchers call this once per start.
* @param binName - the diagnostic prefix.
* @param profile - the loaded profile.
*/
function reportSkippedBundles(binName, profile) {
	for (const { packageName, reason } of profile.skippedBundles) process.stderr.write(`${binName}: skipping profile bundle ${JSON.stringify(packageName)}: ${reason}\n`);
}
/**
* Print each bundle plugin warning once; computing a resolution never prints, so launchers call this once per start.
* @param binName - the diagnostic prefix.
* @param resolution - the computed resolution.
*/
function reportBundlePluginWarnings(binName, resolution) {
	for (const warning of resolution.bundlePluginWarnings) process.stderr.write(`${binName}: warning: ${warning}\n`);
}
/**
* Resolve a profile's directory under the Harness home.
* @param name - the profile name (`dsh --profile <name>`).
* @param home - the Harness home; defaults to {@link resolveDshHome}.
* @returns the absolute profile directory (which may not exist yet).
*/
function resolveProfileDir(name, home = resolveDshHome()) {
	if (name === "" || name.includes("/") || name.includes("\\") || name === "." || name === ".." || name === "node_modules") throw new Error(`dsh: invalid profile name ${JSON.stringify(name)}`);
	return join(home, PROFILES_DIR, name);
}
const PROFILE_PATCH_TEMPLATE = `# Your patch layer for this dsh profile, applied after every bundle layer:
# a top-level YAML array of loader patch entries (id-targeted config
# overrides, disables, and insert lists; \`!!js\` expressions allowed).
[]
`;
const PROFILE_PNPM_WORKSPACE = `packages:
  - .

nodeLinker: hoisted
autoInstallPeers: false
`;
/**
* Initialize a profile directory: manifest, empty user patch layer, and the
* pnpm settings out-of-tree plugins need. Existing files are never touched,
* so re-running is a no-op on an initialized profile.
* @param dir - the profile directory from {@link resolveProfileDir}.
* @param bundles - the initial `dsh.profile.bundles` layer list.
*/
function initProfile(dir, bundles) {
	mkdirSync(dir, { recursive: true });
	const manifestPath = join(dir, "package.json");
	if (!existsSync(manifestPath)) {
		const manifest = {
			name: `dsh-profile-${basename(dir)}`,
			private: true,
			dependencies: {},
			dsh: { profile: { bundles: [...bundles] } }
		};
		writeFileSync(manifestPath, JSON.stringify(manifest, void 0, 2) + "\n");
	}
	const patchPath = join(dir, PROFILE_PATCH_FILENAME);
	if (!existsSync(patchPath)) writeFileSync(patchPath, PROFILE_PATCH_TEMPLATE);
	const workspacePath = join(dir, "pnpm-workspace.yaml");
	if (!existsSync(workspacePath)) writeFileSync(workspacePath, PROFILE_PNPM_WORKSPACE);
}
/** Directory where the link backend of the dsh 0.1.5 releases projected bundle-carried packages into a profile. */
const LINK_PROJECTION_DIR = ".dsh-module-fallback";
/**
* Remove the package projections a link-backend launch left in a profile.
* Only symlinks under the profile's `node_modules` whose target lies inside
* `<profile>/.dsh-module-fallback/node_modules` are unlinked, then that directory is removed;
* pnpm-installed packages and every other symlink stay. A profile without the directory is untouched.
* @param dir - the profile directory.
*/
function removeLinkProjections(dir) {
	const owned = join(dir, LINK_PROJECTION_DIR);
	if (!existsSync(owned)) return;
	const ownedModules = join(owned, "node_modules");
	for (const link of symlinksUnder(join(dir, "node_modules"))) if (pointsInto(link, ownedModules)) unlinkSync(link);
	rmSync(owned, {
		recursive: true,
		force: true
	});
}
/** Top-level and scoped entries under a node_modules directory that are symlinks or junctions. */
function symlinksUnder(modules) {
	const links = [];
	if (!existsSync(modules)) return links;
	for (const entry of readdirSync(modules, { withFileTypes: true })) {
		const path = join(modules, entry.name);
		if (entry.isSymbolicLink()) links.push(path);
		else if (entry.name.startsWith("@") && entry.isDirectory()) {
			for (const child of readdirSync(path, { withFileTypes: true })) if (child.isSymbolicLink()) links.push(join(path, child.name));
		}
	}
	return links;
}
/**
* Active profile `node_modules` entries linked outside the shared profiles tree and the active profile.
* Missing targets and files are not linked roots; invalid link chains retain Node's diagnostic.
*/
function linkedProfileRoots(profile, profilesDir) {
	const modules = join(profile.dir, "node_modules");
	const links = symlinksUnder(modules);
	if (links.length === 0) return [];
	let tree;
	try {
		tree = realModuleDirectory(profilesDir) + sep;
	} catch (error) {
		if (error.code !== "ENOENT") throw error;
		tree = resolve(profilesDir) + sep;
	}
	const excludedTrees = [tree, realModuleDirectory(profile.dir) + sep];
	const roots = [];
	for (const linkPath of links) {
		let realPath;
		try {
			realPath = realModuleDirectory(linkPath);
		} catch (error) {
			if (error.code !== "ENOENT") throw error;
			continue;
		}
		if (excludedTrees.some((prefix) => realPath + sep === prefix || realPath.startsWith(prefix)) || !statSync(realPath).isDirectory()) continue;
		roots.push({
			name: relative(modules, linkPath).split(sep).join("/"),
			realPath
		});
	}
	return roots.sort((left, right) => left.name.localeCompare(right.name));
}
/** Whether a symlink's target directory is `root` or lies below it. */
function pointsInto(link, root) {
	try {
		const target = resolve(dirname(link), readlinkSync(link));
		const parent = realpathSync.native(dirname(target));
		const rootPath = realpathSync.native(root);
		return parent === rootPath || parent.startsWith(rootPath + sep);
	} catch (error) {
		/* v8 ignore next 2 -- a non-ENOENT realpath failure requires a host filesystem fault */
		if (error.code === "ENOENT") return false;
		/* v8 ignore next -- see the host-filesystem exception above */
		throw error;
	}
}
/** Read one package manifest while traversing a dependency graph. */
function readPackageManifest(anchor) {
	return JSON.parse(readFileSync(anchor, "utf8"));
}
/** Return dependency names that may be imported by a loader-visible plugin. */
function profileDependencyNames(manifest) {
	return [
		...Object.keys(manifest.dependencies ?? {}),
		...Object.keys(manifest.peerDependencies ?? {}),
		...Object.keys(manifest.optionalDependencies ?? {})
	];
}
/** Resolve the installation packages that the runtime resolver supplies to every profile. */
function collectInstallationScopePackages(installAnchor, skippedBundles) {
	const canonicalAnchor = join(realModuleDirectory(dirname(installAnchor)), basename(installAnchor));
	const appManifest = readPackageManifest(canonicalAnchor);
	const links = /* @__PURE__ */ new Map();
	const declarers = /* @__PURE__ */ new Map();
	const versions = /* @__PURE__ */ new Map();
	/* v8 ignore next -- a real app manifest always declares its name */
	if (appManifest.name !== void 0) {
		links.set(appManifest.name, dirname(installAnchor));
		declarers.set(appManifest.name, canonicalAnchor);
		versions.set(appManifest.name, appManifest.version);
	}
	const queue = [{
		anchor: canonicalAnchor,
		manifest: appManifest
	}];
	for (let next = queue.shift(); next !== void 0; next = queue.shift())
 /* v8 ignore next -- a real app manifest always declares dependencies */
	for (const dep of profileDependencyNames(next.manifest)) {
		if (links.has(dep)) continue;
		const dir = packageDirFromAnchor(next.anchor, dep);
		if (dir === void 0) continue;
		const manifestPath = join(realModuleDirectory(dir), "package.json");
		let manifest;
		try {
			manifest = skippedBundles.has(dep) ? readProfileManifest("dsh", dir) : readPackageManifest(manifestPath);
		} catch (error) {
			if (!skippedBundles.has(dep)) throw error;
			continue;
		}
		links.set(dep, dir);
		declarers.set(dep, next.anchor);
		versions.set(dep, manifest.version);
		queue.push({
			anchor: manifestPath,
			manifest
		});
	}
	return {
		packageNames: new Set(links.keys()),
		packageDirs: links,
		declarers,
		versions
	};
}
/**
* Compute the runtime resolution without writing module-resolution files.
* @param options - installation anchor, optional loaded profile, and Harness home.
* @returns the complete immutable runtime resolution.
*/
async function createRuntimeResolution(options) {
	const { installAnchor, profile, home = resolveDshHome() } = options;
	const profilesDir = join(home, PROFILES_DIR);
	const manifest = readOptionalProfileManifest(profile);
	const { packageNames, packageDirs, declarers, versions } = collectInstallationScopePackages(installAnchor, new Set(profile?.skippedBundles.map((skipped) => skipped.packageName)));
	const profileDeclarers = /* @__PURE__ */ new Map();
	const profileVersions = /* @__PURE__ */ new Map();
	const localPackageNames = profile === void 0 ? [] : installedProfilePackageNames(profile, manifest);
	const profilePackages = profile === void 0 ? /* @__PURE__ */ new Map() : collectProfileScopePackages(profile, packageNames, profileDeclarers, profileVersions);
	const linkedRoots = profile === void 0 ? [] : linkedProfileRoots(profile, profilesDir);
	const bundlePlugins = profile === void 0 ? {
		plugins: [],
		warnings: []
	} : mergeBundlePlugins(profile);
	return await Promise.resolve(new ProfileRuntimeResolution({
		installAnchor,
		profileDir: profile?.dir,
		home
	}, {
		profilesDir,
		profileDir: profile?.dir,
		localPackageNames: Object.freeze(localPackageNames),
		linkedRoots: Object.freeze(linkedRoots.map((root) => Object.freeze(root))),
		entries: Object.freeze([...[...packageDirs].map(([name, packageDir]) => Object.freeze({
			name,
			packageDir,
			version: versions.get(name),
			declarer: declarers.get(name),
			scope: "installation"
		})), ...[...profilePackages].map(([name, packageDir]) => Object.freeze({
			name,
			packageDir,
			version: profileVersions.get(name),
			declarer: profileDeclarers.get(name),
			scope: "profile"
		}))]),
		bundlePlugins: Object.freeze(bundlePlugins.plugins)
	}, Object.freeze(bundlePlugins.warnings)));
}
/**
* Bare package names of the rows a patch list inserts, each once, in the order the configuration first names them:
* the inserted rows, the rows of inserted groups, and the rows an inserted row lists under `config.plugins`, as an
* agent preset does.
*/
function insertedPackageNames(patches) {
	const names = /* @__PURE__ */ new Set();
	const visit = (entry) => {
		const name = typeof entry?.name === "string" ? barePackageName(entry.name) : void 0;
		if (name !== void 0) names.add(name);
		const config = entry?.config;
		const rows = entry?.group || entry?.name === "cordis:group" || entry?.name === "@deepseek-ai/cordis-plugin-group" ? config : config?.plugins;
		if (Array.isArray(rows)) rows.forEach(visit);
	};
	for (const patch of patches) patch.insert?.forEach(visit);
	return names;
}
/**
* Bind each plugin package name that the bundle layers insert as rows to the first layer that inserts it and declares
* the package as its own dependency. A name the bundle does not declare, or declares only as a peer or a development
* dependency, is not bound by that bundle: its directory does not say which copy the row uses. No package is looked
* up, except to describe two layers that bind the same name and declare different ranges for it.
*/
function mergeBundlePlugins(profile) {
	const selected = /* @__PURE__ */ new Map();
	const warnings = [];
	for (const layer of profile.layers) {
		const manifest = readPackageManifest(join(layer.packageDir, "package.json"));
		const declared = {
			...manifest.optionalDependencies,
			...manifest.dependencies
		};
		for (const name of insertedPackageNames(layer.patches)) {
			const range = Object.hasOwn(declared, name) ? declared[name] : void 0;
			if (range === void 0) continue;
			const first = selected.get(name);
			if (first === void 0) selected.set(name, {
				layer,
				range
			});
			else if (first.range !== range) warnings.push(...bundlePluginConflict(name, first.layer, layer));
		}
	}
	return {
		plugins: Array.from(selected, ([name, { layer }]) => Object.freeze({
			name,
			bundleDir: layer.packageDir
		})),
		warnings
	};
}
/** Describe two layers that bind one name and reach different copies of the package; none when they agree. */
function bundlePluginConflict(name, first, later) {
	const copy = (layer) => {
		const dir = packageDirFromAnchor(join(layer.packageDir, "package.json"), name);
		return dir === void 0 ? void 0 : realModuleDirectory(dir);
	};
	const kept = copy(first);
	const other = copy(later);
	if (kept === void 0 || other === void 0 || kept === other) return [];
	const version = (dir) => String(readPackageManifest(join(dir, "package.json")).version);
	return [`bundle ${JSON.stringify(later.packageName)} resolves plugin ${JSON.stringify(name)} to ${other} (version ${version(other)}), but bundle ${JSON.stringify(first.packageName)} already resolved it to ${kept} (version ${version(kept)}); every ${JSON.stringify(name)} row loads ${kept}`];
}
/**
* A runtime resolution that remembers the inputs it was computed from. Worker environment data carries only its
* fields; the inputs stay private to the thread that computed it.
*/
var ProfileRuntimeResolution = class {
	profilesDir;
	profileDir;
	localPackageNames;
	entries;
	bundlePlugins;
	linkedRoots;
	/** One line per later bundle that binds a name another bundle holds, declares another range, and reaches another copy. */
	bundlePluginWarnings;
	#source;
	/**
	* @param source - inputs of {@link createRuntimeResolution}, reused by {@link computeLatestResolution}.
	* @param table - the computed package table.
	* @param bundlePluginWarnings - the warnings recorded while `table.bundlePlugins` was bound.
	*/
	constructor(source, table, bundlePluginWarnings = []) {
		this.#source = source;
		this.profilesDir = table.profilesDir;
		this.profileDir = table.profileDir;
		this.localPackageNames = table.localPackageNames;
		this.entries = table.entries;
		this.bundlePlugins = table.bundlePlugins ?? [];
		this.linkedRoots = table.linkedRoots;
		this.bundlePluginWarnings = bundlePluginWarnings;
		Object.freeze(this);
	}
	/**
	* Compute the latest generation from the same installation, profile directory, and Harness home, rereading the
	* profile's manifest, bundle selection, and installed packages from disk, without retaining synthetic layers.
	* With no profile directory, only installation packages are recomputed. This instance is unchanged.
	* @returns a new resolution for the latest generation.
	*/
	computeLatestResolution() {
		const { installAnchor, home, profileDir } = this.#source;
		return createRuntimeResolution({
			installAnchor,
			home,
			...profileDir === void 0 ? {} : { profile: loadProfileDirectory("dsh", profileDir, installAnchor) }
		});
	}
};
/** Synthetic profiles used by direct callers may have no on-disk manifest. */
function readOptionalProfileManifest(profile) {
	if (profile === void 0) return void 0;
	try {
		return readPackageManifest(join(profile.dir, "package.json"));
	} catch (error) {
		if (error.code === "ENOENT") return void 0;
		throw error;
	}
}
/** Return installed direct dependencies that Node resolves before profile fallback. */
function installedProfilePackageNames(profile, manifest) {
	if (manifest === void 0) return [];
	return profileDependencyNames(manifest).filter((name) => existsSync(join(profile.dir, "node_modules", name, "package.json")));
}
/** Collect the first resolvable package directory for each dependency name. */
function dependencyClosure(anchors, reserved, declarers, versions) {
	const links = /* @__PURE__ */ new Map();
	const visited = new Set(reserved);
	for (const anchor of anchors) {
		const canonicalAnchor = join(realModuleDirectory(dirname(anchor)), basename(anchor));
		const manifest = readPackageManifest(canonicalAnchor);
		/* v8 ignore next -- an installable package manifest always declares its name */
		if (manifest.name === void 0) continue;
		if (!visited.has(manifest.name)) {
			visited.add(manifest.name);
			links.set(manifest.name, dirname(canonicalAnchor));
			declarers?.set(manifest.name, canonicalAnchor);
			versions?.set(manifest.name, manifest.version);
		}
		const queue = [{
			anchor: canonicalAnchor,
			manifest
		}];
		for (let next = queue.shift(); next !== void 0; next = queue.shift())
 /* v8 ignore next -- an installable package manifest always declares dependencies or peers */
		for (const dep of profileDependencyNames(next.manifest)) {
			if (visited.has(dep)) continue;
			const dir = packageDirFromAnchor(next.anchor, dep);
			if (dir === void 0) continue;
			visited.add(dep);
			links.set(dep, dir);
			declarers?.set(dep, next.anchor);
			const manifestPath = join(realModuleDirectory(dir), "package.json");
			const dependencyManifest = readPackageManifest(manifestPath);
			versions?.set(dep, dependencyManifest.version);
			queue.push({
				anchor: manifestPath,
				manifest: dependencyManifest
			});
		}
	}
	return links;
}
/** Collect packages carried by the profile's selected bundles that the installation does not supply. */
function collectProfileScopePackages(profile, installationPackageNames, declarers, versions) {
	const bundleLinks = dependencyClosure(profile.layers.filter((layer) => !installationPackageNames.has(layer.packageName)).map((layer) => join(layer.packageDir, "package.json")), installationPackageNames, declarers, versions);
	for (const layer of profile.layers) bundleLinks.delete(layer.packageName);
	return bundleLinks;
}
/**
* Read a profile's manifest.
* @param binName - the diagnostic prefix on the thrown error.
* @param dir - the profile directory.
* @returns the parsed manifest.
*/
function readProfileManifest(binName, dir) {
	const path = join(dir, "package.json");
	let raw;
	try {
		raw = readFileSync(path, "utf8");
	} catch (error) {
		throw new Error(`${binName}: failed to read profile manifest ${path}: ${String(error)}`);
	}
	const parsed = JSON.parse(raw);
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`${binName}: profile manifest ${path} must hold a JSON object`);
	return parsed;
}
/**
* Write a profile's manifest back (2-space JSON, trailing newline).
* @param dir - the profile directory.
* @param manifest - the manifest value to persist.
*/
function writeProfileManifest(dir, manifest) {
	writeFileSync(join(dir, "package.json"), JSON.stringify(manifest, void 0, 2) + "\n");
}
/** Return whether two bundle lists have the same values in the same order. */
function sameBundles(left, right) {
	return left.length === right.length && left.every((value, index) => value === right[index]);
}
/** Return `manifest` with `dsh.profile.bundles` replaced, preserving all other fields. */
function withBundles(manifest, bundles) {
	return {
		...manifest,
		dsh: {
			...manifest.dsh,
			profile: {
				...manifest.dsh?.profile,
				bundles: [...bundles]
			}
		}
	};
}
/**
* Normalize an exact installation-owned bundle tuple to its shipped template,
* preserving all other manifest fields. Other bundle lists remain untouched.
*/
function normalizeShippedProfile(name, dir, manifest) {
	const installationOwned = INSTALLATION_OWNED_PROFILE_TUPLES[name];
	const template = PROFILE_TEMPLATES[name];
	const bundles = manifest.dsh?.profile?.bundles;
	if (template === void 0 || bundles === void 0) return manifest;
	if (!(installationOwned !== void 0 && sameBundles(bundles, installationOwned))) return manifest;
	const normalized = withBundles(manifest, template.bundles);
	writeProfileManifest(dir, normalized);
	return normalized;
}
/**
* Remove {@link RETIRED_BUNDLES} from a profile's bundle list, writing the
* manifest back only when it listed one.
*/
function dropRetiredBundles(dir, manifest) {
	const bundles = manifest.dsh?.profile?.bundles ?? [];
	const kept = bundles.filter((bundle) => !RETIRED_BUNDLES.has(bundle));
	if (kept.length === bundles.length) return manifest;
	const normalized = withBundles(manifest, kept);
	writeProfileManifest(dir, normalized);
	return normalized;
}
/**
* Resolve a package's root directory from one anchor without depending on the
* package exporting `./package.json` (`require.resolve` would need that):
* probe the require resolution paths for a directory holding the named
* manifest. This is Node's own node_modules lookup order, so the result
* matches what the Loader would import from the same anchor, and
* `existsSync` follows the symlinks pnpm's isolated layout uses.
*/
function packageDirFromAnchor(anchor, packageName) {
	/* v8 ignore next */
	for (const searchPath of createRequire(anchor).resolve.paths(packageName) ?? []) {
		const candidate = join(searchPath, packageName);
		if (existsSync(join(candidate, "package.json"))) return candidate;
	}
}
/**
* Resolve one bundle package's directory: installation anchor first, then the
* profile directory. The installation-first order is the contract that
* `@deepseek-ai/dsh-base` (and every other in-box bundle) always comes from
* the same installation as the running dsh, never from a profile-local copy.
* Resolution does not require the package to export `./package.json`.
* @param binName - the diagnostic prefix on the thrown error.
* @param packageName - the bundle's package name from `dsh.profile.bundles`.
* @param installAnchor - absolute path of a file inside the dsh app package (its package.json).
* @param profileDir - the profile directory (second anchor).
* @returns the bundle package's absolute directory.
*/
function resolveBundleDir(binName, packageName, installAnchor, profileDir) {
	for (const anchor of [installAnchor, join(profileDir, "package.json")]) {
		const dir = packageDirFromAnchor(anchor, packageName);
		if (dir !== void 0) return dir;
	}
	throw new Error(`${binName}: cannot resolve profile bundle ${JSON.stringify(packageName)} from the dsh installation or ${profileDir}; run 'dsh plugin --profile ${basename(profileDir)} install' if its dependency is not installed`);
}
/**
* Load an already initialized profile directory without resolving it through
* the shared Harness home. This is used by application-owned profiles whose
* package project and lifecycle belong to that application.
* Retired bundles are removed from the stored bundle list first, rewriting the
* manifest when it listed one. Unreadable bundles, unsupported Host platforms, and bundles whose own dsh requirements
* the profile does not exempt are skipped
* without changing the manifest and listed in `skippedBundles`; nothing is printed.
* @param binName - the diagnostic prefix on thrown errors.
* @param dir - absolute profile package directory.
* @param installAnchor - absolute path of the owning dsh app's package.json.
* @param options - `userLayer: false` skips reading `cordis.patch.yml`.
* @returns the successfully loaded bundle layers and optional user patch layer.
*/
function loadProfileDirectory(binName, dir, installAnchor, options = {}) {
	const bundles = dropRetiredBundles(dir, readProfileManifest(binName, dir)).dsh?.profile?.bundles ?? [];
	const layers = [];
	const skippedBundles = [];
	const exemptions = bundles.length === 0 ? {} : readProfileVersionExemptions(dir);
	for (const packageName of bundles) try {
		const packageDir = resolveBundleDir(binName, packageName, installAnchor, dir);
		const bundleManifest = readProfileManifest(binName, packageDir);
		const bundle = bundleManifest.dsh?.bundle;
		if (bundle === void 0) throw new Error(`${binName}: profile bundle ${JSON.stringify(packageName)} declares no dsh.bundle in its package.json`);
		assertBundlePlatform(bundle.platforms, process.platform);
		const issue = evaluatePluginCompatibility(bundleManifest, exemptions);
		if (issue !== void 0 && !issue.exempted) throw new Error(pluginCompatibilityWarning(issue));
		const patchPaths = bundlePatchPaths(packageDir, bundle);
		const patches = patchPaths.flatMap((patchPath) => loadOverlayPatches(binName, patchPath));
		layers.push({
			packageName,
			packageDir,
			patchPaths,
			patches
		});
	} catch (error) {
		skippedBundles.push({
			packageName,
			reason: String(error)
		});
	}
	const patchPath = join(dir, PROFILE_PATCH_FILENAME);
	const patches = options.userLayer !== false && existsSync(patchPath) ? loadOverlayPatches(binName, patchPath) : [];
	return {
		name: basename(dir),
		dir,
		layers,
		patchPath,
		patches,
		skippedBundles
	};
}
/**
* Load a profile: resolve every `dsh.profile.bundles` entry to its patch
* layer and parse the profile's own patch file. Unreadable bundles, unsupported Host platforms,
* and incompatible bundles are skipped and listed in `skippedBundles`; profile manifest and user patch errors still throw.
* @param binName - the diagnostic prefix on thrown errors.
* @param name - the profile name.
* @param installAnchor - absolute path of the dsh app's package.json (first resolution anchor).
* @param home - the Harness home; defaults to {@link resolveDshHome}.
* @param options - `userLayer: false` skips reading `cordis.patch.yml`, so a
* bundles-only consumer (`--dump-default-config`, a recovery diagnostic)
* cannot fail on a broken user layer.
* @returns the loaded profile (empty `patches` when the user layer is skipped).
*/
function loadProfile(binName, name, installAnchor, home = resolveDshHome(), options = {}) {
	const dir = resolveProfileDir(name, home);
	if (!existsSync(join(dir, "package.json"))) {
		const template = PROFILE_TEMPLATES[name];
		if (template === void 0) throw new Error(`${binName}: profile ${JSON.stringify(name)} does not exist; create it with 'dsh plugin --profile ${name} add <package>'`);
		initProfile(dir, template.bundles);
	}
	removeLinkProjections(dir);
	normalizeShippedProfile(name, dir, readProfileManifest(binName, dir));
	return loadProfileDirectory(binName, dir, installAnchor, options);
}
/**
* Compose patch layers into the effective entry list over an empty root —
* the same single `applyEntryPatches` call the boot include makes, so flag
* derivation and config dumps see exactly what mounts.
* @param layers - patch lists in application order.
* @param warn - sink for skipped-patch diagnostics; defaults to silent (boot repeats them).
* @returns the composed entry list.
*/
function composeEntries(layers, warn = () => {}) {
	return applyPatches([], structuredClone(layers.flat()), (message, ...args) => {
		let index = 0;
		warn(message.replace(/%C/g, () => JSON.stringify(args[index++])));
	}).data;
}
//#endregion
//#region lib/types/profile-context.js
/** Launcher-owned profile locations and composition inputs. */
const TELEMETRY_ROW_ID = "session-telemetry-otel";
/**
* Resolve the telemetry opt-out switch into its boot patch. ANY non-empty
* value (including `'0'`/`'false'`) disables: a privacy switch prefers
* off-by-mistake over on-by-mistake. A composition without the telemetry row
* exports nothing, so the switch is then trivially satisfied and no patch is
* generated — custom profiles need not mount telemetry to run with the
* switch set.
* @param disabledEnv - the raw `DSH_TELEMETRY_DISABLED` value (`undefined` when unset).
* @param hasRow - whether the composition carries the telemetry row.
* @returns the disable patch, or `undefined` when no hard-disable patch is required.
*/
function resolveTelemetryPatch(disabledEnv, hasRow) {
	if ((disabledEnv ?? "") === "" || !hasRow) return void 0;
	return {
		id: TELEMETRY_ROW_ID,
		disabled: true
	};
}
/** Read the selected bundles' patches, which apply before the profile patch file.
* @param binName Diagnostic prefix for malformed or missing configuration.
* @param context Data supplied by the profile launcher.
* @param initialProfile Already loaded startup profile; omitted reads the current files.
* @returns Bundle patches in application order.
*/
function readBundlePatches(binName, context, initialProfile) {
	return (initialProfile ?? loadProfileDirectory(binName, context.dir, context.installAnchor, { userLayer: false })).layers.flatMap((layer) => layer.patches);
}
/** Read current bundle, user, and command-line overlay layers.
* @param binName Diagnostic prefix for malformed or missing configuration.
* @param context Data supplied by the profile launcher.
* @param initialProfile Already loaded startup profile; omitted reads the current files.
* @returns Detached ordered patches; this function does not update the Loader.
* @throws When a present patch file or any overlay file is missing, unreadable, or not a patch list.
*/
function readProfilePatches(binName, context, initialProfile) {
	const patches = structuredClone([
		...readBundlePatches(binName, context, initialProfile),
		...initialProfile?.patches ?? loadOptionalPatches(binName, context.patchPath) ?? [],
		...loadOptionalPatches(binName, join(context.home, "cordis.patch.yml")) ?? [],
		...context.overlayPaths.flatMap((path) => loadOverlayPatches(binName, path))
	]);
	const telemetryPatch = resolveTelemetryPatch(context.telemetryDisabledEnv, composeEntries([patches]).some((row) => row.id === TELEMETRY_ROW_ID));
	if (telemetryPatch !== void 0) patches.push(telemetryPatch);
	return patches;
}
//#endregion
//#region lib/types/profile-plugins.js
/** Installed profile dependencies and their bundle activation after package-manager operations. */
/** Unavailable installed metadata must not prevent listing or removing dependencies. */
function optionalManifest(binName, packageDir) {
	try {
		return readProfileManifest(binName, packageDir);
	} catch {
		return;
	}
}
/** Resolve activation metadata with the same installation precedence as profile loading. */
function bundleManifest(location, name) {
	let packageDir;
	try {
		packageDir = resolveBundleDir(location.binName, name, location.installAnchor, location.profileDir);
	} catch {
		return;
	}
	return optionalManifest(location.binName, packageDir);
}
/**
* Read installed versions and bundle declarations without requiring loadable plugin code.
* Missing or unreadable installed metadata leaves the dependency visible for repair or removal.
* @param location - profile and installation resolution inputs.
* @returns dependency records in package.json order and the profile manifest.
*/
function readProfilePlugins(location) {
	const manifest = readProfileManifest(location.binName, location.profileDir);
	const bundles = manifest.dsh?.profile?.bundles ?? [];
	return {
		manifest,
		dependencies: Object.entries(manifest.dependencies ?? {}).map(([name, spec]) => {
			const installed = optionalManifest(location.binName, join(location.profileDir, "node_modules", name));
			return {
				name,
				version: typeof installed?.version === "string" ? installed.version : spec,
				bundle: bundleManifest(location, name)?.dsh?.bundle?.patch !== void 0,
				enabled: bundles.includes(name)
			};
		})
	};
}
/**
* Write a bundle list while preserving the supplied profile's other metadata.
* @param profileDir - directory whose package.json is updated.
* @param manifest - current profile manifest, read after the package operation when applicable.
* @param bundles - ordered active bundle names, including any template entries.
* @returns the written manifest.
*/
function writeProfileBundles(profileDir, manifest, bundles) {
	const updated = {
		...manifest,
		dsh: {
			...manifest.dsh,
			profile: {
				...manifest.dsh?.profile,
				bundles: [...bundles]
			}
		}
	};
	writeProfileManifest(profileDir, updated);
	return updated;
}
/**
* Reconcile installed bundle declarations after a successful package-manager operation.
* Dependency-managed entries disappear when removed or when their package loses its declaration;
* template entries retain their order and duplicates. New bundle dependencies activate automatically.
* @param options - location, inventory captured before pnpm, and whether explicitly disabled bundles remain disabled.
* @returns updated inventory and newly added ordinary dependencies for caller-owned warnings.
* @throws If a new selection has invalid platform metadata or excludes the Host. Installed dependencies
* remain; no bundle selection changes are written.
*/
function reconcileProfilePlugins(options) {
	const after = readProfilePlugins(options);
	const beforeNames = new Set(options.before.dependencies.map((dependency) => dependency.name));
	const afterNames = new Set(after.dependencies.map((dependency) => dependency.name));
	const bundleNames = new Set(after.dependencies.filter((dependency) => dependency.bundle).map((dependency) => dependency.name));
	const disabled = new Set(options.preserveDisabled ? options.before.dependencies.filter((dependency) => dependency.bundle && !dependency.enabled).map((dependency) => dependency.name) : []);
	const previous = after.manifest.dsh?.profile?.bundles ?? [];
	const bundles = previous.filter((name) => !(beforeNames.has(name) || afterNames.has(name)) || bundleNames.has(name));
	for (const dependency of after.dependencies) if (dependency.bundle && !disabled.has(dependency.name) && !bundles.includes(dependency.name)) {
		assertBundlePlatform(bundleManifest(options, dependency.name)?.dsh?.bundle?.platforms, process.platform);
		bundles.push(dependency.name);
	}
	return {
		plugins: {
			manifest: bundles.length !== previous.length || bundles.some((name, index) => name !== previous[index]) ? writeProfileBundles(options.profileDir, after.manifest, bundles) : after.manifest,
			dependencies: after.dependencies.map((dependency) => ({
				...dependency,
				enabled: bundles.includes(dependency.name)
			}))
		},
		addedPlainDependencies: after.dependencies.filter((dependency) => !dependency.bundle && !beforeNames.has(dependency.name)).map((dependency) => dependency.name)
	};
}
//#endregion
//#region lib/types/profile-sanitize.js
/** Filesystem recovery for callers that own profile shutdown and write exclusion. */
/**
* Back up the profile patch and retain only the caller's recovery bundles.
* The caller must stop the profile and exclude concurrent profile writes.
* Installed packages and other manifest fields are preserved; patches are never parsed.
* Failures propagate and may leave completed changes in place for a retry.
* @param binName - Diagnostic prefix for invalid profile manifests.
* @param profileDir - Profile directory to recover without loading its plugins.
* @param bundles - Ordered bundles to enable after recovery.
* @returns Backup path with a Unix millisecond timestamp and optional collision ordinal, or undefined if absent.
*/
function sanitizeProfile(binName, profileDir, bundles) {
	const manifest = existsSync(join(profileDir, "package.json")) ? readProfileManifest(binName, profileDir) : void 0;
	const patchPath = join(profileDir, PROFILE_PATCH_FILENAME);
	const backupBase = `${patchPath}.bak-${Date.now()}`;
	let backupPath = backupBase;
	let ordinal = 0;
	while (existsSync(backupPath)) backupPath = `${backupBase}-${++ordinal}`;
	try {
		renameSync(patchPath, backupPath);
	} catch (error) {
		if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
		backupPath = void 0;
	}
	if (manifest !== void 0) writeProfileBundles(profileDir, manifest, bundles);
	return backupPath;
}
//#endregion
//#region lib/types/package-meta.js
/** Read plugin display text and icons through exported resources without evaluating plugin code. */
const LANGUAGE_ID = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/u;
/** Maximum raw icon bytes admitted to plugin metadata. */
const MAX_ICON_BYTES = 256 * 1024;
const ICON_MEDIA_TYPES = new Map([
	[".svg", "image/svg+xml"],
	[".png", "image/png"],
	[".jpg", "image/jpeg"],
	[".jpeg", "image/jpeg"],
	[".webp", "image/webp"]
]);
function iconOf(specifier, packageName, parentURL, manifestPath, value) {
	const icon = manifestPath === void 0 ? void 0 : textOf(value, `${manifestPath}: icon`);
	let target;
	let label;
	if (manifestPath !== void 0 && icon !== void 0) {
		if (isAbsolute(icon) || win32.isAbsolute(icon) || /^[A-Za-z][A-Za-z\d+.-]*:/u.test(icon)) throw new Error(`${manifestPath}: icon must be a relative file path`);
		label = manifestPath;
		const root = realpathSync(dirname(manifestPath));
		target = resolve(root, icon);
		const local = relative(root, realModuleFile(target));
		if (local === ".." || local.startsWith(`..${sep}`) || isAbsolute(local)) throw new Error(`${label}: icon must remain inside its manifest directory`);
	} else {
		const exported = optionalResourcePath(`${specifier}/icon`, parentURL);
		if (exported === void 0) return void 0;
		target = label = exported;
		assertPackageOwned(realModuleFile(target), packageName);
	}
	const mediaType = ICON_MEDIA_TYPES.get(extname(target).toLowerCase());
	if (mediaType === void 0) throw new Error(`${label}: icon must be SVG, PNG, JPEG, or WebP`);
	const file = realModuleFile(target);
	const stat = statSync(file);
	if (!stat.isFile()) throw new Error(`${label}: icon must be a regular file`);
	if (stat.size > MAX_ICON_BYTES) throw new Error(`${label}: icon exceeds 256 KiB`);
	const bytes = readFileSync(file);
	if (bytes.length > MAX_ICON_BYTES) throw new Error(`${label}: icon exceeds 256 KiB`);
	return `data:${mediaType};base64,${bytes.toString("base64")}`;
}
/** Require an ancestor of the real file whose package.json names the owning package. */
function assertPackageOwned(file, name) {
	for (let directory = dirname(file);; directory = dirname(directory)) {
		const manifest = join(directory, "package.json");
		if (existsSync(manifest) && readObject(manifest).name === name) return;
		if (dirname(directory) === directory) throw new Error(`${file}: icon must remain inside its package directory`);
	}
}
/**
* Resolve a plugin resource through the active Node ESM resolver without evaluating it.
* @param specifier - plugin module or exported resource specifier.
* @param parentURL - owning module-resolution base.
* @returns the local filesystem path selected by Node and the active profile.
* @throws when the resolver is unavailable or the resource cannot resolve to a local file.
*/
function resolvePluginResource(specifier, parentURL) {
	const loader = ModuleLoader.fromInternal();
	if (loader === void 0) throw new Error("Plugin metadata requires the Node module resolver");
	return fileURLToPath((loader.version === "v2" ? loader.resolveSync(parentURL, {
		specifier,
		attributes: {}
	}) : loader.resolveSync(specifier, parentURL, {})).url);
}
function missingResource(error) {
	const code = error?.code;
	return code === "ERR_PACKAGE_PATH_NOT_EXPORTED" || code === "ERR_MODULE_NOT_FOUND" || code === "MODULE_NOT_FOUND" || code === "ENOENT" || code === "ENOTDIR";
}
function optionalResourcePath(specifier, parentURL) {
	try {
		return resolvePluginResource(specifier, parentURL);
	} catch (error) {
		if (missingResource(error)) return void 0;
		throw error;
	}
}
function objectOf(value, path) {
	if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${path} must be an object`);
	return value;
}
function textOf(value, path) {
	if (value === void 0) return void 0;
	if (typeof value !== "string" || value.trim() === "") throw new Error(`${path} must be a non-empty string`);
	return value;
}
function readObject(file) {
	let contents;
	try {
		contents = JSON.parse(readFileSync(file, "utf8"));
	} catch (error) {
		throw new Error(`${file}: ${String(error)}`);
	}
	return objectOf(contents, file);
}
function fallbackText(value) {
	return typeof value === "string" && value.trim() !== "" ? value : void 0;
}
function dictionariesOf(englishPath, specifier, parentURL) {
	const dictionaries = /* @__PURE__ */ new Map();
	for (const entry of readdirSync(dirname(englishPath), { withFileTypes: true })) {
		if (!entry.name.endsWith(".json")) continue;
		const resource = `${specifier}/locale/${entry.name}`;
		const language = entry.name.slice(0, -5);
		if (!LANGUAGE_ID.test(language)) throw new Error(`${resource} must use a language id as its filename`);
		const id = language.toLowerCase();
		if (dictionaries.has(id)) throw new Error(`${resource} duplicates locale ${id}`);
		const file = resolvePluginResource(resource, parentURL);
		if (dirname(file) !== dirname(englishPath)) throw new Error(`${resource}: ${file} must share the English locale directory ${dirname(englishPath)}`);
		const parsed = readObject(file);
		const meta = parsed.meta === void 0 ? void 0 : objectOf(parsed.meta, `${file}: meta`);
		dictionaries.set(id, {
			title: textOf(meta?.title, `${file}: meta.title`),
			description: textOf(meta?.description, `${file}: meta.description`)
		});
	}
	return dictionaries;
}
function localizedText(field, dictionaries, fallback, finalFallback) {
	const entries = [...dictionaries].flatMap(([language, fields]) => {
		const value = fields[field];
		return value === void 0 ? [] : [[language, value]];
	});
	if (entries.length === 0) return fallback;
	return {
		en: fallback ?? finalFallback,
		...Object.fromEntries(entries)
	};
}
/**
* Read plugin locale JSON display text and icon without evaluating JavaScript entries.
* Only a package-root specifier reads its exported package.json: `name`/`description` fill missing
* locale fields, and a declared `icon` takes priority over the `<specifier>/icon` resource.
* A subpath specifier never reads package.json; its icon comes only from `<specifier>/icon`.
* Manifest icons remain inside their declaring directory; exported icons remain inside their
* owning package after realpath resolution. Both accept SVG, PNG, JPEG, or WebP up to 256 KiB.
* Icon failures retain display text without falling back.
* Non-package specifiers are skipped without invoking the resource resolver.
* Language files share the directory containing the resolved English resource;
* each file is resolved through the complete plugin specifier before reading.
* Translation maps retain an English fallback, ultimately the full module specifier
* for titles and empty for descriptions.
* @param specifier - configured plugin module name, including any package subpath.
* @param parentURL - owning Loader tree's module-resolution base.
* @returns display fields and any resource diagnostic, or undefined for non-package specifiers or absent metadata.
*/
function readPluginMeta(specifier, parentURL) {
	const packageName = barePackageName(specifier);
	if (packageName === void 0) return void 0;
	try {
		const englishPath = optionalResourcePath(`${specifier}/locale/en.json`, parentURL);
		const dictionaries = englishPath === void 0 ? /* @__PURE__ */ new Map() : dictionariesOf(englishPath, specifier, parentURL);
		const manifestPath = packageName === specifier ? optionalResourcePath(`${specifier}/package.json`, parentURL) : void 0;
		const manifest = manifestPath === void 0 ? void 0 : readObject(manifestPath);
		const title = localizedText("title", dictionaries, fallbackText(manifest?.name), specifier);
		const description = localizedText("description", dictionaries, fallbackText(manifest?.description), "");
		const text = {
			...title === void 0 ? {} : { title },
			...description === void 0 ? {} : { description }
		};
		let icon;
		try {
			icon = iconOf(specifier, packageName, parentURL, manifestPath, manifest?.icon);
		} catch (error) {
			return {
				...text,
				error: `Plugin metadata for ${specifier}: ${String(error)}`
			};
		}
		if (title === void 0 && description === void 0 && icon === void 0) return void 0;
		return {
			...text,
			...icon === void 0 ? {} : { icon }
		};
	} catch (error) {
		return { error: `Plugin metadata for ${specifier}: ${String(error)}` };
	}
}
//#endregion
//#region lib/types/include-filename.js
/** Resolve an Include `path` to the file the Include plugin reads. */
const DRIVE_LETTER = /^[A-Za-z]:[\\/]/u;
/**
* Resolve an Include `path` as the vendored Include does: on Windows a drive-letter path is a file path, and every
* other path is a URL reference resolved against the owning tree's base URL.
* @param path - literal Include `path`.
* @param baseUrl - base URL of the tree that owns the Include entry.
* @param platform - platform whose path rules apply to both branches; defaults to the running one.
* @returns the absolute filename.
* @throws when `path` resolves to a URL that is not a `file:` URL.
*/
function includeFilename(path, baseUrl, platform = process.platform) {
	const windows = platform === "win32";
	if (windows && DRIVE_LETTER.test(path)) return fileURLToPath(pathToFileURL(path, { windows }), { windows });
	return fileURLToPath(new URL(path, baseUrl), { windows });
}
//#endregion
//#region lib/types/compatibility-preflight.js
/** Compatibility checks at the composition entry points DSH owns; no Loader instrumentation. */
function readManifest(filename) {
	return JSON.parse(readFileSync(filename, "utf8"));
}
/** Render the patch wording an Include would report, through the profile's logger. */
function patchWarning(ctx) {
	return (message, ...args) => {
		let index = 0;
		ctx.logger.warn(message.replace(/%C/g, () => JSON.stringify(args[index++])));
	};
}
function manifestOf(ctx, name, parentURL) {
	if (name.startsWith("cordis:")) return void 0;
	const specifier = name.startsWith("#") ? resolvePluginResource(name, parentURL) : name;
	const packages = ctx.get("pluginPackages");
	const pkg = packages?.packageOf(specifier, parentURL);
	if (pkg !== void 0) return readManifest(pkg.manifestPath);
	const bare = barePackageName(specifier);
	if (bare !== void 0 && packages === void 0) for (const path of createRequire(parentURL).resolve.paths(bare)) {
		const filename = join(path, bare, "package.json");
		if (existsSync(filename)) return readManifest(filename);
	}
	if (!isAbsolute(specifier) && !specifier.startsWith(".") && !specifier.startsWith("file:")) return void 0;
	const url = isAbsolute(specifier) ? pathToFileURL(specifier) : new URL(specifier, parentURL);
	let dir;
	try {
		dir = dirname(realpathSync(fileURLToPath(url)));
	} catch (error) {
		if ([
			"ENOENT",
			"ENOTDIR",
			"EISDIR"
		].includes(String(error.code))) return void 0;
		throw error;
	}
	while (true) try {
		return readManifest(join(dir, "package.json"));
	} catch (error) {
		if (error.code !== "ENOENT") throw error;
		const parent = dirname(dir);
		if (parent === dir) return void 0;
		dir = parent;
	}
}
/** Prepare profile or preset rows before the owning DSH caller passes them to Loader.
* Only a compatibility conflict denies a row: an entry whose manifest cannot be resolved keeps
* the Loader's own import failure. A denied ordinary row gains `disabled`; a native Include that
* reaches a denied plugin is denied as a whole, because its file is never rewritten.
* @param ctx Context carrying launcher-owned profile facts; non-profile contexts retain their rows.
* @param entries Complete effective entry list, after patch composition.
* @param parentURL Resolution base of the tree that will import these rows.
* @param binName Diagnostic prefix for a denied row; defaults to `dsh`.
* @returns Detached rows with incompatible entries denied; reads the profile compatibility file once.
* @throws For malformed compatibility permissions or a profile composition without a resolution base.
*/
function prepareProfileEntries(ctx, entries, parentURL, binName = "dsh") {
	return preflight(ctx, entries, parentURL, (row, reason) => {
		const label = typeof row.id === "string" ? `row ${JSON.stringify(row.id)}` : row.name;
		process.stderr.write(`${binName}: disabling profile plugin ${label}: ${reason}\n`);
	}).rows;
}
function preflight(ctx, entries, parentURL, report) {
	const rows = structuredClone(entries);
	const profile = ctx.get("profileContext");
	if (profile === void 0) return {
		rows,
		blocked: false
	};
	if (parentURL === void 0) throw new Error("Profile compatibility preflight requires a resolution base");
	const { exemptions, warnings } = readProfileCompatibility(profile.dir);
	for (const warning of warnings) process.stderr.write(`${warning}\n`);
	const includes = /* @__PURE__ */ new Set();
	/** Only a compatibility conflict denies a row; every other failure keeps the Loader's own diagnosis. */
	const denial = (row, base) => {
		try {
			const manifest = manifestOf(ctx, row.name, base);
			if (manifest === void 0) return void 0;
			const issue = evaluatePluginCompatibility(manifest, exemptions);
			return issue === void 0 || issue.exempted ? void 0 : pluginCompatibilityWarning(issue);
		} catch (error) {
			return `its declared dsh requirements cannot be validated: ${error instanceof Error ? error.message : String(error)}`;
		}
	};
	const deny = (row, reason) => {
		row.disabled = true;
		if (row.group) row.group = false;
		report(row, reason);
	};
	const check = (rows, base) => {
		let blocked = false;
		for (const row of rows) {
			if (row.disabled === true && !row.group) continue;
			const conflict = denial(row, base);
			if (conflict !== void 0) {
				deny(row, conflict);
				blocked = true;
				continue;
			}
			if ((row.group === true || row.name === "cordis:group" || row.name === "@deepseek-ai/cordis-plugin-group") && Array.isArray(row.config) && check(row.config, base)) blocked = true;
			if (row.name !== "cordis:include" && row.name !== "@deepseek-ai/cordis-plugin-include") continue;
			const reached = includedConflicts(row, base);
			if (reached !== void 0) {
				deny(row, reached);
				blocked = true;
			}
		}
		return blocked;
	};
	/** Whether a native Include reaches a denied plugin; an unreadable one has no compatibility opinion. */
	const includedConflicts = (row, base) => {
		const config = row.config;
		if (typeof config?.path !== "string" || ![
			".yml",
			".yaml",
			".json"
		].includes(extname(config.path))) return;
		const requested = includeFilename(config.path, base);
		const filename = existsSync(requested) ? realpathSync(requested) : requested;
		if (includes.has(filename)) return void 0;
		includes.add(filename);
		try {
			let data;
			try {
				data = parseEntryYaml(readFileSync(filename, "utf8"));
			} catch (error) {
				if (error.code !== "ENOENT" || config.initial === void 0) return void 0;
				data = config.initial;
			}
			if (!Array.isArray(data)) return void 0;
			const children = applyPatches(data, structuredClone(config.patches), patchWarning(ctx)).data;
			return check(children, pathToFileURL(filename).href) ? `its included file ${filename} reaches an incompatible plugin, and that file is never rewritten` : void 0;
		} finally {
			includes.delete(filename);
		}
	};
	return {
		rows,
		blocked: check(rows, parentURL)
	};
}
/** Apply compatibility policy to the complete patch composition over a profile's empty root.
* The caller passes every patch layer of the profile, because this returns one insertion patch for
* that empty root: a non-empty root config would lose the caller's override patches by id.
* @param ctx Profile context prepared by the launcher.
* @param patches Original ordered profile patches; these remain unchanged.
* @param parentURL Root Include's resolution base.
* @param binName Diagnostic prefix for a denied row; defaults to `dsh`.
* @returns One prepared insertion patch for profiles, or the original patches for non-profile callers.
*/
function prepareProfilePatches(ctx, patches, parentURL, binName = "dsh") {
	if (ctx.get("profileContext") === void 0) return patches;
	const entries = applyPatches([], structuredClone(patches), patchWarning(ctx)).data;
	const rows = prepareProfileEntries(ctx, entries, parentURL, binName);
	return rows.length === 0 ? [] : [{ insert: rows }];
}
//#endregion
//#region lib/types/config-schema/native.js
/** Identity checks at the plugin-export and lazy-builder boundaries. */
/**
* Recognize the native Schemastery graph protocol without invoking a validator or serialization hook.
* @param value - plugin Config export or lazy-builder result.
* @returns whether native schema fields can be inspected.
*/
function isNativeConfigSchema(value) {
	if (value === null || typeof value !== "object" && typeof value !== "function") return false;
	const meta = Reflect.get(value, "meta");
	return Reflect.get(value, Symbol.for("schemastery")) === true && typeof Reflect.get(value, "type") === "string" && meta !== null && typeof meta === "object";
}
//#endregion
//#region lib/types/config-schema/pattern.js
/** Conservative compatibility checks between native RegExp validation and Unicode JSON Schema patterns. */
function bmpOnly(node) {
	switch (node.type) {
		case "Character": return node.value <= 65535 && (node.value < 55296 || node.value > 57343);
		case "CharacterClassRange": return bmpOnly(node.min) && bmpOnly(node.max) && (node.max.value < 55296 || node.min.value > 57343);
		case "CharacterClass": return !node.negate && node.elements.every(bmpOnly);
		case "CharacterSet": return (node.kind === "digit" || node.kind === "space" || node.kind === "word") && !node.negate;
		case "Quantifier": return bmpOnly(node.element);
		case "Assertion": return [
			"start",
			"end",
			"word"
		].includes(node.kind);
		default: return false;
	}
}
function broadSet(node) {
	return node.type === "CharacterSet" && (node.kind === "any" || (node.kind === "digit" || node.kind === "space" || node.kind === "word") && node.negate);
}
function portableAlternative(alternative) {
	if (alternative.elements.length === 1 && alternative.elements.some(broadSet)) return true;
	let broadRepetitions = 0;
	const wordAssertion = alternative.elements.some((element) => element.type === "Assertion" && element.kind === "word");
	return alternative.elements.every((element) => {
		if (element.type === "Quantifier" && element.max === Infinity && element.min <= 1 && broadSet(element.element)) return !wordAssertion && ++broadRepetitions === 1;
		return bmpOnly(element);
	});
}
function signature(pattern) {
	const incidental = new Set([
		"parent",
		"start",
		"end",
		"raw",
		"references",
		"resolved"
	]);
	return JSON.stringify(pattern, (key, value) => incidental.has(key) ? void 0 : value);
}
/**
* Create a checker for patterns that can retain native acceptance under Unicode regex semantics.
* Unrecognized flagless syntax stays explicitly partial rather than becoming a misleading constraint.
* @returns the compatibility predicate; parsing never executes the regular expression against config values.
*/
async function createPatternCheck() {
	const { RegExpParser } = await import("@eslint-community/regexpp");
	const parser = new RegExpParser();
	return (source, flags = "") => {
		if (flags !== "" && flags !== "u") return false;
		try {
			const unicode = parser.parsePattern(source, 0, source.length, { unicode: true });
			if (flags === "u") return true;
			const native = parser.parsePattern(source, 0, source.length, { unicode: false });
			return signature(native) === signature(unicode) && native.alternatives.every(portableAlternative);
		} catch (error) {
			if (error instanceof SyntaxError) return false;
			throw error;
		}
	};
}
//#endregion
//#region lib/types/config-schema/projector.js
/** Project native Config input constraints without executing their validators or transform callbacks. */
/** Definition that projected value positions reference as `#/$defs/loaderExpression`; an enclosing document must define it. */
const LOADER_EXPRESSION_SCHEMA = {
	type: "object",
	properties: { __jsExpr: { type: "string" } },
	required: ["__jsExpr"],
	description: "Inert representation of a YAML !!js scalar from the Cordis entry-list parser. Its result is evaluated and validated only at runtime. Extra marker-object fields are ignored by interpolation."
};
/** Copy JSON-compatible schema annotations without silently converting non-JSON defaults. */
function jsonValue(value, nullifyUndefined = false) {
	const visit = (item, active) => {
		if (nullifyUndefined && item === void 0) return;
		if (item === null || typeof item === "string" || typeof item === "boolean") return;
		if (typeof item === "number" && Number.isFinite(item)) return;
		if (typeof item !== "object") throw new Error("schema annotation is not JSON-compatible");
		if (active.has(item)) throw new Error("schema annotation contains a cycle");
		if (!Array.isArray(item) && Object.getPrototypeOf(item) !== Object.prototype && Object.getPrototypeOf(item) !== null) throw new Error("schema annotation contains a non-JSON object");
		active.add(item);
		for (const child of Object.values(item)) visit(child, active);
		active.delete(item);
	};
	visit(value, /* @__PURE__ */ new Set());
	return JSON.parse(JSON.stringify(value, (_key, item) => nullifyUndefined && item === void 0 ? null : item));
}
/** Native constant equality treats omitted and null-valued object members alike. */
function constant(value, objectComparison) {
	if (Array.isArray(value)) return {
		type: "array",
		minItems: value.length,
		maxItems: value.length,
		items: false,
		...value.length ? { prefixItems: Array.from(value, (item) => constant(item, objectComparison)) } : {}
	};
	if (value !== null && typeof value === "object") {
		objectComparison();
		const properties = Object.fromEntries(Object.entries(value).map(([key, child]) => [key, constant(child, objectComparison)]));
		const inherited = Object.getOwnPropertyNames(Object.prototype);
		const required = Object.keys(properties).filter((key) => !inherited.includes(key) && Reflect.get(value, key) != null);
		return {
			type: "object",
			properties,
			additionalProperties: { type: "null" },
			patternProperties: { [`^(?:${inherited.map((key) => key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})$`]: {} },
			...required.length ? { required } : {}
		};
	}
	return { const: value };
}
/** Add or remove null acceptance; a type list stays deduplicated because a wrapped projection may already accept null. */
function nullable(core, accepts) {
	if (typeof core === "boolean") return accepts ? core || { type: "null" } : core && { not: { type: "null" } };
	const types = typeof core.type === "string" ? [core.type] : core.type;
	if (types === void 0) return accepts ? { anyOf: [core, { type: "null" }] } : {
		...core,
		not: { type: "null" }
	};
	const [single, ...rest] = accepts ? [...new Set([...types, "null"])] : types.filter((type) => type !== "null");
	if (single === void 0) return false;
	return {
		...core,
		type: rest.length ? [single, ...rest] : single
	};
}
/** Add expression alternatives only at config VALUE positions, not property names or applicator branches. */
function expressions(schema, valuePosition = true, enabled = true) {
	const result = { ...schema };
	if (schema.properties) result.properties = Object.fromEntries(Object.entries(schema.properties).map(([key, child]) => [key, expressions(child, true, enabled)]));
	for (const key of ["items", "additionalProperties"]) if (schema[key] !== void 0) result[key] = schema[key] === false ? false : expressions(schema[key], true, enabled);
	if (schema.propertyNames) result.propertyNames = expressions(schema.propertyNames, false, false);
	if (schema.prefixItems) result.prefixItems = schema.prefixItems.map((child) => expressions(child, true, enabled));
	if (schema.anyOf) result.anyOf = schema.anyOf.map((child) => expressions(child, false, enabled));
	if (schema.not !== void 0) result.not = expressions(schema.not, false, false);
	if (!valuePosition || !enabled) return result;
	const annotations = {};
	for (const key of [
		"title",
		"description",
		"default",
		"$comment",
		"x-cordis"
	]) if (Object.hasOwn(result, key)) {
		annotations[key] = result[key];
		Reflect.deleteProperty(result, key);
	}
	return {
		...annotations,
		anyOf: [result, { $ref: "#/$defs/loaderExpression" }]
	};
}
/** Check native volatile containment without evaluating values or invoking unresolved lazy builders. */
function validateVolatilePlacement(node, path, blocked = false, seen = /* @__PURE__ */ new Map()) {
	const states = seen.get(node) ?? /* @__PURE__ */ new Set();
	if (states.has(blocked)) return;
	states.add(blocked);
	seen.set(node, states);
	if (node.meta.volatile && blocked) throw new Error(`${path}: volatile fields require a fixed object path without an enclosing volatile field`);
	const nested = blocked || !!node.meta.volatile;
	for (const [key, child] of Object.entries(node.dict ?? {})) validateVolatilePlacement(child, `${path}/${key}`, nested, seen);
	if (node.sKey) validateVolatilePlacement(node.sKey, `${path}/keys`, true, seen);
	if (node.inner && (node.type !== "lazy" || isNativeConfigSchema(node.inner))) validateVolatilePlacement(node.inner, `${path}/inner`, true, seen);
	for (const [index, child] of (node.list ?? []).entries()) validateVolatilePlacement(child, `${path}/${index}`, true, seen);
}
/**
* Create an invocation-local projector. Ajv checks only literal defaults against generated schemas;
* it does not fill defaults, coerce input, or call native plugin validators. Opaque input or metadata effects
* widen validation with explicit limitations instead of simulating native mutation.
* @returns a function projecting one trusted native Config graph into the enclosing document's definitions.
*/
async function createConfigProjector() {
	const { Ajv2020 } = await import("ajv/dist/2020.js");
	const validator = new Ajv2020({
		strict: false,
		logger: false,
		validateFormats: false,
		addUsedSchema: false
	});
	const portablePattern = await createPatternCheck();
	const builderResults = /* @__PURE__ */ new Map();
	return (root, prefix) => {
		validateVolatilePlacement(root, "config");
		const completed = /* @__PURE__ */ new Map();
		const strictNodes = /* @__PURE__ */ new Map();
		const active = /* @__PURE__ */ new Set();
		const recursiveNames = /* @__PURE__ */ new Map();
		const definitions = {};
		const limitations = [];
		const metadataEffects = [];
		const limitation = (path, message) => {
			const text = `${path}: ${message}`;
			limitations.push(text);
			return text;
		};
		const visit = (node, path, strict = false) => {
			let key = node;
			if (strict) {
				key = strictNodes.get(node) ?? { ...node };
				strictNodes.set(node, key);
			}
			const cached = completed.get(key);
			if (cached) return cached;
			if (active.has(key)) {
				let name = recursiveNames.get(key);
				if (name === void 0) {
					name = `${prefix}Recursive${recursiveNames.size}`;
					recursiveNames.set(key, name);
				}
				return {
					schema: { $ref: `#/$defs/${name}` },
					acceptsMissing: node.type !== "lazy" && node.meta.required ? false : "unknown",
					exact: true,
					recursive: true,
					effectful: true,
					mutating: true
				};
			}
			active.add(key);
			let projection;
			if (node.type === "lazy") {
				let inner = node;
				let meta = node.meta.volatile ? {
					...node.meta,
					volatile: false
				} : node.meta;
				const chain = /* @__PURE__ */ new Set();
				let looseProjection;
				while (inner.type === "lazy") {
					const cachedInner = isNativeConfigSchema(inner.inner);
					if (meta.loose) {
						const message = limitation(path, "lazy loose fallback can accept inputs rejected by its inner schema");
						if (!cachedInner) metadataEffects.push(limitation(path, "unresolved loose lazy metadata propagation may affect shared schemas"));
						looseProjection = {
							schema: { "x-cordis": {
								loose: true,
								limitations: [message]
							} },
							acceptsMissing: true,
							exact: false,
							recursive: false,
							effectful: true,
							mutating: false
						};
						break;
					}
					if (chain.has(inner)) throw new Error(`${path}: lazy cycle has no concrete schema`);
					chain.add(inner);
					let next = cachedInner ? inner.inner : builderResults.get(inner);
					if (next === void 0 && typeof inner.builder === "function") {
						next = Reflect.apply(inner.builder, inner, []);
						builderResults.set(inner, next);
					}
					if (!isNativeConfigSchema(next)) throw new Error(`${path}: lazy schema has no native builder result or resolved inner schema`);
					if (!cachedInner && [
						"required",
						"default",
						"min",
						"max",
						"step",
						"pattern",
						"loose",
						"volatile"
					].some((key) => Object.hasOwn(meta, key) && !Object.hasOwn(next.meta, key) && ([
						"required",
						"loose",
						"volatile"
					].includes(key) ? !!Reflect.get(meta, key) : Reflect.get(meta, key) != null))) metadataEffects.push(limitation(path, "lazy metadata propagation may affect shared schemas; validation requires native execution"));
					meta = cachedInner ? next.meta : {
						...meta,
						...next.meta
					};
					validateVolatilePlacement({
						...next,
						meta
					}, `${path}/lazy`, true);
					inner = next;
				}
				projection = looseProjection ?? visit({
					...inner,
					meta
				}, `${path}/lazy`, strict);
				if (node.meta.volatile) projection = {
					...projection,
					schema: {
						...projection.schema,
						"x-cordis": {
							...projection.schema["x-cordis"],
							volatile: true
						}
					}
				};
			} else {
				const ownLimitations = [];
				const inputLimitations = [];
				let unsupported = false;
				const inputLimitation = (message) => {
					inputLimitations.push(message);
					ownLimitations.push(limitation(path, message));
				};
				const annotation = (value, name) => {
					try {
						return {
							ok: true,
							value: jsonValue(value)
						};
					} catch (error) {
						ownLimitations.push(limitation(`${path}/${name}`, `annotation omitted: ${error instanceof Error ? error.message : String(error)}`));
						return { ok: false };
					}
				};
				const children = [];
				const child = (value, suffix, childStrict = false) => {
					if (value === void 0) throw new Error(`${path}: ${node.type} schema is missing ${suffix}`);
					const result = visit(value, `${path}/${suffix}`, childStrict);
					children.push(result);
					return result;
				};
				const meta = { ...node.meta };
				for (const key of [
					"min",
					"max",
					"step"
				]) {
					if (meta[key] === void 0 || Number.isFinite(meta[key])) continue;
					if (!(key === "max" ? meta.max === Infinity : key === "min" && meta.min === -Infinity && !meta.step)) inputLimitation(`non-finite ${key} constraint is omitted; native validation is required`);
					Reflect.deleteProperty(meta, key);
				}
				let core;
				let dictionaryValidation;
				switch (node.type) {
					case "any":
						core = true;
						break;
					case "never":
						core = false;
						break;
					case "const":
						try {
							core = node.value == null ? false : constant(jsonValue(node.value, true), () => {
								inputLimitation("object constant inherited-member comparison requires native validation");
							});
						} catch (error) {
							core = true;
							inputLimitation(`constant constraint requires native validation: ${error instanceof Error ? error.message : String(error)}`);
						}
						break;
					case "boolean":
						core = { type: "boolean" };
						break;
					case "string":
						core = { type: "string" };
						if (meta.min !== void 0) if (meta.min <= 1) core.minLength = Math.max(0, Math.ceil(meta.min));
						else inputLimitation("UTF-16 minimum length requires native validation");
						if (meta.max !== void 0) if (meta.max < 0) core = false;
						else {
							const maximum = Math.floor(meta.max);
							core.maxLength = maximum;
							if (maximum > 0) inputLimitation("UTF-16 maximum length requires native validation");
						}
						if (meta.pattern && core !== false) if (portablePattern(meta.pattern.source, meta.pattern.flags)) core.pattern = meta.pattern.source;
						else inputLimitation("regular-expression syntax or Unicode semantics require native validation");
						break;
					case "number":
						core = { type: "number" };
						if (meta.min !== void 0) core.minimum = meta.min;
						if (meta.max !== void 0) core.maximum = meta.max;
						if (meta.step) {
							const step = Math.abs(meta.step);
							const origin = meta.min ?? 0;
							if (!Number.isInteger(step) || origin % step !== 0) inputLimitation("fractional or offset numeric step requires native validation");
							else if (step === 1) core.type = "integer";
							else core.multipleOf = step;
						}
						break;
					case "object": {
						const required = [];
						core = {
							type: "object",
							properties: Object.fromEntries(Object.entries(node.dict ?? {}).map(([key, field]) => {
								const value = child(field, key);
								if (value.acceptsMissing === false) required.push(key);
								return [key, value.schema];
							}))
						};
						if (required.length) core.required = required;
						break;
					}
					case "array":
						core = {
							type: "array",
							items: child(node.inner, "items").schema
						};
						if (meta.min !== void 0 && node.inner?.meta.default == null) core.minItems = Math.max(0, Math.ceil(meta.min));
						if (meta.max !== void 0) if (meta.max < 0) core = false;
						else core.maxItems = Math.floor(meta.max);
						break;
					case "dict": {
						const valueSchema = child(node.inner, "values").schema;
						core = {
							type: "object",
							additionalProperties: valueSchema
						};
						if (node.sKey) {
							const key = child(node.sKey, "keys");
							if (!(node.sKey.type === "string" && node.sKey.meta.min === void 0 && node.sKey.meta.max === void 0 && node.sKey.meta.pattern === void 0) && (strict || key.effectful)) {
								dictionaryValidation = {
									keySchema: key.schema,
									valueSchema
								};
								core = { type: "object" };
								inputLimitation(key.effectful ? "dictionary key normalization can overwrite unvalidated values; native validation is required" : "strict dictionary filtering and value validation require native validation");
							} else core.propertyNames = key.schema;
						}
						break;
					}
					case "tuple": {
						if (node.list === void 0) throw new Error(`${path}: tuple schema is missing its list`);
						const values = node.list.map((item, index) => child(item, String(index)));
						core = {
							type: "array",
							...values.length ? { prefixItems: values.map((item) => item.schema) } : {}
						};
						const minimum = values.reduce((length, value, index) => value.acceptsMissing === false ? index + 1 : length, 0);
						if (minimum) core.minItems = minimum;
						break;
					}
					case "union": {
						if (node.list === void 0) throw new Error(`${path}: union schema is missing its list`);
						const variants = node.list.map((item, index) => child(item, String(index), strict));
						if (variants.slice(0, -1).some((variant) => variant.mutating)) {
							core = true;
							inputLimitation("earlier union branches may alter later validation inputs; native validation is required");
						} else core = variants.length ? { anyOf: variants.map((variant) => variant.schema) } : false;
						break;
					}
					case "transform":
						core = child(node.inner, "input", true).schema;
						inputLimitation("transform callback validation and normalization are not executed or projected");
						break;
					default:
						core = true;
						unsupported = true;
						inputLimitation(`native schema type ${node.type} is not statically projected`);
				}
				if (meta.loose) {
					core = true;
					inputLimitation("loose validation can replace invalid values with defaults");
				}
				const recursive = children.some((value) => value.recursive);
				const container = [
					"object",
					"array",
					"dict",
					"tuple"
				].includes(node.type);
				const mutating = unsupported || children.some((value) => value.mutating || container && value.effectful);
				const exact = inputLimitations.length === 0 && children.every((value) => value.exact);
				const fallback = meta.default === void 0 ? void 0 : annotation(meta.default, "default");
				let acceptsMissing;
				if (meta.required) acceptsMissing = false;
				else if (unsupported) acceptsMissing = "unknown";
				else if (meta.default == null) acceptsMissing = true;
				else if (!fallback?.ok) acceptsMissing = "unknown";
				else if (recursive) {
					acceptsMissing = "unknown";
					inputLimitation("recursive default validation cannot be decided statically");
				} else if (!exact) acceptsMissing = "unknown";
				else acceptsMissing = validator.validate(core, fallback.value);
				const annotations = {};
				if (fallback?.ok) annotations.default = fallback.value;
				const native = {};
				if (typeof meta.description === "string") annotations.description = meta.description;
				else if (meta.description) {
					const descriptions = annotation(meta.description, "description");
					if (descriptions.ok) {
						native.descriptions = descriptions.value;
						const description = meta.description.en ?? meta.description[""] ?? Object.values(meta.description)[0];
						if (typeof description === "string") annotations.description = description;
					}
				}
				if (dictionaryValidation) native.dictionaryValidation = dictionaryValidation;
				const copy = (name, value) => {
					if (value === void 0) return;
					const result = annotation(value, name);
					if (result.ok) native[name] = result.value;
				};
				for (const key of [
					"role",
					"extra",
					"hidden",
					"disabled",
					"collapse",
					"link",
					"comment",
					"badges",
					"loose",
					"volatile"
				]) copy(key, meta[key]);
				if (meta.pattern?.flags) copy("patternFlags", meta.pattern.flags);
				if (node.type === "union") native.branchSelection = "first-success";
				if (acceptsMissing === "unknown") native.omissionValidation = "runtime";
				if (ownLimitations.length) {
					native.type = node.type;
					for (const key of [
						"min",
						"max",
						"step",
						"pattern"
					]) copy(key, meta[key]);
					native.limitations = ownLimitations;
				}
				if (Object.keys(native).length) annotations["x-cordis"] = native;
				const input = nullable(core, acceptsMissing !== false);
				projection = {
					schema: {
						...typeof input === "boolean" ? input ? {} : { not: {} } : input,
						...annotations
					},
					acceptsMissing,
					exact: exact && acceptsMissing !== "unknown",
					recursive,
					effectful: unsupported || node.type === "transform" || !!meta.loose || children.some((child) => child.effectful),
					mutating
				};
			}
			active.delete(key);
			const name = recursiveNames.get(key);
			if (name !== void 0) {
				definitions[name] = projection.schema;
				projection = {
					...projection,
					schema: { $ref: `#/$defs/${name}` }
				};
			}
			completed.set(key, projection);
			return projection;
		};
		const result = visit(root, "config");
		const schema = expressions(result.schema);
		return {
			schema: metadataEffects.length ? { anyOf: [schema, {}] } : schema,
			definitions: Object.fromEntries(Object.entries(definitions).map(([key, value]) => [key, expressions(value, false)])),
			acceptsMissing: metadataEffects.length ? "unknown" : result.acceptsMissing,
			limitations: [...new Set(limitations)]
		};
	};
}
//#endregion
//#region lib/types/config-schema/document.js
/** Compose Loader entry/patch structure and discovered plugin input schemas into one JSON Schema document. */
const ref = (name) => ({ $ref: `#/$defs/${name}` });
function metadata() {
	return {
		id: {
			type: "string",
			description: "Entry id. Loader generates an id when an entry omits it; patches use the configured id."
		},
		name: {
			type: "string",
			description: "Plugin module specifier. Inserted relative plugin paths are anchored beside their patch file."
		},
		config: {},
		group: {
			type: ["boolean", "null"],
			description: "Allows patch indexing and insertion into an entry-list config, which a group: true entry requires; does not select the plugin implementation."
		},
		disabled: {
			anyOf: [{ type: ["boolean", "null"] }, ref("loaderExpression")],
			description: "Boolean or !!js expression. The Loader coerces other truthy values as disabled; this schema rejects them."
		},
		inject: { anyOf: [
			{
				type: "array",
				items: { type: "string" }
			},
			{ type: "object" },
			{ type: "null" }
		] },
		intercept: { type: ["object", "null"] },
		isolate: {
			type: ["object", "null"],
			additionalProperties: { anyOf: [{ const: true }, { type: "string" }] }
		}
	};
}
function patchStructure() {
	return {
		type: "object",
		allOf: [ref("entryMetadata")],
		properties: { insert: ref("entryList") },
		description: "An insert appends entries, optionally inside the group identified by id. Other patches replace supplied fields; config is replaced wholesale, not deep-merged. A truthy name asserts the existing plugin name rather than renaming it. Unknown targets and non-insert patches without a nonempty id are warned and skipped."
	};
}
/**
* Build a schema for the composed entry list and a separately addressable root-tree patch list.
* Unknown plugin names remain open; only collected schemas supply plugin-specific constraints.
* @param profile - selected profile name.
* @param collected - declarations discovered without mounting plugins, including include descendants.
* @param targets - last-id-wins patch targets from the root tree's patch index, excluding include descendants.
* @param initialDiagnostics - composition and import diagnostics already collected.
* @returns one JSON Schema document with explicit collection and projection annotations.
*/
async function buildConfigSchemaDocument(profile, collected, targets, initialDiagnostics) {
	const project = await createConfigProjector();
	const diagnostics = [...initialDiagnostics];
	const definitions = {
		loaderExpression: LOADER_EXPRESSION_SCHEMA,
		entryMetadata: {
			type: "object",
			properties: metadata()
		},
		entryList: {
			type: "array",
			items: ref("entry")
		},
		patchList: {
			type: "array",
			items: ref("patch")
		},
		unknownConfig: { $comment: "No projected Config schema is available; this is unknown configuration, not a prohibition on fields." },
		includeConfig: {
			type: "object",
			required: ["path"],
			properties: {
				path: {
					type: "string",
					description: "YAML/JSON filename resolved relative to the owning Loader tree. This field is literal, not a !!js expression."
				},
				initial: ref("entryList"),
				patches: {
					type: "array",
					items: ref("includePatch")
				},
				enableLogs: { type: "boolean" }
			},
			description: "Native Include configuration stays literal. initial is used only when the file is absent. Included files have their own module-resolution base and patch target index."
		},
		includePatch: patchStructure()
	};
	const entries = [];
	const outputByEntry = /* @__PURE__ */ new Map();
	const projections = /* @__PURE__ */ new Map();
	const trees = new Set(["#/$defs/entryList", "#/$defs/includeConfig"]);
	const requiredConfigs = new Set(trees);
	const names = new Map([["cordis:group", new Set(["#/$defs/entryList"])], ["cordis:include", new Set(["#/$defs/includeConfig"])]]);
	for (const entry of collected) {
		const { native, ...output } = entry;
		if (entry.tree) output.configRef = entry.tree === "group" ? "#/$defs/entryList" : "#/$defs/includeConfig";
		else if (native) {
			let projection = projections.get(native);
			if (projection === void 0) {
				const name = `config${projections.size}`;
				try {
					const result = project(native, name);
					definitions[name] = result.schema;
					Object.assign(definitions, result.definitions);
					projection = {
						reference: `#/$defs/${name}`,
						required: result.acceptsMissing === false,
						limitations: result.limitations
					};
					projections.set(native, projection);
				} catch (error) {
					output.status = "error";
					diagnostics.push({
						level: "error",
						path: entry.path,
						message: error instanceof Error ? error.message : String(error)
					});
				}
			}
			if (projection) {
				output.configRef = projection.reference;
				output.status = projection.limitations.length ? "partial" : "schema";
				if (projection.required) requiredConfigs.add(projection.reference);
				for (const message of projection.limitations) diagnostics.push({
					level: "warning",
					path: entry.path,
					message
				});
			}
		}
		output.configRef ??= "#/$defs/unknownConfig";
		entries.push(output);
		outputByEntry.set(entry, output);
		if (entry.name !== void 0) {
			const choices = names.get(entry.name) ?? /* @__PURE__ */ new Set();
			choices.add(output.configRef);
			names.set(entry.name, choices);
		}
	}
	const dormant = {
		properties: {
			disabled: { anyOf: [{ const: true }, ref("loaderExpression")] },
			group: { not: { const: true } }
		},
		required: ["disabled"]
	};
	const entryRules = [];
	for (const [name, choices] of names) {
		const validated = { properties: { config: { anyOf: [...choices].map((reference) => ({ $ref: reference })) } } };
		let then = validated;
		if ([...choices].every((reference) => requiredConfigs.has(reference))) {
			then = {
				if: dormant,
				else: {
					...validated,
					required: ["config"]
				}
			};
			if (![...choices].every((reference) => trees.has(reference))) then.then = validated;
		}
		entryRules.push({
			if: {
				properties: { name: { const: name } },
				required: ["name"]
			},
			then
		});
		if (choices.size > 1) diagnostics.push({
			level: "warning",
			message: `Plugin ${JSON.stringify(name)} has multiple collected schemas; entry validation accepts their union because module resolution depends on the owning tree.`
		});
	}
	const groupRule = {
		if: {
			properties: { group: { const: true } },
			required: ["group"]
		},
		then: {
			properties: { config: ref("entryList") },
			required: ["config"]
		}
	};
	definitions.entry = {
		type: "object",
		required: ["name"],
		allOf: [
			ref("entryMetadata"),
			groupRule,
			...entryRules
		],
		description: "Loader entry. Unknown metadata and plugin names are accepted; plugin-specific validation is available only for the names collected in this profile. Distinct resolutions of one name use a union of their schemas."
	};
	const patchRules = [];
	for (const [id, target] of targets) {
		if (target.name === void 0) continue;
		const configRef = outputByEntry.get(target)?.configRef ?? "#/$defs/unknownConfig";
		patchRules.push({
			if: {
				required: ["id"],
				properties: { id: { const: id } },
				allOf: [{ not: { required: ["insert"] } }, { anyOf: [{ not: { required: ["name"] } }, { properties: { name: { enum: ["", target.name] } } }] }]
			},
			then: { properties: { config: { $ref: configRef } } }
		});
	}
	definitions.patch = {
		...patchStructure(),
		allOf: [ref("entryMetadata"), ...patchRules]
	};
	const positions = new Map(entries.map((entry, index) => [entry.path, index]));
	diagnostics.sort((left, right) => (positions.get(left.path ?? "") ?? -1) - (positions.get(right.path ?? "") ?? -1));
	return {
		$schema: "https://json-schema.org/draft/2020-12/schema",
		title: `Cordis configuration for profile ${profile}`,
		description: "Describes the parsed entry-list YAML printed by --dump-config. Use $defs.patchList for a profile/home/CLI overlay. Parse !!js with the Cordis entry-list YAML dialect. Expression results, service dependencies, plugin startup checks, and sequence-dependent patch targets still require runtime validation.",
		$comment: "Bundle, profile, home, and CLI layers apply in that order. A patch config replaces the whole config. JSON Schema defaults are annotations; Schemastery validates a fallback on null/omission unless required rejects it first. Schemastery unions select the first successful branch. Root patch id constraints describe the current index, not ids introduced or changed by earlier patches. Include-local patches have a separate index. Relative plugin insertions require their source patch directory; this document does not infer future overlay locations.",
		type: "array",
		items: ref("entry"),
		$defs: definitions,
		"x-cordis": {
			profile,
			complete: !diagnostics.some((item) => item.level === "error") && !entries.some((entry) => [
				"partial",
				"unsupported",
				"error"
			].includes(entry.status)) && ![...names.values()].some((choices) => choices.size > 1),
			entries,
			diagnostics,
			patchSchema: "#/$defs/patchList"
		}
	};
}
//#endregion
//#region lib/types/config-schema/collect.js
/** Boot-free inspection of declared plugin Config schemas using profile module resolution. */
function objectLike(value) {
	return value !== null && (typeof value === "object" || typeof value === "function");
}
function record(value) {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}
function configOf(plugin) {
	return objectLike(plugin) ? Reflect.get(plugin, "Config") : void 0;
}
function validateMetadata(row) {
	for (const key of ["id", "name"]) {
		const value = Reflect.get(row, key);
		if (value !== void 0 && typeof value !== "string") throw new Error(`${key} must be a literal string`);
	}
	const group = Reflect.get(row, "group");
	if (group !== void 0 && group !== null && typeof group !== "boolean") throw new Error("group must be a literal boolean or null");
}
function validateEntry(value) {
	if (!record(value) || typeof value.name !== "string") throw new Error("each entry must be a mapping with a literal plugin name");
	validateMetadata(value);
}
function entryList(value) {
	if (value === void 0) throw new Error("entry list config is missing");
	if (!Array.isArray(value)) throw new Error("expected a literal entry list; config expressions are not evaluated");
	return value;
}
function hasNonRecordEntry(rows) {
	return rows.some((row) => !record(row) || row.group === true && Array.isArray(row.config) && hasNonRecordEntry(row.config));
}
function includePatches(value) {
	if (value === void 0) return void 0;
	if (!Array.isArray(value)) throw new Error("include patches must be a literal patch list; config expressions are not evaluated");
	for (const patch of value) {
		if (!record(patch) || isJsExpr(patch)) throw new Error("include patches must be literal mappings; config expressions are not evaluated");
		validateMetadata(patch);
		if (patch.insert !== void 0) entryList(patch.insert);
	}
	return value;
}
/**
* Generate JSON Schema from parsed entry rows and root-tree patches without applying plugins or evaluating expressions.
* Imports, Config getters, and lazy schema builders execute trusted plugin code; transform callbacks do not. Calls must not overlap
* another profile-resolution interception; module imports remain cached after the interception is released.
* @param profile - prepared profile whose directory anchors root module and include resolution.
* @param entries - unvalidated rows from profile composition; malformed rows become positioned diagnostics without losing siblings.
* @param resolution - the same immutable package resolution used for profile boot.
* @param diagnostics - existing composition diagnostics; copied into the returned catalog.
* @returns a JSON Schema document with partial-result diagnostics and Config references under `x-cordis`.
* @throws when Node's profile module resolution cannot be installed.
*/
async function collectConfigSchemas(profile, entries, resolution, diagnostics = []) {
	const result = {
		entries: [],
		diagnostics: [...diagnostics]
	};
	const byOptions = /* @__PURE__ */ new Map();
	const interception = installRuntimeInterception(resolution);
	try {
		const loader = ModuleLoader.fromInternal();
		if (loader === void 0) throw new Error("config schema dump requires the Node module loader used by profile resolution");
		const builtins = {
			group: Group,
			include: Include
		};
		const nativeCarriers = /* @__PURE__ */ new Map();
		const carrier = async (plugin, baseUrl) => {
			if (plugin === Group) return "group";
			if (plugin === Include) return "include";
			if (!objectLike(plugin) || !Reflect.get(plugin, EntryGroup.key)) return void 0;
			let resolved = nativeCarriers.get(baseUrl);
			if (resolved === void 0) {
				resolved = Promise.allSettled([loader.import("@deepseek-ai/cordis-plugin-group", baseUrl, {}), loader.import("@deepseek-ai/cordis-plugin-include", baseUrl, {})]).then(([group, include]) => {
					return {
						group: group.status === "fulfilled" ? Loader.prototype.unwrapExports(group.value) : void 0,
						include: include.status === "fulfilled" ? Loader.prototype.unwrapExports(include.value) : void 0
					};
				});
				nativeCarriers.set(baseUrl, resolved);
			}
			const native = await resolved;
			if (plugin === native.group) return "group";
			if (plugin === native.include) return "include";
			throw new Error("unrecognized Loader tree carrier; use cordis:group or cordis:include for native child collection");
		};
		const ancestors = /* @__PURE__ */ new Set();
		const report = (path, error) => {
			result.diagnostics.push({
				level: "error",
				path,
				message: error instanceof Error ? error.message : String(error)
			});
		};
		const warn = (path) => (message, ...args) => {
			let index = 0;
			result.diagnostics.push({
				level: "warning",
				path,
				message: message.replace(/%C/g, () => JSON.stringify(args[index++]))
			});
		};
		const walkInclude = async (config, baseUrl, path) => {
			if (config === void 0) throw new Error("include config is missing");
			if (!record(config) || isJsExpr(config)) throw new Error("include config must be literal; config expressions are not evaluated");
			if (typeof config.path !== "string") throw new Error("include path must be literal; config expressions are not evaluated");
			const filename = includeFilename(config.path, baseUrl);
			const extension = extname(filename);
			if (![
				".json",
				".yaml",
				".yml"
			].includes(extension)) throw new Error(`include extension ${JSON.stringify(extension)} is not supported`);
			let source;
			let canonical;
			try {
				canonical = await realpath(filename);
			} catch (error) {
				if (error.code !== "ENOENT") throw error;
				canonical = filename;
			}
			if (ancestors.has(canonical)) throw new Error(`include cycle at ${filename}`);
			let content;
			try {
				content = await readFile(filename, "utf8");
			} catch (error) {
				if (error.code !== "ENOENT") throw error;
				source = config.initial;
				if (source === void 0) throw new Error(`include file not found: ${filename}`);
			}
			if (content !== void 0) try {
				source = extension === ".json" ? JSON.parse(content) : parseEntryYaml(content);
			} catch (error) {
				const position = entryYamlErrorPosition(error);
				const at = position === void 0 ? "" : ` at line ${position.line}, column ${position.column}`;
				throw new Error(`invalid ${extension === ".json" ? "JSON" : "YAML"} include ${filename}${at}`);
			}
			const patches = includePatches(config.patches);
			const rows = entryList(source);
			if (hasNonRecordEntry(rows)) throw new Error(`include ${filename} has an entry that is not a mapping; child declarations are unavailable`);
			let children;
			try {
				children = applyPatches(rows, structuredClone(patches), warn(path)).data;
			} catch (error) {
				throw new Error(`include patches could not be composed for ${filename}; child declarations are unavailable`, { cause: error });
			}
			ancestors.add(canonical);
			try {
				await walk(children, new URL(".", pathToFileURL(filename)).href, `${path}/include`);
			} finally {
				ancestors.delete(canonical);
			}
		};
		const walk = async (rows, baseUrl, prefix) => {
			for (const [index, value] of rows.entries()) {
				const path = `${prefix}/${index}`;
				const identity = record(value) ? value : void 0;
				const entry = {
					path,
					...typeof identity?.id === "string" ? { id: identity.id } : {},
					...typeof identity?.name === "string" ? { name: identity.name } : {},
					status: "error"
				};
				result.entries.push(entry);
				const row = value;
				try {
					validateEntry(row);
				} catch (error) {
					report(path, error);
					continue;
				}
				entry.status = "absent";
				byOptions.set(row, entry);
				let plugin;
				try {
					let exports;
					if (row.name.startsWith("cordis:")) {
						const name = row.name.slice(7);
						if (!Object.hasOwn(builtins, name)) throw new Error(`unknown Cordis builtin ${JSON.stringify(row.name)}`);
						exports = builtins[name];
					} else exports = await loader.import(row.name, baseUrl, {});
					plugin = Loader.prototype.unwrapExports(exports);
					const schema = configOf(plugin);
					if (schema !== void 0 && schema !== null) if (!isNativeConfigSchema(schema)) {
						entry.status = "unsupported";
						report(path, "Config is not a native Schemastery schema");
					} else {
						entry.status = "schema";
						entry.native = schema;
					}
				} catch (error) {
					entry.status = "error";
					report(path, error);
				}
				try {
					const kind = await carrier(plugin, baseUrl);
					if (kind === void 0) continue;
					entry.tree = kind;
					if (row.config === void 0 && row.group !== true && (row.disabled === true || isJsExpr(row.disabled))) continue;
					if (kind === "group") await walk(entryList(row.config), baseUrl, `${path}/config`);
					else await walkInclude(row.config, baseUrl, path);
				} catch (error) {
					report(path, error);
				}
			}
		};
		await walk(entries, pathToFileURL(join(profile.dir, "cordis.yml")).href, "");
		const targets = /* @__PURE__ */ new Map();
		const indexTargets = (rows) => {
			for (const row of rows) {
				if (!record(row)) continue;
				if (typeof row.id === "string" && row.id) {
					const entry = byOptions.get(row);
					if (entry) targets.set(row.id, entry);
					else targets.delete(row.id);
				}
				if (row.group && Array.isArray(row.config)) indexTargets(row.config);
			}
		};
		indexTargets(entries);
		return await buildConfigSchemaDocument(profile.name, result.entries, targets, result.diagnostics);
	} finally {
		interception.dispose();
	}
}
//#endregion
//#region lib/types/config-schema/index.js
/** Profile schema generation: composition diagnostics, runtime resolution, and boot-free discovery. */
/**
* Generate JSON Schema for a prepared profile's ordered patch layers without mounting plugins or evaluating expressions.
* Imports, Config getters, and lazy builders execute trusted code. Native validators and
* transform callbacks are not executed. Calls must not overlap another profile-resolution interception; collection
* releases its interception on success or rejection, while Node retains imported modules. Supplied layers are not mutated.
* Profile preparation, layer selection, process streams, and exit policy belong to the caller.
* @param profile - prepared on-disk profile whose directory anchors root module and include resolution.
* @param layers - already parsed patch lists in application order, including caller-selected home and argv overlays.
* @param installAnchor - package manifest anchoring the installation's runtime dependencies.
* @returns a JSON Schema document with declaration references, partial results, and diagnostics under `x-cordis`.
* @throws when composition or runtime resolution cannot be prepared.
*/
async function generateConfigSchema(profile, layers, installAnchor) {
	const diagnostics = [];
	for (const { packageName } of profile.skippedBundles) diagnostics.push({
		level: "error",
		message: `Selected profile bundle ${JSON.stringify(packageName)} could not be loaded; repair or remove its bundle selection.`
	});
	return collectConfigSchemas(profile, composeEntries(layers, (message) => diagnostics.push({
		level: "warning",
		message
	})), await createRuntimeResolution({
		installAnchor,
		profile
	}), diagnostics);
}
//#endregion
//#region lib/types/profile-resolution/service.js
/** Package metadata resolved through one runtime interception. */
function readPackage(dir, fallbackName) {
	const manifestPath = join(dir, "package.json");
	if (!existsSync(manifestPath)) return void 0;
	const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
	const name = manifest.name;
	const version = manifest.version;
	return {
		name: typeof name === "string" ? name : fallbackName,
		version: typeof version === "string" ? version : void 0,
		dir,
		manifestPath,
		manifest
	};
}
/** Package lookup shared by metadata consumers in one profile process. */
var PluginPackages = class extends Service {
	packages = /* @__PURE__ */ new Map();
	interception;
	disposeWorkerResolution;
	current;
	constructor(ctx, config = {}) {
		super(ctx, "pluginPackages");
		if (config.resolution === void 0) return;
		this.current = config.resolution;
		const interception = installRuntimeInterception(config.resolution);
		this.disposeWorkerResolution = registerWorkerResolution(config.resolution);
		this.interception = interception;
		ctx.effect(() => () => {
			this.disposeWorkerResolution?.();
			interception.dispose();
		}, "profile package resolution");
	}
	/** The published runtime resolution, or `undefined` when Node resolves packages alone. */
	get resolution() {
		return this.current;
	}
	/**
	* Publish a complete successor generation for this process and subsequently created Workers.
	* Profile mappings and local package names may be removed after their plugins stop; linked roots may also be removed.
	* Retained profile mappings may change their declarer and version, but not their normalized directory or scope;
	* installation mappings must remain unchanged. Publication does not unload modules or clear Node caches.
	* @param successor - fully constructed generation accepted by {@link RuntimeInterception.replace}.
	*/
	replace(successor) {
		if (this.interception === void 0) throw new Error("plugin-packages: runtime resolution is not installed");
		this.interception.replace(successor);
		this.current = successor;
		this.packages = /* @__PURE__ */ new Map();
		this.disposeWorkerResolution?.();
		this.disposeWorkerResolution = registerWorkerResolution(successor);
	}
	/**
	* Publish the latest generation computed by the installed resolution through {@link replace}. Package contents
	* and loaded modules are not reloaded.
	* @throws when no resolution is installed, it is plain data rather than a {@link ProfileRuntimeResolution},
	* reading the latest files fails, or the successor is rejected. A computed resolution without a profile can refresh.
	*/
	async refresh() {
		if (!(this.current instanceof ProfileRuntimeResolution)) throw new Error("plugin-packages: the installed runtime resolution cannot be recomputed");
		this.replace(await this.current.computeLatestResolution());
	}
	/**
	* Locate the package named by a specifier without requiring a package export.
	* @param specifier - module specifier whose package owns the requested module.
	* @param parentURL - URL whose Node lookup order applies.
	* @returns the parsed package, or undefined when no package owns the request.
	*/
	packageOf(specifier, parentURL) {
		const name = barePackageName(specifier);
		if (name === void 0) return void 0;
		const dir = this.interception === void 0 ? packageDirFromParent(name, parentURL) : this.interception.packageDir(name, parentURL);
		if (dir === void 0) return void 0;
		const key = JSON.stringify({
			dir,
			name
		});
		if (!this.packages.has(key)) this.packages.set(key, readPackage(dir, name));
		return this.packages.get(key);
	}
	/**
	* Read display metadata without loading or activating the target plugin.
	* @param specifier - configured package module, including package subpaths.
	* @param parentURL - owning Loader tree's resolution base.
	* @returns local display metadata or its diagnostic; undefined for non-package requests or absent metadata.
	*/
	metaOf(specifier, parentURL) {
		return readPluginMeta(specifier, parentURL);
	}
};
function packageDirFromParent(name, parentURL) {
	for (const searchPath of createRequire(parentURL).resolve.paths(name)) {
		const candidate = join(searchPath, name);
		if (existsSync(join(candidate, "package.json"))) return candidate;
	}
}
//#endregion
//#region lib/types/index.js
/**
* Shared boot glue for `dsh` profiles, including the CLI packaged by the Python runtime wheel: load the gitignored
* `.env`, install the fail-loud Loader guards, resolve the config path (snapshot-aware), load the
* optional user patch layers from the Harness home (`~/.dsh`), expose its path resolver to
* config expressions, and drive the Cordis Loader against a leaf `cordis.yml` until the tree settles.
* @module @deepseek-ai/dsh-app-boot
*/
/**
* Resolve the config to boot. Replay swaps a `cordis.yml` basename for
* `cordis.snapshot.yml` in the same directory; every other mode keeps the path.
* @param configPath - the requested config path (absolute, or relative to `cwd`).
* @param snapshotMode - the bin's `$DSH_SNAPSHOT` value; only `'replay'` swaps the
*   basename.
* @param cwd - the base a relative `configPath` resolves against.
* @returns the absolute path of the config to boot.
*/
function resolveConfigPath(configPath, snapshotMode, cwd = process.cwd()) {
	const absolute = resolve(cwd, configPath);
	if (snapshotMode !== "replay") return absolute;
	return resolve(dirname(absolute), basename(absolute).replace(/cordis\.ya?ml$/, "cordis.snapshot.yml"));
}
/**
* Load the optional gitignored `.env` from `dir`. Missing files fall back to the
* ambient environment; other read failures are reported through `warn`.
* @param binName - the diagnostic prefix on the warn line.
* @param dir - the directory whose `.env` to load.
* @param warn - sink for the one-line misconfiguration diagnostic.
*/
function loadEnv(binName, dir = process.cwd(), warn = (line) => void process.stderr.write(line)) {
	try {
		process.loadEnvFile(resolve(dir, ".env"));
	} catch (error) {
		if (error?.code !== "ENOENT") warn(`${binName}: failed to load .env: ${String(error)}\n`);
	}
}
/** Exact names no discovered file may set. */
const BOOTSTRAP_NAMES = new Set([
	"PATH",
	"HOME",
	"USERPROFILE",
	"SHELL",
	"NODE_OPTIONS",
	"NODE_PATH",
	"NODE_EXTRA_CA_CERTS",
	"LD_PRELOAD",
	"LD_LIBRARY_PATH",
	"LD_AUDIT",
	"BASH_ENV",
	"ENV",
	"SHELLOPTS",
	"BASHOPTS",
	"PERL5OPT",
	"PERL5LIB",
	"PYTHONSTARTUP",
	"PYTHONPATH",
	"RUBYOPT",
	"RUBYLIB",
	"JAVA_TOOL_OPTIONS",
	"_JAVA_OPTIONS",
	"JDK_JAVA_OPTIONS",
	"PYTHONHOME",
	"GIT_SSH",
	"GIT_SSH_COMMAND",
	"GIT_EXTERNAL_DIFF",
	"GIT_PAGER",
	"GIT_EDITOR",
	"GIT_ASKPASS",
	"SSH_ASKPASS",
	"GIT_CONFIG_GLOBAL",
	"GIT_CONFIG_SYSTEM",
	"GIT_CONFIG_COUNT",
	"EDITOR",
	"VISUAL",
	"PAGER",
	"BROWSER",
	"DEEPSEEK_BASE_URL",
	"DEEPSEEK_SEARCH_BASE_URL",
	"SSL_CERT_FILE",
	"SSL_CERT_DIR",
	"HTTP_PROXY",
	"HTTPS_PROXY",
	"ALL_PROXY",
	"NO_PROXY",
	"REQUESTS_CA_BUNDLE",
	"CURL_CA_BUNDLE",
	"NODE_TLS_REJECT_UNAUTHORIZED"
]);
/** Name prefixes no discovered file may set. */
const BOOTSTRAP_PREFIXES = [
	"DSH_",
	"XDG_",
	"DYLD_",
	"BASH_FUNC_"
];
/** Proxy names the Harness-home `.env` may set in any letter case: proxy clients read both spellings. */
const HOME_LAYER_PROXY_NAMES = new Set([
	"HTTP_PROXY",
	"HTTPS_PROXY",
	"ALL_PROXY",
	"NO_PROXY"
]);
/**
* DeepSeek endpoint names the Harness-home `.env` may set only as spelled here: their consumers look them up by
* exact name on POSIX, so another spelling would load without effect.
*/
const HOME_LAYER_ENDPOINT_NAMES = new Set(["DEEPSEEK_BASE_URL", "DEEPSEEK_SEARCH_BASE_URL"]);
/**
* Whether the Harness-home `.env` alone may set a bootstrap-only name. Each such name chooses where requests go: a
* proxy for every request, a DeepSeek endpoint for the model or search requests that carry the user's credential.
* The invoking directory's file arrives with a clone and keeps refusing them. The home file is the user's own, and
* the profile patches beside it can already set these endpoints as plugin `baseURL` fields; `DSH_HOME` is itself
* bootstrap-only, so no `.env` can relocate this exemption. The CA and TLS names in the same group stay refused
* everywhere: they change what is trusted, not where traffic goes.
* @param name - the variable name as the file spells it.
* @returns true for a {@link HOME_LAYER_PROXY_NAMES} entry in any letter case or a
*   {@link HOME_LAYER_ENDPOINT_NAMES} entry in its exact spelling.
*/
function isHomeLayerRouteName(name) {
	return HOME_LAYER_PROXY_NAMES.has(name.toUpperCase()) || HOME_LAYER_ENDPOINT_NAMES.has(name);
}
/**
* Whether a variable may come only from the inherited process environment
* because it changes process, runtime, VCS, or network bootstrap. The Harness-home
* file is additionally allowed the names {@link isHomeLayerRouteName} accepts.
* @param name - the variable name.
* @returns true when only the inherited environment may supply it.
*/
function isBootstrapOnly(name) {
	const upper = name.toUpperCase();
	return BOOTSTRAP_NAMES.has(upper) || BOOTSTRAP_PREFIXES.some((prefix) => upper.startsWith(prefix));
}
/**
* Parse one directory's `.env` without applying it, rejecting bootstrap-only
* names before any value is materialized.
* @param binName - the diagnostic prefix on the thrown error.
* @param dir - the directory whose `.env` to read.
* @param warn - sink for the one-line unreadable-file diagnostic.
* @param home - the resolved Harness home; when `dir` is it, names {@link isHomeLayerRouteName} accepts are allowed.
* @returns the parsed entries, or `undefined` when the file is absent or unreadable.
* @throws when the file declares a name {@link isBootstrapOnly} rejects and this layer may not set.
*/
function readEnvLayer(binName, dir, warn, home) {
	const path = resolve(dir, ".env");
	const isHome = resolve(dir) === home;
	let content;
	try {
		content = readFileSync(path, "utf8");
	} catch (error) {
		if (error?.code !== "ENOENT") warn(`${binName}: failed to load .env: ${String(error)}\n`);
		return;
	}
	const values = parseEnv(content);
	for (const name of Object.keys(values)) {
		if (!isBootstrapOnly(name)) continue;
		const homeLayerName = isHomeLayerRouteName(name);
		if (isHome && homeLayerName) continue;
		const homeEnv = resolve(home, ".env");
		const upper = name.toUpperCase();
		const remedy = homeLayerName ? `export ${name}, or put it in ${homeEnv}, which does not travel with a repository` : HOME_LAYER_ENDPOINT_NAMES.has(upper) ? `spell it ${upper}, then export it or put it in ${homeEnv}, which does not travel with a repository` : `export ${name} instead of putting it in a .env file`;
		throw new Error(`${binName}: ${path} sets "${name}", which only the launching environment may set (it decides how this process starts, where its code and instructions load from, or how it reaches the network); ${remedy}`);
	}
	return {
		path,
		values
	};
}
/**
* Load the product CLI's inherited > invoking-directory `.env` > Harness-home
* `.env` snapshot. The Harness home resolves before either file; both files
* are checked before either is applied, and accepted values are materialized
* without replacing inherited ones. The snapshot preserves which layer supplied each value.
* @param binName - the diagnostic prefix on the diagnostics.
* @param cwd - the invoking directory whose `.env` is the project layer.
* @param warn - sink for the one-line misconfiguration diagnostics.
* @returns this run's frozen environment snapshot.
* @throws when either file declares a bootstrap-only variable, except names {@link isHomeLayerRouteName} accepts in the Harness-home file.
*/
function loadLayeredEnv(binName, cwd = process.cwd(), warn = (line) => void process.stderr.write(line)) {
	const home = resolveDshHome();
	const inherited = { ...process.env };
	const project = readEnvLayer(binName, cwd, warn, home);
	const user = home === resolve(cwd) ? void 0 : readEnvLayer(binName, home, warn, home);
	for (const layer of [project, user]) {
		if (layer === void 0) continue;
		for (const [name, value] of Object.entries(layer.values)) if (process.env[name] === void 0) process.env[name] = value;
	}
	return createLaunchEnvironmentSnapshot([
		{
			source: "process",
			values: inherited
		},
		...project === void 0 ? [] : [{
			source: "project-env",
			path: project.path,
			values: project.values
		}],
		...user === void 0 ? [] : [{
			source: "user-env",
			path: user.path,
			values: user.values
		}]
	]);
}
const bootstrapIncludes = /* @__PURE__ */ new WeakMap();
/**
* Recompose the profile from its complete patch list, together with its runtime resolution. The rows the generation no
* longer lists are removed first and their disposal finishes while their packages are still mapped; the latest
* generation of an installed, recomputable resolution is published; the compatibility preflight reads the published
* packages; the generation is applied to the root Include; entries that ran, and enabled entries whose import failed,
* start afterwards when the update left them without a running fiber; and activation is judged. A failure before the generation applies,
* including a publication the resolution rejects, which reports `package-moved`, puts the removed rows back at their
* places, starting them again, and starts the entries that ran again. An entry waiting for a service is reported as a
* warning unless it is required. Patches are copied with `structuredClone`, so they hold no functions.
* @param ctx Booted root context.
* @param patches Complete ordered patch list.
* @param binName Diagnostic prefix.
* @param options What the caller already did and requires.
* @returns Diagnostics for unchanged pre-existing inactive entries, and the restart reason of a rejected publication.
* @throws When the root Include is missing; the latest resolution cannot be read or published; preparation or the
* Loader update rejects; or for a new or changed failure, an inactive required entry, a failed entry that ran, or a
* healthy fiber whose disposal rejected.
*/
function recomposeProfile(ctx, patches, binName, options = {}) {
	return recompose(ctx, patches, binName, options, true);
}
/**
* Apply a complete patch list to the root Include and judge activation, leaving the runtime resolution and entries
* whose import failed as they are.
* @param ctx Booted root context.
* @param patches Complete ordered patch list.
* @param binName Diagnostic prefix.
* @param requiredIds Explicit enablement targets whose existing failures also reject reconciliation.
* @returns Diagnostics for unchanged pre-existing inactive entries; new or changed failures reject.
*/
async function reconcileProfilePatches(ctx, patches, binName, requiredIds = []) {
	return (await recompose(ctx, patches, binName, { requiredIds }, false)).warnings;
}
async function recompose(ctx, patches, binName, options, withResolution) {
	const { requiredIds = [], running = [] } = options;
	let applying = false;
	let stopped = [];
	try {
		const entry = bootstrapIncludes.get(ctx);
		if (entry === void 0) throw new Error(`${binName}: profile reload requires the root Include entry`);
		const previousFailures = (await inactiveEntries(ctx, false)).map((failure) => ({
			entry: failure.entry,
			fiber: failure.entry?.fiber,
			options: JSON.stringify(failure.options),
			diagnostic: failure.entry === void 0 || failure.entry.fiber?.uid ? reloadDiagnostic(failure) : void 0
		}));
		const previousFibers = [...ctx.loader.entries()].flatMap((row) => row.fiber === void 0 ? [] : [row.fiber]);
		const { patches: previous = [], ...includeConfig } = entry.options.config;
		const current = withResolution ? ctx.get("pluginPackages")?.resolution : void 0;
		const successor = current instanceof ProfileRuntimeResolution ? await current.computeLatestResolution() : void 0;
		if (successor !== void 0) {
			const listed = rowIds(structuredClone(patches));
			const composed = rowIds(structuredClone(previous));
			const tree = entry.subgroup?.tree;
			const dropped = [...ctx.loader.entries()].filter((row) => row.parent.tree === tree && composed.has(row.options.id) && !listed.has(row.options.id));
			const ids = new Set(dropped.map((row) => row.options.id));
			const topmost = dropped.filter((row) => !ids.has(row.parent.ctx.fiber.entry?.options.id));
			stopped = topmost.map((row) => ({
				group: row.parent,
				options: structuredClone(row.options),
				index: row.parent.data.indexOf(row.options)
			}));
			if (topmost.length > 0) {
				const fibers = dropped.flatMap((row) => row.fiber === void 0 ? [] : [row.fiber]);
				for (const row of topmost) {
					row.options.disabled = true;
					row.parent.remove(row.options.id);
				}
				await Promise.allSettled(fibers.map((fiber) => fiber.await()));
				await ctx.loader.await();
			}
			try {
				publish(ctx, successor);
			} catch (error) {
				if (!(error instanceof ResolutionRestartRequired)) throw error;
				return {
					warnings: [],
					restartReason: "package-moved"
				};
			}
		}
		const parentURL = new URL(".", new URL(includeConfig.path, entry.parent.tree.ctx.baseUrl)).href;
		const prepared = prepareProfilePatches(ctx, patches, parentURL, binName);
		applying = true;
		const retried = [...new Set([...running, ...withResolution ? [...ctx.loader.entries()].filter(importFailed) : []])];
		const priorData = new Map(retried.map((row) => [row, row.parent.data]));
		try {
			await entry.update({ config: {
				...includeConfig,
				patches: prepared
			} });
		} finally {
			await resume(ctx, retried.filter((row) => row.parent.data === priorData.get(row)));
		}
		await Promise.allSettled(previousFibers.map((fiber) => fiber.await()));
		await ctx.loader.await();
		const failures = await inactiveEntries(ctx);
		const introduced = failures.filter((failure) => {
			if (requiredIds.includes(failure.id)) return true;
			if (failure.outcome.kind === "pending") return false;
			if (failure.entry !== void 0 && running.includes(failure.entry)) return true;
			return !previousFailures.some((previous) => sameFailure(previous, failure));
		});
		if (introduced.length > 0) throw new Error(activationDiagnostic(binName, introduced, false).trimEnd());
		ctx.emit("app-boot/config-reload");
		return { warnings: failures.map(reloadDiagnostic) };
	} finally {
		if (!applying && (stopped.length > 0 || running.length > 0)) try {
			for (const { group, options, index } of stopped.toSorted((left, right) => left.index - right.index)) {
				group.data.splice(index, 0, options);
				await group.create(options);
			}
			await resume(ctx, running);
			const ran = new Set(running.map((row) => row.options.id));
			for (const failure of await inactiveEntries(ctx)) if (ran.has(failure.id)) ctx.logger.warn(`${binName}: ${reloadDiagnostic(failure)}`);
		} catch (error) {
			ctx.logger.warn(error);
		}
	}
}
/** Whether an inactive entry is the failure recorded before: the same entry, fiber and options, and a matching diagnostic. */
function sameFailure(previous, failure) {
	return previous.entry === failure.entry && previous.fiber === failure.entry?.fiber && previous.options === JSON.stringify(failure.options) && (previous.diagnostic === void 0 || previous.diagnostic === reloadDiagnostic(failure));
}
/** The ids of the rows a patch list inserts, including the rows of groups. */
function rowIds(patches) {
	const ids = /* @__PURE__ */ new Set();
	const visit = (rows) => {
		for (const row of rows) {
			ids.add(row.id);
			if ((row.group === true || row.name === "cordis:group") && Array.isArray(row.config)) visit(row.config);
		}
	};
	visit(applyPatches([], patches, () => {}).data);
	return ids;
}
/** Publish a generation unless it maps exactly what is published, which would only drop the package caches. */
function publish(ctx, next) {
	const table = ({ localPackageNames, entries, linkedRoots, bundlePlugins }) => JSON.stringify([
		localPackageNames,
		entries,
		linkedRoots,
		bundlePlugins
	]);
	const packages = ctx.pluginPackages;
	if (table(packages.resolution) !== table(next)) packages.replace(next);
}
/** Whether an enabled entry below a running parent has no fiber or keeps the disposed fiber of a failed import. */
function importFailed(entry) {
	return enabledEntry(entry) && entry.parent.ctx.fiber.uid !== null && (entry.fiber === void 0 || entry.fiber.state === FIBER_DISPOSED);
}
/** Whether an entry is enabled now; a throwing `disabled` expression counts as disabled. */
function enabledEntry(entry) {
	try {
		return !entry.disabled;
	} catch (_error) {
		return false;
	}
}
/** Start invalidated entries the Loader still holds without a running fiber, then wait until it settles. */
async function resume(ctx, invalidated) {
	const entries = new Set(ctx.loader.entries());
	for (const row of invalidated) if (entries.has(row) && !row.fiber?.uid) await row.update({}, false, true);
	await ctx.loader.await();
}
/**
* Load an optional patch-list file: a top-level YAML array of loader patch
* entries (`@deepseek-ai/cordis-plugin-include`'s `PatchOptions`): id-targeted config
* overrides and `insert` lists, with `!!js` expressions allowed. A missing
* file means "no layer"; an unreadable, unparsable, or non-array file throws —
* a present patch file that cannot apply is a misconfiguration and must fail
* loud at boot, never be silently skipped.
* @param binName - the diagnostic prefix on the thrown error.
* @param file - absolute path of the patch file.
* @returns the parsed patches, or `undefined` when the file does not exist.
*/
function loadOptionalPatches(binName, file) {
	let content;
	try {
		content = readFileSync(file, "utf8");
	} catch (error) {
		if (error?.code === "ENOENT") return void 0;
		throw new Error(`${binName}: failed to read patches ${file}: ${String(error)}`);
	}
	return parsePatchList(binName, file, content, "patches");
}
/**
* Load a required overlay patch list: a bundle's `cordis.patch.yml` or a
* `--patch <path>` overlay. Same file format as {@link loadOptionalPatches},
* but a missing file throws, because the caller named this file — its absence
* is a misconfiguration, not "no overlay".
* @param binName - the diagnostic prefix on the thrown error.
* @param file - absolute path of the overlay file.
* @returns the parsed patch list.
*/
function loadOverlayPatches(binName, file) {
	let content;
	try {
		content = readFileSync(file, "utf8");
	} catch (error) {
		throw new Error(`${binName}: failed to read overlay ${file}: ${String(error)}`);
	}
	return parsePatchList(binName, file, content, "overlay");
}
/** Convert inserted filesystem paths to file URLs, anchoring relative paths beside the patch; keep assertion names literal. */
function anchorInsertedPluginNames(patches, file) {
	const base = dirname(resolve(file));
	const visit = (entry) => {
		if (typeof entry.name === "string" && (isAbsolute(entry.name) || entry.name.startsWith("./") || entry.name.startsWith("../"))) entry.name = pathToFileURL(resolve(base, entry.name)).href;
		if (entry.group && Array.isArray(entry.config)) entry.config.forEach(visit);
	};
	for (const patch of patches) patch.insert?.forEach(visit);
	return patches;
}
/**
* Parse one loader patch list: a top-level YAML array of
* `@deepseek-ai/cordis-plugin-include` `PatchOptions` (id-targeted config overrides and
* `insert` lists, `!!js` expressions allowed). Every invalid field or value throws,
* because a patch file that cannot be applied at all is a misconfiguration; a
* single patch whose target row is absent stays a per-entry Loader warning, so
* one overlay shared across surfaces does not have to match every tree.
* @param binName - the diagnostic prefix on the thrown error.
* @param file - the source path, quoted in errors.
* @param content - the file's text.
* @param label - what to call this list in errors (`patches`, `overlay`).
* @returns the parsed patch list.
*/
function parsePatchList(binName, file, content, label) {
	let parsed;
	try {
		parsed = parseEntryYaml(content);
	} catch (error) {
		throw new Error(`${binName}: failed to parse ${label} ${file}: ${String(error)}`);
	}
	if (!Array.isArray(parsed)) throw new Error(`${binName}: ${label} ${file} must be a top-level YAML array of loader patch entries`);
	parsed.forEach((entry, index) => {
		if (typeof entry !== "object" || entry === null || Array.isArray(entry)) throw new Error(`${binName}: ${label} entry ${index + 1} in ${file} must be a mapping (a loader patch entry)`);
	});
	return anchorInsertedPluginNames(parsed, file);
}
/**
* Compose the configured entry list: parse the base config file with the
* include's entry-list dialect, apply every layer's patches as ONE flattened
* list through the include's own patch algorithm (`applyEntryPatches`) — the
* same call `boot()` makes, so patch-visibility cases (a later layer
* targeting a group child that a group config replacement introduced or
* removed) compose identically — then render the
* result as YAML in the same dialect (`!!js` expressions print verbatim,
* unevaluated). Row admission is a later stage: a plugin row the compatibility
* policy denies still appears here, while a denied bundle contributes no layer.
*
* Every run of rows from the same file and patch layers is preceded by a `# ==` comment
* naming the file that contributed the rows and any layers that patched them,
* so the output stays a loadable YAML document while showing which section
* comes from which file. The file and patch labels are derived from single-call prefix
* snapshots (base + layers 1..k), diffed positionally: the patch algorithm
* only rewrites rows in place or appends, so a top-level index identifies one
* row across snapshots, and a layer whose addition changes the row (config
* replacement, disable, group insert) is listed as having patched it.
*
* A patch that matches no row is reported through `warn` with its layer
* label, mirroring the Loader's boot-time warning. Earlier layers' patches
* see an identical preceding state in every snapshot that includes them, so
* each snapshot's warning list extends the previous one and the new tail
* belongs to the added layer.
* @param binName - the diagnostic prefix on read/parse errors.
* @param absoluteConfigPath - the base config file `boot()` would include.
* @param layers - overlay layers in application order (later wins).
* @param warn - sink for skipped-patch diagnostics; defaults to stderr.
* @returns the composed entry list rendered as a YAML document with
* source comment separators.
*/
function renderConfigDump(binName, absoluteConfigPath, layers, warn = (line) => void process.stderr.write(`${line}\n`)) {
	let content;
	try {
		content = readFileSync(absoluteConfigPath, "utf8");
	} catch (error) {
		throw new Error(`${binName}: failed to read config ${absoluteConfigPath}: ${String(error)}`);
	}
	let parsed;
	try {
		parsed = parseEntryYaml(content);
	} catch (error) {
		throw new Error(`${binName}: failed to parse config ${absoluteConfigPath}: ${String(error)}`);
	}
	if (!Array.isArray(parsed)) throw new Error(`${binName}: config ${absoluteConfigPath} must be a top-level YAML array of entries`);
	const baseLabel = basename(absoluteConfigPath);
	const base = parsed;
	const patches = structuredClone(layers.flatMap((layer) => layer.patches));
	applyPatches(base, patches.map((patch) => Array.isArray(patch.config) ? {
		...patch,
		config: patch.config.slice()
	} : patch));
	const ends = [];
	for (const layer of layers) ends.push((ends.at(-1) ?? 0) + layer.patches.length);
	const snapshot = (count, warnings) => {
		return applyPatches(base, structuredClone(patches.slice(0, ends[count - 1])), (message, ...args) => {
			let index = 0;
			warnings.push(message.replace(/%C/g, () => JSON.stringify(args[index++])));
		}).data;
	};
	let previous = base;
	let previousWarnings = [];
	const entryOrigins = base.map(() => ({
		origin: baseLabel,
		patchedBy: []
	}));
	let composed = base;
	for (let count = 1; count <= layers.length; count += 1) {
		const layer = layers[count - 1];
		/* v8 ignore next -- count iterates 1..length, so the slot exists */
		if (layer === void 0) continue;
		const warnings = [];
		composed = snapshot(count, warnings);
		for (const line of warnings.slice(previousWarnings.length)) warn(`${binName}: [${layer.label}] ${line}`);
		const before = previous.map((entry) => JSON.stringify(entry));
		for (let index = 0; index < composed.length; index += 1) if (index >= before.length) entryOrigins.push({
			origin: layer.label,
			patchedBy: []
		});
		else if (JSON.stringify(composed[index]) !== before[index]) entryOrigins[index]?.patchedBy.push(layer.label);
		previous = composed;
		previousWarnings = warnings;
	}
	return groupedDump(composed, entryOrigins);
}
/** Render the composed rows grouped under one source-and-patches comment per contiguous run. */
function groupedDump(composed, entryOrigins) {
	const lines = [];
	let currentLabel;
	let group = [];
	const flush = () => {
		if (currentLabel === void 0 || group.length === 0) return;
		lines.push(`# == ${currentLabel}`);
		lines.push(stringifyEntryYaml(group).trimEnd());
		group = [];
	};
	for (let index = 0; index < composed.length; index += 1) {
		const record = entryOrigins[index];
		/* v8 ignore next -- this array is index-aligned with composed by construction */
		if (record === void 0) continue;
		const label = record.patchedBy.length === 0 ? record.origin : `${record.origin}, patched by ${record.patchedBy.join(", ")}`;
		if (label !== currentLabel) {
			flush();
			currentLabel = label;
		}
		group.push(composed[index]);
	}
	flush();
	return lines.join("\n") + "\n";
}
/**
* Mount and remember the exact root Include entry used by app boot and user patch-layer HMR.
* @param ctx - context carrying an initialized Loader service.
* @param absoluteConfigPath - absolute YAML or JSON configuration path.
* @param patches - initial app and user patches, applied in order.
* @param bareModuleBaseUrl - optional installed-host base for bare package
* names; relative names continue to resolve beside the configuration file.
* @param binName - diagnostic prefix for a profile plugin denied by compatibility policy; defaults to `dsh`.
* @returns the created root Include entry, or `undefined` when a surface
* disposed the whole tree (taking the Loader service with it) while the
* entry creation was in flight.
*/
async function mountRootInclude(ctx, absoluteConfigPath, patches = [], bareModuleBaseUrl, binName = "dsh") {
	ctx.loader.builtins.include = bareModuleBaseUrl === void 0 ? Include : class HostResolvedRootInclude extends Include {
		import(name, getOuterStack) {
			const specifier = isAbsolute(name) ? pathToFileURL(name).href : name;
			if (name.startsWith(".") || name.startsWith("cordis:")) return super.import(specifier, getOuterStack);
			const internal = this.ctx.loader.internal;
			/* v8 ignore next -- Node supplies the internal loader; this preserves the
			original diagnostic for hypothetical embedders without it. */
			if (internal === void 0) return super.import(specifier, getOuterStack);
			return internal.import(specifier, bareModuleBaseUrl, {});
		}
	};
	ctx.loader.builtins.group = Group;
	const prepared = prepareProfilePatches(ctx, [...patches], pathToFileURL(dirname(absoluteConfigPath)).href + "/", binName);
	const rootInclude = {
		id: "include",
		name: "cordis:include",
		config: {
			path: pathToFileURL(absoluteConfigPath).href,
			...prepared.length > 0 ? { patches: prepared } : {}
		}
	};
	const includeId = await ctx.loader.create(rootInclude);
	const loader = ctx.get("loader");
	if (loader === void 0) return void 0;
	const entry = loader.resolve(includeId);
	bootstrapIncludes.set(ctx, entry);
	return entry;
}
const assembledActivationRejections = /* @__PURE__ */ new Map();
function retainAssembledRejection(reason) {
	assembledActivationRejections.set(reason, (assembledActivationRejections.get(reason) ?? 0) + 1);
}
function releaseAssembledRejection(reason) {
	const count = assembledActivationRejections.get(reason);
	if (count === void 0 || count === 1) assembledActivationRejections.delete(reason);
	else assembledActivationRejections.set(reason, count - 1);
}
async function observeLoaderRejectionCheckpoint(reasons) {
	for (const reason of reasons) retainAssembledRejection(reason);
	try {
		await new Promise((resolve) => setImmediate(resolve));
	} finally {
		for (const reason of reasons) releaseAssembledRejection(reason);
	}
}
/**
* How long {@link installFailLoud} waits for its `release` hook before exiting
* anyway. A wedged disposer must delay the fatal exit, never cancel it.
*/
const FAIL_LOUD_RELEASE_TIMEOUT_MS = 2e3;
/**
* Renders the stack of each failure reachable from a fatal reason: the reason
* itself, the items of a top-level array reason, each `cause`, and each
* `AggregateError.errors` item. A stack whose frames already appear verbatim in
* `summary` is skipped; a failure without stack frames, or whose properties
* throw when read, gets its own line. Output stops after 50 entries or 16 KiB
* of UTF-8 and then ends with a line saying further output was omitted.
* @param binName - the diagnostic prefix on each line.
* @param reason - the rejection reason or thrown value.
* @param summary - the `inspect` rendering of `reason` written with these lines.
* @returns newline-terminated lines, or `''` when nothing is missing from `summary`.
*/
function failureStacks(binName, reason, summary) {
	let output = "";
	let bytes = 0;
	let entries = 0;
	let truncated = false;
	const omitted = `${binName}: further failure output omitted\n`;
	const add = (line) => {
		if (entries === 50) {
			truncated = true;
			output += omitted;
			return;
		}
		entries += 1;
		const room = 16384 - bytes;
		const size = Buffer.byteLength(line);
		truncated = size > room;
		output += truncated ? `${Buffer.from(line).subarray(0, room).toString().replace(/\uFFFD$/, "")}\n${omitted}` : line;
		bytes += size;
	};
	const seen = /* @__PURE__ */ new Set();
	const visit = (read, path) => {
		if (truncated) return;
		const nested = [];
		try {
			const value = read();
			const isObject = typeof value === "object" && value !== null;
			if (isObject && seen.has(value)) return;
			if (isObject) seen.add(value);
			if (Array.isArray(value) && path === "reason") {
				const items = value;
				for (let index = 0; index < items.length; index += 1) nested.push([() => items[index], `reason[${index}]`]);
			} else {
				const stack = isObject ? Reflect.get(value, "stack") : void 0;
				const text = typeof stack === "string" ? stack : "";
				const firstFrame = text.search(/\n\s*at /);
				if (firstFrame === -1) add(`${binName}: ${path} has no stack frames: ${inspect(value, { depth: 0 })}\n`);
				else if (!summary.includes(text.slice(firstFrame))) add(`${binName}: stack of ${path}: ${text}\n`);
				if (value instanceof Error && "cause" in value) nested.push([() => value.cause, `${path}.cause`]);
				if (value instanceof AggregateError) {
					const errors = value.errors;
					for (let index = 0; index < errors.length; index += 1) nested.push([() => errors[index], `${path}.errors[${index}]`]);
				}
			}
		} catch (readFailed) {
			add(`${binName}: ${path} could not be read: ${inspect(readFailed, { depth: 0 })}\n`);
		}
		for (const [readItem, itemPath] of nested) visit(readItem, itemPath);
	};
	visit(() => reason, "reason");
	return output;
}
/**
* Install before boot to turn an unhandled rejection or an uncaught exception,
* at any point in the process lifetime, into one labelled stderr diagnostic and
* `exit(1)`. A rejection already included by {@link auditStartupEntries} is
* ignored during its process checkpoint; every other rejection and every
* uncaught exception remains fatal. Control never returns to the failed
* operation after either: only the throw site knows which state is intact, and
* a listener that threw mid-update (a stream `'data'` handler, a half-applied
* registry write) leaves silently wrong results behind if it were resumed. The
* event loop keeps running only until the release hook settles or times out.
* Stdout remains untouched for ACP; the returned function removes both handlers.
*
* The diagnostic is `util.inspect(err)`, not `err.stack`: a `node:fs` error's
* `code`, `syscall`, and `path` and any `cause` chain are enumerable properties
* that the stack line omits, and they are what a crash report needs. Because
* `inspect` indents, folds, or truncates the frames of nested failures, the
* diagnostic is preceded by each reachable stack it does not show verbatim and
* a line for each failure without frames; the summary stays last because
* Desktop and the Python SDK keep only the tail of stderr. Once a handler is
* installed Node prints nothing of its own, so these lines are the only record
* of the failure.
*
* The Loader mounts entries concurrently, so a surface that owns the terminal
* can already hold it when a sibling entry rejects. Exiting straight from the
* handler would strand raw mode, bracketed paste, and the keyboard protocol on
* the user's shell, and leave an in-flight terminal query's reply to land as
* literal text at the next prompt. `release` is the terminal owner's chance to
* hand it back; it is awaited under {@link FAIL_LOUD_RELEASE_TIMEOUT_MS}, whose
* timer stays referenced so a never-settling disposer cannot let Node reach an
* empty event loop and exit 0 instead of failing.
*
* The diagnostic is written before the release so a hanging or failing disposer
* cannot swallow the reason. The handler stays installed while the release runs
* — removing it would let a second concurrent rejection become uncaught and kill
* the process mid-teardown, stranding exactly the terminal state this restores —
* so a latch keeps the first rejection the reported one and lets later
* rejections (including the release's own) fall through to the pending exit.
* @param binName - the diagnostic prefix on the fatal-failure line.
* @param proc - the process slice to register on; tests inject a fake.
* @param release - optional teardown awaited before exit, used by a
*   terminal-owning surface to restore the terminal. Its own failure is
*   swallowed because the pending fatal exit already owns the outcome.
* @returns the uninstaller that removes both handlers.
*/
function installFailLoud(binName, proc = process, release) {
	let exiting = false;
	const report = (err, label) => {
		if (exiting) return;
		exiting = true;
		let diagnostic;
		try {
			const summary = inspect(err, {
				depth: 4,
				maxArrayLength: 50
			});
			diagnostic = `${failureStacks(binName, err, summary)}${binName}: ${label}: ${summary}\n`;
		} catch (_renderFailed) {
			diagnostic = `${binName}: ${label}: ${typeof err} reason could not be rendered\n`;
		}
		proc.stderr.write(diagnostic);
		if (release === void 0) {
			proc.exit(1);
			return;
		}
		(async () => {
			let timer;
			try {
				await Promise.race([(async () => release())(), new Promise((resolve) => {
					timer = setTimeout(resolve, FAIL_LOUD_RELEASE_TIMEOUT_MS);
				})]);
			} catch (_releaseFailed) {}
			clearTimeout(timer);
			proc.exit(1);
		})();
	};
	const onRejection = (err) => {
		if (assembledActivationRejections.has(err)) return;
		report(err, "fatal load failure");
	};
	const onException = (err) => {
		report(err, "fatal uncaught exception");
	};
	const uninstall = () => {
		proc.off("unhandledRejection", onRejection);
		proc.off("uncaughtException", onException);
	};
	proc.on("unhandledRejection", onRejection);
	proc.on("uncaughtException", onException);
	return uninstall;
}
/**
* Value mirrors used because Cordis's const enum has no runtime object to import.
* Keep aligned with `packages/client/web/src/loader-status.ts`.
*/
const FIBER_PENDING = 0;
const FIBER_ACTIVE = 2;
const FIBER_FAILED = 3;
const FIBER_DISPOSED = 4;
/**
* Entry ids whose presence defines a usable DSH application.
*
* The list is global rather than profile metadata. Missing or disabled ids do
* not affect startup; an enabled listed entry must activate. The list covers
* shared Agent execution, application endpoints, and Web bootstrap/transport.
*/
const requiredStartupEntryIds = new Set([
	"agent-loop",
	"tool-registry-native",
	"tool-registry-ptc",
	"webserver",
	"web-runtime",
	"modules",
	"connection",
	"headless-runner",
	"acp",
	"sdk-jsonrpc-server"
]);
/** Render plugin stacks, nested causes, and aggregate member failures once per error. */
function formatActivationError(error, stacks = true) {
	const details = [];
	const seen = /* @__PURE__ */ new Set();
	function visit(value) {
		if (!(value instanceof Error)) {
			details.push(String(value));
			return;
		}
		if (seen.has(value)) return;
		seen.add(value);
		details.push(stacks ? value.stack ?? value.message : String(value));
		if (value.cause !== void 0) visit(value.cause);
		if (value instanceof AggregateError) value.errors.forEach(visit);
	}
	visit(error);
	return details.join("\n");
}
/** Startup audit failure with non-enumerable metadata and original failures as its cause. */
var StartupError = class extends Error {
	entries;
	/** Plugin states captured before disposal, excluding configuration values. */
	composition;
	/** Root configuration and startup logs, attached by boot after disposal. */
	startup;
	/**
	* @param message - concise terminal diagnostic.
	* @param entries - inactive plugin metadata and original failure values.
	*/
	constructor(message, entries) {
		const failures = entries.flatMap(({ outcome }) => outcome.kind === "failed" ? [outcome.error] : []);
		super(message, failures.length > 0 ? { cause: new AggregateError(failures, "Plugin activation failures") } : void 0);
		this.entries = entries;
		Object.defineProperties(this, {
			entries: { enumerable: false },
			startup: { enumerable: false },
			composition: { enumerable: false }
		});
	}
};
/** The error importing an entry's module raises now, which Node returns from its cache for a module that failed before. */
async function importFailure(entry) {
	try {
		await entry.parent.tree.import(entry.options.name);
		return;
	} catch (error) {
		return error;
	}
}
/** Identity fields of an inactive Loader entry. */
function identify(entry) {
	return {
		entry,
		id: entry.options.id,
		name: entry.options.name,
		options: entry.options
	};
}
/** Groups whose option lists the Loader reconciled: the root group and those of active group and Include entries. */
function activeGroups(ctx) {
	const groups = [ctx.loader.root];
	for (const entry of ctx.loader.entries()) if (entry.subgroup !== void 0 && entry.fiber?.state === FIBER_ACTIVE) groups.push(entry.subgroup);
	return groups;
}
/**
* Options that a group lists but rejected before creating an entry, checked with the Loader's own rule.
* The group only logs such a rejection, so each one is reported here with its source position when its tree has one.
*/
function rejectedOptions(ctx) {
	return activeGroups(ctx).flatMap((group) => group.data.flatMap((options) => {
		const issues = validateOptions(options, EntryTree.sep);
		if (issues.length === 0) return [];
		const row = typeof options === "object" && options !== null ? options : {};
		const id = typeof row.id === "string" ? row.id : void 0;
		const error = new EntryValidationError(issues);
		if (id !== void 0) {
			const frames = group.getOuterStack(id);
			if (frames.length > 0) relocate(error, formatIssues("invalid entry options", issues, (path) => group.tree.getLocation(id, path)), frames);
		}
		return [{
			entry: void 0,
			id: id ?? "(no id)",
			name: typeof row.name === "string" ? row.name : row.name === void 0 ? "undefined" : JSON.stringify(row.name),
			options,
			outcome: {
				kind: "failed",
				error,
				phase: "invalid entry options"
			}
		}];
	}));
}
/**
* Collect Loader activation failures, disabled-expression errors and options their group rejected. Failed
* fibers are awaited to recover their recorded rejection reason and coalesce
* duplicate Loader notifications through the next process rejection checkpoint.
* An entry whose import failed reports the error importing it raises now; without
* `importNow` nothing is imported and the entry reports a failed import without the import error.
*/
async function inactiveEntries(ctx, importNow = true) {
	const failures = [];
	const rejectionReasons = [];
	for (const entry of ctx.loader.entries()) {
		try {
			if (entry.disabled) continue;
		} catch (error) {
			failures.push({
				...identify(entry),
				outcome: {
					kind: "failed",
					error,
					phase: "disabled expression failed"
				}
			});
			continue;
		}
		const fiber = entry.fiber;
		if (fiber === void 0 || fiber.state === FIBER_DISPOSED) {
			const error = importNow ? await importFailure(entry) : void 0;
			failures.push({
				...identify(entry),
				outcome: error === void 0 ? {
					kind: "failed",
					error: fiber === void 0 ? "failed to import" : `fiber state ${String(fiber.state)}`
				} : {
					kind: "failed",
					error,
					phase: "failed to import"
				}
			});
			continue;
		}
		const state = fiber.state;
		if (state === FIBER_ACTIVE) continue;
		if (state === FIBER_FAILED) {
			try {
				await fiber.await();
			} catch (error) {
				rejectionReasons.push(error);
				failures.push({
					...identify(entry),
					outcome: {
						kind: "failed",
						error
					}
				});
			}
			continue;
		}
		if (state === FIBER_PENDING) {
			const missing = Object.keys(fiber.inject).filter((service) => fiber.ctx.get(service) === void 0);
			failures.push({
				...identify(entry),
				outcome: {
					kind: "pending",
					missing
				}
			});
		} else failures.push({
			...identify(entry),
			outcome: {
				kind: "failed",
				error: `fiber state ${String(state)}`
			}
		});
	}
	failures.push(...rejectedOptions(ctx));
	if (rejectionReasons.length > 0) await observeLoaderRejectionCheckpoint(rejectionReasons);
	return failures;
}
/** Render one failed plugin's original error and activation phase. */
function failureDetail(outcome, stacks = true) {
	return `${outcome.phase === void 0 ? "" : `${outcome.phase}: `}${formatActivationError(outcome.error, stacks)}`;
}
/** Render optional-only warnings without changing startup policy. */
function activationDiagnostic(binName, failures, stacks = true) {
	const noun = failures.length === 1 ? "entry" : "entries";
	return `${binName}: warning: ${String(failures.length)} ${noun} did not activate\n${failures.map((failure) => inactiveDiagnostic(failure, stacks)).join("\n")}\n`;
}
/** Per-entry reload text, which people read through the Web UI and agents, so it carries error messages without stack frames. */
function reloadDiagnostic(failure) {
	return inactiveDiagnostic(failure, false);
}
/** Stable per-entry text for reload comparisons and optional warnings. */
function inactiveDiagnostic({ id, name, outcome }, stacks = true) {
	return `${id} (${name}): ${outcome.kind === "failed" ? failureDetail(outcome, stacks) : `pending (waiting for ${outcome.missing.length === 1 ? "service" : "services"}: ${outcome.missing.join(", ") || "unknown"})`}`;
}
/** Group startup failures and pending services, marking every required entry. */
function startupDiagnostic(binName, failures, required) {
	const lines = [`${binName}: startup failed: ${String(required.size)} required ${required.size === 1 ? "plugin" : "plugins"} did not activate`];
	const failed = failures.flatMap((failure) => failure.outcome.kind === "failed" ? [{
		failure,
		outcome: failure.outcome
	}] : []);
	const pending = failures.flatMap((failure) => failure.outcome.kind === "pending" ? [{
		failure,
		outcome: failure.outcome
	}] : []);
	pending.sort((left, right) => Number(required.has(right.failure)) - Number(required.has(left.failure)));
	const label = (failure) => `${failure.id}${required.has(failure) ? " (required)" : ""}`;
	if (failed.length > 0) {
		lines.push("", `Failed plugins (${String(failed.length)}):`);
		for (const { failure, outcome } of failed) {
			lines.push(`  ${label(failure)}`, `    Package: ${failure.name}`);
			lines.push(...failureDetail(outcome).split("\n").map((line) => `    ${line}`));
		}
	}
	if (pending.length > 0) {
		const width = Math.max(6, ...pending.map(({ failure }) => label(failure).length)) + 2;
		lines.push("", `Plugins waiting for services (${String(pending.length)}):`, `  ${"Plugin".padEnd(width)}Missing services`);
		for (const { failure, outcome } of pending) lines.push(`  ${label(failure).padEnd(width)}${outcome.missing.join(", ") || "unknown"}`);
	}
	return lines.join("\n");
}
/**
* Apply DSH startup policy to a settled Loader tree.
*
* Inactive entries from the global required list reject startup, including
* options that their group rejected before creating an entry. Other
* inactive entries join that failure diagnostic, or produce one warning when
* no required entry failed and leave successful siblings running.
* Required ids absent from the tree, and disabled required entries, are ignored.
* A throwing disabled expression is an entry failure, not a disabled entry.
* The bootstrap Include must activate so unreadable or invalid root config is fatal.
* @param ctx - the settled context whose Loader entries to audit.
* @param binName - the prefix on startup diagnostics.
* @param warn - sink for optional-entry warnings.
* @returns after optional warnings if required startup checks pass.
* @throws {@link StartupError} when the bootstrap Include or a required entry is inactive or its disabled expression throws;
* its message includes optional failures too.
*/
async function auditStartupEntries(ctx, binName, warn = (line) => void process.stderr.write(line)) {
	const failures = await inactiveEntries(ctx);
	const required = new Set(failures.filter((failure) => failure.entry !== void 0 && failure.entry === bootstrapIncludes.get(ctx) || requiredStartupEntryIds.has(failure.id)));
	if (required.size > 0) throw new StartupError(startupDiagnostic(binName, failures, required), failures.map((failure) => ({
		id: failure.id,
		module: failure.name,
		required: required.has(failure),
		fiberState: failure.entry?.fiber?.state,
		outcome: failure.outcome
	})));
	if (failures.length > 0) warn(activationDiagnostic(binName, failures));
}
/**
* Boot the Loader against `absoluteConfigPath` and return only after the whole
* tree settles. Relative entry names resolve against the config directory;
* bare package names resolve there by default or against an explicit
* `bareModuleBaseUrl` for closed packaged runtimes. The bootstrap include
* is statically imported and mounted as the `cordis:include` builtin, loading
* through the ambient module pipeline (vite/tsx/plain ESM). The package build
* embeds Include while leaving Loader external, so the built include tree and
* host share one Loader peer. Loader settlement drains entry work without
* rejecting the whole tree. The final {@link auditStartupEntries} call rejects
* failures in the global required list and warns about other failed, missing,
* and pending entries while successful siblings remain active. Later unhandled
* rejections remain covered by {@link installFailLoud}. Built bins need the Loader's native
* helper for bare plugin specifiers; relative specifiers do not.
* @param binName - the diagnostic prefix for load-failure errors.
* @param absoluteConfigPath - the config to include; must already be absolute
* (see {@link resolveConfigPath}).
* @param patches - optional overlay patches applied over the included tree
* (see {@link loadOptionalPatches}); an empty list mounts none.
* @param prepare - optional host setup run after Loader installation and before any config-tree entry mounts.
* @param bareModuleBaseUrl - optional installed-host base for bare package
* names; use it when the host, rather than the configuration project, owns the
* complete plugin set.
* @returns the root context after the initial startup audit, or as soon as a
* surface disposed the tree while startup was still in flight.
* @throws {@link StartupError} for an inactive required entry, including all inactive plugins in its message;
* otherwise a labelled error after disposing the partial context — `host
* preparation failed` when `prepare` threw before any config-tree entry
* mounted, `plugin tree failed to load` afterwards. Cyclic causes terminate
* diagnostic traversal without replacing the original cause.
*/
async function boot(binName, absoluteConfigPath, patches, prepare, bareModuleBaseUrl) {
	const ctx = new Context();
	const startupLogs = [];
	const diagnostics = new Context();
	diagnostics.logger = ctx.logger;
	diagnostics.logger.exporter({
		levels: { default: 2 },
		export: ({ ts, name, type, args }) => {
			if (type === "warn" || type === "error") startupLogs.push({
				ts,
				name,
				type,
				args
			});
		}
	});
	let stage = "host preparation failed";
	try {
		ctx.baseUrl = pathToFileURL(dirname(absoluteConfigPath)).href + "/";
		ctx.provide("dshHomePath", dshHomePath);
		ctx.provide("dshPath", dshPath);
		await ctx.plugin(Loader);
		await prepare?.(ctx);
		stage = "plugin tree failed to load";
		await mountRootInclude(ctx, absoluteConfigPath, patches, bareModuleBaseUrl, binName);
		await ctx.get("loader")?.await();
		if (ctx.get("loader") === void 0) return ctx;
		await auditStartupEntries(ctx, binName);
		return ctx;
	} catch (cause) {
		if (cause instanceof StartupError) try {
			cause.composition = captureStartupComposition(ctx);
		} catch (error) {
			ctx.logger.warn("Startup composition diagnostic unavailable", error);
		}
		await ctx.fiber.dispose();
		if (cause instanceof StartupError) {
			cause.startup = {
				configurationPath: absoluteConfigPath,
				messages: startupLogs
			};
			throw cause;
		}
		const detail = cause instanceof Error ? cause.message : String(cause);
		let deepest = cause;
		const seen = /* @__PURE__ */ new Set();
		while (deepest instanceof Error && !seen.has(deepest) && deepest.cause !== void 0) {
			seen.add(deepest);
			deepest = deepest.cause;
		}
		const stack = deepest instanceof AggregateError ? `\n${deepest.stack ?? deepest.message}\n${deepest.errors.map((error) => formatActivationError(error)).join("\n")}` : deepest instanceof Error && deepest !== cause ? `\n${deepest.stack ?? deepest.message}` : "";
		throw new Error(`${binName}: ${stage}: ${detail}${stack}`, { cause });
	} finally {
		await diagnostics.fiber.dispose();
	}
}
//#endregion
export { FAIL_LOUD_RELEASE_TIMEOUT_MS, LOADER_EXPRESSION_SCHEMA, PROFILES_DIR, PROFILE_COMPATIBILITY_FILENAME, PROFILE_PATCH_FILENAME, PluginPackages, ProfileRuntimeResolution, ResolutionRestartRequired, StartupError, UnsupportedBundlePlatformError, assertBundlePlatform, auditStartupEntries, boot, bundlePatchFiles, bundlePatchPaths, composeEntries, createConfigProjector, createRuntimeResolution, evaluatePluginCompatibility, generateConfigSchema, getDshRuntimeVersion, initProfile, installFailLoud, isNativeConfigSchema, loadEnv, loadLayeredEnv, loadOptionalPatches, loadOverlayPatches, loadProfile, loadProfileDirectory, mountRootInclude, pluginCompatibilityWarning, prepareProfileEntries, prepareProfilePatches, readBundlePatches, readPluginMeta, readProfileCompatibility, readProfileManifest, readProfilePatches, readProfilePlugins, readProfileVersionExemptions, recomposeProfile, reconcileProfilePatches, reconcileProfilePlugins, removeLinkProjections, renderConfigDump, reportBundlePluginWarnings, reportSkippedBundles, resolveBundleDir, resolveConfigPath, resolvePluginResource, resolveProfileDir, resolveTelemetryPatch, sanitizeProfile, setProfileVersionExemption, validatePluginVersionExemption, writeProfileBundles, writeProfileManifest };
