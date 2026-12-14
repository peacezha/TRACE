import { Context } from "@deepseek-ai/cordis";
import z from "@deepseek-ai/schemastery";
import { CONNECT_PATH } from "@deepseek-ai/dsh-client-connection";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { BROWSER_DEVICE_HINTS, readBrowserDeviceDetails } from "@deepseek-ai/dsh-device-hub/identity";
import { HarnessError } from "@deepseek-ai/dsh-error";
import { credentialKey } from "@deepseek-ai/dsh-credentials";
import { brandString } from "@deepseek-ai/dsh-brand";
import { Socket } from "node:net";
import { z as z$1 } from "zod";
//#region lib/types/browser-auth.js
/** Browser-session authentication for the Host Connection carrier. */
const AUTH_RECORD_KEY = credentialKey("client-connection", "browser-session");
const DAY_MILLISECONDS = 1440 * 60 * 1e3;
const SECRET_BYTES = 32;
const TOKEN_QUERY = "token";
const COOKIE_PREFIX = "dsh-auth-";
/** Exactly the names `cookieName` generates: the prefix and an unpadded base64url SHA-256 digest. */
const GENERATED_COOKIE_NAME = new RegExp(`^${COOKIE_PREFIX}[A-Za-z0-9_-]{43}$`, "u");
/**
* Other authorities' cookies a browser sign-in leaves in place. Browsers send one hostname's
* cookies to every port. Retaining at most sixteen other sign-ins leaves room for
* application cookies under Node's default 16KiB request-header limit.
*/
const RETAINED_OTHER_COOKIES = 16;
const COOKIE_PAYLOAD_VERSION = 1;
const BROWSER_NONCE_BYTES = 16;
const STORED_SECRET_VERSION = 1;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]*$/;
const PROCESS_LAUNCH_TOKENS = /* @__PURE__ */ new WeakMap();
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function encodeBase64Url(value) {
	return Buffer.from(value).toString("base64").replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}
function decodeBase64Url(value) {
	if (!BASE64URL_PATTERN.test(value) || value.length % 4 === 1) return void 0;
	const padding = "=".repeat((4 - value.length % 4) % 4);
	const decoded = Buffer.from(value.replaceAll("-", "+").replaceAll("_", "/") + padding, "base64");
	return encodeBase64Url(decoded) === value ? decoded : void 0;
}
function processLaunchToken(owner) {
	const existing = PROCESS_LAUNCH_TOKENS.get(owner);
	if (existing !== void 0) return existing;
	const created = encodeBase64Url(randomBytes(SECRET_BYTES));
	PROCESS_LAUNCH_TOKENS.set(owner, created);
	return created;
}
function header(headers, name) {
	if (headers instanceof Headers) return headers.get(name) ?? void 0;
	const value = headers[name];
	return typeof value === "string" ? value : void 0;
}
/**
* Build the directory entry when a verified browser login is admitted.
* @param browser - verified login credential and its provisional device ID.
* @param request - carrier supplying display hints for the current browser.
* @param secure - whether the receiving listener uses TLS.
* @returns the signed-in device with the display details advertised by this request.
*/
function browserDeviceIdentity(browser, request, secure) {
	const { model, ...details } = readBrowserDeviceDetails(request.headers);
	return {
		...details,
		id: browser.deviceId,
		kind: browser.deviceKind,
		secure,
		...browser.lastKnownDeviceId === void 0 ? {} : { lastKnownDeviceId: browser.lastKnownDeviceId },
		...details.platform === "android" && model !== void 0 ? { model } : {},
		...browser.loginAt === void 0 ? {} : { loginAt: browser.loginAt }
	};
}
/** Protocol-scoped cookie audience; HTTP retains its existing authority-only spelling. */
function requestAudience(headers, secure) {
	const host = header(headers, "host");
	if (!host || /[\s/\\?#@]/u.test(host)) return void 0;
	try {
		const url = new URL(`${secure ? "https:" : "http:"}//${host}`);
		return secure ? url.origin : url.host;
	} catch {
		return;
	}
}
function canonicalSecret(value) {
	if (typeof value !== "string") return void 0;
	const decoded = decodeBase64Url(value);
	if (decoded === void 0 || decoded.byteLength !== SECRET_BYTES) return void 0;
	return decoded;
}
function storedSecret(record) {
	if (record === void 0) return void 0;
	if (record.kind !== "grant" || !isRecord(record.payload) || record.payload.version !== STORED_SECRET_VERSION) throw new Error("host-authentication-token: browser-session credential record has an unsupported format");
	const secret = canonicalSecret(record.payload.secret);
	if (secret === void 0) throw new Error("host-authentication-token: browser-session credential record has an invalid secret");
	return secret;
}
function tokenMatches(actual, expected) {
	const actualBytes = Buffer.from(actual, "utf8");
	const expectedBytes = Buffer.from(expected, "utf8");
	return actualBytes.byteLength === expectedBytes.byteLength && timingSafeEqual(actualBytes, expectedBytes);
}
function cookieName(authority) {
	return COOKIE_PREFIX + encodeBase64Url(createHash("sha256").update(authority).digest());
}
/** Split a Cookie header into name and value pairs without implementing general Cookie decoding. */
function cookiePairs(headerValue) {
	const pairs = [];
	for (const segment of headerValue.split(";")) {
		const at = segment.indexOf("=");
		if (at !== -1) pairs.push([segment.slice(0, at).trim(), segment.slice(at + 1).trim()]);
	}
	return pairs;
}
/** Read the exact generated cookie; the first pair of that name wins. */
function cookieValue(headerValue, name) {
	return cookiePairs(headerValue).find(([candidate]) => candidate === name)?.[1];
}
/**
* Issue time a cookie value claims, read without checking its signature: another Harness home
* signs with a secret this process does not hold. The result only orders cookies for expiry and
* never authenticates. An unreadable value counts as issued at time zero.
*/
function claimedIssuedAt(value) {
	const body = decodeBase64Url(value.split(".")[1] ?? "");
	if (body === void 0) return 0;
	try {
		const decoded = JSON.parse(body.toString("utf8"));
		return isRecord(decoded) && typeof decoded.issuedAt === "number" && Number.isSafeInteger(decoded.issuedAt) ? decoded.issuedAt : 0;
	} catch {
		return 0;
	}
}
/**
* Select the other authorities' cookies a sign-in expires: every generated-name cookie in the
* request except `ownName` and the `RETAINED_OTHER_COOKIES` with the latest claimed issue time.
* Equal times keep request order.
*/
function supersededCookieNames(headerValue, ownName) {
	if (headerValue === void 0) return [];
	const issued = /* @__PURE__ */ new Map();
	for (const [name, value] of cookiePairs(headerValue)) if (name !== ownName && GENERATED_COOKIE_NAME.test(name)) issued.set(name, claimedIssuedAt(value));
	return [...issued].sort(([, left], [, right]) => right - left).slice(RETAINED_OTHER_COOKIES).map(([name]) => name);
}
/**
* Serialize the fixed browser-session attributes; generated names and values are cookie-safe
* base64url. An empty value with a zero lifetime makes the browser delete the cookie of that name.
*/
function sessionCookie(name, value, expiresAt, maxAgeSeconds, secure) {
	const attributes = `${name}=${value}; Max-Age=${String(maxAgeSeconds)}; Path=/; Expires=${new Date(expiresAt).toUTCString()}; HttpOnly; SameSite=Strict`;
	return secure ? `${attributes}; Secure` : attributes;
}
function signature(secret, body) {
	return createHmac("sha256", secret).update(body).digest();
}
function encodeCookie(payload, secret) {
	const body = encodeBase64Url(Buffer.from(JSON.stringify(payload), "utf8"));
	return `v${payload.version}.${body}.${encodeBase64Url(signature(secret, body))}`;
}
function decodeCookie(value, secret) {
	const parts = value.split(".");
	const [version, body, encodedSignature] = parts;
	if (parts.length !== 3 || version !== "v1" && version !== "v2" || body === void 0 || encodedSignature === void 0) return;
	const actualSignature = decodeBase64Url(encodedSignature);
	if (actualSignature === void 0) return void 0;
	const expectedSignature = signature(secret, body);
	if (actualSignature.byteLength !== expectedSignature.byteLength || !timingSafeEqual(actualSignature, expectedSignature)) return void 0;
	let decoded;
	try {
		const bodyBytes = decodeBase64Url(body);
		if (bodyBytes === void 0) return void 0;
		decoded = JSON.parse(bodyBytes.toString("utf8"));
	} catch {
		return;
	}
	if (!isRecord(decoded) || decoded.version !== COOKIE_PAYLOAD_VERSION && decoded.version !== 2 || version !== `v${decoded.version}` || typeof decoded.authority !== "string" || typeof decoded.issuedAt !== "number" || !Number.isSafeInteger(decoded.issuedAt) || typeof decoded.expiresAt !== "number" || !Number.isSafeInteger(decoded.expiresAt)) return void 0;
	const payload = {
		authority: decoded.authority,
		issuedAt: decoded.issuedAt,
		expiresAt: decoded.expiresAt
	};
	if (decoded.version === COOKIE_PAYLOAD_VERSION) {
		const deviceKind = decoded.deviceKind === void 0 ? "unknown" : decoded.deviceKind;
		if (deviceKind !== "browser" && deviceKind !== "phone" && deviceKind !== "desktop" && deviceKind !== "unknown") return void 0;
		if (decoded.nonce !== void 0 && (typeof decoded.nonce !== "string" || decodeBase64Url(decoded.nonce)?.byteLength !== BROWSER_NONCE_BYTES)) return void 0;
		const loginAt = decoded.loginAt;
		if (loginAt !== void 0 && (typeof loginAt !== "number" || !Number.isSafeInteger(loginAt) || loginAt < 0)) return void 0;
		const nonce = decoded.nonce ?? encodeBase64Url(createHash("sha256").update("dsh-host-authentication-token/legacy-nonce\0").update(actualSignature).digest().subarray(0, BROWSER_NONCE_BYTES));
		return {
			version: COOKIE_PAYLOAD_VERSION,
			...payload,
			deviceKind,
			nonce,
			...loginAt === void 0 ? {} : { loginAt }
		};
	}
	if (typeof decoded.id !== "string" || decoded.id.length === 0) return void 0;
	return {
		version: 2,
		...payload,
		id: decoded.id
	};
}
async function initializeSecret(credentials) {
	const generated = {
		version: STORED_SECRET_VERSION,
		secret: encodeBase64Url(randomBytes(SECRET_BYTES))
	};
	const secret = storedSecret(await credentials.modifyRecord(AUTH_RECORD_KEY, (current) => {
		if (current !== void 0) {
			storedSecret(current);
			return Promise.resolve(void 0);
		}
		return Promise.resolve({
			kind: "grant",
			payload: generated
		});
	}));
	if (secret === void 0) throw new Error("host-authentication-token: browser-session credential record was not created");
	return secret;
}
/**
* Process launch-token exchange and persistent signed-cookie verification.
* The Token plugin loads the credential provider's signing secret during activation
* and retains it for synchronous request authentication.
*/
var BrowserAuth = class BrowserAuth {
	secret;
	launchToken;
	maxAgeMilliseconds;
	ledger;
	constructor(processOwner, secret, maxAgeDays) {
		this.secret = secret;
		this.launchToken = processLaunchToken(processOwner);
		this.maxAgeMilliseconds = maxAgeDays * DAY_MILLISECONDS;
		if (!Number.isSafeInteger(this.maxAgeMilliseconds) || !Number.isSafeInteger(Date.now() + this.maxAgeMilliseconds)) throw new Error("host-authentication-token: cookieMaxAgeDays exceeds the safe timestamp range");
	}
	/**
	* Initialize browser authentication and create its durable signing secret
	* when this Harness home has none.
	* @param processOwner - root application context retaining one token across Token plugin reloads.
	* @param credentials - persistent credential provider for the Web profile.
	* @param maxAgeDays - positive absolute browser-cookie lifetime in days.
	* @returns initialized authentication owner with the process owner's launch token.
	*/
	static async create(processOwner, credentials, maxAgeDays) {
		return new BrowserAuth(processOwner, await initializeSecret(credentials), maxAgeDays);
	}
	/**
	* Load Token's logout decisions for this signing key before registering request handlers.
	* @param open - opens a ledger scoped to a non-secret fingerprint of this signing key.
	* @returns the active ledger for this Token instance.
	*/
	async manageLogins(open) {
		const ledger = await open(encodeBase64Url(signature(this.secret, "dsh-host-authentication-token/login-realm")));
		this.ledger = ledger;
		return ledger;
	}
	/**
	* Add this process's launch token to the caller's application URL.
	* @param baseUrl - clean browser URL whose authority and mount are preserved.
	* @returns the same URL carrying the process token as its sole authentication input.
	*/
	authenticatedUrl(baseUrl) {
		const url = new URL(baseUrl);
		url.searchParams.set(TOKEN_QUERY, this.launchToken);
		return url.href;
	}
	/**
	* Authenticate an index request. A valid root query token mints the cookie
	* and renews an existing browser login for this authority. It redirects to
	* the directory-relative clean `./`; a valid cookie lets
	* the caller serve the index. Pending verification returns 503 and invalid
	* credentials return 401. The minting response also expires the other authorities'
	* generated-name cookies its request carries, except the
	* `RETAINED_OTHER_COOKIES` with the latest claimed issue time, so one
	* browser's `Cookie` header stays bounded.
	* @param req - incoming root or configured-index request.
	* @param res - response owned when this method returns false.
	* @param secure - whether the listener receiving this request serves TLS; the
	* minted cookie carries `Secure` when it does. Only that listener's own
	* protocol decides, never a `publicUrl` announcement or a forwarded header:
	* those describe a hop this process does not terminate.
	* @returns true only when the caller may serve index.html. A token exchange completes after its logout check.
	*/
	authorizeIndex(req, res, secure = false) {
		/* v8 ignore next -- node:http always supplies url on server requests. */
		const url = new URL(req.url ?? "/", "http://dsh.invalid");
		const tokens = url.searchParams.getAll(TOKEN_QUERY);
		if (tokens.length && (req.method !== "GET" || url.pathname !== "/")) {
			this.writeUnauthorized(req, res);
			return false;
		}
		const browser = this.verifiedBrowser(req, secure);
		if (browser?.state === "unavailable") return this.writeUnavailable(req, res);
		const authority = requestAudience(req.headers, secure);
		if (authority !== void 0 && tokens.length === 1 && tokenMatches(tokens.join(""), this.launchToken)) {
			const renewal = browser?.state === "allowed" ? browser : void 0;
			return this.exchange(req, res, secure, authority, renewal);
		}
		if (browser?.state === "allowed") {
			if (!tokens.length) return true;
			res.writeHead(303, {
				"cache-control": "no-store",
				"location": "./",
				"referrer-policy": "no-referrer"
			});
			res.end();
			return false;
		}
		this.writeUnauthorized(req, res);
		return false;
	}
	exchange(req, res, secure, authority, renewal) {
		const issuedAt = Date.now();
		const loginAt = renewal === void 0 ? issuedAt : renewal.credential.loginAt;
		const payload = {
			version: COOKIE_PAYLOAD_VERSION,
			deviceKind: readBrowserDeviceDetails(req.headers).kind,
			nonce: renewal?.nonce ?? encodeBase64Url(randomBytes(BROWSER_NONCE_BYTES)),
			...loginAt === void 0 ? {} : { loginAt },
			authority,
			issuedAt,
			expiresAt: issuedAt + this.maxAgeMilliseconds
		};
		const send = () => {
			const value = encodeCookie(payload, this.secret);
			const name = cookieName(authority);
			const minted = sessionCookie(name, value, payload.expiresAt, Math.floor(this.maxAgeMilliseconds / 1e3), secure);
			const superseded = supersededCookieNames(header(req.headers, "cookie"), name).map((other) => sessionCookie(other, "", 0, 0, secure));
			res.writeHead(303, {
				"accept-ch": BROWSER_DEVICE_HINTS,
				"cache-control": "no-store",
				"location": "./",
				"referrer-policy": "no-referrer",
				"set-cookie": superseded.length === 0 ? minted : [minted, ...superseded]
			});
			res.end();
			return false;
		};
		const ledger = this.ledger;
		if (!ledger) return send();
		const credential = this.credential(payload);
		return ledger.issue(credential).then((issued) => {
			if (req.signal?.aborted || req.socket?.destroyed) return false;
			const admission = issued.state === "allowed" ? ledger.admit(credential) : issued;
			if (admission.state === "allowed") return send();
			if (admission.state === "unavailable") return this.writeUnavailable(req, res);
			if (renewal !== void 0) return this.exchange(req, res, secure, authority, void 0);
			this.writeUnauthorized(req, res);
			return false;
		});
	}
	/**
	* Exchange the launch token for an independent API operator; omitted interactions default to none.
	* @param req - trusted GET request on /connect with at most one interactions declaration.
	* @param res - response owned to completion, redirecting to the API mux on success.
	* @param secure - whether the receiving listener serves TLS.
	* @param publish - synchronously create the operator before exposing its signed credential.
	*/
	authorizeConnect(req, res, secure, publish) {
		const url = new URL(req.url ?? "/", "http://dsh.invalid");
		const declarations = url.searchParams.getAll("interactions");
		const interactions = declarations[0] ?? "none";
		if (declarations.length > 1 || interactions !== "answer" && interactions !== "none") {
			res.writeHead(400, {
				"cache-control": "no-store",
				"content-type": "text/plain; charset=utf-8"
			});
			res.end("interactions must be declared once as answer or none\n");
			return;
		}
		const tokens = url.searchParams.getAll(TOKEN_QUERY);
		const authority = requestAudience(req.headers, secure);
		if (req.method !== "GET" || url.pathname !== CONNECT_PATH || tokens.length !== 1 || authority === void 0 || !tokenMatches(tokens.join(""), this.launchToken)) {
			this.writeUnauthorized(req, res);
			return;
		}
		const issuedAt = Date.now();
		const expiresAt = issuedAt + this.maxAgeMilliseconds;
		const value = encodeCookie({
			version: 2,
			authority,
			id: publish(interactions),
			issuedAt,
			expiresAt
		}, this.secret);
		res.writeHead(302, {
			"cache-control": "no-store",
			"location": "./api/remote.mux",
			"referrer-policy": "no-referrer",
			"set-cookie": sessionCookie(cookieName(authority), value, expiresAt, Math.floor(this.maxAgeMilliseconds / 1e3), secure)
		});
		res.end();
	}
	/**
	* Identify a browser session from its signed credential, including earlier v1 logins.
	* @param request - incoming authority and Cookie headers.
	* @param secure - whether the receiving listener uses TLS.
	* @returns the admitted login or undefined for an invalid, revoked or API credential.
	* @throws HarnessError while this login's state cannot be confirmed.
	*/
	authenticateBrowser(request, secure) {
		const browser = this.verifiedBrowser(request, secure);
		if (browser?.state === "unavailable") throw new HarnessError("Browser login temporarily unavailable.", "TOKEN_LOGIN_UNAVAILABLE");
		return browser?.state === "allowed" ? browser.credential : void 0;
	}
	verifiedBrowser(request, secure) {
		const payload = this.authenticate(request, secure);
		if (payload?.version !== COOKIE_PAYLOAD_VERSION) return void 0;
		const credential = this.credential(payload);
		const admission = this.ledger?.admit(credential);
		if (admission && admission.state !== "allowed") return admission;
		const lastKnownDeviceId = admission?.lastKnownDeviceId;
		return {
			state: "allowed",
			nonce: payload.nonce,
			credential: lastKnownDeviceId === void 0 ? credential : {
				...credential,
				lastKnownDeviceId
			}
		};
	}
	credential(payload) {
		const { nonce, ...browser } = payload;
		const fingerprint = encodeBase64Url(signature(this.secret, `dsh-host-authentication-token/browser-login\0${browser.authority}\0${nonce}`));
		const digest = createHash("sha256").update("dsh-device-hub/legacy-device-id\0").update(fingerprint).digest();
		digest[6] = digest.readUInt8(6) & 15 | 128;
		digest[8] = digest.readUInt8(8) & 63 | 128;
		const hex = digest.toString("hex", 0, 16);
		const deviceId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
		return {
			...browser,
			deviceId,
			fingerprint
		};
	}
	/**
	* Verify an API credential without creating or reviving its operator.
	* @param request - request headers carrying Host and Cookie.
	* @param secure - whether the receiving listener uses TLS.
	* @returns the signed operator id, or undefined for invalid, expired, or browser cookies.
	*/
	authenticateApi(request, secure = false) {
		const payload = this.authenticate(request, secure);
		return payload?.version === 2 ? payload.id : void 0;
	}
	authenticate(request, secure) {
		const authority = requestAudience(request.headers, secure);
		const rawCookie = header(request.headers, "cookie");
		if (authority === void 0 || rawCookie === void 0) return void 0;
		const value = cookieValue(rawCookie, cookieName(authority));
		if (value === void 0) return void 0;
		const payload = decodeCookie(value, this.secret);
		if (payload === void 0 || payload.authority !== authority) return void 0;
		const now = Date.now();
		if (payload.issuedAt > now || payload.expiresAt <= now || payload.expiresAt <= payload.issuedAt || payload.expiresAt - payload.issuedAt > this.maxAgeMilliseconds) return void 0;
		return payload;
	}
	writeUnauthorized(req, res) {
		res.writeHead(401, {
			"cache-control": "no-store",
			"content-type": "text/plain; charset=utf-8"
		});
		res.end(req.method === "HEAD" ? void 0 : "dsh web authentication required; reopen the URL printed by dsh web.\n");
	}
	writeUnavailable(req, res) {
		res.writeHead(503, {
			"cache-control": "no-store",
			"content-type": "text/plain; charset=utf-8"
		});
		res.end(req.method === "HEAD" ? void 0 : "Browser login temporarily unavailable. Retry the request.\n");
		return false;
	}
};
//#endregion
//#region lib/types/login-management.js
/** Admission and device-wide revocation of Token's own signed browser credentials. */
/** Records the device recognized for a browser credential and enforces committed revocations. */
var TokenLogins = class {
	store;
	options;
	observed = /* @__PURE__ */ new Map();
	revoking = /* @__PURE__ */ new Map();
	saving = /* @__PURE__ */ new Map();
	writes = /* @__PURE__ */ new Set();
	nextExpiry = Infinity;
	closed = false;
	/** @param store - durable bindings and revoked credentials for this signer.
	* @param options - Token's transports, Hub notification and diagnostics.
	*/
	constructor(store, options) {
		this.store = store;
		this.options = options;
	}
	admit(credential) {
		if (this.closed || !this.store.available()) return { state: "unavailable" };
		this.pruneExpired(Date.now());
		const { fingerprint } = credential;
		const saved = this.store.get(fingerprint);
		if (saved?.revoked) return { state: "revoked" };
		const prior = this.observed.get(fingerprint);
		const deviceId = prior?.deviceId ?? (saved ? brandString(saved.deviceId) : credential.deviceId);
		if (this.revoking.has(deviceId)) return { state: "unavailable" };
		const expiresAt = Math.max(credential.expiresAt, prior?.expiresAt ?? 0, saved?.expiresAt ?? 0);
		if (!prior || prior.expiresAt !== expiresAt) {
			this.observed.set(fingerprint, {
				deviceId,
				expiresAt
			});
			this.nextExpiry = Math.min(this.nextExpiry, expiresAt);
		}
		this.save(fingerprint);
		return {
			state: "allowed",
			...deviceId === credential.deviceId ? {} : { lastKnownDeviceId: deviceId }
		};
	}
	pruneExpired(now) {
		if (now < this.nextExpiry) return;
		this.nextExpiry = Infinity;
		for (const [fingerprint, binding] of this.observed) if (binding.expiresAt > now) this.nextExpiry = Math.min(this.nextExpiry, binding.expiresAt);
		else if (!this.options.hasPeer(fingerprint)) this.observed.delete(fingerprint);
	}
	async issue(credential) {
		const current = this.admit(credential);
		if (current.state !== "allowed") return current;
		try {
			await this.store.ensureLifetime(credential.expiresAt - credential.issuedAt);
		} catch {
			this.options.onDiagnostic("TOKEN_LOGIN_LIFETIME_UNAVAILABLE");
			return { state: "unavailable" };
		}
		await Promise.all(this.writes);
		return this.admit(credential);
	}
	/** Associate a verified credential with the device recognized for its authenticated Peer.
	* @param fingerprint - fingerprint of the verified credential for the Peer.
	* @param deviceId - device identified by the directory.
	*/
	identifyDevice(fingerprint, deviceId) {
		const binding = this.observed.get(fingerprint);
		if (!binding) return;
		if (binding.deviceId !== deviceId) {
			this.observed.set(fingerprint, {
				...binding,
				deviceId
			});
			this.options.onBinding(deviceId);
		}
		this.save(fingerprint);
	}
	save(fingerprint) {
		if (!this.store.available()) return;
		const binding = this.observed.get(fingerprint);
		if (!binding || this.saving.get(fingerprint) === binding) return;
		const saved = this.store.get(fingerprint);
		if (saved && (saved.revoked || saved.deviceId === binding.deviceId && saved.expiresAt >= binding.expiresAt)) return;
		this.saving.set(fingerprint, binding);
		const write = this.store.bind(fingerprint, binding).catch(() => {
			this.options.onDiagnostic("TOKEN_LOGIN_WRITE_UNAVAILABLE");
		}).finally(() => {
			this.writes.delete(write);
			if (this.saving.get(fingerprint) === binding) this.saving.delete(fingerprint);
		});
		this.writes.add(write);
	}
	/**
	* Look up unexpired browser credentials and expired ones still carrying an authenticated connection.
	* @param deviceId - device selected from the directory.
	* @returns whether Token knows an effective credential for that device.
	*/
	ownsDevice(deviceId) {
		const now = Date.now();
		this.pruneExpired(now);
		for (const [fingerprint, binding] of this.observed) {
			if (binding.deviceId !== deviceId) continue;
			if (this.options.hasPeer(fingerprint) || binding.expiresAt > now && !this.store.get(fingerprint)?.revoked) return true;
		}
		for (const [fingerprint, binding] of this.store.entries()) {
			if (this.observed.has(fingerprint) || binding.deviceId !== deviceId) continue;
			if (this.options.hasPeer(fingerprint) || binding.expiresAt > now && !binding.revoked) return true;
		}
		return false;
	}
	/** Commit all matching credentials together, then close only their active transports.
	* @param deviceId - confirmed browser device.
	* @returns whether all affected Peers closed after credential revocation was confirmed.
	*/
	async revokeDevice(deviceId) {
		const active = this.revoking.get(deviceId) ?? { count: 0 };
		active.count++;
		this.revoking.set(deviceId, active);
		try {
			const fingerprints = await this.store.revokeDevice(deviceId, this.observed);
			const closed = await Promise.allSettled(fingerprints.map(async (fingerprint) => {
				await this.options.disconnect(fingerprint);
				this.observed.delete(fingerprint);
			}));
			for (const result of closed) if (result.status === "rejected") this.options.onCloseError(result.reason);
			return { state: closed.every((result) => result.status === "fulfilled") ? "revoked" : "partial" };
		} finally {
			if (--active.count === 0) this.revoking.delete(deviceId);
		}
	}
	/** Finish advisory publications before releasing the signer data. */
	async close() {
		this.closed = true;
		await Promise.all(this.writes);
		await this.store.close();
	}
};
//#endregion
//#region lib/types/login-peers.js
/** Token's live browser logins, their directory bindings and accepted connections. */
const MAX_TIMER_DELAY = 2147483647;
function mergeDisplay(current, reported) {
	const platform = reported.platform ?? current.platform;
	const platformVersion = reported.platformVersion ?? (platform === current.platform ? current.platformVersion : void 0);
	const model = reported.model ?? current.model;
	const name = reported.browser?.name ?? current.browser?.name;
	const knownVersion = name === current.browser?.name ? current.browser?.version : void 0;
	const reportedVersion = reported.browser?.version;
	const version = reportedVersion === void 0 || knownVersion?.startsWith(`${reportedVersion}.`) ? knownVersion : reportedVersion;
	if (platform === current.platform && platformVersion === current.platformVersion && model === current.model && name === current.browser?.name && version === current.browser?.version) return current;
	const { id, kind, secure, loginAt, lastKnownDeviceId } = current;
	let browser;
	if (name !== void 0) browser = {
		name,
		...version === void 0 ? {} : { version }
	};
	return {
		id,
		kind,
		secure,
		...loginAt === void 0 ? {} : { loginAt },
		...lastKnownDeviceId === void 0 ? {} : { lastKnownDeviceId },
		...platform === void 0 ? {} : { platform },
		...platformVersion === void 0 ? {} : { platformVersion },
		...model === void 0 ? {} : { model },
		...browser === void 0 ? {} : { browser }
	};
}
/** Owns one live Peer for each admitted Token browser login. */
var TokenLoginPeers = class {
	ctx;
	closeTimeoutMs;
	logins = /* @__PURE__ */ new Map();
	owned = /* @__PURE__ */ new WeakMap();
	/**
	* Join outstanding browser transport shutdown when Token unloads.
	* @param ctx - Token's activation, which owns its browser Peers.
	* @param closeTimeoutMs - time allowed for graceful and forced transport shutdown respectively.
	*/
	constructor(ctx, closeTimeoutMs) {
		this.ctx = ctx;
		this.closeTimeoutMs = closeTimeoutMs;
		ctx.effect(() => async () => {
			await Promise.all(Array.from(this.logins.keys(), (key) => this.disconnect(key)));
		}, "authentication-token: browser Peers");
	}
	/**
	* Register existing live Peers when the directory mounts and follow their identified devices.
	* @param scope - optional Hub activation receiving the current set of admitted logins.
	* @param identified - records the directory's identified device against its Token credential.
	*/
	attachHub(scope, identified) {
		const hub = this.ctx.reflect.trace(scope.deviceHub);
		for (const login of this.logins.values()) if (!login.peer.signal.aborted && !login.closing) hub.bindLogin(login.peer, login.device);
		const remember = (login, deviceId) => {
			login.device = {
				...login.device,
				lastKnownDeviceId: deviceId
			};
			identified(login.fingerprint, deviceId);
		};
		scope.deviceHub.observeLifecycle((event) => {
			if (event.type === "identified") {
				for (const login of this.logins.values()) if (login.peer.id === event.peerId) {
					remember(login, event.deviceId);
					break;
				}
			} else if (event.type === "snapshot") {
				const devices = new Map(event.bindings.map((binding) => [binding.peerId, binding.deviceId]));
				for (const login of this.logins.values()) {
					const id = devices.get(login.peer.id);
					if (id && id !== login.device.id) remember(login, id);
				}
			}
		});
	}
	/**
	* Select the verified login’s Peer and expose it to the directory before accepting its carrier.
	* @param request - request that supplied the verified Cookie.
	* @param credential - verified browser credential accepted by Token's logout ledger.
	* @param device - directory registration from the admitted credential and request headers.
	* @returns the Peer for this login, or undefined if the admission ended before registration.
	*/
	admit(request, credential, device) {
		const unavailable = () => request.signal?.aborted || request.socket?.destroyed || credential.expiresAt <= Date.now();
		if (unavailable() || this.ctx.fiber.uid === null || this.ctx.fiber.state === 5) return;
		const { fingerprint, expiresAt } = credential;
		const previous = this.logins.get(fingerprint);
		if (previous?.closing || previous?.peer.signal.aborted) return;
		const login = previous ?? this.create(fingerprint, device, expiresAt);
		const current = login.device;
		const enriched = previous ? mergeDisplay(current, device) : device;
		let accepted = false;
		try {
			if (!previous || enriched !== current) {
				this.ctx.get("deviceHub")?.bindLogin(login.peer, enriched);
				login.device = login.device === current ? enriched : mergeDisplay(login.device, enriched);
			}
			if (login.closing || login.peer.signal.aborted || unavailable()) return;
			login.expiresAt = Math.max(login.expiresAt, expiresAt);
			if (request.socket instanceof Socket) this.hold(login, request.socket);
			else if (request.signal) this.holdRequest(login, request.signal);
			else if (!login.expiry && !login.carriers.size) this.scheduleExpiry(login);
			accepted = true;
			return login.peer;
		} finally {
			if (!accepted && !previous) this.release(login);
		}
	}
	/**
	* Verify Token's browser upgrade and keep its socket revocable through dispatch and protocol use.
	* @param socket - transport passed to the WebServer upgrade listener.
	* @param peer - admitted Peer, when the route requires one.
	* @param verify - recheck the presented browser Cookie against Token’s logout ledger.
	* @param next - remaining upgrade listeners and protocol handler.
	*/
	async upgrade(socket, peer, verify, next) {
		const login = peer && this.owned.get(peer);
		if (!login) {
			await next();
			return;
		}
		if (login.peer.signal.aborted || login.closing || socket.destroyed || verify()?.fingerprint !== login.fingerprint) {
			socket.destroy();
			return;
		}
		const closed = Promise.withResolvers();
		const upgrade = {
			closed: closed.promise,
			dispatching: true
		};
		login.upgrades.set(socket, upgrade);
		socket.once("close", () => {
			login.upgrades.delete(socket);
			closed.resolve(void 0);
			this.release(login);
		});
		try {
			await next();
		} finally {
			upgrade.dispatching = false;
		}
	}
	/**
	* Keep an expired or revoked login manageable while its Peer still needs shutdown.
	* @param fingerprint - verified Token login key.
	* @returns whether this Token instance still owns the Peer.
	*/
	hasPeer(fingerprint) {
		return this.logins.has(fingerprint);
	}
	/**
	* Release a revoked login and confirm its accepted connections have closed.
	* @param fingerprint - login whose revoked Cookie is already ineligible for admission.
	* @returns after the Peer and each upgraded transport close. Failed shutdown can be retried.
	*/
	async disconnect(fingerprint) {
		const login = this.logins.get(fingerprint);
		if (!login) return;
		login.closing ??= Promise.resolve().then(() => this.close(login)).then(() => {
			this.logins.delete(fingerprint);
		}).finally(() => {
			delete login.closing;
		});
		for (const [socket, upgrade] of login.upgrades) if (upgrade.dispatching) socket.destroy();
		await login.closing;
	}
	create(fingerprint, device, expiresAt) {
		const peer = this.ctx.connection.createPeer({ principal: { kind: "owner" } });
		const login = {
			peer,
			fingerprint,
			device,
			expiresAt,
			carriers: /* @__PURE__ */ new Map(),
			requests: /* @__PURE__ */ new Set(),
			upgrades: /* @__PURE__ */ new Map()
		};
		this.logins.set(fingerprint, login);
		this.owned.set(peer, login);
		peer.signal.addEventListener("abort", () => {
			clearTimeout(login.expiry);
			for (const [socket, close] of login.carriers) socket.off("close", close);
			login.carriers.clear();
			login.requests.clear();
			if (login.closing || this.logins.get(fingerprint) !== login) return;
			if (login.upgrades.size) this.disconnect(fingerprint).catch((error) => {
				this.ctx.logger.warn("Token browser transport shutdown failed", error);
			});
			else this.logins.delete(fingerprint);
		}, { once: true });
		return login;
	}
	hold(login, socket) {
		if (login.carriers.has(socket)) return;
		clearTimeout(login.expiry);
		delete login.expiry;
		const close = () => {
			login.carriers.delete(socket);
			this.release(login);
		};
		login.carriers.set(socket, close);
		socket.once("close", close);
	}
	holdRequest(login, signal) {
		if (login.requests.has(signal)) return;
		login.requests.add(signal);
		signal.addEventListener("abort", () => {
			login.requests.delete(signal);
			this.release(login);
		}, {
			once: true,
			signal: login.peer.signal
		});
	}
	scheduleExpiry(login) {
		const remaining = login.expiresAt - Date.now();
		if (remaining <= 0) {
			delete login.expiry;
			this.release(login);
		} else login.expiry = setTimeout(() => {
			this.scheduleExpiry(login);
		}, Math.min(remaining, MAX_TIMER_DELAY)).unref();
	}
	release(login) {
		if (login.carriers.size || login.requests.size || login.upgrades.size || login.expiry) return;
		if (login.closing || this.logins.get(login.fingerprint) !== login) return;
		this.logins.delete(login.fingerprint);
		login.peer.dispose().catch((error) => {
			this.ctx.logger.warn("Token browser Peer disposal failed", error);
		});
	}
	async close(login) {
		let force;
		let deadline;
		const timeout = new Promise((_, reject) => {
			force = setTimeout(() => {
				for (const socket of login.upgrades.keys()) socket.destroy();
				deadline = setTimeout(() => {
					reject(new HarnessError("Token could not confirm browser transport shutdown.", "TOKEN_LOGIN_CLOSE_FAILED"));
				}, this.closeTimeoutMs);
			}, this.closeTimeoutMs);
		});
		try {
			const [disposed] = await Promise.race([Promise.allSettled([login.peer.dispose(), ...Array.from(login.upgrades.values(), (upgrade) => upgrade.closed)]), timeout]);
			if (disposed.status === "rejected") throw disposed.reason;
		} finally {
			clearTimeout(force);
			clearTimeout(deadline);
		}
	}
};
//#endregion
//#region lib/types/login-store.js
/** Token's durable browser credential bindings and committed revocations. */
const fingerprintSchema = z$1.hash("sha256", { enc: "base64url" });
const binding = z$1.object({
	deviceId: z$1.uuid(),
	expiresAt: z$1.int().positive()
});
const journal = z$1.object({
	version: z$1.literal(1),
	maxLifetimeMs: z$1.int().nonnegative(),
	credentials: z$1.record(fingerprintSchema, binding.extend({
		directory: z$1.string(),
		revoked: z$1.boolean()
	}))
});
/**
* Open the browser signer's credential decisions and synchronize revocations with other Token instances.
* @param ctx - owner of the signing credential store.
* @param realm - non-secret digest identifying the signing key.
* @param directory - local listener's management scope.
* @param onRestricted - close transports restricted by another writer.
* @returns synchronous admission data and serialized durable writes.
* @throws HarnessError when the persisted journal is malformed or its version is unsupported.
*/
async function openLoginStore(ctx, realm, directory, onRestricted) {
	const key = credentialKey("host-authentication-token", "device-credentials-" + createHash("sha256").update(realm).digest("hex"));
	let rows = decode(void 0);
	let trusted = true;
	let closed = false;
	let recovery;
	let tail = Promise.resolve();
	function decode(record) {
		if (!record) return {
			version: 1,
			maxLifetimeMs: 0,
			credentials: {}
		};
		const parsed = record.kind === "grant" && journal.safeParse(record.payload);
		if (!parsed || !parsed.success) throw new HarnessError(`Token device credential record ${key} has an unsupported format. Restore a compatible record before reloading Token.`, "TOKEN_LOGIN_INVALID_RECORD");
		return parsed.data;
	}
	function run(action) {
		const result = tail.then(action);
		tail = result.then(() => {}, () => {});
		return result;
	}
	function available() {
		if (closed) return false;
		if (!trusted) reopen().catch(() => {});
		return trusted;
	}
	function confirmed() {
		if (!available()) throw new HarnessError("Browser logout decisions are unavailable.", "TOKEN_LOGIN_UNAVAILABLE");
		return rows;
	}
	function invalidate(error) {
		if (trusted) ctx.logger.warn("Token could not refresh browser logout decisions", error);
		trusted = false;
	}
	function accept(latest, local = []) {
		if (closed) return;
		const before = rows;
		rows = latest;
		trusted = true;
		for (const [fingerprint, row] of Object.entries(latest.credentials)) if (row.revoked && !before.credentials[fingerprint]?.revoked && !local.includes(fingerprint)) onRestricted(fingerprint).catch((error) => {
			ctx.logger.warn("Token could not close a revoked browser transport", error);
		});
	}
	async function refresh() {
		try {
			accept(decode(await ctx.credentials.modifyRecord(key, () => Promise.resolve(void 0))));
		} catch (error) {
			invalidate(error);
			throw error;
		}
	}
	function reopen() {
		if (closed) return Promise.reject(new HarnessError("Browser logout store is closed.", "TOKEN_LOGIN_UNAVAILABLE"));
		return recovery ??= run(refresh).finally(() => {
			recovery = void 0;
		});
	}
	const release = ctx.on("credentials/record-updated", (changed) => {
		if (changed !== key) return;
		run(async () => {
			try {
				accept(decode(await ctx.credentials.readRecord(key)));
			} catch (error) {
				invalidate(error);
			}
		});
	});
	async function close() {
		closed = true;
		release();
		await tail;
	}
	try {
		await reopen();
	} catch (cause) {
		if (cause instanceof HarnessError && cause.code === "TOKEN_LOGIN_INVALID_RECORD") {
			await close();
			throw cause;
		}
	}
	function write(mutate, verify) {
		return run(async () => {
			confirmed();
			let restricted;
			try {
				const saved = await ctx.credentials.modifyRecord(key, (current) => {
					const latest = decode(current);
					const now = Date.now();
					for (const [fingerprint, row] of Object.entries(latest.credentials)) if (row.expiresAt <= now) Reflect.deleteProperty(latest.credentials, fingerprint);
					restricted = mutate(latest);
					return Promise.resolve({
						kind: "grant",
						payload: latest
					});
				});
				const latest = decode(saved);
				if (!saved || !restricted || !verify(latest, restricted)) throw new HarnessError("Token credential write was not confirmed.", "TOKEN_LOGIN_WRITE_FAILED");
				accept(latest, restricted);
				return restricted;
			} catch (error) {
				await refresh().catch(() => {});
				throw error;
			}
		});
	}
	return {
		available,
		get: (fingerprint) => confirmed().credentials[fingerprint],
		*entries() {
			for (const [fingerprint, row] of Object.entries(confirmed().credentials)) if (row.directory === directory()) yield [fingerprint, row];
		},
		async ensureLifetime(milliseconds) {
			if (confirmed().maxLifetimeMs >= milliseconds) return;
			await write((latest) => {
				latest.maxLifetimeMs = Math.max(latest.maxLifetimeMs, milliseconds);
				return [];
			}, (latest) => latest.maxLifetimeMs >= milliseconds);
		},
		async bind(fingerprint, binding) {
			const scope = directory();
			await write((latest) => {
				const prior = latest.credentials[fingerprint];
				if (!prior?.revoked) {
					const expiresAt = Math.max(binding.expiresAt, prior?.expiresAt ?? 0);
					latest.credentials[fingerprint] = {
						...binding,
						expiresAt,
						directory: scope,
						revoked: false
					};
				}
				return [];
			}, (latest) => {
				const row = latest.credentials[fingerprint];
				return !!row && (row.revoked || row.deviceId === binding.deviceId && row.expiresAt >= binding.expiresAt);
			});
		},
		revokeDevice(deviceId, observed) {
			const scope = directory();
			return write((latest) => {
				for (const [fingerprint, binding] of observed) {
					if (binding.deviceId !== deviceId || latest.credentials[fingerprint]?.revoked) continue;
					latest.credentials[fingerprint] = {
						...binding,
						directory: scope,
						revoked: false
					};
				}
				const restricted = [];
				for (const [fingerprint, row] of Object.entries(latest.credentials)) {
					if (row.directory !== scope || row.deviceId !== deviceId) continue;
					if (!row.revoked) {
						row.revoked = true;
						row.expiresAt = Math.max(row.expiresAt, Date.now() + latest.maxLifetimeMs);
					}
					restricted.push(fingerprint);
				}
				return restricted;
			}, (latest, restricted) => restricted.every((fingerprint) => latest.credentials[fingerprint]?.revoked));
		},
		reopen,
		close
	};
}
//#endregion
//#region lib/types/index.js
/** Default token authentication, HTTP exchanges, and entry URL contribution. */
/** Stable plugin name. */
const name = "host-authentication-token";
/** Services owning request admission and the persistent signing key. */
const inject = [
	"connection",
	"connection.authentication",
	"credentials"
];
/** Validate Cookie lifetime, logout policy and transport deadlines. */
const Config = z.object({
	cookieMaxAgeDays: z.natural().min(1).default(30),
	browserLogout: z.union(["none", "revoke"]).default("revoke"),
	logoutRealm: z.string().min(1),
	logoutCloseTimeoutMs: z.natural().min(1).max(2147483647).default(3e3)
});
/**
* Register the token provider and its optional Web transport integration.
* @param ctx - plugin scope owning browser and API Peers and registrations.
* @param config - validated browser and API cookie lifetime.
*/
async function apply(ctx, config) {
	const resolved = Config(config);
	const auth = await BrowserAuth.create(ctx[Context.root], ctx.credentials, resolved.cookieMaxAgeDays);
	const apiPeers = /* @__PURE__ */ new Map();
	const peers = new TokenLoginPeers(ctx, resolved.logoutCloseTimeoutMs);
	const directory = () => {
		const web = ctx.get("webServer");
		return resolved.logoutRealm ?? (web?.port === void 0 ? "local" : web.protocol + String(web.port));
	};
	const onLogoutFailed = (failure) => {
		ctx.logger.warn("Browser logout failed", failure);
	};
	const ledger = await auth.manageLogins(async (realm) => {
		const disconnect = (fingerprint) => peers.disconnect(fingerprint);
		return new TokenLogins(await openLoginStore(ctx, realm, directory, disconnect), {
			hasPeer: (fingerprint) => peers.hasPeer(fingerprint),
			disconnect,
			onBinding: (deviceId) => ctx.get("deviceHub")?.notifyDeviceCredentialsChanged(name, deviceId),
			onDiagnostic: (code) => {
				ctx.logger.warn("Browser login storage unavailable", code);
			},
			onCloseError: (cause) => {
				ctx.logger.warn("Token could not close a revoked browser transport", cause);
			}
		});
	});
	ctx.effect(() => () => ledger.close(), "authentication-token: browser logins");
	ctx.inject(["deviceHub"], (scope) => {
		peers.attachHub(scope, (fingerprint, deviceId) => {
			ledger.identifyDevice(fingerprint, deviceId);
		});
		scope.deviceHub.registerLogoutProvider(name, {
			mode: resolved.browserLogout,
			ownsDevice: (deviceId) => ledger.ownsDevice(deviceId),
			revokeDevice: (deviceId) => ledger.revokeDevice(deviceId),
			onLogoutFailed
		});
	});
	ctx.connection.authentication.register({ authenticate(request) {
		const secure = ctx.get("webServer")?.protocol === "https:";
		const browser = auth.authenticateBrowser(request, secure);
		if (browser !== void 0) return peers.admit(request, browser, browserDeviceIdentity(browser, request, secure));
		const id = auth.authenticateApi(request, secure);
		return id === void 0 ? void 0 : apiPeers.get(id);
	} });
	ctx.inject(["webServer"], (webCtx) => {
		let active = true;
		const sockets = /* @__PURE__ */ new Map();
		webCtx.effect(() => async () => {
			active = false;
			apiPeers.clear();
			await Promise.all([...sockets.values()].map((release) => release()));
		}, "host-authentication-token: API sockets");
		webCtx.on("webserver/request", async (request, response, next) => {
			const facts = request;
			if (facts.socket?.destroyed || response.destroyed || facts.signal?.aborted) return;
			const url = new URL(request.url ?? "/", "http://dsh.invalid");
			if (url.pathname !== "/" || !url.searchParams.has("token")) {
				await next();
				return;
			}
			const secure = webCtx.webServer.protocol === "https:";
			await auth.authorizeIndex(request, response, secure);
		});
		webCtx.effect(() => webCtx.webServer.register({
			kind: "exact",
			path: CONNECT_PATH,
			auth: "anonymous",
			handler(request, response) {
				const facts = request;
				if (facts.socket?.destroyed || response.destroyed || facts.signal?.aborted) return;
				if (!active) {
					response.writeHead(401);
					response.end("unauthorized");
					return;
				}
				auth.authorizeConnect(request, response, webCtx.webServer.protocol === "https:", (interactions) => {
					const apiPeer = webCtx.connection.createPeer({
						principal: { kind: "owner" },
						interactions
					});
					apiPeers.set(apiPeer.id, apiPeer);
					apiPeer.ctx.effect(() => () => {
						apiPeers.delete(apiPeer.id);
					}, "authentication-token: API credential");
					return apiPeer.id;
				});
			}
		}), "host-authentication-token: API connect");
		webCtx.on("webserver/upgrade", (request, socket, _head, peer, next) => peers.upgrade(socket, peer, () => auth.authenticateBrowser(request, webCtx.webServer.protocol === "https:"), next));
		webCtx.on("webserver/upgrade", async (request, socket, _head, admittedPeer, next) => {
			if (admittedPeer === void 0) {
				await next();
				return;
			}
			if (new URL(request.url ?? "/", "http://dsh.invalid").pathname !== "/api/remote.mux") {
				await next();
				return;
			}
			if (apiPeers.get(admittedPeer.id) !== admittedPeer) {
				if (auth.authenticateApi(request, webCtx.webServer.protocol === "https:") === admittedPeer.id) {
					socket.destroy();
					return;
				}
				await next();
				return;
			}
			if (!active || admittedPeer.signal.aborted) {
				socket.destroy();
				return;
			}
			if (sockets.has(admittedPeer)) {
				socket.end([
					"HTTP/1.1 409 Conflict",
					"Connection: close",
					"Content-Type: text/plain; charset=utf-8",
					"Content-Length: 8",
					"",
					"conflict"
				].join("\r\n"));
				return;
			}
			const closed = Promise.withResolvers();
			let released;
			const release = () => {
				if (released !== void 0) return released;
				apiPeers.delete(admittedPeer.id);
				socket.destroy();
				released = Promise.all([closed.promise, admittedPeer.dispose().catch((error) => {
					console.error("[host-authentication-token] Peer release failed:", error);
				})]).then(() => {
					sockets.delete(admittedPeer);
					disposeSocket();
				});
				return released;
			};
			const failed = () => {
				release();
			};
			const finish = () => {
				socket.removeListener("error", failed);
				socket.removeListener("close", finish);
				closed.resolve(void 0);
				release();
			};
			sockets.set(admittedPeer, release);
			const disposeSocket = webCtx.effect(() => release, "host-authentication-token: owned API socket");
			admittedPeer.ctx.effect(() => {
				socket.on("error", failed);
				socket.once("close", finish);
				return async () => {
					apiPeers.delete(admittedPeer.id);
					socket.destroy();
					await closed.promise;
				};
			}, "host-authentication-token: API socket");
			if (socket.closed) finish();
			if (socket.destroyed) {
				await release();
				return;
			}
			try {
				await next();
			} catch (error) {
				await release();
				throw error;
			}
		});
	});
	ctx.on("webserver/entry-url", (baseUrl, entries) => {
		entries.push({
			label: "dsh web",
			url: auth.authenticatedUrl(baseUrl),
			open: true
		});
	});
}
//#endregion
export { Config, apply, inject, name };
