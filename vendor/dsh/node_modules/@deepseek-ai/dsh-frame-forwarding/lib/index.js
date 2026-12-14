import { createRequire } from "node:module";
import { totalmem } from "node:os";
import { Remote, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import z from "@deepseek-ai/schemastery";
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { randomUUID } from "node:crypto";
import { brandString } from "@deepseek-ai/dsh-brand";
import { assertNever } from "@deepseek-ai/dsh-util-values";
import { z as z$1 } from "zod";
//#region lib/types/config.js
/** Native receiver limits for the Desktop window. */
/** Validated receiver limits. */
const Config = z.object({
	maxFrames: z.natural().min(3).max(16).default(3),
	maxBytes: z.union([z.const("auto"), z.natural().min(4096)]).default("auto"),
	requestTimeoutMs: z.natural().min(1).max(2147483646).default(1e4),
	maxPendingRequests: z.natural().min(1).max(65536).default(128),
	maxQueuedEvents: z.natural().min(1).max(4096).default(256)
});
/**
* Resolve the window allocation budget for this machine.
* @param maxBytes - Configured budget.
* @param physicalMemory - Physical memory in bytes.
* @returns The budget in bytes: `auto` is half of physical memory and at least 256 MiB, and no budget exceeds physical
*   memory.
*/
function windowBudget(maxBytes, physicalMemory) {
	const requested = maxBytes === "auto" ? Math.max(256 * 1024 * 1024, Math.floor(physicalMemory / 2)) : maxBytes;
	return Math.min(requested, physicalMemory);
}
/**
* Handshake capabilities the receiver requires of producers, as declared in the addon build record; a
* protocol 1 addon built before transferable channels records none and does not load.
*/
const FRAME_FORWARDING_CAPABILITIES = ["transferable-tx", "producer-local-handles"];
/** Read `{ source, requestId?, error }` from the addon's event text; other text is a presentation failure. */
function presentationError({ connectionId, text }) {
	let fields;
	try {
		fields = JSON.parse(text);
	} catch {
		return {
			type: "presentation-error",
			connectionId,
			source: "presentation",
			text
		};
	}
	if (typeof fields !== "object" || fields === null || !("source" in fields) || !("error" in fields) || fields.source !== "producer" && fields.source !== "presentation" || typeof fields.error !== "string") return {
		type: "presentation-error",
		connectionId,
		source: "presentation",
		text
	};
	const requestId = "requestId" in fields && typeof fields.requestId === "string" ? { requestId: fields.requestId } : {};
	return {
		type: "presentation-error",
		connectionId,
		source: fields.source,
		...requestId,
		text: fields.error
	};
}
function recordCapabilities(record) {
	return "capabilities" in record && Array.isArray(record.capabilities) ? record.capabilities : void 0;
}
/**
* Load the receiver addon after checking the build record beside it.
* @param path - Desktop-owned addon file; its record has the same name with a `.json` extension.
* @returns Receiver operations; throws when the addon or its record is absent, or the record names another platform,
*   protocol version, or set of handshake capabilities.
*/
function loadFrameForwardingBindings(path) {
	if (!isAbsolute(path)) throw new Error("Desktop frame receiver path must be absolute");
	const record = JSON.parse(readFileSync(path.replace(/\.[^./\\]+$/u, ".json"), "utf8"));
	const platform = `${process.platform}-${process.arch}`;
	const capabilities = typeof record === "object" && record !== null ? recordCapabilities(record) : void 0;
	if (typeof record !== "object" || record === null || !("platform" in record) || record.platform !== platform || !("protocolVersion" in record) || record.protocolVersion !== 2 || capabilities === void 0 || JSON.stringify(capabilities) !== JSON.stringify(FRAME_FORWARDING_CAPABILITIES)) throw new Error(`Frame-forwarding receiver at ${path} was not built for ${platform} at protocol version ${String(2)} with ${FRAME_FORWARDING_CAPABILITIES.join(", ")}; install a compatible Desktop build`);
	const addon = createRequire(import.meta.url)(path);
	const budgets = /* @__PURE__ */ new WeakMap();
	return {
		createBudget(maxBytes) {
			const budget = Object.freeze({});
			budgets.set(budget, addon.createBudget(maxBytes));
			return budget;
		},
		createReceiver({ maxFrames, maxBytes, budget, displayAdapter, readbackTimeoutMs }, onEvent) {
			const allocation = budgets.get(budget);
			if (allocation === void 0) throw new TypeError("Receiver requires a budget from createBudget()");
			const { native, tx } = addon.create(maxFrames, maxBytes, (event) => {
				onEvent(event.type === "presentation-error" ? presentationError(event) : event);
			}, allocation, displayAdapter ?? "", readbackTimeoutMs);
			let closed;
			return {
				tx,
				send(connectionId, json) {
					addon.send(native, connectionId, json);
				},
				release(deliveryId) {
					return addon.release(native, deliveryId);
				},
				attachSink(rx, sink, timeoutMs) {
					addon.attachSink(native, rx, sink, timeoutMs);
				},
				setDeliverable(state) {
					addon.setDeliverable(native, state);
				},
				close() {
					return closed ??= addon.close(native);
				}
			};
		}
	};
}
//#endregion
//#region lib/types/host/validation.js
/** Validation of renderer viewports that enter the Host over Remote. */
const natural = z$1.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const positive = natural.min(1);
const viewport = z$1.object({
	version: natural,
	width: positive.max(16384),
	height: positive.max(16384),
	deviceScaleFactor: z$1.number().positive().max(16),
	visible: z$1.boolean()
});
/**
* Parse a viewport received over Remote; size is bounded before native allocation.
* @param value - Renderer-supplied value.
* @returns Validated physical dimensions and display state.
*/
function parseFrameForwardingViewport(value) {
	return viewport.parse(value);
}
//#endregion
//#region lib/types/host/forwarder.js
/**
* Host-side owner of frame-forwarding channels. Each channel's receiver hands accepted frames in native code to the
* native sink of Desktop's shared-texture service; this module attaches that sink and keeps each receiver's
* presentation gate current.
*/
/** The longest presentation deadline Desktop's native sink accepts. */
const maxPresentationTimeoutMs = 3e4;
function object(value) {
	if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Invalid frame-forwarding message");
	return value;
}
function errorOf(error) {
	return error instanceof Error ? error : new Error(String(error));
}
function text(value, fallback) {
	return typeof value === "string" ? value : fallback;
}
/** Channels, their producer connections, viewports, and the Desktop sink their receivers present frames through. */
var FrameForwarder = class {
	sharedTexture;
	loadBindings;
	limits;
	listeners;
	channels = /* @__PURE__ */ new Map();
	/** The window budget and its size, created when the first channel opens. */
	budget;
	bindings;
	/** The one outstanding `nativeSink` request. */
	sinkRequest;
	generation = 0;
	sequence = 0;
	operations = /* @__PURE__ */ new Set();
	resetting;
	/**
	* @param sharedTexture - Desktop's shared-texture service; its native sink receives every frame from the receiver
	*   addon, and its `adapterLuid` identifies Chromium's adapter on Windows.
	* @param loadBindings - Load the receiver addon; called at most once, on the first native operation.
	* @param limits - Receiver limits.
	* @param listeners - Channel events for the renderer and diagnostics for the Host log.
	*/
	constructor(sharedTexture, loadBindings, limits, listeners) {
		this.sharedTexture = sharedTexture;
		this.loadBindings = loadBindings;
		this.limits = limits;
		this.listeners = listeners;
	}
	async track(operation) {
		this.operations.add(operation);
		try {
			return await operation;
		} finally {
			this.operations.delete(operation);
		}
	}
	/** A packaged build verifies the addon; a development build without a C++ toolchain reports the receiver unavailable. */
	loaded() {
		if (this.bindings === void 0) try {
			this.bindings = { native: this.loadBindings() };
		} catch (error) {
			this.bindings = { error: errorOf(error) };
		}
		return this.bindings;
	}
	/**
	* Probe native frame support.
	* @returns Whether Desktop presents textures on this platform and the receiver addon loads.
	*/
	async capabilities() {
		if (process.platform !== "darwin" && process.platform !== "win32") return {
			supported: false,
			reason: "unsupported-platform"
		};
		const bindings = this.loaded();
		if ("error" in bindings) return {
			supported: false,
			reason: `receiver-unavailable: ${bindings.error.message}`
		};
		const desktop = await this.sharedTexture.capabilities(this.limits.requestTimeoutMs);
		if (!desktop.supported) return {
			supported: false,
			reason: desktop.reason ?? "desktop-shared-texture-unavailable"
		};
		return { supported: true };
	}
	/**
	* Open a channel with its own receiver under the window budget, attached to Desktop's native sink.
	* @returns The producer credential and the receive identity; rejects when Desktop provides no native sink.
	*/
	channel() {
		if (this.resetting !== void 0) return Promise.reject(/* @__PURE__ */ new Error("Native channels are closing"));
		return this.track(this.openChannel());
	}
	async openChannel() {
		const generation = this.generation;
		const { maxFrames, requestTimeoutMs } = this.limits;
		const bindings = this.loaded();
		if ("error" in bindings) throw new Error(`Frame-forwarding receiver is unavailable: ${bindings.error.message}`);
		const addon = bindings.native;
		const desktop = await this.sharedTexture.capabilities(this.limits.requestTimeoutMs);
		if (!desktop.supported) throw new Error(`Desktop shared textures are unavailable: ${desktop.reason ?? "unsupported"}`);
		const unavailable = (error) => new Error(`Desktop native frame submission is unavailable: ${errorOf(error).message}`, { cause: error });
		let sink;
		try {
			sink = await this.nativeSink();
		} catch (error) {
			throw unavailable(error);
		}
		const displayAdapter = await this.displayAdapter();
		if (generation !== this.generation) throw new Error("Native channel creation cancelled");
		if (this.budget === void 0) {
			const bytes = this.limits.maxBytes();
			this.budget = {
				native: addon.createBudget(bytes),
				bytes
			};
		}
		const rx = brandString(randomUUID());
		const receiver = addon.createReceiver({
			maxFrames,
			maxBytes: this.budget.bytes,
			budget: this.budget.native,
			displayAdapter,
			readbackTimeoutMs: requestTimeoutMs
		}, (event) => {
			const channel = this.channels.get(rx);
			if (channel !== void 0) this.receive(channel, event);
			else if (event.type === "frame") receiver.release(event.deliveryId);
		});
		try {
			receiver.attachSink(rx, sink, this.presentationTimeoutMs());
		} catch (error) {
			try {
				await receiver.close();
			} catch (closeError) {
				console.error("Native receiver teardown failed", closeError);
			}
			throw unavailable(error);
		}
		const channel = {
			rx,
			receiver,
			state: { state: "idle" },
			sequence: 0,
			connection: void 0,
			viewport: void 0,
			closing: void 0
		};
		this.channels.set(rx, channel);
		this.publish(channel, { state: "idle" });
		return {
			tx: brandString(receiver.tx),
			rx
		};
	}
	/**
	* Desktop's native sink of its current connection. Desktop's service keeps that connection and replaces it after a
	* disconnect, so every channel asks it; requests made while one is outstanding share that one.
	*/
	nativeSink() {
		return this.sinkRequest ??= this.sharedTexture.nativeSink(this.limits.requestTimeoutMs).finally(() => {
			this.sinkRequest = void 0;
		});
	}
	/** Deadline of each presentation through Desktop's sink: the request deadline, up to the sink's limit. */
	presentationTimeoutMs() {
		return Math.min(this.limits.requestTimeoutMs, maxPresentationTimeoutMs);
	}
	/**
	* A receiver delivered a frame to JavaScript, so it has no usable sink: request Desktop's current one unless a
	* request is outstanding, and attach it to every open channel. A failure is reported; the next such frame requests
	* again.
	*/
	refreshSink() {
		if (this.sinkRequest !== void 0 || this.resetting !== void 0) return;
		this.track(this.nativeSink().then((sink) => {
			for (const channel of this.channels.values()) {
				if (channel.closing !== void 0) continue;
				try {
					channel.receiver.attachSink(channel.rx, sink, this.presentationTimeoutMs());
				} catch (error) {
					this.warn(`Native channel could not attach Desktop's sink: ${errorOf(error).message}`);
				}
			}
		}, (error) => {
			this.warn(`Desktop native frame submission is unavailable: ${errorOf(error).message}`);
		}));
	}
	/**
	* Chromium's compositor adapter, null on macOS. Every Windows channel asks Desktop, whose answer follows the GPU
	* process across restarts; the LUID is spelled as the receiver names adapters.
	*/
	async displayAdapter() {
		if (process.platform !== "win32") return null;
		const luid = await this.sharedTexture.adapterLuid(this.limits.requestTimeoutMs);
		if (luid === null) throw new Error("Desktop shared textures are unavailable: Electron graphics adapter could not be identified");
		return luid;
	}
	/**
	* Report whether a channel still serves producers and its renderer.
	* @param rx - Channel identity.
	* @returns Whether the channel exists and is not closing.
	*/
	isOpen(rx) {
		const channel = this.channels.get(rx);
		return channel !== void 0 && channel.closing === void 0;
	}
	/**
	* Read every channel's latest published state, including channels still closing.
	* @returns One entry per channel, for a new renderer subscription.
	*/
	snapshot() {
		return [...this.channels.values()].map(({ rx, sequence, state }) => ({
			rx,
			sequence,
			channel: state
		}));
	}
	/**
	* Keep a renderer viewport for the channel and apply it to the channel's producer connection.
	* @param rx - Open channel.
	* @param value - Untrusted viewport from the renderer, validated here.
	* @returns The retained version for a stale submission, or the outcome of delivering a newer one. Producer refusal
	*   and acknowledgement timeout reject the request and leave the channel open.
	*/
	async setViewport(rx, value) {
		const channel = this.open(rx);
		const viewport = parseFrameForwardingViewport(value);
		if (channel.viewport !== void 0 && viewport.version <= channel.viewport.version) return {
			applied: false,
			reason: "stale-viewport",
			currentVersion: channel.viewport.version
		};
		channel.viewport = viewport;
		this.updateDeliverable(channel);
		const connection = channel.connection;
		if (connection === void 0) return {
			applied: false,
			reason: "no-producer"
		};
		await this.track(this.applyViewport(channel, connection, viewport));
		return {
			applied: true,
			connectionId: connection.id
		};
	}
	open(rx) {
		const channel = this.channels.get(rx);
		if (channel === void 0 || channel.closing !== void 0) throw new Error("Native channel is closed");
		return channel;
	}
	publish(channel, state) {
		channel.state = state;
		channel.sequence = ++this.sequence;
		this.notify({
			kind: "state",
			rx: channel.rx,
			sequence: channel.sequence,
			channel: state
		});
	}
	notify(event) {
		try {
			this.listeners.event(event);
		} catch (error) {
			console.error("Native channel event listener failed", error);
		}
	}
	warn(message) {
		try {
			this.listeners.warn(message);
		} catch (error) {
			console.error("Native channel warning listener failed", error);
		}
	}
	/** Publish the current connection's state; a closing channel has already ended its connection. */
	publishConnected(channel, connection) {
		const { id, confirmed } = connection;
		this.publish(channel, {
			state: "connected",
			connectionId: id,
			...confirmed === void 0 ? {} : { viewportVersion: confirmed }
		});
	}
	/** Send one viewport to a connection; the request is bound to that connection and fails when it ends. */
	applyViewport(channel, connection, viewport) {
		if (connection.pending.size >= this.limits.maxPendingRequests) return Promise.reject(/* @__PURE__ */ new Error("Native control queue is full"));
		const requestId = randomUUID();
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				connection.pending.delete(requestId);
				reject(/* @__PURE__ */ new Error("Native producer acknowledgement timed out"));
			}, this.limits.requestTimeoutMs);
			connection.pending.set(requestId, {
				resolve,
				reject,
				timer
			});
			try {
				channel.receiver.send(connection.id, JSON.stringify({
					type: "viewport",
					viewport,
					requestId
				}));
			} catch {
				clearTimeout(timer);
				connection.pending.delete(requestId);
				reject(/* @__PURE__ */ new Error("Native channel is closed"));
			}
		});
	}
	settle(connection, requestId, error) {
		if (typeof requestId !== "string") return;
		const pending = connection.pending.get(requestId);
		if (pending === void 0) return;
		connection.pending.delete(requestId);
		clearTimeout(pending.timer);
		if (error === void 0) pending.resolve();
		else pending.reject(error);
	}
	end(connection, error) {
		for (const pending of connection.pending.values()) {
			clearTimeout(pending.timer);
			pending.reject(error());
		}
		connection.pending.clear();
	}
	closeOnEvent(channel, cause, reason) {
		this.closeChannel(channel, cause, reason).catch((error) => {
			console.error("Native receiver teardown failed", error);
		});
	}
	receive(channel, event) {
		switch (event.type) {
			case "connected": {
				if (channel.closing !== void 0) return;
				if (channel.connection !== void 0) {
					this.closeOnEvent(channel, "failed", "Native channel received an unexpected second producer");
					return;
				}
				const connection = {
					id: event.connectionId,
					confirmed: void 0,
					pending: /* @__PURE__ */ new Map()
				};
				channel.connection = connection;
				this.updateDeliverable(channel);
				this.publishConnected(channel, connection);
				const viewport = channel.viewport;
				if (viewport !== void 0) this.track(this.applyViewport(channel, connection, viewport)).catch((error) => {
					if (channel.closing === void 0) this.warn(`Native initial viewport apply failed: ${errorOf(error).message}`);
				});
				return;
			}
			case "message":
				this.message(channel, event.connectionId, event.text);
				return;
			case "frame":
				channel.receiver.release(event.deliveryId);
				this.refreshSink();
				return;
			case "presentation-error":
				this.notify({
					kind: "error",
					rx: channel.rx,
					connectionId: event.connectionId,
					source: event.source,
					...event.requestId === void 0 ? {} : { requestId: event.requestId },
					error: event.text
				});
				return;
			case "presentation-invalidated":
				this.closeOnEvent(channel, "lost", "Desktop invalidated a presented frame");
				return;
			case "disconnected": {
				if (channel.closing !== void 0 || channel.connection?.id !== event.connectionId) return;
				if (event.text !== void 0) this.warn(`Native producer ${String(event.connectionId)} disconnected: ${event.text}`);
				const cause = event.text === void 0 ? "closed" : "failed";
				const reason = event.text === void 0 ? "Native producer disconnected" : `Native producer disconnected: ${event.text}`;
				this.closeOnEvent(channel, cause, reason);
				return;
			}
			case "drained": return;
			case "drain-blocked":
				this.warn(`Native producer ${String(event.connectionId)} drain is blocked: ${event.text}`);
				return;
			case "rejected":
				this.warn(`Native producer refused: ${event.text}`);
				return;
			case "failed":
				this.closeOnEvent(channel, "failed", `Native channel failed: ${event.text}`);
				return;
			/* v8 ignore next -- The addon event union is exhausted above. */
			default: return assertNever(event);
		}
	}
	/** Control messages only affect the channel's single connection while open. */
	message(channel, connectionId, json) {
		const connection = channel.connection;
		if (channel.closing !== void 0 || connection?.id !== connectionId) return;
		let message;
		try {
			message = object(JSON.parse(json));
		} catch {
			this.notify({
				kind: "error",
				rx: channel.rx,
				connectionId,
				source: "producer",
				error: "Native producer sent an invalid control message"
			});
			return;
		}
		switch (message.type) {
			case "viewport-applied": {
				const version = message.version;
				if (typeof version === "number" && Number.isSafeInteger(version) && version > (connection.confirmed ?? -1)) {
					connection.confirmed = version;
					this.publishConnected(channel, connection);
				}
				this.settle(connection, message.requestId);
				return;
			}
			case "viewport-rejected":
				this.settle(connection, message.requestId, new Error(text(message.error, "Native producer rejected viewport")));
				return;
			case "error":
				this.notify({
					kind: "error",
					rx: channel.rx,
					connectionId,
					source: "producer",
					error: text(message.message, "Native producer failed")
				});
				return;
			default:
		}
	}
	/**
	* Push the receiver's presentation gate: frames of the channel's connection while the latest viewport is
	* visible, up to that viewport's version. The gate moves before the viewport is sent, so it admits a frame of the
	* new generation even when that frame reaches the receiver before JavaScript handles the acknowledgement. Earlier
	* generations pass because frames still in flight can follow a newer viewport; Desktop Main and the receive channel
	* release generations outside their render windows.
	*/
	updateDeliverable(channel) {
		const { connection, viewport } = channel;
		channel.receiver.setDeliverable(channel.closing === void 0 && connection !== void 0 && viewport !== void 0 ? {
			connectionId: connection.id,
			visible: viewport.visible,
			maxGeneration: viewport.version
		} : null);
	}
	/** The receiver stops before the first await, so a frame released after this call returns no credit. */
	async closeChannel(channel, cause, reason) {
		if (channel.closing !== void 0) return channel.closing;
		channel.receiver.setDeliverable(null);
		const closing = channel.receiver.close();
		channel.closing = closing;
		if (channel.connection !== void 0) this.end(channel.connection, () => /* @__PURE__ */ new Error("Native channel closed"));
		this.publish(channel, {
			state: "closed",
			cause,
			reason
		});
		try {
			await closing;
		} finally {
			this.channels.delete(channel.rx);
		}
	}
	/**
	* Close a channel permanently.
	* @param rx - Owned channel; an unknown channel is already closed.
	* @returns Completion of native resource and connection teardown.
	*/
	close(rx) {
		const channel = this.channels.get(rx);
		return channel === void 0 ? Promise.resolve() : this.closeChannel(channel, "closed", "Native channel closed");
	}
	/** Close every channel; presented textures stay owned by the renderer until Desktop settles them.
	* @returns Completion of native I/O teardown.
	*/
	closeAll() {
		return this.resetting ??= (async () => {
			this.generation++;
			const closures = await Promise.allSettled([...this.channels.keys()].map((rx) => this.close(rx)));
			await Promise.allSettled([...this.operations]);
			const failures = closures.filter((result) => result.status === "rejected").map((result) => result.reason);
			if (failures.length > 0) throw new AggregateError(failures, "Native receiver cleanup failed");
		})().finally(() => {
			this.resetting = void 0;
		});
	}
};
//#endregion
//#region lib/types/index.js
/**
* Native frame forwarding for Host plugins: channels whose producers present frames in the Desktop renderer through
* Desktop's shared-texture service. Consumers open channels and hand their credentials to producers through the
* `frameForwarding` service; the renderer applies viewports and follows channel states through the `frameForwarding`
* Remote namespace.
*/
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
/**
* Merge the closures the unread events still carry for channels absent from the forwarder's snapshot. Only the newest
* `maxClosed` of them are kept, so an unread queue never grows the snapshot without bound; the renderer reports an
* older closure it knew of as vanished.
* @param unread - Queued events, including earlier snapshots.
* @param channels - The forwarder's current channels, all of which are kept.
* @param maxClosed - Maximum closures of forgotten channels to keep.
* @returns The snapshot entries, one per channel: the current channels, then the kept closures in publication order.
*/
function compact(unread, channels, maxClosed) {
	const current = new Set(channels.map((entry) => entry.rx));
	const closures = /* @__PURE__ */ new Map();
	for (const event of unread) {
		const entries = event.kind === "snapshot" ? event.channels : event.kind === "state" ? [{
			rx: event.rx,
			sequence: event.sequence,
			channel: event.channel
		}] : [];
		for (const entry of entries) {
			if (entry.channel.state !== "closed" || current.has(entry.rx)) continue;
			const known = closures.get(entry.rx);
			if (known === void 0 || known.sequence < entry.sequence) closures.set(entry.rx, entry);
		}
	}
	const forgotten = [...closures.values()].sort((a, b) => a.sequence - b.sequence);
	return [...channels, ...forgotten.slice(Math.max(0, forgotten.length - maxClosed))];
}
let FrameForwarding = (() => {
	let _classSuper = TypertRemoteService;
	let _instanceExtraInitializers = [];
	let _viewport_decorators;
	let _events_decorators;
	return class FrameForwarding extends _classSuper {
		static {
			const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
			_viewport_decorators = [Remote];
			_events_decorators = [Remote({ mode: "stream" })];
			__esDecorate(this, null, _viewport_decorators, {
				kind: "method",
				name: "viewport",
				static: false,
				private: false,
				access: {
					has: (obj) => "viewport" in obj,
					get: (obj) => obj.viewport
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _events_decorators, {
				kind: "method",
				name: "events",
				static: false,
				private: false,
				access: {
					has: (obj) => "events" in obj,
					get: (obj) => obj.events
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
		static Config = Config;
		/** The forwarder over the claimed Desktop shared textures; absent while frame forwarding holds no claim. */
		forwarder;
		/** Why no forwarder exists: Desktop provides no shared textures, or another consumer holds their claim. */
		unavailable = "desktop-shared-texture-unavailable";
		/** Disposers of the effects that bind each open channel to the scope that opened it. */
		owners = /* @__PURE__ */ new Map();
		subscriber;
		/**
		* @param ctx - Host scope; Desktop's `sharedTexture` service is claimed whenever it is provided.
		* @param config - Receiver limits.
		*/
		constructor(ctx, config) {
			super(ctx, "frameForwarding");
			this.config = config;
			const maxBytes = () => {
				const physicalMemory = totalmem();
				const bytes = windowBudget(config.maxBytes, physicalMemory);
				if (config.maxBytes !== "auto" && bytes < config.maxBytes) ctx.logger.warn(`Frame forwarding maxBytes ${config.maxBytes} exceeds the ${physicalMemory} bytes of physical memory; the window budget is ${bytes} bytes.`);
				return bytes;
			};
			ctx.inject(["sharedTexture", "desktopFrameReceiver"], (scope) => {
				scope.effect(() => {
					let claim;
					try {
						claim = scope.sharedTexture.claim();
					} catch (error) {
						ctx.logger.warn(error);
						this.unavailable = "desktop-shared-texture-claimed";
						return () => {
							this.unavailable = "desktop-shared-texture-unavailable";
						};
					}
					const { maxFrames, requestTimeoutMs, maxPendingRequests } = config;
					const forwarder = new FrameForwarder(claim, () => loadFrameForwardingBindings(scope.desktopFrameReceiver.path), {
						maxFrames,
						maxBytes,
						requestTimeoutMs,
						maxPendingRequests
					}, {
						event: (event) => {
							this.publish(event, forwarder);
							if (event.kind === "state" && event.channel.state === "closed") this.disown(event.rx);
						},
						warn: (message) => {
							ctx.logger.warn(message);
						}
					});
					this.forwarder = forwarder;
					return async () => {
						this.forwarder = void 0;
						for (const dispose of [...this.owners.values()]) dispose();
						try {
							await forwarder.closeAll();
						} catch (error) {
							ctx.logger.warn(error);
						} finally {
							claim.release();
						}
					};
				});
			});
			ctx.effect(() => () => {
				this.endSubscriber();
			});
		}
		missingReceiver() {
			return Boolean(this.ctx.get("sharedTexture")) && !this.ctx.get("desktopFrameReceiver");
		}
		frames() {
			if (this.forwarder !== void 0) return this.forwarder;
			if (this.missingReceiver()) throw new Error("Desktop frame receiver is unavailable.");
			throw new Error(this.unavailable === "desktop-shared-texture-claimed" ? "Desktop shared textures are claimed by another consumer." : "Desktop shared textures are unavailable.");
		}
		/**
		* A queued state is superseded by a newer state of its channel, so the queue keeps the latest state per channel.
		* Beyond the limit the unread events become one snapshot of every channel, which keeps each channel's latest state
		* and drops unread frame errors. The forwarder forgets a channel once its closure completes, so an unread closure of
		* a forgotten channel moves into the snapshot; at most the newest `maxQueuedEvents` such closures do, so the
		* snapshot stays bounded by the open channels however many channels close unread. The first snapshot never waits
		* here: the stream takes it on its first read.
		*/
		publish(event, forwarder) {
			const subscriber = this.subscriber;
			if (subscriber === void 0 || subscriber.ended) return;
			const { events } = subscriber;
			if (event.kind === "state") {
				const index = events.findIndex((queued) => queued.kind === "state" && queued.rx === event.rx);
				if (index >= 0) events.splice(index, 1);
			}
			const { maxQueuedEvents } = this.config;
			if (events.length >= maxQueuedEvents) events.splice(0, events.length, {
				kind: "snapshot",
				channels: compact(events, forwarder.snapshot(), maxQueuedEvents)
			});
			else events.push(event);
			subscriber.wake?.();
		}
		/** A channel the forwarder closed itself, after a lost frame or a failed receiver, no longer binds its opening scope. */
		disown(rx) {
			const owner = this.owners.get(rx);
			if (owner === void 0) return;
			Promise.resolve(owner()).catch(() => {});
		}
		endSubscriber() {
			const subscriber = this.subscriber;
			this.subscriber = void 0;
			if (subscriber === void 0) return;
			subscriber.ended = true;
			subscriber.wake?.();
		}
		async capabilities() {
			if (this.forwarder === void 0) return {
				supported: false,
				reason: this.missingReceiver() ? "receiver-unavailable" : this.unavailable
			};
			return this.forwarder.capabilities();
		}
		async channel() {
			const forwarder = this.frames();
			const channel = await forwarder.channel();
			const { rx } = channel;
			try {
				const dispose = this.ctx.effect(() => () => {
					this.owners.delete(rx);
					return this.forwarder?.close(rx);
				}, "frameForwarding.channel()");
				this.owners.set(rx, dispose);
			} catch (error) {
				await forwarder.close(rx);
				throw error;
			}
			return channel;
		}
		isOpen(rx) {
			return this.forwarder?.isOpen(rx) ?? false;
		}
		async close(rx) {
			const owner = this.owners.get(rx);
			if (owner !== void 0) await owner();
			else await this.forwarder?.close(rx);
		}
		/**
		* Keep the renderer's physical viewport for a channel and apply it to the channel's producer connection; if submitted
		* before the producer connects, it is applied on connection before its frames are delivered.
		* @param rx - A channel the renderer consumes.
		* @param viewport - Physical pixel size, scale, and visibility with a strictly increasing version.
		* @returns The acknowledging connection, the Host's retained version for a stale submission, or why no producer acknowledged it.
		*/
		async viewport(rx, viewport) {
			return this.frames().setViewport(rx, viewport);
		}
		/**
		* Deliver channel states and frame errors to the current renderer, starting with a snapshot of every channel.
		* Each subscription replaces the previous one.
		* @param signal - Subscriber lifetime.
		* @returns The snapshot, then states and errors until replacement, cancellation, or disposal.
		*/
		async *events(signal) {
			this.endSubscriber();
			const subscriber = {
				events: [{
					kind: "snapshot",
					channels: this.forwarder?.snapshot() ?? []
				}],
				wake: void 0,
				ended: false
			};
			this.subscriber = subscriber;
			const abort = () => {
				subscriber.wake?.();
			};
			signal.addEventListener("abort", abort, { once: true });
			try {
				while (!signal.aborted && !subscriber.ended) {
					const next = subscriber.events.shift();
					if (next !== void 0) {
						yield next;
						continue;
					}
					await new Promise((resolve) => {
						subscriber.wake = resolve;
					});
					subscriber.wake = void 0;
				}
			} finally {
				signal.removeEventListener("abort", abort);
				if (this.subscriber === subscriber) this.subscriber = void 0;
			}
		}
	};
})();
//#endregion
export { FrameForwarding as default };
