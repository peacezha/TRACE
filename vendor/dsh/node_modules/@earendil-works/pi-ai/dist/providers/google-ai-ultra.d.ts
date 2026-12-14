import type { GoogleAiUltraClient } from "../auth/oauth/google-ai-ultra.ts";
import { type Provider } from "../models.ts";
export type { GoogleAiUltraClient };
/**
 * Google AI Ultra plan provider, signing in with the app's own Google client. Not part of `builtinProviders()`:
 * Google approves each app's client separately, so an app must register its own and add this provider itself.
 */
export declare function googleAiUltraProvider(client: GoogleAiUltraClient): Provider<"google-interactions">;
//# sourceMappingURL=google-ai-ultra.d.ts.map