import { createHash, randomUUID } from "node:crypto";
import { brandString } from "@deepseek-ai/dsh-brand";
import z from "@deepseek-ai/schemastery";
import { HarnessError } from "@deepseek-ai/dsh-error";
import { Remote, RemoteError, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import { readBrowserModel, snapshotJsonValue } from "@deepseek-ai/dsh-util-values";
import { z as z$1 } from "zod";
import { isDeepStrictEqual } from "node:util";
//#region lib/types/browser-details.js
/** Page-reported device details and their precedence in the directory. */
const text = z$1.string().max(128).trim().regex(/^[^\p{Cc}\p{Cf}]+$/u);
const version = z$1.string().max(32).regex(/^\d+(?:\.\d+)*$/u);
const schema = z$1.strictObject({
	platform: z$1.string().max(128).regex(/^[^\p{Cc}\p{Cf}]+$/u).regex(/\S/u).optional(),
	platformVersion: version.optional(),
	model: text.optional(),
	browser: z$1.strictObject({
		name: text,
		version: version.optional()
	}).optional(),
	desktopModeIPad: z$1.literal(true).optional()
});
const browserNames = new Map([["Edge", "Microsoft Edge"], ["Samsung Internet", "Samsung Internet for Android"]]);
/**
* Compare platform names with the compact lowercase spelling used in browser logins.
* @param left - one observed platform name.
* @param right - the other observed platform name.
* @returns whether both names identify the same platform, or both are absent.
*/
function sameBrowserPlatform(left, right) {
	return left?.toLowerCase().replaceAll(" ", "") === right?.toLowerCase().replaceAll(" ", "");
}
/**
* Normalize a browser name for display regardless of how it was collected.
* @param name - browser name returned by a User-Agent or Client Hints reader.
* @returns the device directory's name for the browser.
*/
function directoryBrowserName(name) {
	return browserNames.get(name) ?? name;
}
/**
* Validate and snapshot the display fields of a browser report.
* @param input - decoded request fields from the browser page.
* @returns bounded display details, or undefined if invalid.
*/
function readBrowserDetailsReport(input) {
	const result = schema.safeParse(input);
	if (!result.success) return;
	const { platform, platformVersion, model, browser, desktopModeIPad } = result.data;
	if (desktopModeIPad && !sameBrowserPlatform(platform, "iOS")) return;
	if (platform === void 0 && (model !== void 0 || platformVersion !== void 0)) return;
	const disclosedModel = readBrowserModel(model);
	const details = {
		...platform === void 0 ? {} : { platform },
		...platformVersion === void 0 ? {} : { platformVersion },
		...disclosedModel === void 0 ? {} : { model: disclosedModel },
		...desktopModeIPad === void 0 ? {} : { desktopModeIPad }
	};
	if (browser === void 0) return details;
	const name = directoryBrowserName(browser.name);
	return {
		...details,
		browser: {
			name,
			...browser.version === void 0 ? {} : { version: browser.version }
		}
	};
}
function preferredBrowser(primary, fallback) {
	if (primary === void 0) return fallback;
	if (primary.name === fallback?.name) {
		const version = primary.version;
		if (version === void 0 || fallback.version?.startsWith(`${version}.`)) return fallback;
	}
	return primary;
}
/**
* Keep earlier page details when a later report omits them.
* @param current - the most recent page report.
* @param earlier - display details already observed for this login or retained row.
* @returns the combined report, with platform-specific fields kept together.
*/
function mergeBrowserDetails(current, earlier) {
	if (earlier === void 0) return current;
	const platform = current.platform ?? earlier.platform;
	const samePlatform = sameBrowserPlatform(platform, earlier.platform);
	const model = current.model ?? (samePlatform ? earlier.model : void 0);
	const platformVersion = current.platformVersion ?? (samePlatform ? earlier.platformVersion : void 0);
	const browser = preferredBrowser(current.browser, earlier.browser);
	const desktopModeIPad = current.desktopModeIPad ?? (samePlatform ? earlier.desktopModeIPad : void 0);
	return {
		...platform === void 0 ? {} : { platform },
		...model === void 0 ? {} : { model },
		...platformVersion === void 0 ? {} : { platformVersion },
		...browser === void 0 ? {} : { browser },
		...desktopModeIPad === void 0 ? {} : { desktopModeIPad }
	};
}
/**
* Add page details to the provider's description without changing its stored login facts.
* @param identity - the directory's description before applying this page report.
* @param details - validated fields belonging to a browser login on this row.
* @returns a description for directory readers.
*/
function withBrowserDetails(identity, details) {
	const { id, kind, secure, platform: reportedPlatform } = identity;
	const browserKind = kind === "browser" || kind === "unknown" || kind === "phone";
	const platform = details.platform ?? reportedPlatform;
	const matchesLogin = sameBrowserPlatform(platform, reportedPlatform);
	const model = (matchesLogin ? identity.model : void 0) ?? details.model;
	const platformVersion = (matchesLogin ? identity.platformVersion : void 0) ?? details.platformVersion;
	const browser = preferredBrowser(identity.browser, details.browser);
	return {
		id,
		kind: details.desktopModeIPad && browserKind ? "phone" : kind,
		secure,
		...platform === void 0 ? {} : { platform },
		...platformVersion === void 0 ? {} : { platformVersion },
		...model === void 0 ? {} : { model },
		...browser === void 0 ? {} : { browser }
	};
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
//#region lib/types/lifecycle.js
/** Ordered delivery of directory changes to scoped Host plugins. */
/** Delivers each committed change to the observers present when it was recorded. */
var DeviceLifecycle = class {
	owner;
	observers = /* @__PURE__ */ new Set();
	directory = /* @__PURE__ */ new Set();
	devices = /* @__PURE__ */ new Map();
	current = /* @__PURE__ */ new Map();
	pending = [];
	busy = false;
	/** @param owner - the Hub scope whose unload ends every subscription. */
	constructor(owner) {
		this.owner = owner;
	}
	/** Whether any plugin observes device lifecycle events. */
	get observed() {
		return this.observers.size > 0;
	}
	/** Whether any plugin observes device content. */
	get observesDevices() {
		return this.directory.size > 0 || this.devices.size > 0;
	}
	/**
	* Enroll a scoped observer with its own initial directory snapshot.
	* @param ctx - plugin context owning the observer and its error reports.
	* @param listener - receives snapshots detached from the directory and other observers.
	* @param snapshot - directory contents at enrollment.
	* @returns idempotent disposer that also skips any queued deliveries.
	*/
	observe(ctx, listener, snapshot) {
		return this.subscribe(ctx, this.observers, listener, snapshot, "lifecycle");
	}
	/**
	* Enroll an observer for one directory ID.
	* @param ctx - plugin owning the observer.
	* @param id - device ID monitored by this subscription.
	* @param listener - receives the initial snapshot and subsequent device changes.
	* @param snapshot - directory projection when the subscription starts.
	* @returns idempotent disposer that also skips any queued deliveries.
	*/
	observeDevice(ctx, id, listener, snapshot) {
		const observers = this.devices.get(id) ?? /* @__PURE__ */ new Set();
		return this.subscribe(ctx, observers, listener, {
			type: "snapshot",
			device: snapshot ?? null
		}, "content", () => {
			if (snapshot && !this.current.has(id)) this.current.set(id, snapshot);
			this.devices.set(id, observers);
			return () => {
				if (observers.size > 0) return;
				this.devices.delete(id);
				if (this.directory.size === 0) this.current.delete(id);
			};
		});
	}
	/**
	* Enroll an observer for changes to every directory row.
	* @param ctx - plugin owning the observer.
	* @param listener - receives the initial directory snapshot and subsequent single-row changes.
	* @param devices - all rows when the subscription starts.
	* @returns idempotent disposer that also skips queued deliveries.
	*/
	observeDirectory(ctx, listener, devices) {
		return this.subscribe(ctx, this.directory, listener, {
			type: "snapshot",
			devices
		}, "content", () => {
			if (this.directory.size === 0) for (const device of devices) this.current.set(device.id, device);
			return () => {
				if (this.directory.size === 0) {
					for (const id of this.current.keys()) if (!this.devices.has(id)) this.current.delete(id);
				}
			};
		});
	}
	/**
	* Enqueue an observed device's latest projection if it differs from the last committed one.
	* @param id - device ID affected by the completed mutation.
	* @param read - projects that ID only when at least one subscriber is present.
	*/
	publishDevice(id, read) {
		const observers = this.devices.get(id);
		if (!observers && this.directory.size === 0) return;
		const next = read();
		if (isDeepStrictEqual(this.current.get(id), next)) return;
		if (next === void 0) this.current.delete(id);
		else this.current.set(id, next);
		const event = next === void 0 ? {
			type: "removed",
			deviceId: id
		} : {
			type: "updated",
			device: next
		};
		this.batch(() => {
			if (observers) this.enqueue(observers, [...observers], [event]);
			if (this.directory.size > 0) this.enqueue(this.directory, [...this.directory], [event]);
		});
	}
	/**
	* Record a batch of changes for current observers.
	* @param events - directory changes in commit order.
	*/
	publish(events) {
		if (events.length > 0 && this.observed) this.enqueue(this.observers, [...this.observers], events);
	}
	/**
	* Defer delivery until the outermost directory operation has finished installing its effects.
	* @param change - synchronous directory mutation.
	* @returns the mutation result.
	*/
	batch(change) {
		if (this.busy) return change();
		this.busy = true;
		try {
			return change();
		} finally {
			try {
				for (const deliver of this.pending) deliver();
			} finally {
				this.pending.length = 0;
				this.busy = false;
			}
		}
	}
	/** Stop current and queued deliveries when the Hub unloads. */
	close() {
		for (const observer of this.observers) observer.dispose();
		for (const observer of this.directory) observer.dispose();
		for (const observers of this.devices.values()) for (const observer of observers) observer.dispose();
		this.pending.length = 0;
	}
	subscribe(ctx, group, listener, initial, kind, acquire) {
		const observer = {
			fiber: ctx.fiber,
			notify: listener,
			report: (error) => {
				ctx.logger.warn(`Device ${kind} observer failed`, error);
			},
			dispose: () => {
				release();
			}
		};
		const release = ctx.effect(() => {
			const cleanup = acquire?.();
			group.add(observer);
			return () => {
				group.delete(observer);
				cleanup?.();
			};
		}, `device-hub: ${kind} observer`);
		this.enqueue(group, [observer], [initial]);
		return observer.dispose;
	}
	enqueue(group, observers, values) {
		this.batch(() => {
			this.pending.push(() => {
				for (const value of values) for (const observer of observers) if (group.has(observer) && observer.fiber.state !== 5 && this.owner.fiber.state !== 5) this.deliver(observer, value);
			});
		});
	}
	deliver(observer, value) {
		try {
			const result = observer.notify(structuredClone(value));
			if (result !== void 0) Promise.resolve(result).catch(observer.report);
		} catch (error) {
			observer.report(error);
		}
	}
};
//#endregion
//#region lib/types/wire-json.js
/** Public JSON carried by Device Hub remote methods. */
/**
* Detach a value that the Hub's JSON record codec can transmit without dropping properties.
* @param value - plugin-owned data to publish.
* @returns a detached snapshot, or undefined if the value cannot be transmitted losslessly.
*/
function snapshotDeviceJson(value) {
	const snapshot = snapshotJsonValue(value);
	const remaining = [snapshot];
	for (let item = remaining.pop(); item !== void 0; item = remaining.pop()) {
		if (item === null || typeof item !== "object") continue;
		if (Object.hasOwn(item, "__proto__")) return void 0;
		for (const child of Object.values(item)) remaining.push(child);
	}
	return snapshot;
}
//#endregion
//#region lib/types/device-logouts.js
const publicDetails = z$1.json();
/** Runs at most one logout per device and joins issuer work when the Hub unloads. */
var DeviceLogouts = class {
	ctx;
	target;
	providers = /* @__PURE__ */ new Map();
	requests = /* @__PURE__ */ new Map();
	reports = /* @__PURE__ */ new Set();
	/**
	* @param ctx - Hub scope for reporting issuer callback errors.
	* @param target - captures the retained directory entry, if any, for update after confirmed revocation.
	*/
	constructor(ctx, target) {
		this.ctx = ctx;
		this.target = target;
	}
	/**
	* Register an issuer for new device logout requests.
	* @param issuer - stable credential owner in this listener.
	* @param provider - issuer-owned recognition, revocation and failure reporting.
	* @returns disposer for the owning plugin's scope.
	*/
	register(issuer, provider) {
		if (this.providers.has(issuer)) throw new HarnessError("Duplicate device logout provider: " + issuer, "DEVICE_HUB_DUPLICATE");
		const registration = {
			issuer,
			provider
		};
		this.providers.set(issuer, registration);
		return () => {
			if (this.providers.get(issuer) === registration) this.providers.delete(issuer);
		};
	}
	/**
	* Ask the current issuers to revoke any credentials they hold for the device.
	* @param id - selected device.
	* @returns each participating issuer's outcome, or the reason dispatch was refused.
	*/
	request(id) {
		if (this.requests.has(id)) return Promise.resolve({
			status: "rejected",
			reason: "in-progress"
		});
		const registrations = [...this.providers.values()];
		const changes = /* @__PURE__ */ new Map();
		const result = Promise.resolve().then(() => this.dispatch(id, registrations, changes));
		this.requests.set(id, {
			changes,
			result
		});
		return result;
	}
	/**
	* Include newly identified credentials in the active request for their device.
	* @param issuer - registered credential owner.
	* @param deviceId - device to which the credential now belongs.
	*/
	credentialsChanged(issuer, deviceId) {
		const registration = this.providers.get(issuer);
		if (registration) this.requests.get(deviceId)?.changes.set(issuer, registration);
	}
	/** Join accepted requests and their failure reports after the Hub has stopped admitting callers. */
	async close() {
		await Promise.allSettled(Array.from(this.requests.values(), (request) => request.result));
		await Promise.allSettled(this.reports);
		this.providers.clear();
	}
	async dispatch(deviceId, registrations, changes) {
		const failures = [];
		try {
			const claims = await Promise.all(registrations.map((registration) => this.checkOwner(deviceId, registration, failures)));
			const markSignedOut = this.target(deviceId);
			const participants = /* @__PURE__ */ new Map();
			for (const claim of claims) if (claim) participants.set(claim.registration.issuer, claim);
			for (const [issuer, registration] of changes) {
				const claim = participants.get(issuer);
				if (!claim) participants.set(issuer, this.owner(registration));
				else if (claim.registration !== registration) claim.state = "failed";
			}
			if (!participants.size) return {
				status: "rejected",
				reason: markSignedOut ? "no-known-issuer" : "not-found"
			};
			if (Array.from(participants.values()).every((claim) => claim.state === "unsupported")) return {
				status: "rejected",
				reason: "unsupported"
			};
			const outcomes = await Promise.all(Array.from(participants.values(), (claim) => {
				const { issuer } = claim.registration;
				if (changes.get(issuer) === claim.registration) changes.delete(issuer);
				return this.revoke(deviceId, claim, failures);
			}));
			const results = new Map(outcomes.map((row) => [row.issuer, row]));
			for (const [issuer, registration] of changes) {
				const attempt = participants.get(issuer)?.registration === registration ? results.get(issuer) : void 0;
				results.set(issuer, {
					...attempt,
					issuer,
					state: this.owner(registration).state === "unsupported" ? "unsupported" : "failed"
				});
			}
			const issuers = Array.from(results.values());
			if (issuers.some((row) => row.state !== "revoked")) return {
				deviceId,
				issuers,
				status: "failed"
			};
			markSignedOut?.();
			return {
				deviceId,
				issuers,
				status: "completed"
			};
		} finally {
			this.requests.delete(deviceId);
			for (const failure of failures) this.report(failure);
		}
	}
	owner(registration) {
		if (this.providers.get(registration.issuer) !== registration) return {
			registration,
			state: "failed"
		};
		return {
			registration,
			state: registration.provider.mode === "none" ? "unsupported" : "owned"
		};
	}
	async checkOwner(deviceId, registration, failures) {
		const { issuer, provider } = registration;
		if (this.providers.get(issuer) !== registration) return {
			registration,
			state: "failed"
		};
		try {
			if (await provider.ownsDevice(deviceId)) return this.owner(registration);
			if (this.providers.get(issuer) !== registration) return {
				registration,
				state: "failed"
			};
		} catch (cause) {
			failures.push({
				registration,
				failure: {
					deviceId,
					issuer,
					code: "DEVICE_HUB_OWNERSHIP_FAILED"
				},
				cause
			});
			return {
				registration,
				state: "failed"
			};
		}
	}
	async revoke(deviceId, { registration, state }, failures) {
		const { issuer, provider } = registration;
		if (state !== "owned") return {
			issuer,
			state
		};
		if (this.providers.get(issuer) !== registration) return {
			issuer,
			state: "failed"
		};
		try {
			const { state: outcome, details } = await provider.revokeDevice(deviceId);
			if (details === void 0) return {
				issuer,
				state: outcome
			};
			const snapshot = snapshotDeviceJson(details);
			if (snapshot === void 0) throw new HarnessError("Device revocation details require lossless JSON without \"__proto__\" keys.", "DEVICE_HUB_INVALID_REVOKE_DETAILS");
			return {
				issuer,
				state: outcome,
				details: publicDetails.parse(snapshot)
			};
		} catch (cause) {
			failures.push({
				registration,
				failure: {
					deviceId,
					issuer,
					code: "DEVICE_HUB_REVOKE_FAILED"
				},
				cause
			});
			return {
				issuer,
				state: "failed"
			};
		}
	}
	report({ registration, failure, cause }) {
		const pending = Promise.resolve().then(async () => {
			if (this.providers.get(failure.issuer) === registration) await registration.provider.onLogoutFailed(failure, cause);
		}).catch((error) => {
			this.ctx.logger.warn("Device logout failure report failed", error);
		});
		this.reports.add(pending);
		pending.then(() => {
			this.reports.delete(pending);
		});
	}
};
//#endregion
//#region lib/types/timing.js
/** Bounds shared by the Host configuration and the retry interval read from a Remote failure. */
const pollInterval = {
	min: 100,
	max: 2147483647,
	default: 2e3
};
//#endregion
//#region lib/types/index.js
/** Host-owned device directory and connection presence for authenticated Peers. */
var __runInitializers = function(thisArg, initializers, value) {
	var useValue = arguments.length > 2;
	for (var i = 0; i < initializers.length; i++) value = useValue ? initializers[i].call(thisArg, value) : initializers[i].call(thisArg);
	return useValue ? value : void 0;
};
var __esDecorate = function(ctor, descriptorIn, decorators, contextIn, initializers, extraInitializers) {
	function accept(f) {
		if (f !== void 0 && typeof f !== "function") throw new TypeError("Function expected");
		return f;
	}
	var kind = contextIn.kind, key = kind === "getter" ? "get" : kind === "setter" ? "set" : "value";
	var target = !descriptorIn && ctor ? contextIn["static"] ? ctor : ctor.prototype : null;
	var descriptor = descriptorIn || (target ? Object.getOwnPropertyDescriptor(target, contextIn.name) : {});
	var _, done = false;
	for (var i = decorators.length - 1; i >= 0; i--) {
		var context = {};
		for (var p in contextIn) context[p] = p === "access" ? {} : contextIn[p];
		for (var p in contextIn.access) context.access[p] = contextIn.access[p];
		context.addInitializer = function(f) {
			if (done) throw new TypeError("Cannot add initializers after decoration has completed");
			extraInitializers.push(accept(f || null));
		};
		var result = (0, decorators[i])(kind === "accessor" ? {
			get: descriptor.get,
			set: descriptor.set
		} : descriptor[key], context);
		if (kind === "accessor") {
			if (result === void 0) continue;
			if (result === null || typeof result !== "object") throw new TypeError("Object expected");
			if (_ = accept(result.get)) descriptor.get = _;
			if (_ = accept(result.set)) descriptor.set = _;
			if (_ = accept(result.init)) initializers.unshift(_);
		} else if (_ = accept(result)) if (kind === "field") initializers.unshift(_);
		else descriptor[key] = _;
	}
	if (target) Object.defineProperty(target, contextIn.name, descriptor);
	done = true;
};
function verifyBrowserProfile(_peer, evidence) {
	if (!isBrowserProfileKey(evidence)) throw new RemoteError("device-hub/invalid-profile", "Invalid browser profile key.", {});
	return evidence;
}
function recognizesBinding(policy, binding) {
	return binding.recognizedBy === void 0 || binding.recognizedBy === policy.source;
}
function newRow(identity) {
	return {
		identity,
		lastLoginAt: void 0,
		login: "pending",
		connected: false,
		provisional: true,
		attributes: /* @__PURE__ */ new Map(),
		pending: /* @__PURE__ */ new Set(),
		bindings: /* @__PURE__ */ new Set()
	};
}
function mergeIdentity(previous, reported) {
	const { id, kind, secure, platform = previous.platform, browser = previous.browser } = reported;
	const samePlatform = sameBrowserPlatform(platform, previous.platform);
	const model = reported.model ?? (samePlatform ? previous.model : void 0);
	const platformVersion = reported.platformVersion ?? (samePlatform ? previous.platformVersion : void 0);
	const browserVersion = browser?.version ?? (browser?.name === previous.browser?.name ? previous.browser?.version : void 0);
	let browserInfo;
	if (browser !== void 0) browserInfo = {
		name: browser.name,
		...browserVersion === void 0 ? {} : { version: browserVersion }
	};
	return {
		id,
		kind,
		secure,
		...model === void 0 ? {} : { model },
		...platform === void 0 ? {} : { platform },
		...platformVersion === void 0 ? {} : { platformVersion },
		...browserInfo === void 0 ? {} : { browser: browserInfo }
	};
}
function info(row) {
	const bindings = [...row.bindings];
	const states = [];
	if (row.connected) {
		const live = bindings.some((binding) => binding.connections > 0);
		states.push({
			source: "dsh/gateway",
			status: live ? "live" : "disconnected"
		});
	}
	for (const binding of bindings) for (const state of binding.states.values()) states.push({ ...state });
	if (states.length === 0) {
		let status = "unknown";
		if (row.login === "pending") status = "pending";
		else if (bindings.length > 0) status = "preparing";
		states.push({
			source: "dsh/admission",
			status
		});
	}
	const secure = bindings.length === 0 ? row.identity.secure : bindings.every((binding) => binding.admitted.secure);
	let display = row.identity;
	if (bindings.every((binding) => binding.source === "login")) {
		let details = row.detachedBrowserDetails;
		for (const binding of bindings) if (binding.browserDetails) details = mergeBrowserDetails(binding.browserDetails, details);
		if (details) display = withBrowserDetails(display, details);
	}
	const { id, kind, model, platform, platformVersion, browser } = display;
	return {
		id,
		kind,
		secure,
		states,
		...model === void 0 ? {} : { model },
		...platform === void 0 ? {} : { platform },
		...platformVersion === void 0 ? {} : { platformVersion },
		...browser === void 0 ? {} : { browser: { ...browser } },
		...row.lastLoginAt === void 0 ? {} : { lastLoginAt: row.lastLoginAt },
		...row.attributes.size > 0 && { attributes: structuredClone(Object.fromEntries(row.attributes)) }
	};
}
function releaseRow(row) {
	for (const release of row.pending) release();
	for (const binding of row.bindings) binding.stop();
}
function requireAttributeSnapshot(snapshot) {
	if (snapshot === void 0) throw new HarnessError("Device attributes require lossless JSON without \"__proto__\" keys.", "DEVICE_HUB_INVALID_ATTRIBUTE");
	return snapshot;
}
let DeviceHub = (() => {
	let _classSuper = TypertRemoteService;
	let _instanceExtraInitializers = [];
	let _requestLogout_decorators;
	let _list_decorators;
	let _presence_decorators;
	let _reportBrowserDetails_decorators;
	let _reportRecognition_decorators;
	return class DeviceHub extends _classSuper {
		static {
			const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
			_requestLogout_decorators = [Remote];
			_list_decorators = [Remote];
			_presence_decorators = [Remote({ mode: "stream" })];
			_reportBrowserDetails_decorators = [Remote];
			_reportRecognition_decorators = [Remote];
			__esDecorate(this, null, _requestLogout_decorators, {
				kind: "method",
				name: "requestLogout",
				static: false,
				private: false,
				access: {
					has: (obj) => "requestLogout" in obj,
					get: (obj) => obj.requestLogout
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _list_decorators, {
				kind: "method",
				name: "list",
				static: false,
				private: false,
				access: {
					has: (obj) => "list" in obj,
					get: (obj) => obj.list
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _presence_decorators, {
				kind: "method",
				name: "presence",
				static: false,
				private: false,
				access: {
					has: (obj) => "presence" in obj,
					get: (obj) => obj.presence
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reportBrowserDetails_decorators, {
				kind: "method",
				name: "reportBrowserDetails",
				static: false,
				private: false,
				access: {
					has: (obj) => "reportBrowserDetails" in obj,
					get: (obj) => obj.reportBrowserDetails
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reportRecognition_decorators, {
				kind: "method",
				name: "reportRecognition",
				static: false,
				private: false,
				access: {
					has: (obj) => "reportRecognition" in obj,
					get: (obj) => obj.reportRecognition
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			if (_metadata) Object.defineProperty(this, Symbol.metadata, {
				enumerable: true,
				configurable: true,
				writable: true,
				value: _metadata
			});
		}
		config = __runInitializers(this, _instanceExtraInitializers);
		static inject = ["connection"];
		static Config = z.object({
			browserProfileRecognition: z.boolean().default(true),
			maxDevices: z.natural().min(1).default(256),
			pollIntervalMs: z.natural().min(pollInterval.min).max(pollInterval.max).default(pollInterval.default)
		});
		/** UUID of this Host, stable through plugin reloads. */
		hostId;
		rows = /* @__PURE__ */ new Map();
		attributeOwners = /* @__PURE__ */ new Map();
		peers = /* @__PURE__ */ new Map();
		waitingForBinding = /* @__PURE__ */ new WeakMap();
		recognition;
		recognitionChanged = new AbortController();
		logouts;
		lifecycle;
		observers = /* @__PURE__ */ new Set();
		lifetime = new AbortController();
		/**
		* @param ctx - context owning the directory and all active presence calls.
		* @param config - validated capacity and refresh interval.
		*/
		constructor(ctx, config) {
			super(ctx, "deviceHub");
			this.config = config;
			this.lifecycle = new DeviceLifecycle(ctx);
			this.logouts = new DeviceLogouts(ctx, (id) => {
				const row = this.rows.get(id);
				if (!row || row.login === "signed-out") return;
				const login = row.login;
				return () => {
					if (typeof login === "symbol" && row.login === login && row.bindings.size === 0) row.login = "signed-out";
				};
			});
			this.hostId = brandString(ctx.connection.browserPeer.id);
			if (config.browserProfileRecognition !== false) this.registerRecognition(browserProfileSource, verifyBrowserProfile);
			ctx.effect(() => async () => {
				this.lifecycle.close();
				this.lifetime.abort();
				for (const row of this.rows.values()) releaseRow(row);
				this.rows.clear();
				this.peers.clear();
				await this.logouts.close();
				await Promise.all(this.observers);
			}, "device-hub: directory lifetime");
		}
		/**
		* Register the issuer responsible for revoking its own device credentials.
		* @param issuer - plugin name included in the logout result.
		* @param provider - credential owner and its logout policy.
		* @returns a disposer scoped to the registering plugin.
		*/
		registerLogoutProvider(issuer, provider) {
			this.available();
			const dispose = this.ctx.effect(() => this.logouts.register(issuer, provider), "device-hub: logout provider");
			return () => {
				dispose();
			};
		}
		/**
		* Report a newly associated credential synchronously when its issuer identifies the device.
		* An active logout includes owners reported during discovery. A new owner reported during revocation or a credential reported
		* after its issuer starts revoking leaves that issuer's outcome unconfirmed.
		* @param issuer - registered credential owner.
		* @param deviceId - device now recognized by the issuer.
		*/
		notifyDeviceCredentialsChanged(issuer, deviceId) {
			this.logouts.credentialsChanged(issuer, deviceId);
		}
		currentDevice() {
			const peer = this.ctx.invocation?.peer;
			const binding = peer && !peer.signal.aborted && this.peers.get(peer);
			if (!binding || binding.source === "login" && binding.recognizedBy === void 0) return null;
			return binding.row.identity.id;
		}
		/**
		* Ask participating issuers to revoke their credentials for another device, including when it is offline.
		* @param deviceId - target device known to a credential issuer.
		* @param signal - caller cancellation before the request starts.
		* @returns the outcome for each participating issuer, or the reason the request was refused.
		*/
		async requestLogout(deviceId, signal) {
			this.available();
			signal.throwIfAborted();
			const id = this.currentDevice();
			if (id === null) throw new RemoteError("device-hub/device-required", "An identified device is required to manage logout.", {});
			if (id === deviceId) throw new RemoteError("device-hub/current-device", "Another device must manage this device.", {});
			return this.logouts.request(deviceId);
		}
		/**
		* Register the one Host policy that can recognize devices behind admitted logins.
		* @param source - stable identity namespace and client evidence collector name.
		* @param verify - optional verifier for the calling Peer's evidence. Honor its abort signal and return a verified key or undefined.
		* @returns a scoped handle for reporting identities verified by the Host and withdrawing the policy.
		*/
		registerRecognition(source, verify) {
			this.available();
			if (!source.length) throw new HarnessError("Device recognition requires a source name.", "DEVICE_HUB_INVALID_RECOGNITION");
			if (this.recognition) throw new HarnessError("A device recognition policy is already registered.", "DEVICE_HUB_DUPLICATE");
			const policy = {
				source,
				verify
			};
			const dispose = this.ctx.effect(() => {
				this.setRecognition(policy);
				return () => {
					this.setRecognition(void 0);
				};
			}, "device-hub: recognition");
			return {
				identify: (peer, key) => {
					this.available();
					if (this.recognition !== policy) throw new HarnessError("Device recognition registration ended.", "DEVICE_HUB_RECOGNITION_UNAVAILABLE");
					const binding = this.peers.get(peer);
					if (!binding) throw new HarnessError("Device recognition requires a bound Peer.", "DEVICE_HUB_UNBOUND");
					this.identify(peer, binding, source, key);
				},
				dispose: () => {
					dispose();
				}
			};
		}
		setRecognition(policy) {
			const previous = this.recognitionChanged;
			this.recognition = policy;
			this.recognitionChanged = new AbortController();
			previous.abort();
		}
		/**
		* Bind a login to its provisional identity. Recognition can associate it with an existing device later.
		* Repeated registration updates display details and preserves the provisional ID and login time.
		* @param peer - live Peer supplied by the authentication provider.
		* @param login - admitted login with its provisional ID and any device previously recorded for the same credential.
		*/
		bindLogin(peer, login) {
			this.available();
			const bound = this.peers.get(peer);
			if (bound === void 0) this.register(peer, login, "login");
			else if (bound.source === "provider" || bound.admitted.id !== login.id) throw new HarnessError("This Peer already has another device binding.", "DEVICE_HUB_DUPLICATE");
			else {
				const { kind, secure, loginAt } = bound.admitted;
				bound.lastKnownDeviceId = login.lastKnownDeviceId;
				bound.admitted = {
					...mergeIdentity(bound.admitted, {
						...login,
						kind,
						secure
					}),
					...loginAt === void 0 ? {} : { loginAt }
				};
				const row = bound.row;
				row.identity = mergeIdentity(row.identity, {
					...login,
					id: row.identity.id,
					kind: row.identity.kind,
					secure: row.identity.secure
				});
				this.publishDevice(row.identity.id);
			}
		}
		/**
		* Register an applicant before approval. Binding its Peer supersedes this pending row.
		* @param device - public identity generated by the Host accepting the application.
		* @returns a disposer, or a no-op if the device has an active row or the idle limit has been reached.
		*/
		pending(device) {
			this.available();
			const previous = this.rows.get(device.id);
			if (previous && previous.login !== "pending") return () => {};
			if (previous === void 0 && this.idleRows().length >= this.config.maxDevices) return () => {};
			const row = previous ?? newRow(device);
			const withdraw = () => {
				release();
			};
			const release = this.ctx.effect(() => {
				this.rows.set(device.id, row);
				return () => {
					row.pending.delete(withdraw);
					if (row.login === "pending" && row.pending.size === 0 && this.rows.get(device.id) === row) {
						this.rows.delete(device.id);
						this.publishChanges([{
							type: "removed",
							deviceId: device.id
						}]);
					}
				};
			}, "device-hub: pending applicant");
			row.pending.add(withdraw);
			if (previous === void 0) this.publishChanges(this.lifecycle.observed ? [{
				type: "added",
				device: info(row)
			}] : [], device.id);
			return withdraw;
		}
		/**
		* Associate one verified credential with the Peer chosen by its admitting provider.
		* @param peer - live Peer that owns this credential's connections.
		* @param device - verified device identity and original login time when known.
		* @returns disposer ending presence and retaining the last known status within the directory limit.
		*/
		bind(peer, device) {
			return this.register(peer, device, "provider");
		}
		/**
		* Observe the current directory and subsequent device and Peer transitions in commit order.
		* @param listener - receives an initial snapshot followed by lifecycle events. A listener's failure is logged independently.
		* @returns an idempotent disposer. Unloading the caller or Hub also ends delivery.
		*/
		observeLifecycle(listener) {
			this.available();
			return this.lifecycle.observe(this.ctx, listener, {
				type: "snapshot",
				devices: Array.from(this.rows.values(), info),
				bindings: Array.from(this.peers, ([peer, binding]) => ({
					peerId: peer.id,
					deviceId: binding.row.identity.id
				}))
			});
		}
		/**
		* Claim one directory attribute for this plugin. Disposing the registration removes its values from all devices.
		* @param key - field declared by the contributing plugin in DeviceAttributeMap.
		* @param options - optional rule to resolve conflicting values when a recognized device absorbs a login.
		* @returns the scoped writer for this field on existing device rows.
		*/
		registerAttribute(key, options = {}) {
			this.available();
			if (key === "__proto__") throw new HarnessError("The directory cannot transmit the \"__proto__\" attribute.", "DEVICE_HUB_INVALID_ATTRIBUTE");
			if (this.attributeOwners.has(key)) throw new HarnessError(`Device attribute ${JSON.stringify(key)} already has a writer.`, "DEVICE_HUB_DUPLICATE");
			const { merge } = options;
			const owner = merge ? { merge } : {};
			const dispose = this.ctx.effect(() => {
				this.attributeOwners.set(key, owner);
				return () => {
					this.attributeOwners.delete(key);
					this.lifecycle.batch(() => {
						for (const [id, row] of this.rows) if (row.attributes.delete(key)) this.publishDevice(id);
					});
				};
			}, `device-hub: attribute ${JSON.stringify(key)}`);
			const checkOwner = () => {
				this.available();
				if (this.attributeOwners.get(key) !== owner) throw new HarnessError("Device attribute registration ended.", "DEVICE_HUB_ATTRIBUTE_DISPOSED");
			};
			return {
				set: (id, value) => {
					const snapshot = snapshotDeviceJson(value);
					checkOwner();
					const row = this.rows.get(id);
					if (!row) throw new HarnessError(`Device "${id}" is not in the directory.`, "DEVICE_HUB_UNKNOWN_DEVICE");
					row.attributes.set(key, requireAttributeSnapshot(snapshot));
					this.publishDevice(id);
				},
				delete: (id) => {
					checkOwner();
					const deleted = this.rows.get(id)?.attributes.delete(key) ?? false;
					if (deleted) this.publishDevice(id);
					return deleted;
				},
				dispose: () => {
					dispose();
				}
			};
		}
		/**
		* Publish the latest status of one provider-owned connection in its bound device's directory entry.
		* @param peer - authenticated Peer whose binding owns these observations.
		* @param source - provider's source name. The Hub reserves dsh/admission and dsh/gateway.
		* @param open - called once at registration. Its stream must end pending reads on abort. Completion or failure withdraws its entry.
		* @returns a disposer that withdraws the entry immediately and waits for the stream to finish.
		*/
		registerPresence(peer, source, open) {
			this.available();
			const binding = this.peers.get(peer);
			if (!binding) throw new HarnessError("Device presence requires a bound Peer.", "DEVICE_HUB_UNBOUND");
			if (source === "dsh/admission" || source === "dsh/gateway") throw new HarnessError(`Device presence source "${source}" is reserved by the Hub.`, "DEVICE_HUB_RESERVED_SOURCE");
			const id = brandString(randomUUID());
			const controller = new AbortController();
			const signal = AbortSignal.any([controller.signal, binding.ended.signal]);
			const owner = this.ctx;
			const finished = Promise.withResolvers();
			const withdraw = () => {
				if (binding.states.delete(id)) this.publishDevice(binding.row.identity.id);
			};
			const dispose = owner.effect(() => () => {
				this.lifecycle.batch(() => {
					withdraw();
					controller.abort();
				});
				return finished.promise;
			}, "device-hub: provider presence");
			this.observers.add(finished.promise);
			(async () => {
				try {
					for await (const status of open(signal)) {
						signal.throwIfAborted();
						binding.states.set(id, {
							source,
							status,
							streamId: id
						});
						this.publishDevice(binding.row.identity.id);
					}
				} catch (error) {
					if (!signal.aborted) owner.logger.warn("Device presence source %s failed", source, error);
				} finally {
					this.lifecycle.batch(() => {
						withdraw();
						this.observers.delete(finished.promise);
						finished.resolve();
						dispose();
					});
				}
			})();
			return () => {
				dispose();
				return finished.promise;
			};
		}
		register(peer, login, source) {
			this.available();
			peer.signal.throwIfAborted();
			if (this.peers.has(peer)) throw new HarnessError("This Peer already has a device binding.", "DEVICE_HUB_DUPLICATE");
			const { lastKnownDeviceId, ...device } = login;
			if (device.loginAt !== void 0 && !Number.isFinite(device.loginAt)) throw new HarnessError("Device login time must be finite Unix milliseconds.", "DEVICE_HUB_INVALID_LOGIN_TIME");
			const admitted = {
				...device,
				...device.browser === void 0 ? {} : { browser: { ...device.browser } }
			};
			const previous = this.rows.get(device.id);
			const row = previous ?? newRow(device);
			const stop = () => {
				release();
			};
			const binding = {
				row,
				admitted,
				source,
				lastKnownDeviceId,
				observedGateway: false,
				ended: new AbortController(),
				stop,
				states: /* @__PURE__ */ new Map(),
				connections: 0
			};
			const release = this.ctx.effect(() => {
				this.attach(binding, row, device);
				this.peers.set(peer, binding);
				this.waitingForBinding.get(peer)?.abort();
				this.waitingForBinding.delete(peer);
				peer.signal.addEventListener("abort", stop, { once: true });
				return () => {
					peer.signal.removeEventListener("abort", stop);
					const current = binding.row;
					const deviceId = current.identity.id;
					current.bindings.delete(binding);
					this.peers.delete(peer);
					const events = [{
						type: "unbound",
						deviceId,
						peerId: peer.id
					}];
					if (current.bindings.size === 0) {
						if (binding.browserDetails) current.detachedBrowserDetails = mergeBrowserDetails(binding.browserDetails, current.detachedBrowserDetails);
						if (current.provisional && (!current.connected || this.hasListedPriorDevice(binding))) {
							this.rows.delete(deviceId);
							events.push({
								type: "removed",
								deviceId
							});
						} else this.trimIdleRows(events);
					}
					this.lifecycle.batch(() => {
						this.publishChanges(events, deviceId);
						binding.ended.abort();
					});
				};
			}, "device-hub: verified Peer");
			const events = [];
			if (this.lifecycle.observed) {
				if (previous === void 0) events.push({
					type: "added",
					device: info(row)
				});
				events.push({
					type: "bound",
					deviceId: device.id,
					peerId: peer.id
				});
			}
			this.publishChanges(events, device.id);
			return stop;
		}
		attach(binding, row, device) {
			row.identity = mergeIdentity(row.identity, device);
			if (binding.source === "provider") delete row.detachedBrowserDetails;
			if (device.loginAt !== void 0 && (row.lastLoginAt === void 0 || device.loginAt > row.lastLoginAt)) row.lastLoginAt = device.loginAt;
			row.login = Symbol();
			row.provisional &&= binding.source === "login" && binding.recognizedBy === void 0;
			row.bindings.add(binding);
			binding.row = row;
			this.rows.set(device.id, row);
			for (const withdraw of row.pending) withdraw();
		}
		/**
		* Read the public facts associated with the actual Peer instance.
		* @param peer - admitted Peer supplied by the Host.
		* @returns its device and presence, or undefined after unbinding.
		*/
		lookup(peer) {
			const binding = this.peers.get(peer);
			return binding && info(binding.row);
		}
		/**
		* Check for an open browser presence stream on this Peer.
		* @param peer - admitted Peer supplied by the Host.
		* @returns true while at least one tab reports presence on this binding.
		*/
		hasPresence(peer) {
			return (this.peers.get(peer)?.connections ?? 0) > 0;
		}
		/**
		* Read a current directory entry by ID, including pending and retained devices.
		* @param id - device ID in this Host's directory.
		* @returns the current device and its presence, or undefined when the ID is absent.
		*/
		get(id) {
			this.available();
			const row = this.rows.get(id);
			return row && info(row);
		}
		/**
		* Observe the current directory row for one ID and changes to its public fields.
		* @param id - ID to follow, including while the row is absent.
		* @param listener - receives a snapshot, followed by updates or removals. Callback failures are logged independently.
		* @returns an idempotent disposer. Unloading the caller or Hub also ends delivery.
		*/
		observeDevice(id, listener) {
			return this.lifecycle.observeDevice(this.ctx, id, listener, this.get(id));
		}
		/**
		* Observe every current row and subsequent changes to individual rows in commit order.
		* @param listener - receives an initial directory snapshot, then each updated or removed row. Failures are logged independently.
		* @returns an idempotent disposer. Unloading the caller or Hub also ends delivery.
		*/
		observeDirectory(listener) {
			this.available();
			return this.lifecycle.observeDirectory(this.ctx, listener, Array.from(this.rows.values(), info));
		}
		/**
		* Read all devices visible to the authenticated owner.
		* @param signal - current request cancellation.
		* @returns the Host instance, current rows and polling interval.
		*/
		list(signal) {
			this.available();
			signal.throwIfAborted();
			if (this.ctx.invocation?.peer.principal.kind !== "owner") throw new RemoteError("device-hub/owner-required", "An authenticated owner is required to list devices.", {});
			return {
				hostId: this.hostId,
				currentDeviceId: this.currentDevice(),
				devices: [...this.rows.values()].filter((row) => this.isListed(row)).map(info),
				pollIntervalMs: this.config.pollIntervalMs
			};
		}
		isListed(row) {
			if (row.login === "signed-out") return false;
			if (!row.provisional || row.bindings.size === 0) return true;
			for (const binding of row.bindings) if (!this.hasListedPriorDevice(binding)) return true;
			return false;
		}
		hasListedPriorDevice(binding) {
			const priorId = binding.lastKnownDeviceId;
			if (priorId === void 0) return false;
			const prior = this.rows.get(priorId);
			return prior !== void 0 && !prior.provisional && prior.login !== "signed-out";
		}
		/**
		* Hold Gateway presence for the authenticated Peer. A policy accepting client evidence advertises its source.
		* @param signal - aborts when the stream closes.
		* @returns the Host ID and recognition source after the provider binds this Peer, then updates when the policy changes.
		*/
		async *presence(signal) {
			this.available();
			signal.throwIfAborted();
			const peer = this.ctx.invocation?.peer;
			if (!peer) throw new RemoteError("device-hub/unbound", "This connection has no registered device.", {});
			const connection = AbortSignal.any([
				signal,
				peer.signal,
				this.lifetime.signal
			]);
			let binding;
			for (;;) {
				if (connection.aborted) return;
				binding = this.peers.get(peer);
				if (binding) break;
				let bound = this.waitingForBinding.get(peer);
				if (!bound) {
					bound = new AbortController();
					this.waitingForBinding.set(peer, bound);
				}
				const ready = AbortSignal.any([connection, bound.signal]);
				await new Promise((resolve) => {
					ready.addEventListener("abort", resolve, { once: true });
				});
				this.available();
			}
			const end = AbortSignal.any([connection, binding.ended.signal]);
			binding.connections++;
			binding.observedGateway = true;
			binding.row.connected = true;
			try {
				this.publishDevice(binding.row.identity.id);
				end.throwIfAborted();
				while (!end.aborted) {
					const changed = AbortSignal.any([end, this.recognitionChanged.signal]);
					const policy = this.recognition;
					const recognition = policy?.verify && binding.source === "login" && recognizesBinding(policy, binding) ? policy.source : null;
					yield {
						hostId: this.hostId,
						recognition
					};
					if (!changed.aborted) await new Promise((resolve) => {
						changed.addEventListener("abort", resolve, { once: true });
					});
				}
				this.available();
			} finally {
				binding.connections--;
				this.publishDevice(binding.row.identity.id);
			}
		}
		/**
		* Add browser-collected display fields to the caller's active login.
		* @param details - the display fields available to the current page.
		* @param signal - cancellation of the report before it changes the directory.
		*/
		reportBrowserDetails(details, signal) {
			this.available();
			signal.throwIfAborted();
			const peer = this.ctx.invocation?.peer;
			const binding = peer && this.peers.get(peer);
			if (!peer || !binding) throw new RemoteError("device-hub/unbound", "This connection has no registered device.", {});
			if (binding.source !== "login" || peer.interactions !== "answer" || binding.connections === 0) throw new RemoteError("device-hub/browser-report-unavailable", "Browser details require an interactive login with active presence.", {});
			const page = readBrowserDetailsReport(details);
			if (page === void 0) throw new RemoteError("device-hub/invalid-browser-report", "The browser display fields are invalid.", {});
			binding.browserDetails = mergeBrowserDetails(page, binding.browserDetails);
			this.publishDevice(binding.row.identity.id);
		}
		/**
		* Offer client-collected evidence to the active Host verifier for this authenticated Peer.
		* @param source - recognition source advertised by the directory.
		* @param evidence - JSON the selected policy validates before recognizing the device.
		* @param signal - cancellation of this report.
		* @returns once the verifier has finished and any recognized identity has been applied.
		*/
		async reportRecognition(source, evidence, signal) {
			this.available();
			signal.throwIfAborted();
			const peer = this.ctx.invocation?.peer;
			const binding = peer && this.peers.get(peer);
			if (!binding) throw new RemoteError("device-hub/unbound", "This connection has no registered device.", {});
			const policy = this.recognition;
			if (policy?.source !== source || !policy.verify || !recognizesBinding(policy, binding)) throw new RemoteError("device-hub/recognition-unavailable", "This recognition source does not accept client evidence.", {});
			if (binding.source === "provider") return;
			const verifying = AbortSignal.any([
				signal,
				binding.ended.signal,
				this.recognitionChanged.signal,
				this.lifetime.signal
			]);
			const key = await policy.verify(peer, evidence, verifying);
			if (this.recognition !== policy || this.peers.get(peer) !== binding) throw new RemoteError("device-hub/recognition-unavailable", "The recognition policy or Peer binding changed.", {});
			verifying.throwIfAborted();
			if (key !== void 0) this.identify(peer, binding, source, key);
		}
		identify(peer, binding, source, key) {
			if (binding.source === "provider") return;
			if (!key.length) throw new HarnessError("Device recognition requires a nonempty key.", "DEVICE_HUB_INVALID_RECOGNITION");
			const id = recognizedDeviceId(source, key);
			const previous = binding.row;
			if (binding.recognizedBy !== void 0 && previous.identity.id !== id) throw new RemoteError("device-hub/recognition-conflict", "This login already identifies another device.", {});
			binding.recognizedBy = source;
			if (previous.identity.id === id) {
				previous.provisional = false;
				return;
			}
			previous.bindings.delete(binding);
			const identity = {
				...binding.admitted,
				id
			};
			const existing = this.rows.get(id);
			const device = existing ?? newRow(identity);
			const retired = previous.provisional && previous.bindings.size === 0;
			if (retired) {
				this.rows.delete(previous.identity.id);
				this.mergeAttributes(device, previous);
			}
			device.connected ||= binding.observedGateway;
			this.attach(binding, device, identity);
			const events = [];
			if (existing === void 0 && this.lifecycle.observed) events.push({
				type: "added",
				device: info(device)
			});
			events.push({
				type: "identified",
				previousId: previous.identity.id,
				deviceId: id,
				peerId: peer.id
			});
			if (retired) events.push({
				type: "removed",
				deviceId: previous.identity.id
			});
			this.trimIdleRows(events);
			this.publishChanges(events, previous.identity.id, id);
		}
		mergeAttributes(device, login) {
			for (const [key, loginValue] of login.attributes) {
				const deviceValue = device.attributes.get(key);
				if (deviceValue === void 0) {
					device.attributes.set(key, loginValue);
					continue;
				}
				const merge = this.attributeOwners.get(key)?.merge;
				if (!merge) continue;
				try {
					const value = merge(structuredClone(deviceValue), structuredClone(loginValue));
					device.attributes.set(key, requireAttributeSnapshot(snapshotDeviceJson(value)));
				} catch (error) {
					this.ctx.logger.warn("Could not merge device attribute %s. The recognized device kept its value.", key, error);
				}
			}
		}
		available() {
			if (this.lifetime.signal.aborted) throw new RemoteError("device-hub/disposed", "The device directory is unavailable.", { retryAfterMs: this.config.pollIntervalMs });
		}
		publishDevice(id) {
			this.lifecycle.publishDevice(id, () => this.get(id));
		}
		publishChanges(events, ...ids) {
			if (!this.lifecycle.observed && !this.lifecycle.observesDevices) return;
			this.lifecycle.batch(() => {
				this.lifecycle.publish(events);
				if (!this.lifecycle.observesDevices) return;
				for (const event of events) if (event.type === "removed") ids.push(event.deviceId);
				for (const id of new Set(ids)) this.publishDevice(id);
			});
		}
		idleRows() {
			return Array.from(this.rows.values()).filter((row) => row.bindings.size === 0);
		}
		trimIdleRows(events) {
			const idle = this.idleRows();
			for (const row of idle.slice(0, Math.max(0, idle.length - this.config.maxDevices))) {
				this.rows.delete(row.identity.id);
				releaseRow(row);
				events.push({
					type: "removed",
					deviceId: row.identity.id
				});
			}
		}
	};
})();
//#endregion
export { DeviceHub as default };
