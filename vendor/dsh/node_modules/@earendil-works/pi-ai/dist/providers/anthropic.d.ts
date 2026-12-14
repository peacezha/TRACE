import type { AnthropicMessagesSettings } from "../api/anthropic-messages.ts";
import { type Provider } from "../models.ts";
/** The Anthropic provider; `settings` apply to every request, e.g. `{ claudeCodeToolNames: false }`. */
export declare function anthropicProvider(settings?: AnthropicMessagesSettings): Provider<"anthropic-messages">;
//# sourceMappingURL=anthropic.d.ts.map