import { Remote, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
//#region lib/types/index.js
/**
* Connector account surfaces, Host half. CLI app plugins and MCP connectors register their accounts with
* `ctx.connectorAccounts`; the Plugins page follows every registered account through the `connectorAccounts` Remote and
* starts or cancels operations through it, so the browser never learns how an account connects.
* @module @deepseek-ai/dsh-client-ui-connector-account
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
function registeredOf(registration) {
	const { key, packageName, source, operations, copy, present } = registration;
	return {
		packageName,
		entry: () => {
			const view = source.snapshot();
			const { operation, result } = view;
			const notice = result?.outcome === "succeeded" ? operations.find((candidate) => candidate.kind === result.kind)?.notice : void 0;
			return {
				key,
				...packageName === void 0 ? {} : { packageName },
				copy,
				display: present(view),
				...operation === void 0 ? {} : { operation: {
					id: operation.id,
					...operation.authorizationUrl === void 0 ? {} : { authorizationUrl: operation.authorizationUrl }
				} },
				...result === void 0 ? {} : { result: {
					id: result.id,
					...notice === void 0 ? {} : { notice }
				} }
			};
		},
		refresh: () => {
			source.refresh();
		},
		start: (operation) => {
			const kind = operations.find((candidate) => candidate.kind === operation)?.kind;
			if (kind === void 0) throw new Error(`connectorAccounts: ${key} has no page operation ${operation}`);
			return source.start(kind);
		},
		cancel: (id) => source.cancel(id)
	};
}
let ConnectorAccounts = (() => {
	let _classSuper = TypertRemoteService;
	let _instanceExtraInitializers = [];
	let _watch_decorators;
	let _start_decorators;
	let _cancel_decorators;
	return class ConnectorAccounts extends _classSuper {
		static {
			const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
			_watch_decorators = [Remote({ mode: "stream" })];
			_start_decorators = [Remote];
			_cancel_decorators = [Remote];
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
			__esDecorate(this, null, _start_decorators, {
				kind: "method",
				name: "start",
				static: false,
				private: false,
				access: {
					has: (obj) => "start" in obj,
					get: (obj) => obj.start
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _cancel_decorators, {
				kind: "method",
				name: "cancel",
				static: false,
				private: false,
				access: {
					has: (obj) => "cancel" in obj,
					get: (obj) => obj.cancel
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
		accounts = (__runInitializers(this, _instanceExtraInitializers), /* @__PURE__ */ new Map());
		listeners = /* @__PURE__ */ new Set();
		lifetime = new AbortController();
		subscribers = 0;
		/** @param ctx - the Host context the registry serves the page from. */
		constructor(ctx) {
			super(ctx, "connectorAccounts");
			ctx.effect(() => () => {
				this.lifetime.abort(/* @__PURE__ */ new Error("connectorAccounts: registry disposed"));
			});
		}
		/**
		* Show one account on the Plugins page for as long as the returned disposer has not run.
		* @param registration - the account key, its bundle package, the account source, the page operations, and the
		*   presentation.
		* @returns an idempotent disposer that withdraws the account.
		* @throws when another account already uses the key or the package.
		*/
		register(registration) {
			const { key, packageName } = registration;
			if (this.accounts.has(key)) throw new Error(`connectorAccounts: ${key} is already registered`);
			if (packageName !== void 0 && [...this.accounts.values()].some((account) => account.packageName === packageName)) throw new Error(`connectorAccounts: ${packageName} already has an account`);
			this.accounts.set(key, registeredOf(registration));
			const stop = registration.source.observe(() => {
				this.changed();
			});
			if (this.subscribers > 0) registration.source.refresh();
			this.changed();
			let active = true;
			return () => {
				if (!active) return;
				active = false;
				stop();
				this.accounts.delete(key);
				this.changed();
			};
		}
		/**
		* Follow every registered account; each new subscriber starts a check of each account that runs no operation.
		* @param signal - the Client's observation lifetime; disposal also ends the stream.
		* @returns the current accounts, then each changed set, coalescing changes that arrive before the next read.
		*/
		async *watch(signal) {
			const combined = AbortSignal.any([signal, this.lifetime.signal]);
			let wake = Promise.withResolvers();
			let changed = true;
			const notify = () => {
				changed = true;
				wake.resolve();
			};
			this.listeners.add(notify);
			combined.addEventListener("abort", notify, { once: true });
			this.subscribers += 1;
			try {
				for (const account of this.accounts.values()) account.refresh();
				for (;;) {
					if (!changed) await wake.promise;
					if (combined.aborted) break;
					wake = Promise.withResolvers();
					changed = false;
					yield { accounts: [...this.accounts.values()].map((account) => account.entry()) };
				}
			} finally {
				this.subscribers -= 1;
				this.listeners.delete(notify);
				combined.removeEventListener("abort", notify);
			}
		}
		/**
		* Start one of the operations the account registered as page actions.
		* @param key - the account key.
		* @param operation - the operation kind.
		* @returns the operation identity once the account's source has started it.
		* @throws for an unknown account or operation, or whatever the account's source refuses, such as a second operation.
		*/
		async start(key, operation) {
			return await this.account(key).start(operation);
		}
		/**
		* Cancel one operation while its phase is cancellable, and wait for it to settle.
		* @param key - the account key.
		* @param id - the operation to cancel; a finished one or a phase that is not cancellable is ignored.
		* @returns after the operation settles, or at once when nothing is cancelled.
		* @throws for an unknown account.
		*/
		cancel(key, id) {
			return this.account(key).cancel(id);
		}
		account(key) {
			const account = this.accounts.get(key);
			if (account === void 0) throw new Error(`connectorAccounts: ${key} is not registered`);
			return account;
		}
		changed() {
			for (const notify of this.listeners) notify();
		}
	};
})();
//#endregion
export { ConnectorAccounts as default };
