/**
 * Google AI Ultra plan sign-in: Google OAuth for a `Desktop app` client with a loopback redirect, PKCE, and
 * DPoP (RFC 9449). Google binds the refresh token to a key pair created on this machine; every call to the
 * token endpoint carries a proof signed with that key. Model calls use the access token as a plain Bearer
 * token, without DPoP.
 *
 * NOTE: This module uses node:http through the callback server. It is only reachable through the lazily
 * loaded OAuth flow modules, never from browser-facing entry points.
 */
import type { OAuthAuth } from "../types.ts";
/**
 * An app's own Google `Desktop app` OAuth client, approved by Google for the AI Ultra plan. Google approves each
 * app's client separately and does not allow one app to use another's, so pi-ai ships none.
 */
export interface GoogleAiUltraClient {
    clientId: string;
    clientSecret: string;
}
/** The Google AI Ultra plan sign-in for the app's own Google client. */
export declare function createGoogleAiUltraOAuth(client: GoogleAiUltraClient): OAuthAuth;
//# sourceMappingURL=google-ai-ultra.d.ts.map