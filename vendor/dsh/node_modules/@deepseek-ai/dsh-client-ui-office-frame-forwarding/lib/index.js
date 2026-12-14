import { randomUUID } from "node:crypto";
import { extname } from "node:path";
import { Remote, RemoteError, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import { brandString } from "@deepseek-ai/dsh-brand";
import { assertNever } from "@deepseek-ai/dsh-util-values";
import z from "@deepseek-ai/schemastery";
//#region lib/types/channel.js
/** Single-consumer queue that turns Host callbacks into a Remote stream. */
/** Items pushed before iteration are retained; pushes after the stream ends are ignored. */
var AsyncChannel = class {
	items = [];
	waiter;
	done = false;
	failure;
	/**
	* Queue one item unless the stream has ended.
	* @param item - Next stream item.
	*/
	push(item) {
		if (this.done) return;
		this.items.push(item);
		this.waiter?.();
	}
	/** End the stream after already queued items. */
	end() {
		this.done = true;
		this.waiter?.();
	}
	/**
	* End the stream with a rejection unless it has already ended.
	* @param error - Rejection delivered after already queued items.
	*/
	fail(error) {
		if (this.done) return;
		this.failure = { error };
		this.end();
	}
	/**
	* Deliver queued items until the stream ends, fails, or its consumer cancels.
	* @param signal - Consumer lifetime; cancellation ends the stream.
	* @param closed - Runs once after the consumer stops reading.
	* @returns The single iteration of this channel.
	*/
	async *iterate(signal, closed = () => {}) {
		const abort = () => {
			this.end();
		};
		signal.addEventListener("abort", abort, { once: true });
		if (signal.aborted) this.end();
		try {
			while (true) {
				const next = this.items.shift();
				if (next !== void 0) {
					yield next;
					continue;
				}
				if (this.failure !== void 0) throw this.failure.error;
				if (this.done) return;
				await new Promise((resolve) => {
					this.waiter = resolve;
				});
				this.waiter = void 0;
			}
		} finally {
			signal.removeEventListener("abort", abort);
			this.end();
			closed();
		}
	}
};
//#endregion
//#region lib/types/config.js
/** Desktop-local preview engine limits. */
function fraction() {
	return z.transform(z.number().min(0).max(1), (value, options) => {
		if (!Number.isFinite(value)) throw new z.ValidationError("Expected a finite fraction from 0 to 1.", options);
		return value;
	});
}
/** Validated deployment settings for read-only native preview. */
const Config = z.object({
	overscanViewports: fraction().default(.5),
	reanchorHysteresis: fraction().default(.25),
	zoomSettleMs: z.natural().max(2147483646).default(120),
	creditRetryLimit: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(3),
	maxPagePreviewBytes: z.natural().min(1024 * 1024).max(512 * 1024 * 1024).default(32 * 1024 * 1024),
	renderBackend: z.union(["ganesh", "graphite"]).default("ganesh"),
	presentationFrameRate: z.natural().min(1).max(240).default(60),
	maxDocumentBytes: z.natural().min(1).max(256 * 1024 * 1024).default(64 * 1024 * 1024),
	orphanRetentionMs: z.natural().min(1).max(2147483647).default(6e4),
	operationTimeoutMs: z.natural().min(1e3).max(3e5).default(3e4),
	channelConnectTimeoutMs: z.natural().min(1).max(299999).default(1e4),
	frameTimeoutMs: z.natural().min(1).max(2147483646).default(1e4),
	automaticReconnects: z.natural().max(16).default(1),
	automaticReconnectWindowMs: z.natural().min(1e3).max(864e5).default(6e5)
});
//#endregion
//#region lib/types/render-limits.js
/** Shared native pixel bounds for Office Host validation and Client sizing. */
/** Kit's fixed per-axis pixel limit; applies to frame surfaces, page previews and slideshow images. */
const MAX_OFFICE_PIXEL_DIMENSION = 4096;
//#endregion
//#region lib/types/index.js
/** Default Desktop Office preview: native document sessions, shared frame views, and their Remote operations. */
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
const SELECTION_COMMANDS = new Set([
	"SelectAll",
	"GoToStartOfDoc",
	"GoToEndOfDoc",
	"GoToCell",
	"Copy"
]);
const NAVIGATION_KEYS = new Set([
	1024,
	1025,
	1026,
	1027,
	1028,
	1029,
	1030,
	1031,
	1281,
	1282
]);
/**
* Validate a renderer-supplied coordinate or counter.
* @param value - Number decoded from the Remote request.
* @param minimum - Inclusive lower bound.
* @param maximum - Inclusive upper bound.
* @returns The bounded safe integer.
*/
function integer(value, minimum = 0, maximum = 2147483647) {
	if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new Error("Invalid Office coordinate.");
	return value;
}
function rectangle(value) {
	return {
		x: integer(value.x),
		y: integer(value.y),
		width: integer(value.width, 1),
		height: integer(value.height, 1)
	};
}
/** Validate the backend reported across the Kit process boundary before exposing native geometry. */
function documentInfo(value) {
	const { renderBackend } = value;
	if (renderBackend !== "ganesh" && renderBackend !== "graphite") throw new Error("Native Office requires GPU rendering.");
	return {
		...value,
		renderBackend
	};
}
let OfficePreview = (() => {
	let _classSuper = TypertRemoteService;
	let _instanceExtraInitializers = [];
	let _availability_decorators;
	let _open_decorators;
	let _events_decorators;
	let _retain_decorators;
	let _info_decorators;
	let _viewport_decorators;
	let _part_decorators;
	let _paint_decorators;
	let _pagePreview_decorators;
	let _values_decorators;
	let _presentation_decorators;
	let _selection_decorators;
	let _command_decorators;
	let _input_decorators;
	let _reconnect_decorators;
	let _release_decorators;
	return class OfficePreview extends _classSuper {
		static {
			const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
			_availability_decorators = [Remote];
			_open_decorators = [Remote({ mode: "stream" })];
			_events_decorators = [Remote({ mode: "stream" })];
			_retain_decorators = [Remote({ mode: "stream" })];
			_info_decorators = [Remote];
			_viewport_decorators = [Remote];
			_part_decorators = [Remote];
			_paint_decorators = [Remote];
			_pagePreview_decorators = [Remote];
			_values_decorators = [Remote];
			_presentation_decorators = [Remote];
			_selection_decorators = [Remote];
			_command_decorators = [Remote];
			_input_decorators = [Remote];
			_reconnect_decorators = [Remote];
			_release_decorators = [Remote];
			__esDecorate(this, null, _availability_decorators, {
				kind: "method",
				name: "availability",
				static: false,
				private: false,
				access: {
					has: (obj) => "availability" in obj,
					get: (obj) => obj.availability
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _open_decorators, {
				kind: "method",
				name: "open",
				static: false,
				private: false,
				access: {
					has: (obj) => "open" in obj,
					get: (obj) => obj.open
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
			__esDecorate(this, null, _retain_decorators, {
				kind: "method",
				name: "retain",
				static: false,
				private: false,
				access: {
					has: (obj) => "retain" in obj,
					get: (obj) => obj.retain
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _info_decorators, {
				kind: "method",
				name: "info",
				static: false,
				private: false,
				access: {
					has: (obj) => "info" in obj,
					get: (obj) => obj.info
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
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
			__esDecorate(this, null, _part_decorators, {
				kind: "method",
				name: "part",
				static: false,
				private: false,
				access: {
					has: (obj) => "part" in obj,
					get: (obj) => obj.part
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _paint_decorators, {
				kind: "method",
				name: "paint",
				static: false,
				private: false,
				access: {
					has: (obj) => "paint" in obj,
					get: (obj) => obj.paint
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _pagePreview_decorators, {
				kind: "method",
				name: "pagePreview",
				static: false,
				private: false,
				access: {
					has: (obj) => "pagePreview" in obj,
					get: (obj) => obj.pagePreview
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _values_decorators, {
				kind: "method",
				name: "values",
				static: false,
				private: false,
				access: {
					has: (obj) => "values" in obj,
					get: (obj) => obj.values
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _presentation_decorators, {
				kind: "method",
				name: "presentation",
				static: false,
				private: false,
				access: {
					has: (obj) => "presentation" in obj,
					get: (obj) => obj.presentation
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _selection_decorators, {
				kind: "method",
				name: "selection",
				static: false,
				private: false,
				access: {
					has: (obj) => "selection" in obj,
					get: (obj) => obj.selection
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _command_decorators, {
				kind: "method",
				name: "command",
				static: false,
				private: false,
				access: {
					has: (obj) => "command" in obj,
					get: (obj) => obj.command
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _input_decorators, {
				kind: "method",
				name: "input",
				static: false,
				private: false,
				access: {
					has: (obj) => "input" in obj,
					get: (obj) => obj.input
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _reconnect_decorators, {
				kind: "method",
				name: "reconnect",
				static: false,
				private: false,
				access: {
					has: (obj) => "reconnect" in obj,
					get: (obj) => obj.reconnect
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _release_decorators, {
				kind: "method",
				name: "release",
				static: false,
				private: false,
				access: {
					has: (obj) => "release" in obj,
					get: (obj) => obj.release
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
		static inject = ["fs", "sandboxPolicy"];
		static Config = Config;
		documents = /* @__PURE__ */ new Map();
		subscribers = /* @__PURE__ */ new Set();
		/** The last queued operation of each document view, by tab and address. */
		queues = /* @__PURE__ */ new Map();
		/** In-flight `officeKit.openDocument` calls, including timed-out opens awaiting late teardown. */
		pendingOpens = /* @__PURE__ */ new Set();
		/** Cached runtime probe for the active `officeKit` provider instance; replaced if `officeKit` reloads. */
		nativeRuntime;
		nativeFrames;
		stopped = false;
		/**
		* @param ctx - Desktop Host scope.
		* @param config - Native preview resource and operation limits.
		*/
		constructor(ctx, config) {
			super(ctx, "officePreview");
			this.config = config;
			if (config.channelConnectTimeoutMs >= config.operationTimeoutMs) throw new Error("Office channelConnectTimeoutMs must be shorter than operationTimeoutMs.");
			ctx.effect(() => async () => {
				this.stopped = true;
				for (const subscriber of this.subscribers) subscriber.end();
				await Promise.all(this.queues.values());
				await Promise.all(this.pendingOpens);
				const results = await Promise.allSettled([...this.documents.values()].map((record) => this.closeDocument(record)));
				for (const result of results) if (result.status === "rejected") this.ctx.logger.warn(result.reason);
				this.documents.clear();
			});
		}
		/** The frame-forwarding service; its `capabilities()` report whether this Host can present frames. */
		frames() {
			const frames = this.ctx.get("frameForwarding");
			if (frames === void 0) throw new Error("Frame forwarding is unavailable.");
			return frames;
		}
		/**
		* Decide whether this Host offers native preview through the current `officeKit` and `frameForwarding` providers.
		* Desktop can stop presenting native frames later, after Chromium stops compositing on the GPU; opening a channel
		* then fails, and {@link reconnect} reports it.
		* @returns The active `officeKit` service when native preview is available, otherwise `undefined`.
		*/
		async nativeEngine() {
			const kit = this.ctx.get("officeKit");
			if (kit === void 0) return void 0;
			const frames = this.ctx.get("frameForwarding");
			if (frames === void 0) return void 0;
			if (this.nativeRuntime?.kit !== kit) {
				const supported = kit.discoverRuntime().then((runtime) => runtime !== void 0 && runtime.backend === "native" && runtime.nativePreview);
				this.nativeRuntime = {
					kit,
					supported
				};
				supported.catch(() => {
					if (this.nativeRuntime?.supported === supported) this.nativeRuntime = void 0;
				});
			}
			if (!await this.nativeRuntime.supported) return void 0;
			this.nativeFrames ??= frames.capabilities().then((capabilities) => {
				if (!capabilities.supported) this.ctx.logger.warn("Native Office preview is unavailable: %s", capabilities.reason ?? "frame forwarding is unsupported");
				return capabilities.supported;
			}, (error) => {
				this.ctx.logger.warn("Native Office preview is unavailable: %s", error instanceof Error ? error.message : String(error));
				return false;
			});
			return await this.nativeFrames ? kit : void 0;
		}
		/**
		* Report whether documents of the connected workspace render natively on this Host.
		* @returns `local` when a native runtime, Desktop frame forwarding, and the workspace files share this Host.
		*/
		async availability() {
			return { local: this.ctx.fs.processPathFromHostPath(this.ctx.sandboxPolicy.workspaceRoot) !== void 0 && await this.nativeEngine() !== void 0 };
		}
		/**
		* Open a Session file, or reattach the document already bound to this view.
		* @param workspaceFileScope - Session workspace root resolved from the Session identity on the wire.
		* @param request - View identity and file path.
		* @param signal - Stops progress delivery. An admitted open waits for a renderer lease until its grace period expires.
		* @returns Loading stages followed by the opened document.
		*/
		open(workspaceFileScope, request, signal) {
			const channel = new AsyncChannel();
			const key = JSON.stringify([request.address, request.owner]);
			this.enqueue(key, () => this.openDocument(workspaceFileScope, request, key, (stage) => {
				channel.push({
					kind: "stage",
					stage
				});
			})).then((document) => {
				channel.push({
					kind: "opened",
					document
				});
				channel.end();
			}, (error) => {
				channel.fail(error);
			});
			return channel.iterate(signal);
		}
		/**
		* Observe engine callbacks and failures independently of document ownership.
		* @param signal - Subscriber lifetime.
		* @returns Live notifications until cancellation or disposal.
		*/
		events(signal) {
			const channel = new AsyncChannel();
			this.subscribers.add(channel);
			return channel.iterate(signal, () => {
				this.subscribers.delete(channel);
			});
		}
		/**
		* Retain an open document for this renderer and synchronize its slideshow on reattachment.
		* @param documentId - Host-issued identity returned by open.
		* @param clientId - Stable across carrier reconnects within one renderer.
		* @param signal - Losing this lease starts the document's orphan grace period.
		* @returns Current slideshow state followed by changes until release, replacement or disconnection.
		*/
		async *retain(documentId, clientId, signal) {
			const channel = new AsyncChannel();
			const record = await this.operate(documentId, async (record) => {
				signal.throwIfAborted();
				if (record.clientId !== void 0 && record.clientId !== clientId && record.presentation !== void 0) {
					if (!record.presentation.ended) await record.document.presentation({ action: "stop" });
					record.presentation = void 0;
				}
				clearTimeout(record.orphanTimer);
				delete record.orphanTimer;
				record.lease?.end();
				record.lease = channel;
				record.clientId = clientId;
				channel.push(record.presentation === void 0 ? {} : { presentation: record.presentation });
				return record;
			});
			yield* channel.iterate(signal, () => {
				if (record.lease !== channel) return;
				delete record.lease;
				this.scheduleOrphan(record);
			});
		}
		/**
		* Read status and current geometry.
		* @param documentId - Open document.
		* @returns Status, plus geometry unless the renderer failed.
		*/
		info(documentId) {
			return this.operate(documentId, async (record) => {
				if (record.failed !== void 0) return this.status(record);
				return {
					...this.status(record),
					info: documentInfo(await record.document.getInfo())
				};
			}, { allowFailed: true });
		}
		/**
		* Set the visible area used by native input and drawing.
		* @param documentId - Open document.
		* @param viewport - Visible twip area and the render window's physical-pixel/twip ratio, including render DPR.
		* @returns Document status.
		*/
		viewport(documentId, viewport) {
			return this.operate(documentId, async (record) => {
				const value = {
					...rectangle(viewport),
					pixelSize: integer(viewport.pixelSize, 1, 65536),
					twipSize: integer(viewport.twipSize, 1, 1e6)
				};
				await record.document.setViewport(value);
				return this.status(record);
			});
		}
		/**
		* Select a sheet or slide.
		* @param documentId - Open document.
		* @param part - Zero-based sheet or slide.
		* @returns Status and the selected part's geometry.
		*/
		part(documentId, part) {
			return this.operate(documentId, async (record) => {
				return {
					...this.status(record),
					info: documentInfo(await record.document.setPart(integer(part, 0, 1e4)))
				};
			});
		}
		/**
		* Render one document region into the document's shared view.
		* @param documentId - Open document with a native view.
		* @param request - Twip area, physical size, and the generation resolved by `setContentWindow` after the preceding paint.
		* @returns Shared frame dimensions; the frame arrives through frame forwarding. `office/frame-retry` rejects with a
		* structured reason while leaving the document usable: `stale` waits for viewport readiness, `credit-timeout` for credit.
		*/
		paint(documentId, request) {
			return this.operate(documentId, async (record) => {
				const area = {
					...rectangle(request),
					...request.part === void 0 ? {} : { part: integer(request.part, 0, 1e4) }
				};
				const frame = await record.document.renderSurface(area, integer(request.pixelWidth, 1, MAX_OFFICE_PIXEL_DIMENSION), integer(request.pixelHeight, 1, MAX_OFFICE_PIXEL_DIMENSION), this.frameRequest(record, request.frame));
				return {
					...this.status(record),
					width: frame.width,
					height: frame.height
				};
			});
		}
		/**
		* Render a static page preview without using the shared-frame channel. Queued with this document's other operations.
		* @param documentId - Open document; closed or failed documents reject without rendering.
		* @param request - Twip area and physical size; each edge is at most 4096 and RGBA bytes must fit `maxPagePreviewBytes`.
		* @returns Document status and owned, tightly packed, straight-alpha RGBA pixels.
		*/
		pagePreview(documentId, request) {
			return this.operate(documentId, async (record) => {
				const area = {
					...rectangle(request),
					...request.part === void 0 ? {} : { part: integer(request.part, 0, 1e4) }
				};
				const width = integer(request.pixelWidth, 1, MAX_OFFICE_PIXEL_DIMENSION);
				const height = integer(request.pixelHeight, 1, MAX_OFFICE_PIXEL_DIMENSION);
				if (width * height * 4 > this.config.maxPagePreviewBytes) throw new RemoteError("gateway/bad-request", "Office page preview exceeds maxPagePreviewBytes; request fewer pixels.", { issues: [{
					pixelWidth: width,
					pixelHeight: height,
					maxPagePreviewBytes: this.config.maxPagePreviewBytes
				}] });
				const rendered = await record.document.render(area, width, height);
				if (rendered.pixels.byteLength > this.config.maxPagePreviewBytes) throw new RemoteError("gateway/internal", "Office page preview returned more bytes than maxPagePreviewBytes.", {});
				return {
					...this.status(record),
					width: rendered.width,
					height: rendered.height,
					rgba: rendered.pixels
				};
			});
		}
		/**
		* Query Calc row and column boundaries.
		* @param documentId - Open spreadsheet.
		* @param query - Visible twip area.
		* @returns LibreOfficeKit's header JSON.
		*/
		values(documentId, query) {
			return this.operate(documentId, async (record) => ({ value: await record.document.getValues(query.command, rectangle(query.area)) }));
		}
		/**
		* Control a slideshow.
		* @param documentId - Open presentation.
		* @param control - Playback action; streams require a native view.
		* @returns Document status.
		*/
		presentation(documentId, control) {
			return this.operate(documentId, async (record) => {
				let native;
				switch (control.action) {
					case "start":
						native = {
							action: "start",
							pixelWidth: integer(control.pixelWidth, 1, MAX_OFFICE_PIXEL_DIMENSION),
							pixelHeight: integer(control.pixelHeight, 1, MAX_OFFICE_PIXEL_DIMENSION),
							part: integer(control.part, 0, 1e4)
						};
						break;
					case "resize":
						native = {
							action: "resize",
							pixelWidth: integer(control.pixelWidth, 1, MAX_OFFICE_PIXEL_DIMENSION),
							pixelHeight: integer(control.pixelHeight, 1, MAX_OFFICE_PIXEL_DIMENSION)
						};
						break;
					case "next":
					case "previous":
					case "stop":
						native = { action: control.action };
						break;
					case "pause":
						native = {
							action: "pause",
							paused: control.paused
						};
						break;
					case "stream": {
						if (!record.attached) throw new Error("Office shared rendering is unavailable.");
						if (control.streamId.length > 256) throw new Error("Invalid Office stream identifier.");
						const requestId = control.streamId, generation = integer(control.generation);
						native = control.enabled ? {
							action: "stream",
							enabled: true,
							requestId,
							generation,
							frameRate: this.config.presentationFrameRate
						} : {
							action: "stream",
							enabled: false,
							requestId,
							generation
						};
						break;
					}
					default: assertNever(control, "Office presentation control");
				}
				if (control.action === "start") {
					const previous = record.presentation;
					const starting = {
						kind: "presentation",
						part: control.part,
						ended: false
					};
					record.presentation = starting;
					try {
						await record.document.presentation(native);
					} catch (error) {
						if (record.presentation === starting) record.presentation = previous;
						throw error;
					}
				} else {
					await record.document.presentation(native);
					if (control.action === "stop") record.presentation = void 0;
				}
				return this.status(record);
			});
		}
		/**
		* Copy the native selection.
		* @param documentId - Open document.
		* @param mime - Requested clipboard format.
		* @returns Selected text in that format.
		*/
		selection(documentId, mime) {
			return this.operate(documentId, async (record) => ({
				...this.status(record),
				text: await record.document.getSelection(mime)
			}));
		}
		/**
		* Run a selection or navigation command; content commands remain unavailable.
		* @param documentId - Open document.
		* @param request - Whitelisted command and its UNO arguments.
		* @returns Document status.
		*/
		command(documentId, request) {
			return this.operate(documentId, async (record) => {
				if (!SELECTION_COMMANDS.has(request.command)) throw new Error("Office document is read-only.");
				await record.document.dispatch(request.command, request.arguments);
				return this.status(record);
			});
		}
		/**
		* Deliver selection pointer input or a navigation key.
		* @param documentId - Open document.
		* @param input - Mouse input in twips or a navigation key without a character.
		* @returns Document status.
		*/
		input(documentId, input) {
			return this.operate(documentId, async (record) => {
				if (input.op === "mouse") await record.document.input({
					op: "mouse",
					type: input.type,
					x: integer(input.x),
					y: integer(input.y),
					count: integer(input.count, 1, 3),
					buttons: integer(input.buttons, 0, 7),
					modifiers: integer(input.modifiers, 0, 65535)
				});
				else {
					if (input.character !== 0 || !NAVIGATION_KEYS.has(input.key & 4095)) throw new Error("Office document is read-only.");
					await record.document.input({
						op: "key",
						type: input.type,
						character: 0,
						key: integer(input.key, 0, 65535)
					});
				}
				return this.status(record);
			});
		}
		/**
		* Connect the document's running engine to a new frame-forwarding channel after the renderer lost the previous one.
		* The engine keeps its render backend and unsaved edits. Preview resumes on the last slide shown. An automatic request
		* changes nothing while the channel is open, and each document replaces at most `automaticReconnects` channels per
		* `automaticReconnectWindowMs` automatically, because a frame of the new channel can crash Chromium's GPU process
		* again. A user request always replaces the channel and is not limited.
		* @param documentId - Open document whose engine has not failed.
		* @param trigger - `automatic` when the renderer lost the channel, `user` when the user asked to reconnect.
		* @returns The document's status on its channel, or why no channel was connected.
		*/
		reconnect(documentId, trigger) {
			return this.operate(documentId, async (record) => {
				const frames = this.frames();
				if (trigger === "automatic" && record.channel !== void 0 && frames.isOpen(record.channel.rx)) return {
					outcome: "reconnected",
					status: this.status(record)
				};
				const now = performance.now();
				const { automaticReconnects, automaticReconnectWindowMs } = this.config;
				if (trigger === "automatic") {
					record.automaticReconnects = record.automaticReconnects.filter((time) => now - time < automaticReconnectWindowMs);
					if (record.automaticReconnects.length >= automaticReconnects) return { outcome: "limited" };
				}
				const capabilities = await frames.capabilities();
				if (!capabilities.supported) return {
					outcome: "unavailable",
					reason: capabilities.reason ?? "frame forwarding is unsupported"
				};
				if (record.presentation !== void 0) {
					let playback = record.presentation;
					record.presentation = void 0;
					try {
						if (!playback.ended) {
							await record.document.presentation({ action: "stop" });
							playback = {
								...playback,
								ended: true
							};
						}
						await record.document.setPart(playback.part);
					} catch (error) {
						record.presentation = playback;
						throw error;
					}
				}
				await this.closeChannel(record);
				await this.connectProducer(record, record.document);
				record.attached = true;
				if (trigger === "automatic") record.automaticReconnects.push(now);
				return {
					outcome: "reconnected",
					status: this.status(record)
				};
			});
		}
		/**
		* Close a document and its frame-forwarding channel; an unknown document is already released.
		* @param documentId - Document to release.
		* @returns Completion after the native process and channel are closed.
		*/
		release(documentId) {
			const queued = this.documents.get(documentId);
			if (queued === void 0) return Promise.resolve();
			return this.enqueue(queued.viewKey, async () => {
				const record = this.documents.get(documentId);
				if (record === void 0) return;
				await this.closeDocument(record);
			});
		}
		enqueue(view, work) {
			const run = (this.queues.get(view) ?? Promise.resolve()).then(work);
			const tail = run.then(() => {}, () => {});
			this.queues.set(view, tail);
			tail.then(() => {
				if (this.queues.get(view) === tail) this.queues.delete(view);
			});
			return run;
		}
		operate(documentId, run, options = {}) {
			const queued = this.documents.get(documentId);
			if (queued === void 0) return Promise.reject(new RemoteError("office/document-expired", "Office document is closed.", {}));
			return this.enqueue(queued.viewKey, async () => {
				const record = this.documents.get(documentId);
				if (record === void 0) throw new RemoteError("office/document-expired", "Office document is closed.", {});
				if (record.failed !== void 0 && options.allowFailed !== true) throw new Error(record.failed);
				try {
					return await run(record);
				} catch (error) {
					if (error instanceof Error) {
						const reason = error.message === "Native frame viewport is stale" ? "stale" : error.message === "Native texture credit timed out" ? "credit-timeout" : void 0;
						if (reason !== void 0) throw new RemoteError("office/frame-retry", error.message, { reason }, { cause: error });
					}
					throw error;
				}
			});
		}
		/** Supply the Kit-only correlation field; Office callers send only an acknowledged generation. */
		frameRequest(record, request) {
			if (!record.attached) throw new Error("Office shared rendering is unavailable.");
			return {
				requestId: randomUUID(),
				generation: integer(request.generation)
			};
		}
		status(record) {
			return {
				documentId: record.id,
				...record.channel === void 0 || record.failed !== void 0 ? {} : { nativeView: {
					rx: record.channel.rx,
					frameTimeoutMs: this.config.frameTimeoutMs
				} },
				...record.failed === void 0 ? {} : { failed: record.failed }
			};
		}
		opened(record, info) {
			const { operationTimeoutMs, overscanViewports, reanchorHysteresis, zoomSettleMs, creditRetryLimit, maxPagePreviewBytes } = this.config;
			return {
				...this.status(record),
				info,
				format: record.format,
				version: record.version,
				rendering: {
					operationTimeoutMs,
					overscanViewports,
					reanchorHysteresis,
					zoomSettleMs,
					creditRetryLimit,
					maxPagePreviewBytes
				}
			};
		}
		options() {
			const { maxDocumentBytes, operationTimeoutMs } = this.config;
			return {
				maxInputBytes: maxDocumentBytes,
				maxOutputBytes: this.config.maxPagePreviewBytes,
				timeoutMs: operationTimeoutMs
			};
		}
		async openDocument(scope, request, key, onProgress) {
			const { address, owner, path: sourcePath } = request;
			const kit = this.stopped ? void 0 : await this.nativeEngine();
			if (kit === void 0) throw new Error("Native Office preview is unavailable.");
			if (sourcePath.length === 0 || address.length === 0 || owner.length === 0) throw new Error("Office requires an explicit session file and view identity.");
			const revision = integer(request.revision, 0, Number.MAX_SAFE_INTEGER);
			const target = await this.ctx.fs.resolve(sourcePath, { cwd: scope.workspaceRoot });
			const path = this.ctx.fs.processPath(target);
			if (this.ctx.fs.processPathFromHostPath(path) !== path) throw new Error("Native Office requires a local filesystem.");
			const owned = [...this.documents.values()].find((record) => record.viewKey === key);
			if (owned !== void 0) {
				if (owned.sessionId !== scope.sessionId || owned.target.targetKey !== target.targetKey) throw new Error("Office view is already bound to another file.");
				if (owned.revision !== revision) await this.closeDocument(owned);
			}
			if (owned?.revision === revision) try {
				if (owned.failed !== void 0) throw new Error(owned.failed);
				await this.closeChannel(owned);
				await this.connectProducer(owned, owned.document);
				owned.attached = true;
				const info = documentInfo(await owned.document.getInfo());
				if (owned.failed !== void 0) throw new Error(owned.failed);
				this.scheduleOrphan(owned);
				return this.opened(owned, info);
			} catch (error) {
				try {
					await this.closeDocument(owned);
				} catch (cleanupError) {
					this.ctx.logger.warn(cleanupError);
				}
				throw error;
			}
			const format = extname(path).slice(1).toLowerCase();
			if (format !== "docx" && format !== "xlsx" && format !== "pptx") throw new Error("Unsupported native Office format.");
			const stat = await this.ctx.fs.stat(target);
			if (stat?.type !== "file") throw new Error("Office file is missing or is not a regular file.");
			const bytes = await this.ctx.fs.readBytes(target, void 0, this.config.maxDocumentBytes);
			if ((await this.ctx.fs.stat(target))?.version !== stat.version) throw new Error("Office file changed while opening.");
			const renderBackend = this.config.renderBackend;
			const document = await this.openWithinDeadline(kit, {
				onProgress,
				bytes,
				format,
				renderBackend,
				options: this.options()
			});
			let openingFailure;
			const record = {
				id: brandString(randomUUID()),
				viewKey: key,
				revision,
				sessionId: scope.sessionId,
				target,
				version: stat.version,
				format,
				document,
				attached: false,
				automaticReconnects: [],
				presentation: void 0,
				unsubscribe: document.onEvent((event) => {
					if (event.kind === "failure") openingFailure = event.error;
				})
			};
			let initialInfo;
			try {
				initialInfo = documentInfo(document.initialInfo);
				await this.connectProducer(record, document);
				record.attached = true;
				if (openingFailure !== void 0) throw openingFailure;
			} catch (error) {
				await this.closeDocument(record);
				throw error;
			}
			record.unsubscribe();
			this.documents.set(record.id, record);
			this.subscribe(record);
			this.scheduleOrphan(record);
			return this.opened(record, initialInfo);
		}
		async openWithinDeadline(kit, options) {
			const deadline = `Office open exceeded ${this.config.operationTimeoutMs}ms.`;
			const startup = new AbortController();
			const aborted = Promise.withResolvers();
			const onAbort = () => {
				aborted.resolve(void 0);
			};
			startup.signal.addEventListener("abort", onAbort, { once: true });
			const timer = setTimeout(() => {
				startup.abort(new Error(deadline));
			}, this.config.operationTimeoutMs);
			const tracked = {
				...options,
				signal: startup.signal,
				onProgress: (stage) => {
					if (!startup.signal.aborted) options.onProgress(stage);
				}
			};
			const opening = kit.openDocument(tracked).then(async (document) => {
				if (!startup.signal.aborted) return document;
				try {
					await document.close();
				} catch (error) {
					this.ctx.logger.warn(error);
				}
			}, (error) => {
				if (!startup.signal.aborted) throw error;
				if (error !== startup.signal.reason) this.ctx.logger.warn(error);
			});
			const trackedOpen = opening.then(() => {}, () => {}).finally(() => {
				this.pendingOpens.delete(trackedOpen);
			});
			this.pendingOpens.add(trackedOpen);
			try {
				const document = await Promise.race([opening, aborted.promise]);
				if (document === void 0) throw new Error(deadline);
				return document;
			} finally {
				clearTimeout(timer);
				startup.signal.removeEventListener("abort", onAbort);
			}
		}
		subscribe(record) {
			record.unsubscribe = record.document.onEvent((event) => {
				if (event.kind === "revision") return;
				if (event.kind === "presentation") {
					if (record.presentation === void 0) return;
					record.presentation = event;
					record.lease?.push({ presentation: event });
					return;
				}
				if (event.kind === "failure") {
					record.failed = event.error.message;
					record.attached = false;
					record.presentation = void 0;
					this.enqueue(record.viewKey, () => this.closeChannel(record)).catch((error) => {
						this.ctx.logger.warn(error);
					});
				}
				for (const subscriber of this.subscribers) subscriber.push({
					...this.status(record),
					event: event.kind === "failure" ? {
						kind: "failure",
						error: event.error.message
					} : event
				});
			});
		}
		/** Open a channel after the caller has released any preceding one. */
		async ensureChannel(record) {
			const frames = this.frames();
			if (!(await frames.capabilities()).supported) throw new Error("Office FrameForwarding is unavailable.");
			record.channel = await frames.channel();
			return record.channel;
		}
		/** Connect the document engine to its channel; the caller records the attachment. */
		async connectProducer(record, document) {
			const { tx } = await this.ensureChannel(record);
			await document.attachSurfaceTransport(tx, { timeoutMs: this.config.channelConnectTimeoutMs });
		}
		/** Close the current engine's producer connection and keep the channel; an exited engine has none to close. */
		async disconnectProducer(record) {
			if (!record.attached) return;
			record.attached = false;
			await record.document.detachSurfaceTransport();
		}
		/** Destroy the document view's channel; releasing, reattaching, or reconnecting the view does this. */
		async closeChannel(record) {
			const channel = record.channel;
			if (channel === void 0) return;
			delete record.channel;
			try {
				await this.disconnectProducer(record);
			} finally {
				await this.frames().close(channel.rx);
			}
		}
		scheduleOrphan(record) {
			if (record.lease !== void 0 || this.stopped) return;
			clearTimeout(record.orphanTimer);
			const timer = setTimeout(() => {
				this.enqueue(record.viewKey, async () => {
					if (record.orphanTimer !== timer) return;
					await this.closeDocument(record);
				}).catch((error) => {
					this.ctx.logger.warn(error);
				});
			}, this.config.orphanRetentionMs);
			timer.unref();
			record.orphanTimer = timer;
		}
		async closeDocument(record) {
			clearTimeout(record.orphanTimer);
			delete record.orphanTimer;
			record.lease?.end();
			delete record.lease;
			record.unsubscribe();
			try {
				await this.closeChannel(record);
			} catch (error) {
				this.ctx.logger.warn(error);
			}
			try {
				await record.document.close();
			} catch (error) {
				record.failed = "Office document cleanup failed.";
				this.documents.set(record.id, record);
				this.scheduleOrphan(record);
				throw error;
			}
			this.documents.delete(record.id);
		}
	};
})();
//#endregion
export { OfficePreview as default };
