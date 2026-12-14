import z from "@deepseek-ai/schemastery";
import { WebError } from "@deepseek-ai/dsh-web";
import { deadline, timeoutOf } from "@deepseek-ai/dsh-timeout";
//#region lib/types/transport-failure.js
/**
* Classification of fetch transport failures: maps the system or undici error code found in a
* rejection's cause chain to a stable `WebError` code and a short model-visible summary, and keeps
* a bounded technical detail.
* @module @deepseek-ai/dsh-web-fetch-http/transport-failure
*/
/** The class a dual-stack connection attempt yields when its address family has no route. */
const UNREACHABLE = {
	code: "WEB_FETCH_NETWORK_UNREACHABLE",
	summary: "the network or host is unreachable",
	systemCodes: [
		"ENETUNREACH",
		"EHOSTUNREACH",
		"ENETDOWN",
		"EHOSTDOWN"
	]
};
const FAILURE_CLASSES = [
	{
		code: "WEB_FETCH_DNS_FAILED",
		summary: "could not resolve the host name",
		systemCodes: [
			"ENOTFOUND",
			"EAI_AGAIN",
			"EAI_FAIL",
			"EAI_NONAME",
			"EAI_NODATA"
		]
	},
	{
		code: "WEB_FETCH_CONNECTION_REFUSED",
		summary: "the server refused the connection",
		systemCodes: ["ECONNREFUSED"]
	},
	{
		code: "WEB_FETCH_CONNECTION_TIMEOUT",
		summary: "the connection timed out",
		systemCodes: ["ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT"]
	},
	{
		code: "WEB_FETCH_CERTIFICATE_INVALID",
		summary: "the server certificate could not be verified",
		systemCodes: [
			"CERT_HAS_EXPIRED",
			"CERT_NOT_YET_VALID",
			"CERT_REVOKED",
			"CERT_UNTRUSTED",
			"CERT_REJECTED",
			"CERT_SIGNATURE_FAILURE",
			"DEPTH_ZERO_SELF_SIGNED_CERT",
			"SELF_SIGNED_CERT_IN_CHAIN",
			"UNABLE_TO_GET_ISSUER_CERT",
			"UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
			"UNABLE_TO_VERIFY_LEAF_SIGNATURE",
			"UNABLE_TO_DECRYPT_CERT_SIGNATURE",
			"CERT_CHAIN_TOO_LONG",
			"INVALID_CA",
			"HOSTNAME_MISMATCH",
			"ERR_TLS_CERT_ALTNAME_INVALID"
		]
	},
	{
		code: "WEB_FETCH_CONNECTION_INTERRUPTED",
		summary: "the connection was interrupted",
		systemCodes: [
			"ECONNRESET",
			"ECONNABORTED",
			"EPIPE",
			"UND_ERR_SOCKET"
		]
	},
	UNREACHABLE
];
/** Code and summary of a failure whose system code is missing, mixed, or unrecognized. */
const UNCLASSIFIED = {
	code: "WEB_FETCH_NETWORK_ERROR",
	summary: "the network request failed"
};
/** Cause hops followed below a transport rejection; a deeper or cyclic chain is cut there. */
const MAX_CAUSE_HOPS = 4;
/** `AggregateError` members named in a transport failure; the rest are counted. */
const MAX_ATTEMPTS = 4;
/** Characters of the technical detail kept in the message; the summary is never cut. */
const MAX_DETAIL_CHARS = 500;
/**
* Classify a transport rejection. Undici rejects with a generic `TypeError: fetch failed` whose
* `cause` holds the system error, such as `getaddrinfo ENOTFOUND host`; a connection attempt across
* several resolved addresses nests those errors in an `AggregateError`. A failure is classified only
* when its code, or every attempt's code, belongs to one class; an unreachable attempt beside attempts
* of one other class, as an IPv6 attempt on an IPv4-only network, takes that other class.
* @param error - the rejection of the request or body read.
* @returns the failure's code and model-visible message.
*/
function classifyTransportFailure(error) {
	const innermost = innermostCause(error);
	const aggregate = innermost instanceof AggregateError && innermost.errors.length > 0;
	const attempts = aggregate ? innermost.errors.map(innermostCause) : [innermost];
	const systemCodes = attempts.map(systemCodeOf);
	const classes = new Set(systemCodes.map((code) => FAILURE_CLASSES.find((entry) => code !== void 0 && entry.systemCodes.includes(code))));
	if (classes.size === 2) classes.delete(UNREACHABLE);
	const [only] = classes;
	const failure = classes.size === 1 && only !== void 0 ? only : UNCLASSIFIED;
	const systemCode = new Set(systemCodes).size === 1 ? systemCodes[0] : void 0;
	const detail = bounded(aggregate ? attemptsDetail(attempts, error) : messageOf(innermost, error));
	return {
		code: failure.code,
		message: `${failure.summary}${systemCode === void 0 ? "" : ` (${systemCode})`}: ${detail}`
	};
}
/** Follow `cause` up to the hop cap. */
function innermostCause(error) {
	let current = error;
	for (let hop = 0; hop < MAX_CAUSE_HOPS && current instanceof Error && current.cause !== void 0; hop++) current = current.cause;
	return current;
}
/** The string `code` property Node and undici attach to system errors. */
function systemCodeOf(error) {
	if (!(error instanceof Error) || !("code" in error)) return void 0;
	return typeof error.code === "string" ? error.code : void 0;
}
/** Name at most `MAX_ATTEMPTS` attempts and count the rest. */
function attemptsDetail(attempts, fallback) {
	const named = attempts.slice(0, MAX_ATTEMPTS).map((attempt) => messageOf(attempt, fallback));
	const rest = attempts.length - named.length;
	return named.join("; ") + (rest > 0 ? `; ${rest} more` : "");
}
/** An error's message, or the rejection's text when the message is empty. */
function messageOf(error, fallback) {
	const message = error instanceof Error ? error.message : String(error);
	return message === "" ? String(fallback) : message;
}
/** Cut a detail to `MAX_DETAIL_CHARS`. */
function bounded(detail) {
	return detail.length > MAX_DETAIL_CHARS ? `${detail.slice(0, MAX_DETAIL_CHARS)}…` : detail;
}
//#endregion
//#region lib/types/policy.js
/**
* URL validation, content-type classification, and charset resolution for the
* local HTTP(S) fetch provider — the pure, network-free half. The provider's
* `fetch()` composes these with transport (redirect following, byte caps,
* decoding).
*
* @module @deepseek-ai/dsh-web-fetch-http/policy
*/
/** Maximum accepted request URL length enforced by the fetch provider. */
const WEB_FETCH_MAX_URL_LENGTH = 2048;
/**
* Parse a request URL and enforce network-independent transport restrictions:
* HTTP(S) only and no embedded credentials. The provider applies this before
* resolving a destination.
*
* @param input - the raw URL string from the fetch request.
* @returns the parsed `URL`.
*/
function parseFetchUrl(input) {
	let url;
	try {
		url = new URL(input);
	} catch (error) {
		throw new WebError(`invalid URL: ${input}`, "WEB_INVALID_URL", { cause: error });
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") throw new WebError(`unsupported URL scheme "${url.protocol}" (only http and https are allowed)`, "WEB_INVALID_URL");
	if (url.username.length > 0 || url.password.length > 0) throw new WebError("credentials in URLs are not allowed", "WEB_BLOCKED_URL");
	return url;
}
/**
* Validate a request URL against the provider's complete pre-network policy:
* bounded length plus the restrictions enforced by {@link parseFetchUrl}.
* Public-address resolution and connection pinning run after this check.
*
* @param input - the raw URL string from the fetch request.
* @returns the parsed `URL`.
*/
function validateFetchUrl(input) {
	if (input.length > 2048) throw new WebError(`URL exceeds the maximum length of ${WEB_FETCH_MAX_URL_LENGTH}`, "WEB_INVALID_URL");
	return parseFetchUrl(input);
}
/**
* Two URLs are same-origin when scheme, hostname, and port match. A redirect
* that crosses origins is refused so each new origin requires a fresh tool call.
*
* @param a - one of the two URLs to compare.
* @param b - the other URL to compare.
* @returns true when `a` and `b` share scheme, hostname, and port.
*/
function isSameOrigin(a, b) {
	return a.protocol === b.protocol && a.hostname === b.hostname && a.port === b.port;
}
/**
* Classify a response `Content-Type` into a decodable body kind, or `undefined`
* for an unsupported (e.g. binary) type. `text/html` and `application/xhtml+xml`
* are `html`; other `text/*` plus a few structured text types are `text`.
*
* @param contentType - the raw `Content-Type` header, or `null` when the
*   response carries none (unsupported).
* @returns the decodable kind, or `undefined` for an unsupported type.
*/
function classifyContentType(contentType) {
	const mime = (contentType ?? "").replace(/;.*$/s, "").trim().toLowerCase();
	if (mime === "text/html" || mime === "application/xhtml+xml") return "html";
	if (mime.startsWith("text/")) return "text";
	if (mime === "application/json" || mime === "application/xml" || mime.endsWith("+json") || mime.endsWith("+xml")) return "text";
}
/**
* Extract the lower-cased `charset` parameter from a response `Content-Type`.
*
* @param contentType - the raw header, or `null` when absent.
* @returns the charset parameter, or `undefined` when none is declared.
*/
function parseCharset(contentType) {
	return /;\s*charset\s*=\s*"?([^";]+)"?/i.exec(contentType ?? "")?.[1]?.trim().toLowerCase();
}
/**
* Resolve the declared charset, defaulting to UTF-8 when absent. A malformed
* comma- or whitespace-joined declaration containing a UTF-8 label uses a fatal
* UTF-8 decoder; other unsupported declarations throw `WEB_UNSUPPORTED_CONTENT_TYPE`.
* UTF-8 recovery is a preference, not proof of the original encoding.
*
* @param charset - the declared charset parameter, or `undefined` to default.
* @returns a decoder; callers must report fatal decoding failures and flush at
*   EOF unless they deliberately truncated the bytes.
*/
function decoderForCharset(charset) {
	const declared = charset ?? "utf-8";
	try {
		return new TextDecoder(declared);
	} catch (error) {
		if (declared.split(/[\s,]+/).some(isUtf8Label)) return new TextDecoder("utf-8", { fatal: true });
		throw new WebError(`unsupported charset "${declared}"`, "WEB_UNSUPPORTED_CONTENT_TYPE", { cause: error });
	}
}
/** Whether a label names UTF-8, including its standard aliases. */
function isUtf8Label(label) {
	try {
		return new TextDecoder(label).encoding === "utf-8";
	} catch (_error) {
		return false;
	}
}
//#endregion
//#region lib/types/provider.js
/**
* Bounded HTTP(S) retrieval for `ctx.web`: validates URLs, follows only same-origin redirects,
* enforces time and size limits, classifies and decodes text, and leaves presentation to
* `@deepseek-ai/dsh-tool-web`. Requests carry no browser cookies
* or ambient credentials.
* @module @deepseek-ai/dsh-web-fetch-http/provider
*/
var __addDisposableResource = function(env, value, async) {
	if (value !== null && value !== void 0) {
		if (typeof value !== "object" && typeof value !== "function") throw new TypeError("Object expected.");
		var dispose, inner;
		if (async) {
			if (!Symbol.asyncDispose) throw new TypeError("Symbol.asyncDispose is not defined.");
			dispose = value[Symbol.asyncDispose];
		}
		if (dispose === void 0) {
			if (!Symbol.dispose) throw new TypeError("Symbol.dispose is not defined.");
			dispose = value[Symbol.dispose];
			if (async) inner = dispose;
		}
		if (typeof dispose !== "function") throw new TypeError("Object not disposable.");
		if (inner) dispose = function() {
			try {
				inner.call(this);
			} catch (e) {
				return Promise.reject(e);
			}
		};
		env.stack.push({
			value,
			dispose,
			async
		});
	} else if (async) env.stack.push({ async: true });
	return value;
};
var __disposeResources = (function(SuppressedError) {
	return function(env) {
		function fail(e) {
			env.error = env.hasError ? new SuppressedError(e, env.error, "An error was suppressed during disposal.") : e;
			env.hasError = true;
		}
		var r, s = 0;
		function next() {
			while (r = env.stack.pop()) try {
				if (!r.async && s === 1) return s = 0, env.stack.push(r), Promise.resolve().then(next);
				if (r.dispose) {
					var result = r.dispose.call(r.value);
					if (r.async) return s |= 2, Promise.resolve(result).then(next, function(e) {
						fail(e);
						return next();
					});
				} else s |= 1;
			} catch (e) {
				fail(e);
			}
			if (s === 1) return env.hasError ? Promise.reject(env.error) : Promise.resolve();
			if (env.hasError) throw env.error;
		}
		return next();
	};
})(typeof SuppressedError === "function" ? SuppressedError : function(error, suppressed, message) {
	var e = new Error(message);
	return e.name = "SuppressedError", e.error = error, e.suppressed = suppressed, e;
});
/** Stable id this provider registers under. */
const LOCAL_FETCH_PROVIDER_ID = "http";
/** The anonymous HTTP(S) fetch provider. */
var HttpFetchProvider = class {
	limits;
	id = LOCAL_FETCH_PROVIDER_ID;
	/** Picker description: what this provider suits and what it costs or cannot do. */
	description = {
		en: "Free, and can reach intranet and local addresses. Does not support pages that need JavaScript or sign-in, or PDFs.",
		zh: "免费，可访问内网和本机。不支持需要 JavaScript 或登录的页面，也不支持 PDF。",
		ja: "無料で、イントラネットやローカルのアドレスにもアクセスできます。JavaScript やログインが必要なページ、PDF には対応しません。",
		es: "Gratis y puede acceder a direcciones de la intranet y locales. No admite páginas que requieran JavaScript o inicio de sesión, ni PDF.",
		fr: "Gratuit, et accède aux adresses intranet et locales. Ne prend pas en charge les pages nécessitant JavaScript ou une connexion, ni les PDF.",
		de: "Kostenlos und erreicht auch Intranet- und lokale Adressen. Keine Seiten, die JavaScript oder eine Anmeldung erfordern, und keine PDFs.",
		ru: "Бесплатно, доступны адреса интрасети и локальные адреса. Не поддерживает страницы, требующие JavaScript или входа, а также PDF.",
		pt: "Gratuito e acessa endereços da intranet e locais. Não oferece suporte a páginas que exigem JavaScript ou login, nem a PDFs."
	};
	/** @param limits - resolved transport and response limits. */
	constructor(limits) {
		this.limits = limits;
	}
	/** No credentials to check — an anonymous fetcher is always usable. */
	available() {
		return true;
	}
	async fetch(request, signal) {
		const env_1 = {
			stack: [],
			error: void 0,
			hasError: false
		};
		try {
			if (signal?.aborted) throw new WebError("web fetch aborted", "WEB_ABORTED");
			const d = __addDisposableResource(env_1, deadline(signal, this.limits.timeoutMs, "WEB_FETCH_TIMEOUT"), false);
			return await this.followAndRead(request.url, d.signal);
		} catch (e_1) {
			env_1.error = e_1;
			env_1.hasError = true;
		} finally {
			__disposeResources(env_1);
		}
	}
	/** Follow same-origin redirects up to the hop cap, then read the final response. */
	async followAndRead(initialUrl, signal) {
		let currentUrl = validateFetchUrl(initialUrl);
		let redirectsFollowed = 0;
		for (;;) {
			const response = await this.requestOnce(currentUrl, signal);
			if (isRedirectStatus(response.status)) {
				if (redirectsFollowed >= this.limits.maxRedirects) {
					await response.body?.cancel();
					throw new WebError(`exceeded the maximum of ${this.limits.maxRedirects} redirects`, "WEB_REDIRECT_BLOCKED");
				}
				const location = response.headers.get("location");
				if (location === null) {
					await response.body?.cancel();
					throw new WebError(`redirect response (HTTP ${response.status}) without a Location header`, "WEB_PROVIDER_ERROR");
				}
				const target = resolveRedirect(location, currentUrl);
				let validatedTarget;
				try {
					validatedTarget = validateFetchUrl(target.toString());
					if (!isSameOrigin(validatedTarget, currentUrl)) throw new WebError(`cross-origin redirect to ${validatedTarget.origin} is not followed automatically; retry against that URL directly`, "WEB_REDIRECT_BLOCKED");
				} catch (error) {
					await response.body?.cancel();
					throw error;
				}
				await response.body?.cancel();
				currentUrl = validatedTarget;
				redirectsFollowed++;
				continue;
			}
			return await this.readBody(response, currentUrl, signal);
		}
	}
	/** Send one GET through the process-wide dispatcher, which applies the installed proxy policy. */
	async requestOnce(url, signal) {
		const headers = {
			"user-agent": this.limits.userAgent,
			"accept": "text/html,application/xhtml+xml,text/*;q=0.9,application/json;q=0.8"
		};
		try {
			const { fetch } = await import("undici");
			return await fetch(url, {
				method: "GET",
				redirect: "manual",
				headers,
				signal
			});
		} catch (error) {
			throw translateAbortOrNetwork(error, signal);
		}
	}
	/** Read, byte-cap, classify, and decode the final response body. */
	async readBody(response, finalUrl, signal) {
		const contentType = response.headers.get("content-type");
		const kind = classifyContentType(contentType);
		if (kind === void 0) {
			await response.body?.cancel();
			throw new WebError(`unsupported content type "${contentType ?? "unknown"}"`, "WEB_UNSUPPORTED_CONTENT_TYPE");
		}
		let decoder;
		try {
			decoder = decoderForCharset(parseCharset(contentType));
		} catch (error) {
			await response.body?.cancel();
			throw error;
		}
		const { bytes, truncatedByBytes } = await this.readCapped(response, signal);
		let decoded;
		try {
			decoded = decoder.decode(bytes, { stream: decoder.fatal && truncatedByBytes });
		} catch (error) {
			throw new WebError("response body is not valid UTF-8 for the malformed charset declaration", "WEB_UNSUPPORTED_CONTENT_TYPE", { cause: error });
		}
		const truncatedByChars = decoded.length > this.limits.maxBodyChars;
		const content = truncatedByChars ? decoded.slice(0, this.limits.maxBodyChars) : decoded;
		const body = kind === "html" ? {
			kind: "html",
			content
		} : {
			kind: "text",
			content
		};
		return {
			url: finalUrl.toString(),
			statusCode: response.status,
			body,
			truncated: truncatedByBytes || truncatedByChars
		};
	}
	/**
	* Read the response stream up to `maxResponseBytes`. A `Content-Length` over
	* the cap rejects immediately with `WEB_FETCH_TOO_LARGE`; a stream that grows
	* past the cap is cut short (`truncatedByBytes`) rather than rejected, so a
	* server that under-reports still yields a bounded usable body.
	*/
	async readCapped(response, signal) {
		const declared = response.headers.get("content-length");
		if (declared !== null) {
			const length = Number(declared);
			if (Number.isFinite(length) && length > this.limits.maxResponseBytes) {
				await response.body?.cancel();
				throw new WebError(`response exceeds the maximum of ${this.limits.maxResponseBytes} bytes`, "WEB_FETCH_TOO_LARGE");
			}
		}
		/* v8 ignore next -- a 2xx Response from fetch always exposes a body stream; the null guard is defensive. */
		if (response.body === null) return {
			bytes: new Uint8Array(0),
			truncatedByBytes: false
		};
		const chunks = [];
		let total = 0;
		let truncatedByBytes = false;
		const reader = response.body.getReader();
		try {
			for (;;) {
				const { done, value } = await reader.read();
				if (done) break;
				const remaining = this.limits.maxResponseBytes - total;
				if (value.byteLength > remaining) {
					chunks.push(value.subarray(0, remaining));
					total += remaining;
					truncatedByBytes = true;
					break;
				}
				chunks.push(value);
				total += value.byteLength;
			}
		} catch (error) {
			/* v8 ignore next -- mid-stream read fault needs a network drop after headers; translate path covered by request-phase tests. */
			throw translateAbortOrNetwork(error, signal);
		} finally {
			/* v8 ignore next 4 -- cancel() after a completed/broken read settles without rejecting; unobserved best-effort cleanup. */
			await reader.cancel().catch(() => {});
		}
		const bytes = new Uint8Array(total);
		let offset = 0;
		for (const chunk of chunks) {
			bytes.set(chunk, offset);
			offset += chunk.byteLength;
		}
		return {
			bytes,
			truncatedByBytes
		};
	}
};
/** HTTP redirect status codes that carry a `Location`. */
function isRedirectStatus(status) {
	return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}
/** Resolve a (possibly relative) `Location` against the current URL. */
function resolveRedirect(location, base) {
	try {
		return new URL(location, base);
	} catch (error) {
		/* v8 ignore next 2 -- URL resolution against a valid absolute base effectively never throws; defensive guard. */
		throw new WebError(`invalid redirect Location "${location}"`, "WEB_PROVIDER_ERROR", { cause: error });
	}
}
/**
* Translate a thrown fetch/stream error into a `WebError`, classified by the
* deadline signal rather than the thrown value (which differs by phase: the
* request-phase `fetch` rejects with the abort reason, while the read-phase
* reader surfaces a bare `AbortError`). `timeoutOf(signal, 'WEB_FETCH_TIMEOUT')`
* recovering OUR reason means our timeout fired (`WEB_FETCH_TIMEOUT`); any other
* abort — an upstream cancel, or a foreign/outer deadline's timeout under
* nesting — is `WEB_ABORTED`; a throw with the signal NOT aborted is a
* transport failure, classified by {@link classifyTransportFailure}.
*/
function translateAbortOrNetwork(error, signal) {
	const timeout = timeoutOf(signal, "WEB_FETCH_TIMEOUT");
	if (timeout !== void 0) return new WebError("web fetch timed out", "WEB_FETCH_TIMEOUT", { cause: timeout });
	if (signal.aborted) return new WebError("web fetch aborted", "WEB_ABORTED", { cause: error });
	const failure = classifyTransportFailure(error);
	return new WebError(`web fetch failed: ${failure.message}`, failure.code, { cause: error });
}
//#endregion
//#region lib/types/index.js
/**
* Anonymous HTTP(S) `WebFetchProvider` plugin. It contributes to the
* `ctx.web` registry without owning the service.
*
* @module @deepseek-ai/dsh-web-fetch-http
*/
const MAX_NODE_TIMER_DELAY_MS = 2147483647;
/** Default `User-Agent`: an explicit product agent, never a browser disguise. */
const DEFAULT_USER_AGENT = "deepseek-harness/0.0.1 (+https://github.com/deepseek-ai)";
/** Cordis plugin name used by loader diagnostics. */
const name = "web-fetch-http";
/** The web seam this provider registers into. */
const inject = ["web"];
const Config = z.object({
	maxResponseBytes: z.number().default(5e6),
	maxBodyChars: z.number().default(1e5),
	timeoutMs: z.number().default(3e4),
	maxRedirects: z.number().default(5),
	userAgent: z.string().default(DEFAULT_USER_AGENT)
});
/** A resource limit (byte/char/length/timeout cap) must be a positive finite number. */
function assertPositiveFinite(name, value) {
	if (!Number.isFinite(value) || value <= 0) throw new Error(`web-fetch-http: ${name} must be a positive finite number`);
}
/** Node coerces larger timer delays to 1 ms, so reject them at configuration time. */
function assertTimeoutMs(value) {
	assertPositiveFinite("timeoutMs", value);
	if (value > MAX_NODE_TIMER_DELAY_MS) throw new Error(`web-fetch-http: timeoutMs must be no greater than ${MAX_NODE_TIMER_DELAY_MS}`);
}
/** The redirect hop cap must be a non-negative integer (0 follows no redirects). */
function assertNonNegativeInteger(name, value) {
	if (!Number.isInteger(value) || value < 0) throw new Error(`web-fetch-http: ${name} must be a non-negative integer`);
}
/** Register the local HTTP(S) fetch provider with `ctx.web`. */
function apply(ctx, config) {
	const resolved = config;
	assertPositiveFinite("maxResponseBytes", resolved.maxResponseBytes);
	assertPositiveFinite("maxBodyChars", resolved.maxBodyChars);
	assertTimeoutMs(resolved.timeoutMs);
	assertNonNegativeInteger("maxRedirects", resolved.maxRedirects);
	const limits = {
		maxResponseBytes: resolved.maxResponseBytes,
		maxBodyChars: resolved.maxBodyChars,
		timeoutMs: resolved.timeoutMs,
		maxRedirects: resolved.maxRedirects,
		userAgent: resolved.userAgent
	};
	ctx.web.registerFetchProvider(new HttpFetchProvider(limits));
}
//#endregion
export { Config, DEFAULT_USER_AGENT, HttpFetchProvider, LOCAL_FETCH_PROVIDER_ID, apply, inject, name };
