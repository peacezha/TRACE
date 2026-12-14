import z from "@deepseek-ai/schemastery";
import { HarnessError, createUserMessage } from "@deepseek-ai/dsh-llm";
//#region lib/types/reminder.js
/** User-metadata line in the DeepSeek chat application's reminder format. */
/** Languages with a weekday and language-name entry, by ISO 639 language code. */
const REMINDER_LANGUAGES = [
	"zh",
	"en",
	"ja",
	"es",
	"fr",
	"de",
	"ru",
	"pt"
];
/** Build one weekday table from names listed Monday first. */
function week(monday, tuesday, wednesday, thursday, friday, saturday, sunday) {
	return {
		Monday: monday,
		Tuesday: tuesday,
		Wednesday: wednesday,
		Thursday: thursday,
		Friday: friday,
		Saturday: saturday,
		Sunday: sunday
	};
}
const VOCABULARY = {
	zh: {
		name: "中文",
		weekdays: week("星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日")
	},
	en: {
		name: "English",
		weekdays: week("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
	},
	ja: {
		name: "日本語",
		weekdays: week("月曜日", "火曜日", "水曜日", "木曜日", "金曜日", "土曜日", "日曜日")
	},
	es: {
		name: "español",
		weekdays: week("Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo")
	},
	fr: {
		name: "français",
		weekdays: week("Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche")
	},
	de: {
		name: "Deutsch",
		weekdays: week("Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag")
	},
	ru: {
		name: "русский",
		weekdays: week("Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье")
	},
	pt: {
		name: "português",
		weekdays: week("Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado", "Domingo")
	}
};
/** Platform segment. The chat application writes `App` for its mobile clients and `Web` for every other client. */
const PLATFORM = "Web";
/**
* Select the reminder language for a BCP 47 locale.
* @param locale - a valid locale tag, such as the Host process locale.
* @returns the entry for the tag's language subtag, or English when it has none.
*/
function reminderLanguage(locale) {
	const language = new Intl.Locale(locale).language;
	return REMINDER_LANGUAGES.find((candidate) => candidate === language) ?? "en";
}
/**
* Render `<date>,<weekday>,<location>,<platform>,<language>` for one instant.
* The location segment is empty: the Host has no location for the person.
* @param now - epoch milliseconds to describe.
* @param timeZone - IANA zone whose calendar date is reported.
* @param language - language of the weekday and language segments.
* @returns the reminder line.
* @throws RangeError when `timeZone` is not a zone the platform accepts.
*/
function renderReminder(now, timeZone, language) {
	const formatter = new Intl.DateTimeFormat("en-US", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		weekday: "long"
	});
	const parts = Object.fromEntries(formatter.formatToParts(now).map((part) => [part.type, part.value]));
	const vocabulary = VOCABULARY[language];
	return `${parts.year}-${parts.month}-${parts.day},${vocabulary.weekdays[parts.weekday]},,${PLATFORM},${vocabulary.name}`;
}
//#endregion
//#region lib/types/index.js
/**
* Opt-in user metadata in the DeepSeek chat application's reminder format.
* Each step that admits user input adds one durable, source-attributed line
* with the date, weekday, platform, and language.
*
* @module @deepseek-ai/dsh-latest-reminder
*/
/** Cordis plugin name used by loader diagnostics. */
const name = "latest-reminder";
/** The agent registry that owns pre-step processing. */
const inject = ["agents"];
/** Schemastery validation for {@link Config}. */
const Config = z.object({
	language: z.union([...REMINDER_LANGUAGES]),
	timeZone: z.string()
});
/** The browser zone a person's message reported, when it reported one. */
function reportedTimeZone(message) {
	const source = message.source;
	return "clientTimeZone" in source && typeof source.clientTimeZone === "string" ? source.clientTimeZone : void 0;
}
/** One reminder line as the durable user-role message the Session records. */
function reminderMessage(text) {
	return createUserMessage({
		content: [{
			type: "text",
			text: `<system-reminder>\n${text}\n</system-reminder>`
		}],
		source: {
			kind: name,
			form: "snapshot",
			sections: [{
				name,
				text
			}]
		}
	});
}
/**
* Register a prepended pre-step listener for the lifetime of `ctx`.
* A step whose entering messages include a person's message receives one
* reminder behind them; tool-result steps and steps without such a message receive none.
* @param ctx - plugin context; the listener is disposed with it.
* @param config - reminder language and fallback zone.
* @throws a `HarnessError` with code `LATEST_REMINDER_INVALID_CONFIG` when the configured zone is not an IANA zone the platform accepts.
*/
function apply(ctx, config) {
	const host = new Intl.DateTimeFormat().resolvedOptions();
	const language = config.language ?? reminderLanguage(host.locale);
	const fallbackTimeZone = config.timeZone ?? host.timeZone;
	try {
		renderReminder(0, fallbackTimeZone, language);
	} catch (error) {
		throw new HarnessError(`latest-reminder: invalid IANA timeZone ${JSON.stringify(fallbackTimeZone)}`, "LATEST_REMINDER_INVALID_CONFIG", { cause: error });
	}
	ctx.on("agent/pre-step", async ({ signal }, next) => {
		const decision = await next();
		if (decision.kind === "reject" || signal.aborted) return decision;
		const input = decision.messages.findLast((message) => message.source.kind === "user");
		if (input === void 0) return decision;
		const reminder = reminderMessage(renderReminder(Date.now(), reportedTimeZone(input) ?? fallbackTimeZone, language));
		return {
			...decision,
			messages: decision.messages.concat(reminder)
		};
	}, { prepend: true });
}
//#endregion
export { Config, apply, inject, name };
