/**
 * Session-scoped Host confirmation that a mentioned path exists.
 *
 * Each Session and path pair is stat'ed at most once while the owning plugin
 * is live. Only a definitive Host answer is retained; any other failure leaves
 * the pair unconfirmed, and the next subscriber asks again. Retained answers
 * are not refreshed when the path is created or removed later. Entries live as
 * long as the plugin, one per distinct mention the client has rendered. Each
 * unconfirmed pair starts its own Host request when first subscribed; nothing
 * bounds how many are outstanding at once.
 */
import type { UserTextNodeProps } from '@deepseek-ai/dsh-client-ui-conversation/client';
import type { WorkspaceFileStat } from '@deepseek-ai/dsh-api-remotes/client';
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol';
/** Session whose filesystem resolves a mention. */
export type MentionSessionId = UserTextNodeProps<'file'>['sessionId'];
/** Host answer for one mentioned path; `undefined` means unconfirmed. */
export type PathPresence = 'present' | 'absent';
/**
 * Session-authorized stat of one path, absolute or relative to the Session's workspace root.
 * @param sessionId - Session whose filesystem resolves the path.
 * @param path - path as the mention spells it.
 * @param signal - cancellation owned by the presence sources.
 * @returns the regular file's metadata, or the Host's typed failure.
 */
export type PathStat = (sessionId: MentionSessionId, path: string, signal: AbortSignal) => Promise<RemoteResult<WorkspaceFileStat>>;
/** Presence sources shared by every mention one plugin instance renders. */
export interface PathPresenceSources {
    /**
     * Observe one path; the first subscription to an unconfirmed path starts its Host stat.
     * @param sessionId - Session whose filesystem resolves the path.
     * @param path - decoded mention path.
     * @returns the same source for the same pair until disposal.
     */
    source(sessionId: MentionSessionId, path: string): HostObservable<PathPresence | undefined>;
    /**
     * Record a path the Host has just listed, such as a picked completion candidate.
     * @param sessionId - Session whose filesystem listed the path.
     * @param path - decoded mention path.
     */
    confirm(sessionId: MentionSessionId, path: string): void;
    /** Abort outstanding stats; later subscriptions start none. */
    dispose(): void;
}
/**
 * Create presence sources over one stat function.
 * @param stat - Session-authorized Host stat.
 * @returns sources the caller disposes with its plugin.
 */
export declare function createPathPresence(stat: PathStat): PathPresenceSources;
//# sourceMappingURL=path-presence.d.ts.map