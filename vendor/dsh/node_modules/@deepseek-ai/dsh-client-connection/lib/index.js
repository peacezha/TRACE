import z from "@deepseek-ai/schemastery";
import { Readable } from "node:stream";
import { Service } from "@deepseek-ai/cordis";
import { brandString } from "@deepseek-ai/dsh-brand";
import { z as z$1 } from "zod";
import { randomUUID } from "node:crypto";
import { createScope } from "@deepseek-ai/dsh-scope";
//#region lib/types/api-path.js
/**
* The /api URL prefix — single source for both halves of the web transport.
* The node half registers this prefix on the web server.
*/
/** Route prefix owning every api request (`/api` and `/api/<anything>`). */
const API_PATH = "/api";
//#endregion
//#region lib/types/http-bridge.js
/**
* node:http ↔ WHATWG fetch bridge for the /api transport (host side of the
* web carrier; the fetch-shaped handler itself is transport-agnostic).
*/
/** Default carrier cap for all HTTP RPC bodies: sized for the default
* aggregate image limit (200 MiB) after base64 expansion plus envelope
* headroom (~267.7 MiB required), rounded up for slack. The bridge buffers
* each body in memory, so this cap is also the per-request resident bound. */
const DEFAULT_MAX_REQUEST_BODY_BYTES = 300 * 1024 * 1024;
/**
* Bridge one node:http request to the fetch-shaped handler (client close
* aborts; response writes respect backpressure and stop on disconnect).
* @param req - incoming node:http request.
* @param res - node:http response the bridge writes and owns to completion.
* @param apiHandler - fetch-shaped API carrier the request is dispatched to.
* @param peer - Peer the carrier admitted the request as.
* @param maxRequestBodyBytes - maximum bytes buffered for a buffered route.
*/
async function bridge(req, res, apiHandler, peer, maxRequestBodyBytes = DEFAULT_MAX_REQUEST_BODY_BYTES) {
	const abort = new AbortController();
	res.on("close", () => {
		if (!res.writableEnded) abort.abort();
	});
	/* v8 ignore next 2 -- node:http always sets url/method on server requests. */
	const url = new URL(req.url ?? "/", "http://dsh.internal");
	const method = req.method ?? "GET";
	const headers = Object.fromEntries(Object.entries(req.headers).filter(([, value]) => typeof value === "string"));
	const bodyMode = apiHandler.requestBodyMode({
		method,
		url
	});
	const upperMethod = method.toUpperCase();
	const streamingBody = bodyMode === "streaming" && upperMethod !== "GET" && upperMethod !== "HEAD";
	let request;
	if (bodyMode === "buffered") {
		const declaredLength = req.headers["content-length"];
		if (declaredLength !== void 0 && Number(declaredLength) > maxRequestBodyBytes) {
			res.writeHead(413, { connection: "close" });
			res.end();
			req.destroy();
			return;
		}
		const chunks = [];
		let received = 0;
		for await (const chunk of req) {
			const buffer = chunk;
			received += buffer.byteLength;
			if (received > maxRequestBodyBytes) {
				res.writeHead(413, { connection: "close" });
				res.end();
				req.destroy();
				return;
			}
			chunks.push(buffer);
		}
		request = new Request(url, {
			method,
			headers,
			...chunks.length > 0 ? { body: Buffer.concat(chunks) } : {},
			signal: abort.signal
		});
	} else if (streamingBody) request = new Request(url, {
		method,
		headers,
		body: Readable.toWeb(req),
		signal: abort.signal,
		duplex: "half"
	});
	else request = new Request(url, {
		method,
		headers,
		signal: abort.signal
	});
	const response = await apiHandler.fetch(request, peer);
	const requestUnread = streamingBody && !req.readableEnded;
	const responseHeaders = Object.fromEntries(response.headers.entries());
	res.writeHead(response.status, requestUnread ? {
		...responseHeaders,
		connection: "close"
	} : responseHeaders);
	if (response.body === null) {
		res.end();
		if (requestUnread) req.destroy();
		return;
	}
	for await (const chunk of response.body) {
		if (abort.signal.aborted) continue;
		if (!res.write(chunk) && !res.destroyed) await new Promise((resolve) => {
			const done = () => {
				res.off("drain", done);
				res.off("close", done);
				resolve();
			};
			res.once("drain", done);
			res.once("close", done);
		});
	}
	res.end();
	if (requestUnread) req.destroy();
}
//#endregion
//#region lib/types/loopback-hostname.js
/**
* Browser-safe, zero-dependency loopback classification shared by the `/api`
* Host fence and the package's `ctx.connection` state. The predicate stays
* package-internal; client plugins consume the derived state through Cordis.
*/
/**
* Whether a normalized URL hostname names the local loopback authority.
* @param hostname - WHATWG URL hostname (IPv6 literals retain brackets).
* @returns true for localhost, IPv6 loopback, or any IPv4 address in 127/8.
*/
function isLoopbackHostname(hostname) {
	if (hostname === "localhost" || hostname === "[::1]") return true;
	const parts = hostname.split(".");
	return parts.length === 4 && parts[0] === "127" && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}
//#endregion
//#region lib/types/api-request-trust.js
/**
* Browser-trust fence for WebServer routes and direct Connection admission. Defends the two confused-deputy
* paths a browser opens against a local HTTP API — DNS rebinding (Host names
* the attacker's domain while the socket reaches this server) and cross-site
* requests fired from a malicious page. The Host fence binds every request,
* browser-looking or not: over plain HTTP a browser attaches neither Origin
* nor Fetch-Metadata to reads (images and navigations — those headers go only
* to trustworthy destinations), so an unmarked request may still be a rebound
* browser read and Host is the one header rebinding cannot forge. Non-browser
* and remote clients pass the same fence via loopback, the listener's bind IP
* literal, or a declared `trustedHosts` authority. Binding policy belongs to
* the webserver config; this fence never establishes identity.
*/
function header(headers, name) {
	if (headers instanceof Headers) return headers.get(name) ?? void 0;
	const value = headers[name];
	return typeof value === "string" ? value : void 0;
}
/**
* Normalized URL of a bare authority (hostname lowercased, default port
* stripped, IPv6 bracketed), or undefined when unparsable.
* @param authority - `host` or `host:port` text.
* @param scheme - special scheme to parse under; its default port is the one stripped.
*/
function parseAuthority(authority, scheme = "http:") {
	try {
		return new URL(`${scheme}//${authority}`);
	} catch {
		return;
	}
}
/**
* Assert one configured `trustedHosts` entry is a bare authority (`host` or
* `host:port`) in canonical form: it must survive WHATWG parsing unchanged
* (case aside). Anything parsing would silently rewrite is refused as a typo
* that must fail the load loudly instead of being ignored until requests 403
* or quietly changing the grant: URL parts beyond the authority
* (`harness.internal/path`, `user@harness.internal` — which would authorize
* the embedded hostname), stripped whitespace, a dangling colon or
* zero-padded port (which would broaden an intended exact-port grant to every
* port), and non-canonical host spellings (`0x7f.0.0.1`, percent-encoding,
* unbracketed IPv6; IDN hosts are declared in punycode, the form the wire
* carries).
* @param entry - the configured value, verbatim.
*/
function assertTrustedAuthority(entry) {
	const entryUrl = parseAuthority(entry);
	if (entryUrl !== void 0 && canonicalAuthority(entry, entryUrl) === entry.toLowerCase()) return;
	throw new Error(`client-connection: trustedHosts entry ${JSON.stringify(entry)} is not a bare host[:port] authority`);
}
/**
* Canonical form of a parsed authority: `hostname` when no port was written,
* else `hostname:port`. The port is judged from URL parses under both special
* schemes (their default ports differ, so `:80` and `:443` still count as
* explicit), never from the raw string, where WHATWG trimming would misread
* shapes like `host:port ` as port-less.
*/
function canonicalAuthority(entry, entryUrl) {
	const port = entryUrl.port !== "" ? entryUrl.port : new URL(`${entryUrl.protocol === "http:" ? "https:" : "http:"}//${entry}`).port;
	return port === "" ? entryUrl.hostname : `${entryUrl.hostname}:${port}`;
}
/**
* Whether the request authority matches a `trustedHosts` entry. An entry with
* an explicit port matches that exact authority; a port-less entry matches the
* hostname on any port. Both sides compare through WHATWG normalization,
* so case and a redundant scheme-default port never decide trust.
*/
function isTrustedAuthority(hostUrl, trustedHosts, protocol) {
	return trustedHosts.some((entry) => {
		const entryUrl = parseAuthority(entry, protocol);
		if (entryUrl === void 0) return false;
		return canonicalAuthority(entry, entryUrl) === entryUrl.hostname ? entryUrl.hostname === hostUrl.hostname : entryUrl.host === hostUrl.host;
	});
}
/**
* Classify an authority already accepted by {@link assertTrustedAuthority}.
* @param entry - the configured authority, verbatim.
* @returns true unless the entry parses as a loopback hostname.
*/
function isRemoteAuthority(entry) {
	const url = parseAuthority(entry);
	return url === void 0 || !isLoopbackHostname(url.hostname);
}
/**
* Whether a parsed authority names the deployment's own bind address. A browser
* dialing that literal sends it as Host, and accepting it grants nothing
* further: the literal is no rebinding target, the Origin and cross-site checks
* still apply, and it stays outside `trustedHosts`. Matching ignores the port,
* like a port-less entry, and any `%zone` id (an interface selector, not
* address text).
*/
function isBindAddressAuthority(hostUrl, bindHost) {
	if (bindHost === void 0) return false;
	const zoneAt = bindHost.indexOf("%");
	const address = zoneAt === -1 ? bindHost : bindHost.slice(0, zoneAt);
	const bindUrl = parseAuthority(address.includes(":") ? `[${address}]` : address);
	return bindUrl !== void 0 && bindUrl.hostname === hostUrl.hostname;
}
/**
* Decide whether one request satisfies the deployment's source policy.
* @param request - Node HTTP or Fetch request facts (headers).
* @param trustedHosts - non-loopback authorities this deployment serves: exact `host:port`, or port-less `host` matching any port.
* @param bindHost - the listener's own bind IP literal, accepted on any port independently of `trustedHosts`.
* @param protocol - listener protocol for default Host ports; HTTP when no Web carrier is mounted.
* @returns true when the Host is ours (loopback, the bind address, or trusted) and any attached browser markers are same-origin.
*/
function isTrustedApiRequest(request, trustedHosts, bindHost, protocol = "http:") {
	const host = header(request.headers, "host");
	if (host === void 0) return false;
	const hostUrl = parseAuthority(host, protocol);
	if (hostUrl === void 0) return false;
	if (!isLoopbackHostname(hostUrl.hostname) && !isTrustedAuthority(hostUrl, trustedHosts, protocol) && !isBindAddressAuthority(hostUrl, bindHost)) return false;
	if (header(request.headers, "sec-fetch-site") === "cross-site") return false;
	const origin = header(request.headers, "origin");
	if (origin === void 0) return true;
	return isSameAuthorityOrigin(origin, host);
}
/**
* Compare Host under the Origin's HTTP(S) scheme so default ports normalize
* consistently. The transport may remain HTTP behind an HTTPS proxy.
* @param origin - verbatim Origin header value.
* @param host - verbatim Host header value already accepted by the Host fence.
* @returns true only when the Origin is this listener's own `http(s)` authority.
*/
function isSameAuthorityOrigin(origin, host) {
	let originUrl;
	try {
		originUrl = new URL(origin);
	} catch {
		return false;
	}
	const scheme = originUrl.protocol === "https:" ? "https:" : originUrl.protocol === "http:" ? "http:" : void 0;
	if (scheme === void 0) return false;
	const hostUrl = parseAuthority(host, scheme);
	return hostUrl !== void 0 && originUrl.host === hostUrl.host;
}
//#endregion
//#region lib/types/rpc-schema.js
/** Runtime validation for Connection RPC envelopes. */
/** Correlation id after wire validation. */
const rpcIdSchema = z$1.string();
/** Generic endpoint failure carried in a response envelope. */
const rpcErrorSchema = z$1.object({
	code: z$1.string(),
	message: z$1.string(),
	details: z$1.record(z$1.string(), z$1.unknown())
});
/**
* Build the result parser for one endpoint value parser.
* @param value - endpoint-owned success-value parser.
* @returns parser for either a success value or generic failure.
*/
function rpcResultSchema(value) {
	return z$1.union([z$1.object({
		ok: z$1.literal(true),
		value
	}), z$1.object({
		ok: z$1.literal(false),
		error: rpcErrorSchema
	})]);
}
/** Client request envelope; endpoint payload validation belongs to its owner. */
const clientRequestSchema = z$1.object({
	type: z$1.literal("client-request"),
	rpcId: rpcIdSchema,
	method: z$1.string(),
	payload: z$1.unknown()
});
/** Server response envelope; endpoint value validation belongs to its caller. */
const serverResponseSchema = z$1.object({
	type: z$1.literal("server-response"),
	rpcId: rpcIdSchema,
	result: rpcResultSchema(z$1.unknown().optional())
});
/** Either Connection RPC envelope direction. */
const rpcMessageSchema = z$1.discriminatedUnion("type", [clientRequestSchema, serverResponseSchema]);
//#endregion
//#region lib/types/peer.js
/**
* The Peer: one party admitted to this Host. Its creator fixes the principal
* it speaks for and owns its lifetime; Gateway hands it to each Remote call as
* `invocation.peer`.
* @module @deepseek-ai/dsh-client-connection/src/peer
*/
/**
* One Peer's scope. The instance is its own scope key, so `scopeOf(peer.ctx)`
* returns it and events dispatched with `scopeTarget(subject, peer)` reach
* listeners registered through `peer.ctx` and nobody else.
*/
var Peer = class {
	id = randomUUID();
	ctx;
	principal;
	interactions;
	signal;
	scope;
	/**
	* @param owner - Context the scope fiber hangs under; disposing it disposes the Peer.
	* @param options - the principal fixed for this Peer's lifetime.
	*/
	constructor(owner, options) {
		this.principal = options.principal;
		this.interactions = options.interactions ?? "answer";
		this.scope = createScope(owner, this);
		this.ctx = this.scope.ctx;
		const lifetime = new AbortController();
		this.signal = lifetime.signal;
		this.ctx.effect(() => () => {
			lifetime.abort(/* @__PURE__ */ new Error(`Peer ${this.id} was disposed`));
		}, "client-connection: Peer lifetime");
	}
	/** Tear down every connection-lifetime registration; racing calls share one completion. */
	dispose() {
		return this.scope.dispose();
	}
};
//#endregion
//#region lib/types/rpc-host.js
/** Host registry and HTTP adapter for generic Connection RPC channels. */
const INVALID_REQUEST_RPC_ID = brandString("invalid-request");
const CHANNEL_PATTERN = /^\/[A-Za-z0-9._~-]+$/;
const ENDPOINT_SEGMENT_PATTERN = /^[A-Za-z0-9_$.-]+$/;
/** Host Connection service whose channel registrations belong to the caller fiber. */
var HostConnectionService = class extends Service {
	trustedHosts;
	/** Connection-owned Peer for trusted in-process callers, not network authentication. */
	browserPeer;
	authentication;
	owner;
	disposed = false;
	interceptors = /* @__PURE__ */ new Map();
	fetchRoutes = /* @__PURE__ */ new Map();
	allowsRemoteAuthorities;
	/**
	* Provide the Host half over the active HTTP server.
	* @param ctx - owning Connection plugin context.
	* @param trustedHosts - deployment authorities accepted by the Host/Origin fence.
	*/
	constructor(ctx, trustedHosts) {
		super(ctx, "connection");
		this.trustedHosts = trustedHosts;
		this.owner = ctx;
		this.authentication = ctx["connection.authentication"];
		this.browserPeer = new Peer(ctx, { principal: { kind: "owner" } });
		ctx.effect(() => async () => {
			this.disposed = true;
			await this.browserPeer.dispose();
		}, "client-connection: Peer scopes");
		this.allowsRemoteAuthorities = trustedHosts.some(isRemoteAuthority);
		ctx.on("webserver/authorize", (request, policy) => {
			const facts = {
				...request,
				url: request.url.href
			};
			if (!this.isTrustedRequest(facts)) return {
				kind: "deny",
				status: 403
			};
			if (policy === "anonymous") return { kind: "allow" };
			const admission = this.authentication.authenticate(facts);
			return "rejection" in admission ? {
				kind: "deny",
				status: admission.rejection
			} : {
				kind: "allow",
				peer: admission.peer
			};
		});
	}
	/** Generic channel registry scoped to the Context reading this service. */
	get rpc() {
		const owner = this.ctx;
		return {
			handle: (channel, handler) => this.register(owner, channel, handler),
			intercept: (channel, matches, handler) => this.registerInterceptor(owner, channel, matches, handler)
		};
	}
	/** Exact Fetch-route registry scoped to the Context reading this service. */
	get fetch() {
		const owner = this.ctx;
		return { register: (route) => this.registerFetchRoute(owner, route) };
	}
	/** Apply the carrier source policy and accept the first successful provider. */
	admit(request) {
		if (!this.isTrustedRequest(request)) return { rejection: 403 };
		if (this.disposed) return { rejection: 401 };
		return this.authentication.authenticate(request);
	}
	/** Create one in-process Peer owned by the Context that read this service. */
	createPeer(options) {
		if (this.disposed) throw new Error("connection: cannot create a Peer after disposal");
		return new Peer(this.ctx, options);
	}
	/** Check the deployment's request-source policy without credential verification. */
	isTrustedRequest(request) {
		const carrier = this.owner.get("webServer");
		return isTrustedApiRequest(request, this.trustedHosts, carrier?.host, carrier?.protocol ?? "http:");
	}
	/**
	* Compose one shared-channel Fetch handler from exact routes and its interceptor.
	* @param channel - shared channel mounted by Connection.
	* @returns Fetch handler that selects one owner or returns 404.
	*/
	createSharedFetchHandler(channel) {
		return {
			requestBodyMode: ({ method, url }) => {
				const route = this.fetchRoutes.get(url.pathname);
				return route?.methods.has(method) === true ? route.requestBody : "buffered";
			},
			fetch: (request, peer) => {
				const pathname = new URL(request.url).pathname;
				const route = this.fetchRoutes.get(pathname);
				if (route?.methods.has(request.method) === true) {
					if (peer.principal.kind !== "owner") return Promise.resolve(new Response("forbidden", { status: 403 }));
					return route.fetch(request);
				}
				const endpoint = endpointFromPath(channel, pathname);
				const interceptor = this.interceptors.get(channel);
				if (endpoint === void 0 || interceptor === void 0 || !interceptor.matches(endpoint)) return Promise.resolve(new Response("not found", { status: 404 }));
				return interceptor.fetchHandler.fetch(request, peer);
			}
		};
	}
	registerFetchRoute(owner, route) {
		assertFetchRoute(route);
		const registered = {
			methods: new Set(route.methods),
			requestBody: route.requestBody,
			fetch: route.fetch
		};
		return owner.effect(() => {
			if (this.fetchRoutes.has(route.path)) throw new Error(`connection: exact Fetch route ${JSON.stringify(route.path)} is already registered`);
			this.fetchRoutes.set(route.path, registered);
			return () => {
				this.fetchRoutes.delete(route.path);
			};
		}, `client-connection: ${route.path} Fetch route`);
	}
	register(owner, channel, handler) {
		assertChannel(channel);
		const fetchHandler = rpcFetchHandler(channel, handler);
		const route = {
			kind: "prefix",
			path: channel,
			auth: "required",
			handler: async (req, res, peer) => {
				if (peer === void 0 || res.destroyed) return;
				await bridge(req, res, fetchHandler, peer);
			}
		};
		return owner.effect(() => {
			const webServer = owner.get("webServer");
			if (webServer === void 0) throw new Error("connection: RPC channels require a WebServer");
			return webServer.register(route);
		}, `client-connection: ${channel} rpc channel`);
	}
	registerInterceptor(owner, channel, matches, handler) {
		if (channel !== "/api") throw new Error(`connection: invalid shared RPC channel ${JSON.stringify(channel)}`);
		const interceptor = {
			matches,
			fetchHandler: rpcFetchHandler(channel, handler)
		};
		return owner.effect(() => {
			if (this.interceptors.has(channel)) throw new Error(`connection: shared RPC channel ${JSON.stringify(channel)} already has an interceptor`);
			this.interceptors.set(channel, interceptor);
			return () => {
				this.interceptors.delete(channel);
			};
		}, `client-connection: ${channel} rpc interceptor`);
	}
};
function rpcFetchHandler(channel, handler) {
	return {
		requestBodyMode: () => "buffered",
		async fetch(request, peer) {
			const endpoint = endpointFromPath(channel, new URL(request.url).pathname);
			if (request.method !== "POST" || endpoint === void 0) return new Response("not found", { status: 404 });
			if (request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") return new Response("content type must be application/json", { status: 415 });
			let body;
			try {
				body = await request.json();
			} catch {
				return new Response("body is not JSON", { status: 400 });
			}
			const envelope = clientRequestSchema.safeParse(body);
			if (!envelope.success) return invalidEnvelopeResponse(body, envelope.error.issues);
			const message = envelope.data;
			if (message.method !== endpoint) return errorResponse(message.rpcId, {
				code: "gateway/bad-request",
				message: `method ${JSON.stringify(message.method)} does not match endpoint ${JSON.stringify(endpoint)}`,
				details: { issues: [] }
			});
			try {
				const result = await handler(endpoint, message.payload, request.signal, peer);
				return fullResponse(message.rpcId, result);
			} catch (error) {
				return new Response(`handler failure: ${String(error)}`, { status: 500 });
			}
		}
	};
}
function invalidEnvelopeResponse(body, issues) {
	const rawId = body?.rpcId;
	return errorResponse(typeof rawId === "string" ? brandString(rawId) : INVALID_REQUEST_RPC_ID, {
		code: "gateway/bad-request",
		message: "invalid client-request message",
		details: { issues }
	});
}
function endpointFromPath(channel, pathname) {
	if (!pathname.startsWith(`${channel}/`)) return void 0;
	const endpoint = pathname.slice(channel.length + 1);
	if (endpoint.split("/").some((segment) => segment === "" || segment === "." || segment === ".." || !ENDPOINT_SEGMENT_PATTERN.test(segment))) return;
	return endpoint;
}
function errorResponse(rpcId, error) {
	return fullResponse(rpcId, {
		ok: false,
		error
	});
}
function fullResponse(rpcId, result) {
	if (!result.ok) {
		const body = {
			type: "server-response",
			rpcId,
			result
		};
		return Response.json(body);
	}
	const { attachments, ...success } = result;
	const body = {
		type: "server-response",
		rpcId,
		result: success
	};
	if (attachments === void 0 || attachments.length === 0) return Response.json(body);
	const parts = new FormData();
	const attachmentMetadata = attachments.map((attachment, index) => {
		const part = `bytes-${index}`;
		parts.set(part, new Blob([new Uint8Array(attachment.bytes)]));
		return {
			path: [...attachment.path],
			codec: "bytes",
			part
		};
	});
	parts.set("metadata", JSON.stringify({
		...body,
		attachments: attachmentMetadata
	}));
	return new Response(parts);
}
function assertChannel(channel) {
	if (!CHANNEL_PATTERN.test(channel) || channel === "/api") throw new Error(`connection: invalid or reserved RPC channel ${JSON.stringify(channel)}`);
}
function assertFetchRoute(route) {
	if (endpointFromPath("/api", route.path) === void 0) throw new Error(`connection: invalid exact Fetch route ${JSON.stringify(route.path)}`);
	if (route.methods.length === 0) throw new Error(`connection: exact Fetch route ${JSON.stringify(route.path)} declares no methods`);
	if (new Set(route.methods).size !== route.methods.length) throw new Error(`connection: exact Fetch route ${JSON.stringify(route.path)} repeats a method`);
}
//#endregion
//#region lib/types/authentication.js
/** Ordered credential verification, independent of Connection's transport and source policy. */
/** Credential verifier registry whose registrations belong to the calling plugin. */
var ConnectionAuthentication = class extends Service {
	providers = /* @__PURE__ */ new Set();
	owner;
	disposed = false;
	/** @param ctx - scope owning the credential registry and its lifetime. */
	constructor(ctx) {
		super(ctx, "connection.authentication");
		this.owner = ctx;
		ctx.effect(() => () => {
			this.disposed = true;
			this.providers.clear();
		}, "client-connection: authentication registry");
	}
	/**
	* Add a credential verifier after the existing registrations.
	* @param provider - verifier owning its credential and Peer selection.
	* @returns disposer withdrawing this registration; the calling scope also withdraws it on unload.
	*/
	register(provider) {
		return this.ctx.effect(() => {
			if (this.disposed || this.owner.fiber.uid === null) throw new Error("connection: authentication registry is disposed");
			const entry = { provider };
			this.providers.add(entry);
			return () => {
				this.providers.delete(entry);
			};
		}, "client-connection: authentication provider");
	}
	/**
	* Verify credentials without applying an HTTP response or source policy.
	* @param request - current carrier headers and cancellation facts.
	* @returns the first live Peer, 401 if no provider accepts, or 503 when verification failed without success.
	*/
	authenticate(request) {
		if (this.disposed || this.owner.fiber.uid === null || request.signal?.aborted || request.socket?.destroyed) return { rejection: 401 };
		let failed = false;
		for (const entry of [...this.providers]) {
			if (!this.providers.has(entry)) continue;
			let peer;
			try {
				peer = entry.provider.authenticate(request);
			} catch (error) {
				this.owner.logger.warn("Connection authentication provider failed", error);
				failed = true;
			}
			if (this.disposed || this.owner.fiber.uid === null || request.signal?.aborted || request.socket?.destroyed) return { rejection: 401 };
			if (this.providers.has(entry) && peer !== void 0 && !peer.signal.aborted) return { peer };
		}
		return { rejection: failed ? 503 : 401 };
	}
};
//#endregion
//#region lib/types/recovery-config.js
/** Shared validation for Host-configured and browser-local connection recovery. */
const MAX_TIMER_MS = 2147483647;
/** Schema shared by the Host plugin and the Client's recovery input parser. */
const ConnectionRecoveryConfigSchema = z.object({
	backoffBaseMs: z.natural().min(1).max(MAX_TIMER_MS).default(500),
	backoffFactor: z.number().min(1).max(Number.MAX_VALUE).default(2),
	backoffMaxMs: z.natural().min(1).max(MAX_TIMER_MS).default(1e4),
	generationReadyWarnMs: z.natural().min(1).max(MAX_TIMER_MS).default(3e3),
	generationReadyTimeoutMs: z.natural().min(1).max(MAX_TIMER_MS).default(15e3),
	followBrowserNetwork: z.boolean().default(true)
});
/**
* Validate recovery input and supply every timing default before starting work.
* @param config - Host configuration, page bootstrap data, or direct loop options.
* @returns validated, complete recovery timing.
*/
function resolveConnectionConfig(config = {}) {
	const resolved = ConnectionRecoveryConfigSchema(config);
	if (!Number.isFinite(resolved.backoffFactor)) throw new RangeError("connection recovery backoffFactor must be finite");
	return resolved;
}
//#endregion
//#region lib/types/rpc.js
/** Generic unary RPC contracts shared by the Host and Client Connection halves. */
/**
* Brand one validated string as a Connection correlation id.
* @param id - validated wire identity.
* @returns the same string with the correlation-id brand.
*/
function RpcId(id) {
	return id;
}
/**
* Convert a rejected transport operation into a generic failure result.
* @param error - rejected transport value.
* @returns an `internal` failure preserving the available message.
*/
function transportError(error) {
	return {
		ok: false,
		error: {
			code: "gateway/internal",
			message: error instanceof Error ? error.message : String(error),
			details: {}
		}
	};
}
//#endregion
//#region lib/types/connect-protocol.js
/** API connection inputs shared by the Host and its clients. */
/** Launch-token exchange route for API clients. */
const CONNECT_PATH = "/connect";
//#endregion
//#region lib/types/index.js
/** Stable Cordis plugin name. */
const name = "client-connection";
/** Headroom for RPC JSON fields around aggregate base64 image payloads. */
const REQUEST_ENVELOPE_HEADROOM_BYTES = 1024 * 1024;
function assertImageBodyCapacity(ctx, maxRequestBodyBytes) {
	const attachments = ctx.get("attachments");
	if (attachments === void 0) return;
	const requiredImageBodyBytes = Math.ceil(attachments.imageLimits.maxMessageImageBytes * 4 / 3) + REQUEST_ENVELOPE_HEADROOM_BYTES;
	if (maxRequestBodyBytes < requiredImageBodyBytes) throw new Error(`client-connection maxRequestBodyBytes (${String(maxRequestBodyBytes)}) must be at least ${String(requiredImageBodyBytes)} for the configured aggregate image limit`);
}
/** Services required before providing Connection. */
const inject = [];
/** Host request limits and trusted authorities; `recovery` is synced to the browser. */
const Config = z.object({
	recovery: ConnectionRecoveryConfigSchema.default({}).volatile(),
	trustedHosts: z.array(String).default([]),
	maxRequestBodyBytes: z.natural().min(1).default(DEFAULT_MAX_REQUEST_BODY_BYTES)
});
/**
* Provides carrier-neutral RPC and Fetch registries. When `webServer` is
* present, the plugin applies Host/Origin checks and registered authentication
* to WebServer routes and mounts the `/api` browser transport.
* @param ctx - Host plugin context.
* @param config - resolved plugin config (schema defaults applied).
*/
function apply(ctx, config) {
	resolveConnectionConfig(config?.recovery?.get());
	const trustedHosts = config?.trustedHosts ?? [];
	const maxRequestBodyBytes = config?.maxRequestBodyBytes ?? 314572800;
	for (const entry of trustedHosts) assertTrustedAuthority(entry);
	assertImageBodyCapacity(ctx, maxRequestBodyBytes);
	new ConnectionAuthentication(ctx);
	ctx.inject(["connection.authentication"], (connectionCtx) => {
		const connection = new HostConnectionService(connectionCtx, trustedHosts);
		connectionCtx.inject(["webServer"], (webCtx) => {
			assertImageBodyCapacity(webCtx, maxRequestBodyBytes);
			const fetchHandler = connection.createSharedFetchHandler(API_PATH);
			const route = {
				kind: "prefix",
				path: API_PATH,
				auth: "required",
				handler: async (req, res, peer) => {
					if (peer === void 0 || res.destroyed) return;
					await webCtx.waterfall("connection/request", req, res, () => bridge(req, res, fetchHandler, peer, maxRequestBodyBytes));
				}
			};
			webCtx.effect(() => webCtx.webServer.register(route), "client-connection: /api route");
		});
	});
	ctx.inject(["attachments"], (attachmentCtx) => {
		assertImageBodyCapacity(attachmentCtx, maxRequestBodyBytes);
	});
}
//#endregion
export { API_PATH, CONNECT_PATH, Config, ConnectionAuthentication, HostConnectionService, Peer, RpcId, apply, clientRequestSchema, inject, name, rpcErrorSchema, rpcIdSchema, rpcMessageSchema, rpcResultSchema, serverResponseSchema, transportError };
