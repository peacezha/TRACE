import { statSync } from "node:fs";
import z from "@deepseek-ai/schemastery";
import { Deque } from "@deepseek-ai/dsh-deque";
import { Remote, TypertRemoteService, principalOf } from "@deepseek-ai/dsh-typert-protocol";
//#region lib/types/plugin-events.js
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
/** Ordered increments of one stream generation; closing wakes the waiting reader. */
var Follower = class {
	principal;
	frames = new Deque();
	wake;
	closed = false;
	/** @param principal - the calling Peer's principal; undefined for the owner. */
	constructor(principal) {
		this.principal = principal;
	}
	push(frame) {
		this.frames.pushBack(frame);
		this.wake?.();
	}
	close() {
		this.closed = true;
		this.wake?.();
	}
	/** @returns the oldest queued increment, if any. */
	take() {
		return this.frames.popFront();
	}
	/** @returns a promise settled by the next push or close. */
	wait() {
		return new Promise((resolve) => {
			this.wake = resolve;
		});
	}
};
/**
* Streams start from the current graph; listeners attach before the baseline is read. Every Peer the Remote access
* policies admit may follow; each frame carries the graph as that Peer may see it, so only the owner receives configured
* synced values and every other Peer receives schema defaults.
*/
let PluginEvents = (() => {
	let _classSuper = TypertRemoteService;
	let _instanceExtraInitializers = [];
	let _follow_decorators;
	return class PluginEvents extends _classSuper {
		static {
			const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
			_follow_decorators = [Remote({ mode: "stream" })];
			__esDecorate(this, null, _follow_decorators, {
				kind: "method",
				name: "follow",
				static: false,
				private: false,
				access: {
					has: (obj) => "follow" in obj,
					get: (obj) => obj.follow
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
		static inject = ["clientModules"];
		followers = (__runInitializers(this, _instanceExtraInitializers), /* @__PURE__ */ new Set());
		/** @param ctx - Host context with the Web client graph. */
		constructor(ctx) {
			super(ctx, "pluginEvents", { namespace: "pluginEvents" });
			ctx.effect(() => {
				const offGraph = ctx.clientModules.onGraphChanged(() => {
					this.publishGraph();
				});
				const offRebuilt = ctx.clientModules.onRebuilt((id, rev) => {
					this.publish({
						type: "rebuilt",
						id,
						rev
					});
				});
				return () => {
					offGraph();
					offRebuilt();
					for (const follower of this.followers) follower.close();
					this.followers.clear();
				};
			}, "client-hmr: plugin event followers");
		}
		/**
		* Follow Web client graph and rebuild changes; every generation starts with a complete baseline.
		* @param signal - generation cancellation.
		* @returns the baseline followed by ordered increments; the stream ends when the service unloads.
		*/
		async *follow(signal) {
			signal.throwIfAborted();
			const follower = new Follower(principalOf(this.ctx.invocation));
			this.followers.add(follower);
			const abort = () => {
				follower.close();
			};
			signal.addEventListener("abort", abort, { once: true });
			try {
				yield {
					type: "baseline",
					graph: this.ctx.clientModules.graphFor(follower.principal)
				};
				while (!follower.closed) {
					const frame = follower.take();
					if (frame !== void 0) yield frame;
					else await follower.wait();
				}
			} finally {
				signal.removeEventListener("abort", abort);
				this.followers.delete(follower);
				follower.close();
			}
		}
		publish(frame) {
			for (const follower of this.followers) follower.push(frame);
		}
		publishGraph() {
			for (const follower of this.followers) follower.push({
				type: "graph",
				graph: this.ctx.clientModules.graphFor(follower.principal)
			});
		}
	};
})();
//#endregion
//#region lib/types/index.js
/**
* Host transport for Web client graph changes and rebuilt bundles. One interval
* stat-polls every graph row's client bundle (polling by design: network mounts
* deliver no inotify events) and reports changes through
* `clientModules.rebuilt(id)`; the `pluginEvents` Remote stream delivers graph,
* rebuild, and synced configuration changes to the browser half (src/client/).
* The Web composition mounts this transport for live graph updates;
* a development rebuild watcher also supplies bundle changes.
*/
/** Cordis plugin name. */
const name = "client-hmr";
/** Required service: the client graph. */
const inject = ["clientModules"];
const Config = z.object({ pollIntervalMs: z.number().step(1).min(1).default(500) });
/** Snapshot the executable bundle metadata that drives reloads. */
function bundleStat(path) {
	const bundle = statSync(path);
	return {
		mtimeMs: bundle.mtimeMs,
		ctimeMs: bundle.ctimeMs,
		size: bundle.size
	};
}
/** Whether the executable bundle metadata is unchanged since its last publication. */
function sameBundleStat(left, right) {
	return left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs && left.size === right.size;
}
/**
* Mount bundle watches and the plugin-events Remote service.
* @param ctx - host plugin context carrying clientModules and webServer.
* @param config - validated {@link Config}.
*/
function apply(ctx, config) {
	const pollIntervalMs = config.pollIntervalMs;
	const watched = /* @__PURE__ */ new Map();
	const publish = (id, watch, current) => {
		try {
			ctx.clientModules.rebuilt(id);
		} catch (error) {
			if (error.code === "ENOENT") {
				watch.dirty = true;
				return;
			}
			ctx.logger.warn(error);
		}
		watch.mtimeMs = current.mtimeMs;
		watch.ctimeMs = current.ctimeMs;
		watch.size = current.size;
		watch.dirty = false;
	};
	const watchRow = (id, baseline) => {
		const watch = {
			...baseline,
			dirty: false
		};
		watched.set(id, watch);
		let current;
		try {
			current = bundleStat(baseline.path);
		} catch (error) {
			watch.dirty = true;
			if (error.code !== "ENOENT") ctx.logger.warn(error);
			return;
		}
		if (!sameBundleStat(current, watch)) publish(id, watch, current);
	};
	const pollWatches = () => {
		for (const [id, watch] of watched) {
			let current;
			try {
				current = bundleStat(watch.path);
			} catch (error) {
				watch.dirty = true;
				if (error.code !== "ENOENT") ctx.logger.warn(error);
				continue;
			}
			if (!watch.dirty && sameBundleStat(current, watch)) continue;
			publish(id, watch, current);
		}
	};
	const syncWatches = () => {
		const rows = /* @__PURE__ */ new Map();
		for (const row of ctx.clientModules.graph().entries) {
			const watch = ctx.clientModules.artifactBaseline(row.id);
			if (watch !== void 0) rows.set(row.id, watch);
		}
		for (const [id, watch] of watched) {
			if (rows.get(id)?.path === watch.path) continue;
			watched.delete(id);
		}
		for (const [id, watch] of rows) if (!watched.has(id)) watchRow(id, watch);
	};
	ctx.effect(() => {
		syncWatches();
		const unsubscribe = ctx.clientModules.onGraphChanged(syncWatches);
		const timer = setInterval(pollWatches, pollIntervalMs);
		timer.unref();
		return () => {
			unsubscribe();
			clearInterval(timer);
			watched.clear();
		};
	}, "client-hmr: bundle watches");
	ctx.plugin(PluginEvents);
}
//#endregion
export { Config, apply, inject, name };
