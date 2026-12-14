import { lazyApi } from "./lazy.js";
/** The Anthropic Messages API, loaded on its first request; `settings` apply to every request. */
export const anthropicMessagesApi = (settings) => {
    if (settings === undefined)
        return lazyApi(() => import("./anthropic-messages.js"));
    let streams;
    return lazyApi(async () => {
        streams ??= (await import("./anthropic-messages.js")).anthropicMessagesStreams(settings);
        return streams;
    });
};
//# sourceMappingURL=anthropic-messages.lazy.js.map