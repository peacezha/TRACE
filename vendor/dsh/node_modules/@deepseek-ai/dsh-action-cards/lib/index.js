import { Service } from "@deepseek-ai/cordis";
import Schema from "@deepseek-ai/schemastery";
import { Remote, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import { createUserMessage } from "@deepseek-ai/dsh-llm";
import { SessionLogOffset, SessionSeq } from "@deepseek-ai/dsh-session";
import { z } from "zod";
import { brandString } from "@deepseek-ai/dsh-brand";
import { pluginRecordOf } from "@deepseek-ai/dsh-session-store";
/** Up to three spaces, optionally the marker of the list item the fence starts, then the fence and its info string. */
const OPENING = /^( {0,3})((?:[-+*]|\d{1,9}[.)]) {1,4})?(`{3,}|~{3,})(.*)$/u;
/** Lowercased leading letters, digits, `_` and `-` of an info string's first word. */
function languageOf(info) {
	return info.trim().replace(/[^\w-][\s\S]*$/u, "").toLowerCase();
}
/** The fence a line opens, or undefined when the line opens none. */
function opened(line) {
	const opening = OPENING.exec(line);
	if (opening === null) return void 0;
	const indent = String(opening[1]);
	const item = opening[2];
	const marker = String(opening[3]);
	const info = String(opening[4]);
	if (marker.startsWith("`") && info.includes("`")) return void 0;
	const width = indent.length + (item?.length ?? 0);
	const closingIndent = (item === void 0 ? 0 : width) + 3;
	return {
		closing: new RegExp(`^ {0,${String(closingIndent)}}${marker.charAt(0)}{${String(marker.length)},}[ \\t]*$`, "u"),
		outdent: new RegExp(`^ {0,${String(width)}}`, "u"),
		content: languageOf(info) === "action-card" ? [] : void 0
	};
}
/**
* Contents of the fenced code blocks whose language is {@link ACTION_CARD_FENCE}, in text order.
* A fence opens with at least three backticks or tildes after at most three spaces, optionally followed by the marker of
* the list item it starts. It closes at a line of the same character at least as long, indented at most three spaces
* past the list item's content column or, outside a list item, the line start; an unclosed fence runs to the end of the
* text. Content lines lose up to the opening's indentation, marker included. Fences in block quotes or indented four or
* more spaces are not read.
* @param text - one text block of an assistant message.
* @returns the blocks' contents.
*/
function actionCardFences(text) {
	const found = [];
	let fence;
	for (const line of text.split(/\r?\n/u)) if (fence === void 0) fence = opened(line);
	else if (fence.closing.test(line)) {
		if (fence.content !== void 0) found.push(fence.content.join("\n"));
		fence = void 0;
	} else fence.content?.push(line.replace(fence.outdent, ""));
	if (fence?.content !== void 0) found.push(fence.content.join("\n"));
	return found;
}
//#endregion
//#region lib/types/projection.js
/** Recover cards from `action-card` blocks in answers, and decisions from `action-cards/decision` events and earlier plugin records. */
/** Kind-defined JSON object of a proposal or decision. */
const fieldsSchema = z.record(z.string(), z.json());
/** Fields of an `action-card` block; blank titles and briefs create no card. */
const cardFieldsSchema = z.object({
	action: z.string().min(1),
	title: z.string().trim().min(1),
	brief: z.string().trim().min(1),
	details: fieldsSchema
});
const cardIdSchema = z.string().min(1).transform(brandString);
const proposalSchema = z.object({
	cardId: cardIdSchema,
	turn: z.number().int().nonnegative(),
	action: z.string().min(1),
	title: z.string().min(1),
	brief: z.string().min(1),
	details: fieldsSchema
}).strict();
/** Recorded decision of one card. */
const decisionSchema = z.object({
	cardId: cardIdSchema,
	action: z.string().min(1),
	phase: z.string().min(1),
	data: fieldsSchema.optional()
}).strict();
const viewSchema = z.object({
	proposals: z.record(z.string(), proposalSchema),
	decisions: z.record(z.string(), decisionSchema)
});
const stateSchema = z.object({
	/** Fork-inherited prefix length; inherited events create no proposals or decisions. */
	inheritedEventCount: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).transform(SessionLogOffset),
	/** False in a subagent Session: its answers offer no card, because only a live root can act on one. */
	offers: z.boolean(),
	view: viewSchema,
	/** Turn of the latest admitted proposal; later blocks of that turn create no card. */
	admittedTurn: z.number().int().nullable(),
	/** Decisions not yet reported to the model, by card id, with the seq of their record. */
	pendingStatus: z.record(z.string(), z.number())
});
/** Parse model-written JSON; malformed text yields undefined, which no card schema accepts. */
function parsedJson(text) {
	try {
		return JSON.parse(text);
	} catch {
		return;
	}
}
/** Fields of the first valid `action-card` block in an answer's text blocks; reasoning is not read. */
function cardFieldsOf(message) {
	for (const block of message.content) {
		if (block.type !== "text") continue;
		for (const fence of actionCardFences(block.text)) {
			const fields = cardFieldsSchema.safeParse(parsedJson(fence));
			if (fields.success) return fields.data;
		}
	}
}
/** Fold one recorded decision; a malformed or newer payload is skipped, because throwing would fail every later read of this Session. */
function decided(state, data, seq) {
	const decision = decisionSchema.safeParse(data);
	if (!decision.success) return state;
	return {
		...state,
		view: {
			...state.view,
			decisions: {
				...state.view.decisions,
				[decision.data.cardId]: decision.data
			}
		},
		pendingStatus: {
			...state.pendingStatus,
			[decision.data.cardId]: seq
		}
	};
}
/**
* Full-Session fold. The first valid `action-card` block in a turn's answer text becomes the card, named by the id of
* its assistant message. Later blocks of that turn create no card. Interrupted answers, subagent Sessions and events inherited
* by a forked Session create no proposals.
*/
const actionCardProjection = {
	key: "actionCards",
	stateVersion: 4,
	stateSchema,
	init: (header, inheritedEventCount) => ({
		inheritedEventCount,
		offers: header.origin !== "subagent",
		view: {
			proposals: {},
			decisions: {}
		},
		admittedTurn: null,
		pendingStatus: {}
	}),
	apply: (state, event) => {
		if (event.seq < state.inheritedEventCount) return state;
		switch (event.type) {
			case "user/message": {
				if (event.data.source.kind !== "action-cards") return state;
				const through = event.data.source.through;
				return {
					...state,
					pendingStatus: Object.fromEntries(Object.entries(state.pendingStatus).filter(([, seq]) => seq > through))
				};
			}
			case "assistant/message": {
				const { turn, message, interrupted } = event.data;
				if (!state.offers || interrupted === true || state.admittedTurn === turn) return state;
				const fields = cardFieldsOf(message);
				if (fields === void 0) return state;
				const cardId = brandString(message.id);
				const proposals = {
					...state.view.proposals,
					[cardId]: {
						cardId,
						turn,
						...fields
					}
				};
				return {
					...state,
					admittedTurn: turn,
					view: {
						...state.view,
						proposals
					}
				};
			}
			case "action-cards/decision": return decided(state, event.data, event.seq);
			default: {
				const record = pluginRecordOf(event);
				return record?.type === "plugin:action-cards/decision" ? decided(state, record.data, event.seq) : state;
			}
		}
	},
	wire: {
		summary: false,
		viewSchema,
		view: (state) => state.view
	}
};
//#endregion
//#region lib/types/index.js
/** Optional action cards below an answer: the switch, card state, user actions and status notices for registered kinds. */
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
/** The user action every card offers; the shared service records it. */
const DISMISS = "dismiss";
const STATUS_PREAMBLE = "Latest status of action cards from user actions and background work. These are status facts, not a request to start or retry work. Use these receipts instead of the earlier proposal when describing progress.";
const STATUS_CLOSING = "Continue with the user’s current request.";
/**
* Whether a plugin must refuse new work: its fiber or an ancestor is disposed or unloading, since a parent's disposal
* begins before the plugin's own effects run, or the plugin's own drain has begun.
* @param owner - the plugin's fiber.
* @param draining - whether the plugin's drain effect has started.
* @returns whether the plugin is stopping.
*/
function isPluginStopping(owner, draining) {
	for (let fiber = owner;; fiber = fiber.parent.fiber) {
		if (fiber.uid === null || fiber.state === 5) return true;
		if (fiber.parent.fiber === fiber) return draining;
	}
}
/** Own entries only: browser-supplied ids such as `toString` never reach inherited object members. */
function ownEntry(record, key) {
	return Object.hasOwn(record, key) ? record[key] : void 0;
}
function refused(reason) {
	return {
		status: "refused",
		reason
	};
}
/** Kind registry, skill switch, Session projection, user actions and status notices. */
let ActionCards = (() => {
	let _classSuper = TypertRemoteService;
	let _instanceExtraInitializers = [];
	let _act_decorators;
	return class ActionCards extends _classSuper {
		static {
			const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
			_act_decorators = [Remote];
			__esDecorate(this, null, _act_decorators, {
				kind: "method",
				name: "act",
				static: false,
				private: false,
				access: {
					has: (obj) => "act" in obj,
					get: (obj) => obj.act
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
			"sessionProjections",
			"remoteAccess"
		];
		static Config = Schema.object({ enabled: Schema.boolean().default(true).volatile() });
		projection;
		kinds = /* @__PURE__ */ new Map();
		/**
		* Actions whose kind unregistered. Cordis disposes a plugin's effects concurrently, so a kind's unload drain can
		* still record the outcome of its in-flight work after its registration is gone.
		*/
		retired = /* @__PURE__ */ new Set();
		actions = /* @__PURE__ */ new Map();
		/** Live `skillProvider` registrations, whose cached catalogs depend on `enabled`. */
		skillControls = /* @__PURE__ */ new Set();
		closing = false;
		owner;
		/**
		* @param ctx - Owning plugin context.
		* @param config - Validated card settings.
		*/
		constructor(ctx, config) {
			super(ctx, "actionCards");
			this.config = config;
			this.owner = ctx.fiber;
		}
		isLiveRoot(agent) {
			return this.ctx.agents.get(agent.id) === agent && agent.session.header.origin !== "subagent";
		}
		async [Service.init]() {
			this.projection = await this.ctx.sessionProjections.register(actionCardProjection);
			this.ctx.on("loader/volatile-update", () => {
				for (const control of this.skillControls) control.invalidate();
			});
			this.ctx.on("agent/pre-step", async ({ agent, signal }, next) => {
				const decision = await next();
				if (decision.kind === "reject" || signal.aborted || this.isStopping()) return decision;
				const state = this.projection.stateOf(agent.session);
				const pending = Object.values(state.pendingStatus);
				if (pending.length === 0) return decision;
				const receipts = Object.values(state.view.decisions).filter((receipt) => Object.hasOwn(state.pendingStatus, receipt.cardId));
				const guidance = new Set(receipts.flatMap((receipt) => this.kinds.get(receipt.action)?.statusGuidance ?? []));
				const updates = receipts.map((receipt) => {
					const fields = this.kinds.get(receipt.action)?.statusFields;
					const data = receipt.data === void 0 || fields === void 0 ? receipt.data : Object.fromEntries(Object.entries(receipt.data).filter(([key]) => fields.includes(key)));
					return {
						action: receipt.action,
						title: ownEntry(state.view.proposals, receipt.cardId)?.title,
						phase: receipt.phase,
						...data === void 0 ? {} : { data }
					};
				});
				return {
					...decision,
					messages: [...decision.messages, createUserMessage({
						source: {
							kind: "action-cards",
							through: SessionSeq(Math.max(...pending)),
							form: "notice",
							summary: "Action card status updated"
						},
						content: [{
							type: "text",
							text: [
								STATUS_PREAMBLE,
								...guidance,
								STATUS_CLOSING
							].join(" ") + "\n" + JSON.stringify(updates)
						}]
					})]
				};
			}, { prepend: true });
			this.ctx.effect(() => async () => {
				this.closing = true;
				await Promise.allSettled([...this.actions.values()]);
			}, "action-cards: drain user actions");
		}
		/**
		* Build a kind's skill provider. It lists the skill while recommendations are enabled.
		* @param candidate - the skill's catalog entry.
		* @param get - loads the skill's definition.
		* @returns the factory the kind passes to `ctx.skills.registerProvider`.
		*/
		skillProvider(candidate, get) {
			return (control) => {
				this.skillControls.add(control);
				control.signal.addEventListener("abort", () => {
					this.skillControls.delete(control);
				});
				return {
					name: candidate.provider,
					list: () => Promise.resolve(this.config.enabled.get() ? [candidate] : []),
					get
				};
			};
		}
		/**
		* Register one action kind for the caller's lifetime.
		* @param kind - the kind's details schema, verbs and handler.
		* @returns disposer removing the kind; actions on its cards are then unavailable.
		* @throws when another kind already registered the same action.
		*/
		register(kind) {
			const typed = (proposal) => {
				const details = kind.details.safeParse(proposal.details);
				return details.success ? {
					...proposal,
					details: details.data
				} : void 0;
			};
			const reconcile = kind.reconcile?.bind(kind);
			const entry = {
				verbs: kind.verbs,
				openPhases: kind.openPhases ?? [],
				statusGuidance: kind.statusGuidance,
				statusFields: kind.statusFields,
				dismissal: (proposal, payload) => {
					const card = typed(proposal);
					return card === void 0 ? void 0 : kind.dismissal?.(card, payload);
				},
				reconcile: reconcile === void 0 ? void 0 : async (agent, proposal) => {
					const card = typed(proposal);
					if (card !== void 0) await reconcile(agent, card);
				},
				act: (agent, proposal, verb, payload) => {
					const card = typed(proposal);
					return card === void 0 ? Promise.resolve(refused("unavailable")) : kind.act(agent, card, verb, payload);
				}
			};
			const dispose = this.ctx.effect(() => {
				if (this.kinds.has(kind.action)) throw new Error(`action-cards: action "${kind.action}" is already registered`);
				this.kinds.set(kind.action, entry);
				return () => {
					this.kinds.delete(kind.action);
					this.retired.add(kind.action);
				};
			}, `action-cards: kind ${kind.action}`);
			return () => {
				dispose();
			};
		}
		/**
		* Record a card decision in the Session log; the next model request reports it.
		* @param agent - agent whose Session owns the card.
		* @param decision - the card's new state.
		* @throws when no kind ever registered the decision's action with this service.
		*/
		record(agent, decision) {
			if (!this.kinds.has(decision.action) && !this.retired.has(decision.action)) throw new Error(`action-cards: cannot record a decision for unregistered action "${decision.action}"`);
			this.append(agent, decision);
		}
		/**
		* Read the cards of one Session.
		* @param session - a Session whose projections are prepared.
		* @returns proposals and decisions by card id.
		*/
		view(session) {
			return this.projection.stateOf(session).view;
		}
		/**
		* Apply a user action to a logged card. Shared checks run first, then the kind reconciles the card; `dismiss` is
		* recorded here and every other verb goes to the card's kind. `dismiss` also works on an unstarted card whose kind
		* is no longer registered. Concurrent actions on one card share one operation.
		* @param agent - live root resolved from the displayed Session.
		* @param cardId - the card's id in the Session's card view.
		* @param verb - `dismiss` or one of the kind's verbs.
		* @param payload - kind-defined fields such as a chosen location.
		* @returns acceptance of background work, the decision in effect, or a refusal.
		*/
		act(agent, cardId, verb, payload) {
			if (this.isStopping()) return Promise.resolve(refused("closing"));
			if (!this.isLiveRoot(agent)) return Promise.resolve(refused("not-live-root"));
			const proposal = ownEntry(this.projection.stateOf(agent.session).view.proposals, cardId);
			if (proposal === void 0) return Promise.resolve(refused("unknown"));
			const kind = this.kinds.get(proposal.action);
			if (verb === DISMISS) return this.coalesce(agent, cardId, () => this.dismiss(agent, kind, proposal, payload));
			const policy = kind === void 0 ? void 0 : ownEntry(kind.verbs, verb);
			if (kind === void 0 || policy === void 0) return Promise.resolve(refused("unavailable"));
			if (policy.global === true && !this.ctx.remoteAccess.allows({ kind: "global" })) return Promise.resolve(refused("access-denied"));
			return this.coalesce(agent, cardId, () => this.perform(agent, kind, proposal, verb, policy, payload));
		}
		/** Share one operation per card, run under the Agent's initiator, until it settles. */
		coalesce(agent, cardId, run) {
			const key = JSON.stringify([agent.id, cardId]);
			const existing = this.actions.get(key);
			if (existing !== void 0) return existing;
			const operation = this.ctx.agents.withInitiator(agent, run).finally(() => {
				this.actions.delete(key);
			});
			this.actions.set(key, operation);
			return operation;
		}
		/**
		* Await the kind's reconciliation. A kind that unloads meanwhile still handles the action and refuses it itself.
		* @returns a refusal when reconciliation failed or the root closed meanwhile; undefined to continue.
		*/
		async reconciled(agent, kind, proposal, verb) {
			if (kind.reconcile === void 0) return void 0;
			try {
				await kind.reconcile(agent, proposal);
			} catch (error) {
				this.ctx.logger.warn("Cannot reconcile action card %s before %s: %s", proposal.cardId, verb, String(error));
				return refused("unavailable");
			}
			return this.isLiveRoot(agent) ? void 0 : refused("not-live-root");
		}
		async dismiss(agent, kind, proposal, payload) {
			const refusal = kind === void 0 ? void 0 : await this.reconciled(agent, kind, proposal, DISMISS);
			if (refusal !== void 0) return refusal;
			const decision = ownEntry(this.projection.stateOf(agent.session).view.decisions, proposal.cardId);
			if (decision !== void 0 && (decision.phase === "dismissed" || kind?.openPhases.includes(decision.phase) !== true)) return {
				status: "settled",
				decision
			};
			const data = kind?.dismissal(proposal, payload);
			const dismissed = {
				cardId: proposal.cardId,
				action: proposal.action,
				phase: "dismissed",
				...data === void 0 ? {} : { data }
			};
			this.append(agent, dismissed);
			return {
				status: "settled",
				decision: dismissed
			};
		}
		async perform(agent, kind, proposal, verb, policy, payload) {
			const refusal = await this.reconciled(agent, kind, proposal, verb);
			if (refusal !== void 0) return refusal;
			const decision = ownEntry(this.projection.stateOf(agent.session).view.decisions, proposal.cardId);
			if (decision?.phase === "dismissed") return {
				status: "settled",
				decision
			};
			if (policy.writes === true && this.ctx.get("sandboxPolicy")?.resolve({ session: agent.session }).mode === "read-only") return refused("read-only");
			return await kind.act(agent, proposal, verb, payload);
		}
		append(agent, decision) {
			agent.session.append("action-cards/decision", decision);
		}
		isStopping() {
			return isPluginStopping(this.owner, this.closing);
		}
	};
})();
//#endregion
export { ActionCards, ActionCards as default, isPluginStopping };
