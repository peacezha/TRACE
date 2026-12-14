//#region lib/types/host/relay-url.js
/**
* Normalize a public Relay base URL by removing query, hash, and trailing slashes.
* @param value Public Relay URL or base URL.
* @returns Canonical base URL without credentials, query, hash, or trailing slash.
*/
function normalizeRelayUrl(value) {
	if (value === "") throw new Error("liveshare relayUrl must not be empty");
	let url;
	try {
		url = new URL(value);
	} catch {
		throw new Error("liveshare relayUrl must be an absolute URL");
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("liveshare relayUrl must use http or https");
	if (url.username !== "" || url.password !== "") throw new Error("liveshare relayUrl must not include credentials");
	url.search = "";
	url.hash = "";
	url.pathname = url.pathname.replace(/\/+$/u, "");
	return url.href.replace(/\/$/u, "");
}
/**
* Split one Relay base URL into its origin and base path.
* @param relay Public Relay URL or base URL.
* @returns Validated origin and trailing-slash-free base path.
*/
function relayEndpoint(relay) {
	const url = new URL(normalizeRelayUrl(relay));
	return {
		origin: url.origin,
		basePath: url.pathname.replace(/\/+$/u, "")
	};
}
/** Schedule of a connection that has not (yet) proven itself stable. */
const INITIAL_RETRY_BACKOFF = {
	delayMs: 500,
	attempt: 0
};
/**
* Ceiling for the doubling delay of one share's Relay connection: a failing peer is retried, never
* hammered.
*
* That connection stops after a bounded number of attempts or a bounded time, so this ceiling is the
* interval between those attempts near their end rather than a pace that runs for as long as the
* process lives. Three minutes keeps a peer that recovers during an outage within that bound rather
* than only after the next worker restart, while the hour those attempts span stays a handful of
* probes instead of a request every few seconds.
*/
const RETRY_BACKOFF_MAX_MS = 18e4;
/**
* Ceiling for the supervisor's delay before it replaces a crashed worker.
*
* Nothing bounds that replacement except this ceiling, and every share is offline while it waits:
* the delay settles at ten seconds so a worker that keeps exiting is still retried while the owner
* is using the share, instead of leaving every share offline for trips as long as the Relay
* connection's own ceiling.
*/
const RESTART_BACKOFF_MAX_MS = 1e4;
/**
* A connection that stays up this long is healthy, so the next failure starts the delays over.
* A peer that replaces the connection right after the handshake keeps the previous backoff instead
* of retrying every 500 ms.
*/
const RETRY_STABLE_MS = 3e4;
/**
* Advance the schedule after one failed attempt.
* @param state Backoff of the attempt that just failed.
* @param maxDelayMs Ceiling this sequence grows to, so each reconnect keeps the ceiling its own recovery needs.
* @returns Schedule the retry starts from: the delay to wait and the state after that attempt.
*/
function retryBackoffNext(state, maxDelayMs) {
	return {
		delayMs: Math.min(state.delayMs * 2, maxDelayMs),
		attempt: state.attempt + 1
	};
}
/**
* Schedule for a connection that has proven itself stable.
* @returns The schedule's first entry, so the next failure is retried promptly.
*/
function retryBackoffSettled() {
	return INITIAL_RETRY_BACKOFF;
}
//#endregion
export { retryBackoffNext as a, relayEndpoint as c, RETRY_STABLE_MS as i, RESTART_BACKOFF_MAX_MS as n, retryBackoffSettled as o, RETRY_BACKOFF_MAX_MS as r, normalizeRelayUrl as s, INITIAL_RETRY_BACKOFF as t };
