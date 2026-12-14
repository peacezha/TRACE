import { Service } from "@deepseek-ai/cordis";
import { Remote, RemoteError, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import { Deque } from "@deepseek-ai/dsh-deque";
//#region lib/types/feed.js
/** Cancellation-owned queue for a reading-state follow generation. */
/** One follower's ordered committed updates. */
var SessionReadFollower = class {
	frames = new Deque();
	wake;
	lifetime = new AbortController();
	failure;
	/** Aborts when this follower closes, including while its consumer is paused. */
	get signal() {
		return this.lifetime.signal;
	}
	/**
	* Enqueue one update for an active follower.
	* @param frame - committed whole-record replacement.
	*/
	push(frame) {
		if (this.signal.aborted) return;
		this.frames.pushBack(frame);
		this.wake?.();
	}
	/**
	* Wake the reader and end this generation, preserving the first close reason.
	* Queued frames are discarded; the next generation supplies a complete baseline.
	* @param failure - terminal stream failure, when present.
	*/
	close(failure) {
		if (this.signal.aborted) return;
		this.failure = failure;
		this.lifetime.abort();
		this.wake?.();
	}
	/**
	* Consume queued changes until cancellation, teardown, or stream failure.
	* @param signal - Remote generation lifetime.
	* @returns ordered updates; rejects with the first terminal stream failure.
	*/
	async *read(signal) {
		const abort = () => {
			this.close();
		};
		signal.addEventListener("abort", abort, { once: true });
		try {
			while (!signal.aborted && !this.signal.aborted) {
				const frame = this.frames.popFront();
				if (frame !== void 0) yield frame;
				else await new Promise((resolve) => {
					this.wake = resolve;
				});
			}
			if (this.failure !== void 0) throw this.failure;
		} finally {
			signal.removeEventListener("abort", abort);
		}
	}
};
//#endregion
//#region lib/types/index.js
/** Host-authoritative Session reading records, kept in memory, and their Remote service. */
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
const emptyRecord = {
	completedTurn: 0,
	failed: false,
	readTurn: 0,
	manualUnread: false
};
/** Shared owner reading records; no reading operation changes model history. */
let SessionStatusService = (() => {
	let _classSuper = TypertRemoteService;
	let _instanceExtraInitializers = [];
	let _mark_decorators;
	let _follow_decorators;
	return class SessionStatusService extends _classSuper {
		static {
			const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
			_mark_decorators = [Remote];
			_follow_decorators = [Remote({ mode: "stream" })];
			__esDecorate(this, null, _mark_decorators, {
				kind: "method",
				name: "mark",
				static: false,
				private: false,
				access: {
					has: (obj) => "mark" in obj,
					get: (obj) => obj.mark
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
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
		static inject = [
			"remoteAccess",
			"sessions",
			"sessionPersistence",
			"typert"
		];
		records = (__runInitializers(this, _instanceExtraInitializers), /* @__PURE__ */ new Map());
		closing = false;
		followers = /* @__PURE__ */ new Set();
		/** @param ctx - Host services supplying Session events and metadata. */
		constructor(ctx) {
			super(ctx, "sessionStatus", { namespace: "sessionStatus" });
		}
		[Service.init]() {
			this.ctx.effect(() => () => {
				this.closing = true;
				for (const follower of this.followers) follower.close();
				this.followers.clear();
				this.records.clear();
			}, "session-status: close followers and discard records");
			this.ctx.on("session/event", (session, event) => {
				if (event.type !== "turn/end") return;
				this.complete(session.id, event.data.turn, event.data.reason.kind === "error");
			});
		}
		/**
		* Update one Session; read positions advance only through Client-observed completions.
		* @param sessionId - Session identity.
		* @param action - Explicit reminder change or automatic read-position acknowledgement.
		* @throws RemoteError when closing, the Session is missing, or its metadata cannot be read.
		*/
		async mark(sessionId, action) {
			this.assertOpen();
			if (this.ctx.sessions.get(sessionId) === void 0) {
				let exists;
				try {
					exists = await this.ctx.sessionPersistence.stat(sessionId) !== void 0;
				} catch (cause) {
					throw this.unavailable(cause);
				}
				this.assertOpen();
				if (!exists) throw new RemoteError("session-status/not-found", "Session no longer exists", { sessionId });
			}
			const record = this.records.get(sessionId) ?? emptyRecord;
			const next = {
				...record,
				manualUnread: action.type === "acknowledge" ? record.manualUnread : action.type === "unread",
				readTurn: action.type === "unread" ? record.readTurn : Math.max(record.readTurn, Math.min(action.throughTurn, record.completedTurn))
			};
			this.records.set(sessionId, next);
			this.publish(sessionId, next);
		}
		/**
		* Follow accessible reading records; every connection starts with a complete baseline.
		* @param signal - generation cancellation.
		* @returns the baseline and whole-record changes, filtered by Session access.
		* @throws RemoteError when the service is closing.
		*/
		async *follow(signal) {
			this.assertOpen();
			signal.throwIfAborted();
			const allowed = (id) => this.ctx.remoteAccess.allows({
				kind: "session",
				id
			});
			const follower = new SessionReadFollower();
			const access = this.followAccess(follower, AbortSignal.any([signal, follower.signal]));
			this.followers.add(follower);
			try {
				yield {
					type: "baseline",
					items: [...this.records.entries()].filter(([id]) => allowed(id)).map(([id, record]) => this.view(id, record))
				};
				for await (const frame of follower.read(signal)) if (allowed(frame.state.sessionId)) yield frame;
			} finally {
				this.followers.delete(follower);
				follower.close();
				await access;
			}
		}
		async followAccess(follower, signal) {
			try {
				for await (const frame of this.ctx.remoteAccess.follow(signal)) if (frame.type !== "baseline") break;
			} catch (cause) {
				follower.close(this.unavailable(cause));
			} finally {
				follower.close();
			}
		}
		assertOpen() {
			if (this.closing) throw this.unavailable(/* @__PURE__ */ new Error("Session status service is closing"));
		}
		complete(sessionId, turn, failed) {
			const next = {
				...this.records.get(sessionId) ?? emptyRecord,
				completedTurn: turn,
				failed
			};
			this.records.set(sessionId, next);
			this.publish(sessionId, next);
		}
		view(sessionId, record) {
			return {
				sessionId,
				completedTurn: record.completedTurn,
				failed: record.failed,
				readTurn: record.readTurn,
				manualUnread: record.manualUnread
			};
		}
		publish(sessionId, record) {
			const state = this.view(sessionId, record);
			for (const follower of this.followers) follower.push({
				type: "changed",
				state
			});
		}
		unavailable(cause) {
			return new RemoteError("session-status/unavailable", `Reading state could not be updated: ${String(cause)}. Try the operation again; reload the page if synchronization is unavailable.`, {}, { cause });
		}
	};
})();
//#endregion
export { SessionStatusService, SessionStatusService as default };
