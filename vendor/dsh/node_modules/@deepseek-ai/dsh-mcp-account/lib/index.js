import { Service } from "@deepseek-ai/cordis";
import { randomUUID } from "node:crypto";
import { brandString } from "@deepseek-ai/dsh-brand";
import { assertNever } from "@deepseek-ai/dsh-util-values";
//#region lib/types/locales.js
/** Chinese dictionary and key source. */
const zh = {
	"status.checking": "正在检查连接",
	"status.disconnected": "未连接",
	"status.waiting-browser": "等待你在浏览器中确认",
	"status.authorizing": "正在连接",
	"status.connecting": "正在连接",
	"status.connected": "已连接",
	"status.reconnect": "需要重新连接",
	"status.unavailable": "暂时无法连接",
	"detail.reconnect.expired": "授权已过期，请重新连接。",
	"detail.reconnect.binding": "授权与当前设置不再匹配，请重新连接。",
	"detail.unavailable": "已保留现有授权，可以稍后重试。",
	hostBrowser: "授权需要在运行 DSH 的这台电脑上的浏览器中完成。",
	failed: "授权未完成，请重试",
	"action.reconnect": "重新连接",
	"action.open": "打开授权页面",
	"action.cancel": "取消",
	"action.signOut": "退出登录",
	"action.reauthorize": "重新授权",
	"action.retry": "重试",
	"badge.connected": "已连接",
	"badge.disconnected": "未连接",
	"badge.reconnect": "需要重新连接",
	"badge.unavailable": "暂时无法连接",
	"badge.connecting": "连接中"
};
/** English dictionary. */
const en = {
	"status.checking": "Checking connection",
	"status.disconnected": "Not connected",
	"status.waiting-browser": "Waiting for you to confirm in the browser",
	"status.authorizing": "Connecting",
	"status.connecting": "Connecting",
	"status.connected": "Connected",
	"status.reconnect": "Reconnection needed",
	"status.unavailable": "Cannot connect right now",
	"detail.reconnect.expired": "The authorization has expired. Connect again.",
	"detail.reconnect.binding": "The authorization no longer matches the current settings. Connect again.",
	"detail.unavailable": "The existing authorization is kept. Try again later.",
	hostBrowser: "Authorization must be completed in a browser on the computer running DSH.",
	failed: "Authorization was not completed. Try again.",
	"action.reconnect": "Connect again",
	"action.open": "Open authorization page",
	"action.cancel": "Cancel",
	"action.signOut": "Sign out",
	"action.reauthorize": "Authorize again",
	"action.retry": "Retry",
	"badge.connected": "Connected",
	"badge.disconnected": "Not connected",
	"badge.reconnect": "Reconnect",
	"badge.unavailable": "Unavailable",
	"badge.connecting": "Connecting"
};
/** Japanese dictionary. */
const ja = {
	"status.checking": "接続を確認中",
	"status.disconnected": "未接続",
	"status.waiting-browser": "ブラウザーでの確認を待っています",
	"status.authorizing": "接続中",
	"status.connecting": "接続中",
	"status.connected": "接続済み",
	"status.reconnect": "再接続が必要です",
	"status.unavailable": "現在接続できません",
	"detail.reconnect.expired": "認可の有効期限が切れました。再度接続してください。",
	"detail.reconnect.binding": "認可が現在の設定と一致しなくなりました。再度接続してください。",
	"detail.unavailable": "現在の認可は保持されています。しばらくしてから再試行してください。",
	hostBrowser: "認可は、DSH を実行しているコンピューターのブラウザーで完了する必要があります。",
	failed: "認可が完了しませんでした。もう一度お試しください。",
	"action.reconnect": "再接続",
	"action.open": "認可ページを開く",
	"action.cancel": "キャンセル",
	"action.signOut": "サインアウト",
	"action.reauthorize": "再認可",
	"action.retry": "再試行",
	"badge.connected": "接続済み",
	"badge.disconnected": "未接続",
	"badge.reconnect": "要再接続",
	"badge.unavailable": "利用不可",
	"badge.connecting": "接続中"
};
/** Spanish dictionary. */
const es = {
	"status.checking": "Comprobando la conexión",
	"status.disconnected": "No conectado",
	"status.waiting-browser": "Esperando su confirmación en el navegador",
	"status.authorizing": "Conectando",
	"status.connecting": "Conectando",
	"status.connected": "Conectado",
	"status.reconnect": "Se necesita volver a conectar",
	"status.unavailable": "No se puede conectar en este momento",
	"detail.reconnect.expired": "La autorización ha caducado. Vuelva a conectar.",
	"detail.reconnect.binding": "La autorización ya no coincide con la configuración actual. Vuelva a conectar.",
	"detail.unavailable": "Se conserva la autorización actual. Inténtelo de nuevo más tarde.",
	hostBrowser: "La autorización debe completarse en un navegador de la computadora donde se ejecuta DSH.",
	failed: "La autorización no se completó. Inténtelo de nuevo.",
	"action.reconnect": "Volver a conectar",
	"action.open": "Abrir página de autorización",
	"action.cancel": "Cancelar",
	"action.signOut": "Cerrar sesión",
	"action.reauthorize": "Volver a autorizar",
	"action.retry": "Reintentar",
	"badge.connected": "Conectado",
	"badge.disconnected": "No conectado",
	"badge.reconnect": "Reconectar",
	"badge.unavailable": "No disponible",
	"badge.connecting": "Conectando"
};
/** French dictionary. */
const fr = {
	"status.checking": "Vérification de la connexion",
	"status.disconnected": "Non connecté",
	"status.waiting-browser": "En attente de votre confirmation dans le navigateur",
	"status.authorizing": "Connexion en cours",
	"status.connecting": "Connexion en cours",
	"status.connected": "Connecté",
	"status.reconnect": "Reconnexion nécessaire",
	"status.unavailable": "Connexion impossible pour le moment",
	"detail.reconnect.expired": "L’autorisation a expiré. Reconnectez-vous.",
	"detail.reconnect.binding": "L’autorisation ne correspond plus aux paramètres actuels. Reconnectez-vous.",
	"detail.unavailable": "L’autorisation existante est conservée. Réessayez plus tard.",
	hostBrowser: "L’autorisation doit être effectuée dans un navigateur de l’ordinateur qui exécute DSH.",
	failed: "L’autorisation n’a pas abouti. Réessayez.",
	"action.reconnect": "Se reconnecter",
	"action.open": "Ouvrir la page d’autorisation",
	"action.cancel": "Annuler",
	"action.signOut": "Se déconnecter",
	"action.reauthorize": "Autoriser à nouveau",
	"action.retry": "Réessayer",
	"badge.connected": "Connecté",
	"badge.disconnected": "Non connecté",
	"badge.reconnect": "À reconnecter",
	"badge.unavailable": "Indisponible",
	"badge.connecting": "Connexion en cours"
};
/** German dictionary. */
const de = {
	"status.checking": "Verbindung wird geprüft",
	"status.disconnected": "Nicht verbunden",
	"status.waiting-browser": "Warten auf Ihre Bestätigung im Browser",
	"status.authorizing": "Wird verbunden",
	"status.connecting": "Wird verbunden",
	"status.connected": "Verbunden",
	"status.reconnect": "Erneute Verbindung erforderlich",
	"status.unavailable": "Verbindung gerade nicht möglich",
	"detail.reconnect.expired": "Die Autorisierung ist abgelaufen. Verbinden Sie erneut.",
	"detail.reconnect.binding": "Die Autorisierung passt nicht mehr zu den aktuellen Einstellungen. Verbinden Sie erneut.",
	"detail.unavailable": "Die bestehende Autorisierung bleibt erhalten. Versuchen Sie es später erneut.",
	hostBrowser: "Die Autorisierung muss in einem Browser auf dem Computer abgeschlossen werden, auf dem DSH läuft.",
	failed: "Die Autorisierung wurde nicht abgeschlossen. Versuchen Sie es erneut.",
	"action.reconnect": "Erneut verbinden",
	"action.open": "Autorisierungsseite öffnen",
	"action.cancel": "Abbrechen",
	"action.signOut": "Abmelden",
	"action.reauthorize": "Erneut autorisieren",
	"action.retry": "Erneut versuchen",
	"badge.connected": "Verbunden",
	"badge.disconnected": "Nicht verbunden",
	"badge.reconnect": "Neu verbinden",
	"badge.unavailable": "Nicht verfügbar",
	"badge.connecting": "Wird verbunden"
};
/** Russian dictionary. */
const ru = {
	"status.checking": "Проверка подключения",
	"status.disconnected": "Не подключено",
	"status.waiting-browser": "Ожидание вашего подтверждения в браузере",
	"status.authorizing": "Подключение",
	"status.connecting": "Подключение",
	"status.connected": "Подключено",
	"status.reconnect": "Требуется повторное подключение",
	"status.unavailable": "Сейчас не удаётся подключиться",
	"detail.reconnect.expired": "Срок действия авторизации истёк. Подключитесь снова.",
	"detail.reconnect.binding": "Авторизация больше не соответствует текущим настройкам. Подключитесь снова.",
	"detail.unavailable": "Текущая авторизация сохранена. Повторите попытку позже.",
	hostBrowser: "Авторизацию нужно завершить в браузере на компьютере, где запущен DSH.",
	failed: "Авторизация не завершена. Повторите попытку.",
	"action.reconnect": "Подключить снова",
	"action.open": "Открыть страницу авторизации",
	"action.cancel": "Отмена",
	"action.signOut": "Выйти",
	"action.reauthorize": "Авторизовать заново",
	"action.retry": "Повторить",
	"badge.connected": "Подключено",
	"badge.disconnected": "Не подключено",
	"badge.reconnect": "Переподключить",
	"badge.unavailable": "Недоступно",
	"badge.connecting": "Подключение"
};
/** Portuguese dictionary. */
const pt = {
	"status.checking": "Verificando a conexão",
	"status.disconnected": "Não conectado",
	"status.waiting-browser": "Aguardando sua confirmação no navegador",
	"status.authorizing": "Conectando",
	"status.connecting": "Conectando",
	"status.connected": "Conectado",
	"status.reconnect": "É necessário reconectar",
	"status.unavailable": "Não é possível conectar no momento",
	"detail.reconnect.expired": "A autorização expirou. Conecte novamente.",
	"detail.reconnect.binding": "A autorização não corresponde mais às configurações atuais. Conecte novamente.",
	"detail.unavailable": "A autorização atual foi mantida. Tente novamente mais tarde.",
	hostBrowser: "A autorização deve ser concluída em um navegador no computador que executa o DSH.",
	failed: "A autorização não foi concluída. Tente novamente.",
	"action.reconnect": "Conectar novamente",
	"action.open": "Abrir página de autorização",
	"action.cancel": "Cancelar",
	"action.signOut": "Sair",
	"action.reauthorize": "Autorizar novamente",
	"action.retry": "Tentar novamente",
	"badge.connected": "Conectado",
	"badge.disconnected": "Não conectado",
	"badge.reconnect": "Reconectar",
	"badge.unavailable": "Indisponível",
	"badge.connecting": "Conectando"
};
/**
* The shared copy of one key in every shipped language.
* @param key - the dictionary key.
* @returns the text each browser resolves in its active language.
*/
function text(key) {
	return {
		en: en[key],
		zh: zh[key],
		ja: ja[key],
		es: es[key],
		fr: fr[key],
		de: de[key],
		ru: ru[key],
		pt: pt[key]
	};
}
//#endregion
//#region lib/types/account.js
/**
* One connector's MCP server account as the Plugins page shows it: the manager's view of the server, with its running
* authorization as the operation, and the page's operations run through the manager.
*/
function isRunning(phase) {
	return phase !== "authorized" && phase !== "cancelled" && phase !== "failed";
}
/** The page follows an authorization by the manager's attempt identity. */
function operationId(id) {
	return brandString(id);
}
/** Reads one server's account from the MCP manager and runs the page's operations through it. */
var ServerAccount = class {
	ctx;
	server;
	/** The latest sign-out or restart the page ran, until the next authorization starts. */
	finished;
	listeners = /* @__PURE__ */ new Set();
	/**
	* @param ctx - the context carrying the MCP manager.
	* @param server - the server's name with the manager.
	*/
	constructor(ctx, server) {
		this.ctx = ctx;
		this.server = server;
	}
	/** @returns the server's view, with a running authorization as the operation and the latest finished operation. */
	snapshot() {
		const account = this.ctx.mcpManager.list().find((view) => view.name === this.server);
		const attempt = account?.authorization;
		if (attempt === void 0) return {
			account,
			...this.finished === void 0 ? {} : { result: this.finished }
		};
		const id = operationId(attempt.id);
		const { phase } = attempt;
		if (isRunning(phase)) return {
			account,
			operation: {
				id,
				kind: "connect",
				phase,
				cancellable: true,
				...attempt.authorizationUrl === void 0 ? {} : { authorizationUrl: attempt.authorizationUrl }
			}
		};
		return {
			account,
			result: this.finished ?? {
				id,
				kind: "connect",
				outcome: phase === "authorized" ? "succeeded" : phase
			}
		};
	}
	/**
	* @param listener - called after each change of the server's status or authorization, and after the page's sign-out
	*   or restart.
	* @returns a disposer that stops the calls.
	*/
	observe(listener) {
		this.listeners.add(listener);
		const stop = this.ctx.on("mcp-manager/status", (name) => {
			if (name === this.server) listener();
		});
		return () => {
			this.listeners.delete(listener);
			stop();
		};
	}
	/** The manager publishes every change of the server, so there is nothing to check. */
	refresh() {}
	/**
	* @param kind - the page operation.
	* @returns the authorization attempt's identity, or a new identity once a sign-out or restart has finished.
	* @throws what the manager throws, such as for a server without OAuth or whose configuration is changing.
	*/
	async start(kind) {
		switch (kind) {
			case "connect":
				this.finished = void 0;
				return operationId((await this.ctx.mcpManager.startAuthorization(this.server)).id);
			case "sign-out":
				await this.ctx.mcpManager.signOut(this.server);
				return this.finish(kind);
			case "retry":
				await this.ctx.mcpManager.restart(this.server);
				return this.finish(kind);
			/* v8 ignore next -- closed operation kind union */
			default: return assertNever(kind);
		}
	}
	/**
	* @param id - the authorization to cancel; the manager ignores any other identity.
	* @returns after the authorization's work drains.
	*/
	async cancel(id) {
		await this.ctx.mcpManager.cancelAuthorization(this.server, brandString(id));
	}
	finish(kind) {
		const id = operationId(randomUUID());
		this.finished = {
			id,
			kind,
			outcome: "succeeded"
		};
		for (const listener of this.listeners) listener();
		return id;
	}
};
const CONNECT = {
	kind: "start",
	operation: "connect"
};
const CANCEL = {
	label: text("action.cancel"),
	command: { kind: "cancel" },
	variant: "ghost"
};
function connecting(status, detail, buttons) {
	return {
		phase: "connecting",
		status: text(status),
		badge: text("badge.connecting"),
		detail,
		buttons,
		notes: []
	};
}
function unavailable(retryable, failure) {
	const buttons = retryable ? [{
		label: text("action.retry"),
		command: {
			kind: "start",
			operation: "retry"
		}
	}] : [];
	return {
		phase: "unavailable",
		status: text("status.unavailable"),
		badge: text("badge.unavailable"),
		detail: text("detail.unavailable"),
		buttons,
		notes: [],
		...failure
	};
}
function reconnectDetail(reason, copy) {
	switch (reason) {
		case "rejected": return copy.detail.rejected;
		case "scope": return copy.detail.scope;
		case "expired": return text("detail.reconnect.expired");
		case "binding": return text("detail.reconnect.binding");
		/* v8 ignore next -- closed reason union */
		default: return assertNever(reason);
	}
}
/**
* What the section shows for one server: the manager's status and the latest authorization, in the shared copy and the
* connector's text. A server that needs authorization again shows as disconnected, with the reason in its detail; a
* connected server can authorize again without signing out first.
* @param view - the server as the manager lists it.
* @param copy - the connector's text.
* @returns the section's display.
*/
function present(view, copy) {
	const server = view.account;
	if (server === void 0) return {
		phase: "checking",
		status: text("status.checking"),
		buttons: [],
		notes: []
	};
	const attempt = server.authorization;
	switch (attempt?.phase) {
		case "waiting-browser": return connecting("status.waiting-browser", copy.detail.waitingBrowser, [{
			label: text("action.open"),
			command: { kind: "open" },
			variant: "primary"
		}, CANCEL]);
		case "starting":
		case "exchanging":
		case "committing": return connecting("status.authorizing", copy.detail.authorizing, [CANCEL]);
		default: break;
	}
	const failure = attempt?.phase === "failed" ? { failure: { text: text("failed") } } : {};
	const status = server.status;
	switch (status.state) {
		case "connected": {
			const signOut = text("action.signOut");
			return {
				phase: "connected",
				status: text("status.connected"),
				badge: text("badge.connected"),
				detail: copy.detail.connected,
				notes: [],
				buttons: [{
					label: text("action.reauthorize"),
					command: CONNECT
				}, {
					label: signOut,
					command: {
						kind: "start",
						operation: "sign-out"
					},
					confirm: {
						title: copy.signOut.title,
						body: copy.signOut.body,
						label: signOut
					}
				}]
			};
		}
		case "connecting":
		case "reconnecting": return connecting("status.connecting", copy.detail.connecting, []);
		case "waiting-authorization": return status.reason === "missing" ? {
			phase: "disconnected",
			status: text("status.disconnected"),
			badge: text("badge.disconnected"),
			detail: copy.detail.disconnected,
			buttons: [{
				label: copy.connect,
				command: CONNECT,
				variant: "primary"
			}],
			connect: CONNECT,
			notes: [],
			...failure
		} : {
			phase: "disconnected",
			status: text("status.reconnect"),
			badge: text("badge.reconnect"),
			detail: reconnectDetail(status.reason, copy),
			buttons: [{
				label: text("action.reconnect"),
				command: CONNECT,
				variant: "primary"
			}],
			connect: CONNECT,
			notes: [],
			...failure
		};
		case "closed": return unavailable(true, failure);
		case "waiting-credentials":
		case "disabled": return unavailable(false, failure);
		case "failed": return unavailable(status.reason !== "cleanup" && status.reason !== "unclosed-generation", failure);
		/* v8 ignore next -- closed managed status union */
		default: return assertNever(status);
	}
}
/**
* The section's fixed text: the connector's title and activation prompt, under the shared line on where authorization
* completes.
* @param copy - the connector's text.
* @returns the registry's copy.
*/
function sectionCopy(copy) {
	return {
		title: copy.title,
		hint: text("hostBrowser"),
		activation: {
			title: copy.activation.title,
			body: copy.activation.body,
			connect: copy.connect
		}
	};
}
//#endregion
//#region lib/types/index.js
/**
* MCP connector accounts on the Plugins page. A connector plugin registers its OAuth server with `ctx.mcpAccounts`, and
* this service shows the server's account through `ctx.connectorAccounts`: the MCP manager's status and authorization
* decide what the section shows, and the page's operations authorize, cancel, sign out, and restart through the manager
* on the Host.
* @module @deepseek-ai/dsh-mcp-account
*/
/** Shows each connector's MCP server account in the connector account registry. */
var McpAccounts = class extends Service {
	static inject = ["mcpManager", "connectorAccounts"];
	/** A service method's `this.ctx` is the caller's context, so the accounts reach the manager and the registry through this one. */
	ownerContext;
	/** @param ctx - the Host context carrying the MCP manager and the connector account registry. */
	constructor(ctx) {
		super(ctx, "mcpAccounts");
		this.ownerContext = ctx;
	}
	/**
	* Show one connector's server account on its bundle page for as long as the returned disposer has not run. The
	* account's key is `mcp:<server>`.
	* @param registration - the server name, the bundle package, and the connector's text.
	* @returns the registry's idempotent disposer, which withdraws the account.
	* @throws when another account already uses the server or the package.
	*/
	register(registration) {
		const { server, packageName, copy } = registration;
		return this.ownerContext.connectorAccounts.register({
			key: `mcp:${server}`,
			...packageName === void 0 ? {} : { packageName },
			source: new ServerAccount(this.ownerContext, server),
			copy: sectionCopy(copy),
			operations: [
				{
					kind: "connect",
					notice: copy.notice.connected
				},
				{
					kind: "sign-out",
					notice: copy.notice.signedOut
				},
				{ kind: "retry" }
			],
			present: (view) => present(view, copy)
		});
	}
};
//#endregion
export { McpAccounts as default };
