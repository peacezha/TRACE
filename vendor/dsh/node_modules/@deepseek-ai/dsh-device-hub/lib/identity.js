import { createHash, randomUUID } from "node:crypto";
import { readBrowserModel, readBrowserUserAgent } from "@deepseek-ai/dsh-util-values";
import { z } from "zod";
//#region lib/types/browser-details.js
const text = z.string().max(128).trim().regex(/^[^\p{Cc}\p{Cf}]+$/u);
const version = z.string().max(32).regex(/^\d+(?:\.\d+)*$/u);
z.strictObject({
	platform: z.string().max(128).regex(/^[^\p{Cc}\p{Cf}]+$/u).regex(/\S/u).optional(),
	platformVersion: version.optional(),
	model: text.optional(),
	browser: z.strictObject({
		name: text,
		version: version.optional()
	}).optional(),
	desktopModeIPad: z.literal(true).optional()
});
const browserNames = new Map([["Edge", "Microsoft Edge"], ["Samsung Internet", "Samsung Internet for Android"]]);
/**
* Normalize a browser name for display regardless of how it was collected.
* @param name - browser name returned by a User-Agent or Client Hints reader.
* @returns the device directory's name for the browser.
*/
function directoryBrowserName(name) {
	return browserNames.get(name) ?? name;
}
//#endregion
//#region lib/types/browser-request.js
/** Device descriptions derived from User-Agent and Client Hint request headers. */
const requestFields = [
	"platform",
	"browserName",
	"browserVersion",
	"osVersion",
	"formFactor",
	"model",
	"mobile",
	"brands",
	"platformVersion",
	"fullVersionList"
];
const brandNames = [
	["Microsoft Edge", "Edge"],
	["Opera", "Opera"],
	["Opera GX", "Opera GX"],
	["Samsung Internet", "Samsung Internet"],
	["DuckDuckGo", "DuckDuckGo"],
	["Brave", "Brave"],
	["Google Chrome", "Chrome"],
	["HeadlessChrome", "Chrome"],
	["Firefox", "Firefox"],
	["Safari", "Safari"],
	["Chromium", "Chromium"]
];
const platforms = new Set([
	"Windows",
	"iOS",
	"Android",
	"Chrome OS",
	"macOS",
	"Linux"
]);
const numericVersion = /^\d+(?:\.\d+)*$/u;
/** High-entropy Client Hints accepted by browser-request collection. */
const BROWSER_DEVICE_HINTS = "Sec-CH-UA-Model, Sec-CH-UA-Platform-Version, Sec-CH-UA-Full-Version-List";
function supply(result, name, value, evidence) {
	if (value === void 0) return;
	result[name] = value;
	result.evidence[name] = evidence;
	const { [name]: _resolved, ...missing } = result.missing;
	result.missing = missing;
}
function selectBrand(result, identifiedName) {
	for (const [brand, name] of brandNames) {
		if (identifiedName !== void 0 && name !== identifiedName) continue;
		const full = result.fullVersionList?.find((item) => item.brand === brand);
		const basic = result.brands?.find((item) => item.brand === brand);
		const item = full ?? basic;
		if (!item) continue;
		return {
			name,
			version: item.version,
			fullVersion: full?.version
		};
	}
}
function readPlatformVersion(platform, version) {
	if (!/^\d+(?:\.\d+){0,3}$/.test(version)) return void 0;
	const parts = version.split(".").map(Number);
	const major = Number(version.split(".")[0]);
	if (platform === "Windows") {
		if (major >= 13) return "11";
		if (major >= 1 && major <= 10) return "10";
		if (major !== 0) return void 0;
		return {
			1: "7",
			2: "8",
			3: "8.1"
		}[Number(version.split(".")[1])];
	}
	if (platform !== "Android" && platform !== "macOS" && platform !== "Chrome OS") return void 0;
	if (major === 0) return void 0;
	while (parts.length > 1 && parts.at(-1) === 0) parts.pop();
	return parts.join(".");
}
function completePlatformInfo(result, ua) {
	if (result.platform === void 0) supply(result, "platform", ua.platform, "user-agent");
	const matchingPlatform = result.platform === ua.platform;
	if (result.model === void 0 && matchingPlatform) supply(result, "model", ua.model, "user-agent");
	if (result.mobile === true) supply(result, "formFactor", "mobile", "client-hints");
	else if (matchingPlatform || ua.platform === void 0) supply(result, "formFactor", ua.formFactor, "user-agent");
	if (result.platformVersion && result.evidence.platform === "client-hints" && result.platform) supply(result, "osVersion", readPlatformVersion(result.platform, result.platformVersion), "client-hints");
	if (result.osVersion === void 0 && matchingPlatform) supply(result, "osVersion", ua.osVersion, "user-agent");
}
function completeBrowserProduct(result, ua, brand) {
	if (brand && (brand.name !== "Chromium" || ua.browserName === void 0 || ua.browserName === "Chromium")) {
		supply(result, "browserName", brand.name, "client-hints");
		supply(result, "browserVersion", brand.version, "client-hints");
		if (brand.name === ua.browserName && ua.browserVersion && brand.version === ua.browserVersion.split(".")[0] && ua.browserVersion.includes(".")) supply(result, "browserVersion", ua.browserVersion, "user-agent");
	} else {
		supply(result, "browserName", ua.browserName, "user-agent");
		supply(result, "browserVersion", ua.browserVersion, "user-agent");
	}
}
function requestHeader(headers, name) {
	if (headers instanceof Headers) return headers.get(name)?.trim();
	const value = headers[name];
	if (typeof value === "string") return value.trim();
}
function quotedHint(headers, name) {
	return (requestHeader(headers, name)?.match(/^"((?:[^"\\]|\\["\\])*)"$/u)?.[1])?.replace(/\\(["\\])/gu, "$1").trim() || void 0;
}
function requestBrands(headers, name) {
	const value = requestHeader(headers, name);
	if (value === void 0) return void 0;
	const brands = [];
	for (const [, brand, version] of value.matchAll(/(?:^|,)\s*"((?:[^"\\]|\\["\\])*)"\s*;\s*v="([^"\\]*)"(?=\s*(?:,|$))/gu)) {
		if (!brand || !version || !numericVersion.test(version)) continue;
		brands.push({
			brand: brand.replace(/\\(["\\])/gu, "$1"),
			version
		});
	}
	return brands;
}
/**
* Read a browser description from User-Agent and Client Hint request headers without querying the browser.
* @param headers - Fetch Headers or Node-style lowercase headers; repeated values in arrays are ignored.
* @returns available descriptions and their evidence; neither the raw User-Agent nor credentials are returned.
*/
function readBrowserRequestInfo(headers) {
	const result = {
		source: "browser",
		missing: {},
		evidence: {}
	};
	for (const field of requestFields) result.missing[field] = "unavailable";
	const userAgent = requestHeader(headers, "user-agent") ?? "";
	const ua = { ...readBrowserUserAgent(userAgent) };
	if (ua.platform === "iOS" && ua.browserName === void 0) delete ua.osVersion;
	const platform = quotedHint(headers, "sec-ch-ua-platform");
	if (platform && platforms.has(platform)) supply(result, "platform", platform, "client-hints");
	const mobile = requestHeader(headers, "sec-ch-ua-mobile");
	if (mobile === "?0" || mobile === "?1") supply(result, "mobile", mobile === "?1", "client-hints");
	supply(result, "model", readBrowserModel(quotedHint(headers, "sec-ch-ua-model")), "client-hints");
	const platformVersion = quotedHint(headers, "sec-ch-ua-platform-version");
	if (platformVersion && numericVersion.test(platformVersion) && !/^0(?:\.0)*$/u.test(platformVersion)) supply(result, "platformVersion", platformVersion, "client-hints");
	supply(result, "brands", requestBrands(headers, "sec-ch-ua"), "client-hints");
	supply(result, "fullVersionList", requestBrands(headers, "sec-ch-ua-full-version-list"), "client-hints");
	completePlatformInfo(result, ua);
	if (result.formFactor === void 0 && !result.platform && /\bMobile\b/iu.test(userAgent)) supply(result, "formFactor", "mobile", "user-agent");
	const brand = selectBrand(result, ua.browserName === "Chrome" || ua.browserName === "Chromium" ? void 0 : ua.browserName);
	completeBrowserProduct(result, ua, brand);
	const needsChromeVersion = brand?.name === "Chromium" || brand?.name === "Chrome" && brand.fullVersion === void 0;
	if (ua.browserName === "Chrome" && needsChromeVersion) {
		const fullVersion = result.fullVersionList?.find((item) => item.brand === "Chromium")?.version;
		supply(result, "browserVersion", fullVersion, "client-hints");
	}
	const requestInfo = {
		...result,
		hasBrowserUserAgent: ua.browserName !== void 0 || /\bMozilla\//iu.test(userAgent)
	};
	if (ua.osBuild !== void 0 && result.platform === ua.platform) return {
		...requestInfo,
		osBuild: ua.osBuild
	};
	return requestInfo;
}
//#endregion
//#region lib/types/recognition.js
/** Stable directory IDs for recognition sources and the built-in browser profile policy. */
/** Name advertised by the default browser recognition policy. */
const browserProfileSource = "browser-profile";
/**
* Check the format of a key read from the browser's origin-local profile store.
* @param evidence - value supplied by an authenticated browser.
* @returns whether it is an origin-local lowercase UUIDv4.
*/
function isBrowserProfileKey(evidence) {
	return typeof evidence === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(evidence);
}
/**
* Derive a stable directory UUID without exposing the key used to recognize the device.
* @param source - registered namespace of the recognizing plugin.
* @param key - private identifier verified within that namespace.
* @returns the public UUIDv8 for that source and key.
*/
function recognizedDeviceId(source, key) {
	const hash = createHash("sha256");
	if (source === "browser-profile") hash.update("dsh-device-hub/browser-profile\0").update(key);
	else hash.update("dsh-device-hub/recognition\0").update(JSON.stringify([source, key]));
	const digest = hash.digest();
	digest[6] = digest.readUInt8(6) & 15 | 128;
	digest[8] = digest.readUInt8(8) & 63 | 128;
	const hex = digest.subarray(0, 16).toString("hex");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
//#endregion
//#region lib/types/identity.js
/** Server-side device identifiers and display classification for authentication providers. */
/**
* Project the requesting browser's reported information into device directory fields.
* @param headers - Fetch Headers or Node-style lowercase request headers available before or after browser authentication.
* @param signedPlatform - platform preserved in a verified login or approved pairing. When absent, use the reported platform.
* @returns provisional device kind and available display fields, with version and model omitted if the reported platform conflicts.
*/
function readBrowserDeviceDetails(headers, signedPlatform) {
	const info = readBrowserRequestInfo(headers);
	const reportedPlatform = info.platform?.toLowerCase().replaceAll(" ", "");
	const platform = signedPlatform ?? reportedPlatform;
	const matchesPlatform = platform !== void 0 && reportedPlatform === platform;
	const model = matchesPlatform ? info.model : void 0;
	const platformVersion = matchesPlatform && platform !== "windows" ? info.platformVersion ?? info.osVersion ?? info.osBuild : void 0;
	let kind = "unknown";
	if (reportedPlatform === "android" || reportedPlatform === "ios" || info.formFactor === "mobile" || info.formFactor === "tablet") kind = "phone";
	else if (info.browserName === "Electron") kind = "desktop";
	else if (info.hasBrowserUserAgent || info.browserName !== void 0) kind = "browser";
	const name = info.browserName;
	const version = info.browserVersion;
	let browser;
	if (name !== void 0) browser = {
		name: directoryBrowserName(name),
		...version === void 0 ? {} : { version }
	};
	return {
		kind,
		...platform === void 0 ? {} : { platform },
		...platformVersion === void 0 ? {} : { platformVersion },
		...model === void 0 ? {} : { model },
		...browser === void 0 ? {} : { browser }
	};
}
/**
* Allocate a public identity for a new Host or device credential.
* @returns a random UUID.
*/
function newDeviceId() {
	return randomUUID();
}
/**
* Derive a public directory ID from the browser's private origin-local UUIDv4.
* @param key - profile key reported by an authenticated browser.
* @returns a UUIDv8, or undefined for an invalid key.
*/
function browserProfileId(key) {
	return isBrowserProfileKey(key) ? recognizedDeviceId(browserProfileSource, key) : void 0;
}
//#endregion
export { BROWSER_DEVICE_HINTS, browserProfileId, newDeviceId, readBrowserDeviceDetails };
