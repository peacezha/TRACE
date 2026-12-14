/** The forge facts a Session row shows, from the Session list and the change request states every row shares. */
import type { HostObservable, SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { UseSessions } from '@deepseek-ai/dsh-client-ui-session/client';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import type { SessionProjectionSummaryValues } from '@deepseek-ai/dsh-session-projection/types';
import type { ForgeChangeRequestListState, ForgeSessionWorktree } from '../types.ts';
import type { StreamSnapshot } from './source.ts';
import { type ChangeRequestTone } from './status.ts';
/** Change request states by URL as the Host streams them. */
export type ChangeRequestStates = StreamSnapshot<ReadonlyMap<string, ForgeChangeRequestListState>>;
/** Business face of the Session row entries: the change request states every row shares. */
export interface SessionListInjected {
    readonly hooks: {
        /** States by URL; the renderer binds it as `useStates`. */
        readonly states: HostObservable<ChangeRequestStates>;
    };
}
/** One visible change request of a Session with its last polled state, when known. */
export interface SessionListChangeRequest {
    readonly url: string;
    readonly state: ForgeChangeRequestListState | undefined;
    readonly tone: ChangeRequestTone;
}
/** What a Session row and its hover card show. */
export interface SessionForgeFacts {
    /** The worktree the panel created for the Session, while the Session works in it. */
    readonly worktree: ForgeSessionWorktree | null;
    /** Visible change requests, most urgent first; equally urgent ones keep their binding order. */
    readonly changeRequests: readonly SessionListChangeRequest[];
}
/**
 * Derive a Session's facts from its listed projection values.
 * @param values - the Session's projection values in the Session list, undefined before it is listed.
 * @param states - change request states by URL.
 * @returns the facts; a Session without a worktree or change requests shares one empty value.
 */
export declare function sessionForgeFacts(values: Readonly<Partial<SessionProjectionSummaryValues>> | undefined, states: ReadonlyMap<string, ForgeChangeRequestListState>): SessionForgeFacts;
/**
 * Read one Session's facts, recomputed only when its listed values or the shared states change.
 * @param useSessions - selector hook over the Session list.
 * @param useStates - selector hook over the change request states.
 * @param sessionId - the row's Session.
 * @returns the facts.
 */
export declare function useSessionForgeFacts(useSessions: UseSessions, useStates: SnapshotSelectorHook<ChangeRequestStates>, sessionId: SessionId): SessionForgeFacts;
//# sourceMappingURL=session-list.d.ts.map