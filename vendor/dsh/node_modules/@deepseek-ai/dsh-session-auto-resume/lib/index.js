import { Service } from "@deepseek-ai/cordis";
import Schema from "@deepseek-ai/schemastery";
import { brandString } from "@deepseek-ai/dsh-brand";
import { createUserMessage } from "@deepseek-ai/dsh-llm";
import { Remote, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import { defineDomain } from "@deepseek-ai/dsh-storage-domain";
import { z } from "zod";
//#region lib/types/domain.js
/**
* Durable state of the startup resumption and the host-only Session
* projection that tells whether a Session's latest Turn was interrupted.
*/
/** Model-visible continuation request delivered to every resumed Session. */
const CONTINUATION_TEXT = "The Harness was restarted while you were working in this session. The user wants you to continue the previous work. Review the conversation, check the outcome of any interrupted tool calls before repeating them, and continue from where you stopped. Subagents that were running were interrupted too and will not reply on their own; continue them or delegate again if you still need their results.";
/**
* Code a resumed item carries when Session persistence did not acknowledge its continuation message. The
* message was queued and its Turn runs, but the stored log may lack it after a crash.
*/
const UNFLUSHED_CODE = "SESSION_AUTO_RESUME_UNFLUSHED";
const running = { valueSchema: z.object({
	title: z.string().exactOptional(),
	awaitingDecision: z.literal(true).exactOptional()
}).strict() };
const runs = { valueSchema: z.object({
	startedAt: z.number(),
	items: z.array(z.object({
		sessionId: z.string().transform(brandString),
		title: z.string().exactOptional(),
		status: z.enum(["resumed", "failed"]),
		error: z.string().exactOptional(),
		errorCode: z.string().exactOptional()
	}).strict())
}).strict() };
/**
* Markers, run reports, and the settle flag. A marker exists while a Session's
* latest Turn is open or was cancelled by Agent disposal. `settled` is false
* from startup and from each restoration start until `settleMs` passes.
*/
const autoResumeDomain = defineDomain({
	name: "session_auto_resume",
	version: 1,
	global: {
		schema: z.object({ settled: z.boolean() }).strict(),
		initial: { settled: true }
	},
	tables: {
		running,
		runs
	}
});
const turnStateSchema = z.object({
	latestTurn: z.enum([
		"none",
		"open",
		"interrupted",
		"ended"
	]),
	title: z.string().nullable()
}).strict();
const NO_TURN = {
	latestTurn: "none",
	title: null
};
function latestTurnOf(event) {
	if (event.type === "turn/start") return "open";
	if (event.type !== "turn/end") return void 0;
	const reason = event.data.reason;
	return reason.kind === "interrupted" || reason.kind === "aborted" && reason.reason.kind === "disposed" ? "interrupted" : "ended";
}
/** Projection of {@link TurnState}; fixed size per Session. */
const turnProjection = {
	key: "sessionAutoResumeTurn",
	stateVersion: 1,
	stateSchema: turnStateSchema,
	init: () => NO_TURN,
	apply: (state, event) => {
		if (event.type === "session/title") return state.title === event.data.title ? state : {
			...state,
			title: event.data.title
		};
		const latestTurn = latestTurnOf(event);
		return latestTurn === void 0 || latestTurn === state.latestTurn ? state : {
			...state,
			latestTurn
		};
	}
};
/**
* Decide whether the previous Host process stopped a Session's latest Turn.
* @param state - the Session's projected {@link TurnState}.
* @returns true when the latest Turn never ended, ended `interrupted`, or was cancelled by Agent disposal.
*/
function wasInterrupted(state) {
	return state.latestTurn === "open" || state.latestTurn === "interrupted";
}
//#endregion
//#region lib/types/index.js
/**
* Resume the Sessions that were working when the previous Host process
* stopped. A Host-wide storage domain marks every ordinary Session whose
* latest Turn opened; a Turn cancelled by Agent disposal stays marked, so a
* graceful shutdown and a crash both leave their Sessions marked. The domain
* also records whether the previous process settled: it ran for `settleMs`
* after its start and after its latest restoration start. At startup the
* service applies `policy` to the marked Sessions after a settled run or
* `unsettledPolicy` after one that stopped sooner, as a crash loop does,
* without reading their logs. Restoration loads each Session and continues it
* only when a host-only Session projection reports its latest Turn
* interrupted. Browsers follow progress and submit decisions through the
* `sessionAutoResume` Remote namespace.
* @module @deepseek-ai/dsh-session-auto-resume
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
const policySchema = Schema.union([
	"resume",
	"ask",
	"off"
]);
/** A marker carrying `title` when there is one. */
const titled = (title) => title === void 0 ? {} : { title };
/** Stable failure code of a thrown value, when it carries one. */
function codeOf(error) {
	if (!(error instanceof Error) || !("code" in error)) return void 0;
	return typeof error.code === "string" ? error.code : void 0;
}
let SessionAutoResume = (() => {
	let _classSuper = TypertRemoteService;
	let _instanceExtraInitializers = [];
	let _watch_decorators;
	let _decide_decorators;
	return class SessionAutoResume extends _classSuper {
		static {
			const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
			_watch_decorators = [Remote({ mode: "stream" })];
			_decide_decorators = [Remote];
			__esDecorate(this, null, _watch_decorators, {
				kind: "method",
				name: "watch",
				static: false,
				private: false,
				access: {
					has: (obj) => "watch" in obj,
					get: (obj) => obj.watch
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _decide_decorators, {
				kind: "method",
				name: "decide",
				static: false,
				private: false,
				access: {
					has: (obj) => "decide" in obj,
					get: (obj) => obj.decide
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
		static inject = [
			"agents",
			"sessions",
			"storageDomain",
			"sessionController",
			"sessionProjections",
			"typert"
		];
		static Config = Schema.object({
			policy: policySchema.default("resume").description("Interrupted Sessions after a previous Host process that settled: resume, ask, or off."),
			unsettledPolicy: policySchema.default("ask").description("Interrupted Sessions after a previous Host process that stopped before settling: resume, ask, or off."),
			settleMs: Schema.natural().default(6e4).description("Milliseconds after startup and after the latest restoration start before the process counts as settled."),
			concurrency: Schema.natural().min(1).default(2).description("Most Sessions restored at the same time."),
			selectionLimit: Schema.natural().default(10).description("Most undecided Sessions the recovery card lists one by one; above it the user continues all or none.")
		});
		items = /* @__PURE__ */ new Map();
		queue = [];
		workers = /* @__PURE__ */ new Set();
		listeners = /* @__PURE__ */ new Set();
		/** Resuming Sessions in which a Turn this service did not start has opened. */
		continued = /* @__PURE__ */ new Set();
		runId = brandString(`${String(Date.now())}-${Math.random().toString(36).slice(2, 8)}`);
		startedAt = Date.now();
		/** Unclosed reports of earlier Host runs. */
		earlier = /* @__PURE__ */ new Map();
		view;
		writes = Promise.resolve();
		settleTimer;
		stopping = false;
		/** The open storage domain; unset until init opens it. */
		domain;
		turns;
		/**
		* @param ctx - Host services owning storage, Session projections, and restoration.
		* @param config - validated configuration.
		*/
		constructor(ctx, config) {
			super(ctx, "sessionAutoResume");
			this.config = config;
			this.view = {
				previousRun: "settled",
				selectionLimit: config.selectionLimit,
				items: [],
				earlierRuns: []
			};
			ctx.on("session/event", (session, event) => {
				this.observe(session, event);
			});
		}
		async [Service.init]() {
			const ctx = this.ctx;
			ctx.effect(() => async () => {
				this.stopping = true;
				clearTimeout(this.settleTimer);
				for (const listener of [...this.listeners]) listener();
				await Promise.allSettled(this.workers);
				await this.writes;
				await this.domain?.close();
			}, "session-auto-resume: storage");
			const setup = (async () => {
				this.turns = await ctx.sessionProjections.register(turnProjection);
				this.domain = await ctx.storageDomain.open(autoResumeDomain);
				return this.domain;
			})();
			this.writes = setup.then(() => void 0, () => void 0);
			const domain = await setup;
			const previousRun = domain.global.get().settled ? "settled" : "unsettled";
			await domain.global.set({ settled: false });
			if (ctx.fiber.uid === null) return;
			for (const [runId, report] of domain.table("runs").entries()) this.earlier.set(runId, report);
			this.view = {
				...this.view,
				previousRun
			};
			this.armSettle();
			try {
				this.scan(domain, previousRun);
			} catch (error) {
				ctx.logger.warn("session-auto-resume: startup scan stopped; interrupted Sessions stay marked for the next start", error);
			}
			this.publish();
			this.pump();
		}
		/**
		* Stream the current startup candidates: one view on open, then one after
		* each coalesced change, until the carrier closes the stream or the service stops.
		* @param signal - cancellation owned by the Remote stream carrier.
		* @returns whole-view frames.
		*/
		async *watch(signal) {
			let sent;
			while (!signal.aborted && !this.stopping) {
				if (this.view !== sent) {
					sent = this.view;
					yield sent;
					continue;
				}
				await new Promise((resolve) => {
					const wake = () => {
						this.listeners.delete(wake);
						signal.removeEventListener("abort", wake);
						resolve();
					};
					this.listeners.add(wake);
					signal.addEventListener("abort", wake, { once: true });
				});
			}
		}
		/**
		* Apply one user decision. Resumed Sessions join the restoration queue;
		* dismissed undecided Sessions are forgotten durably; dismissed settled
		* items leave this run's report; acknowledged earlier runs' reports are
		* deleted. Ids in any other state are ignored.
		* @param decision - Sessions to resume and to clear, and earlier runs to close.
		*/
		decide(decision) {
			for (const runId of decision.acknowledge ?? []) {
				if (!this.earlier.delete(runId)) continue;
				this.write(async (domain) => {
					await domain.table("runs").delete(runId);
				});
			}
			for (const sessionId of decision.resume) {
				const item = this.items.get(sessionId);
				if (item?.status !== "awaiting-decision") continue;
				this.items.set(sessionId, {
					...item,
					status: "queued"
				});
				this.mark(sessionId, (current) => titled(current?.title));
				this.queue.push(sessionId);
			}
			for (const sessionId of decision.dismiss) {
				const status = this.items.get(sessionId)?.status;
				if (status === "awaiting-decision") this.forget(sessionId);
				else if (status === "resumed" || status === "failed") this.items.delete(sessionId);
			}
			this.saveReport();
			this.publish();
			this.pump();
		}
		observe(session, event) {
			if (session.header.origin === "subagent") return;
			if (event.type === "turn/start") {
				const status = this.items.get(session.id)?.status;
				if (status === "awaiting-decision" || status === "queued") {
					this.items.delete(session.id);
					this.publish();
				} else if (status === "resuming") this.continued.add(session.id);
				this.mark(session.id, () => titled(this.turns.stateOf(session).title ?? void 0));
			} else if (event.type === "turn/end") {
				const reason = event.data.reason;
				if (reason.kind !== "aborted" || reason.reason.kind !== "disposed") this.mark(session.id, () => void 0);
			} else if (event.type === "session/title") {
				const title = event.data.title;
				this.mark(session.id, (current) => current && {
					...current,
					title
				});
			}
		}
		/**
		* Apply the startup policy to every marked Session from its marker alone; an
		* undecided Session is asked again unless the policy is `off`. Whether its
		* latest Turn was interrupted is checked when it is restored.
		*/
		scan(domain, previousRun) {
			const candidates = [...domain.table("running").entries()].filter(([sessionId]) => this.ctx.agents.get(sessionId)?.status !== "running");
			const selected = previousRun === "settled" ? this.config.policy : this.config.unsettledPolicy;
			for (const [sessionId, marker] of candidates) {
				const policy = marker.awaitingDecision === true && selected === "resume" ? "ask" : selected;
				if (policy === "off") {
					this.mark(sessionId, () => void 0);
					continue;
				}
				this.items.set(sessionId, {
					sessionId,
					...marker.title === void 0 ? {} : { title: marker.title },
					status: policy === "ask" ? "awaiting-decision" : "queued"
				});
				if (policy === "resume") this.queue.push(sessionId);
				else this.mark(sessionId, (current) => current && {
					...current,
					awaitingDecision: true
				});
			}
		}
		pump() {
			while (!this.stopping && this.workers.size < this.config.concurrency) {
				const sessionId = this.queue.shift();
				if (sessionId === void 0) return;
				const worker = this.resume(sessionId).finally(() => {
					this.workers.delete(worker);
					this.pump();
				});
				this.workers.add(worker);
			}
		}
		async resume(sessionId) {
			if (this.items.get(sessionId)?.status !== "queued") return;
			this.update(sessionId, { status: "resuming" });
			try {
				const outcome = await this.ctx.agents.withoutInitiator(async () => {
					const resolved = await this.ctx.sessionController.resolveAgent(sessionId);
					if ("error" in resolved) throw resolved.error;
					const superseded = () => this.stopping || this.continued.has(sessionId) || resolved.agent.status === "running";
					if (superseded()) return "skipped";
					if (!wasInterrupted(this.turns.stateOf(resolved.agent.session))) return "finished";
					const armed = await this.armSettle();
					if (superseded()) return "skipped";
					if (!armed) return "unarmed";
					resolved.agent.followup(createUserMessage({
						content: [{
							type: "text",
							text: CONTINUATION_TEXT
						}],
						source: { kind: "session-auto-resume" }
					}));
					try {
						return await this.ctx.sessions.flush(resolved.agent.session) ? "delivered" : "unsaved";
					} catch (error) {
						this.ctx.logger.warn(`session-auto-resume: flushing session "${sessionId}" failed`, error);
						return "unsaved";
					}
				});
				if (outcome === "skipped") {
					this.items.delete(sessionId);
					this.publish();
				} else if (outcome === "finished") {
					this.forget(sessionId);
					this.publish();
				} else if (outcome === "unarmed") this.update(sessionId, {
					status: "failed",
					error: "the restoration start could not be stored"
				});
				else if (outcome === "delivered") this.update(sessionId, { status: "resumed" });
				else {
					const error = `session persistence did not acknowledge the continuation message of session "${sessionId}"`;
					this.ctx.logger.warn(`session-auto-resume: ${error}; the message may be missing from the stored log`);
					this.update(sessionId, {
						status: "resumed",
						error,
						errorCode: UNFLUSHED_CODE
					});
				}
			} catch (error) {
				const errorCode = codeOf(error);
				if (errorCode === "session/not-found") {
					this.ctx.logger.debug(`session-auto-resume: session "${sessionId}" no longer exists; its marker is forgotten`);
					this.forget(sessionId);
					this.publish();
					return;
				}
				this.ctx.logger.warn(`session-auto-resume: resuming session "${sessionId}" failed`, error);
				if (errorCode !== "session/writer-held") this.mark(sessionId, () => void 0);
				this.update(sessionId, {
					status: "failed",
					error: error instanceof Error ? error.message : String(error),
					...errorCode === void 0 ? {} : { errorCode }
				});
			} finally {
				this.continued.delete(sessionId);
			}
		}
		/**
		* Restart the settle interval; a process that stops before it fires leaves an unsettled run.
		* @returns whether the unsettled state is stored.
		*/
		armSettle() {
			let unsettled = Promise.resolve(true);
			if (this.settleTimer !== void 0) {
				clearTimeout(this.settleTimer);
				unsettled = this.store(async (domain) => {
					if (domain.global.get().settled) await domain.global.set({ settled: false });
				});
			}
			this.settleTimer = setTimeout(() => {
				this.write((domain) => domain.global.set({ settled: true }));
			}, this.config.settleMs);
			return unsettled;
		}
		/** Change the status of an item `resume` owns; nothing removes an item while it is `resuming`. */
		update(sessionId, change) {
			const item = this.items.get(sessionId);
			this.items.set(sessionId, {
				sessionId,
				...item?.title === void 0 ? {} : { title: item.title },
				...change
			});
			if (change.status === "resumed" || change.status === "failed") this.saveReport();
			this.publish();
		}
		/** Store this run's settled items, or delete the report once none remain. */
		saveReport() {
			const items = [];
			for (const item of this.items.values()) if (item.status === "resumed" || item.status === "failed") items.push({
				...item,
				status: item.status
			});
			const report = {
				startedAt: this.startedAt,
				items
			};
			this.write(async (domain) => {
				const table = domain.table("runs");
				if (items.length > 0) await table.put(this.runId, report);
				else if (table.get(this.runId) !== void 0) await table.delete(this.runId);
			});
		}
		/** Drop a candidate from the view and its marker from storage. */
		forget(sessionId) {
			this.items.delete(sessionId);
			this.mark(sessionId, () => void 0);
		}
		/**
		* Store a Session's next marker, or delete it when `next` returns undefined;
		* an unchanged marker is not written.
		* @param next - the next marker, computed from the stored one when the write runs.
		*/
		mark(sessionId, next) {
			this.write(async (domain) => {
				const table = domain.table("running");
				const current = table.get(sessionId);
				const marker = next(current);
				if (marker === void 0) {
					if (current !== void 0) await table.delete(sessionId);
				} else if (current === void 0 || current.title !== marker.title || current.awaitingDecision !== marker.awaitingDecision) await table.put(sessionId, marker);
			});
		}
		/**
		* Queue one storage write. Writes stop with the service: Host teardown can
		* close storage concurrently, and the Session's projected latest Turn, not
		* a marker, decides at restoration whether a marked Session continues.
		*/
		write(operation) {
			this.store(operation);
		}
		/**
		* Queue one storage write like {@link write}.
		* @returns whether the write was stored; false when it failed or the service is stopping.
		*/
		store(operation) {
			if (this.stopping) return Promise.resolve(false);
			const stored = this.writes.then(async () => {
				const domain = this.domain;
				if (domain === void 0) return false;
				await operation(domain);
				return true;
			}).catch((error) => {
				this.ctx.logger.warn("session-auto-resume: storage write failed", error);
				return false;
			});
			this.writes = stored.then(() => void 0);
			return stored;
		}
		publish() {
			const earlierRuns = [...this.earlier].map(([runId, report]) => ({
				runId,
				startedAt: report.startedAt,
				items: [...report.items]
			})).sort((a, b) => a.startedAt - b.startedAt);
			this.view = {
				...this.view,
				items: [...this.items.values()],
				earlierRuns
			};
			for (const listener of this.listeners) listener();
		}
	};
})();
//#endregion
export { SessionAutoResume as default };
