/** Session Remote owner: cold reads, explicit Agent commands, and live control state. */
import { Context, Service } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import type { SessionId } from '@deepseek-ai/dsh-session';
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import { type ApiSessionAgentResult } from './agent.ts';
import type { SessionAttachmentRequest, SessionAttachmentValue, SessionCancelRequest, SessionCancelValue, SessionControlFrame, SessionCreateRequest, SessionCreateValue, SessionFollowFrame, SessionFollowRequest, SessionForkRequest, SessionForkValue, SessionListRequest, SessionListValue, SessionEventsPage, SessionPageRequest, SessionEventFrame, SessionObserveEventRequest, SessionProjectionFrame, SessionStateRequest, SessionState, SessionWaitRequest, SessionWaitValue, SessionPromptRequest, SessionPromptValue, SessionRenameRequest, SessionRenameValue, SessionSearchRequest, SessionSearchValue, SessionSelectModelRequest, SessionSelectModelValue, SessionProjectionsRequest, SessionProjectionsValue, SessionUpdateQueueRequest, SessionUpdateQueueValue } from './types.ts';
export type * from './types.ts';
export { ApiSessionNotFound } from './agent.ts';
export { SessionSkillCatalog } from './skill-catalog.ts';
declare module '@deepseek-ai/cordis' {
    interface Context {
        /** Host Session business API and Remote namespace owner. */
        sessionController: SessionController;
    }
}
/** Session Controller deployment policy. */
export interface Config {
    /** Moved to the `workspace-files` plugin; a value here fails configuration loading. */
    readonly nativeOpen?: never;
    /** Positive integral milliseconds of list work before yielding between complete rows. */
    readonly listWorkSliceMs?: number;
}
/** Deployment policy after schema defaults have been applied. */
type ResolvedConfig = Config & {
    readonly listWorkSliceMs: number;
};
/** Host service backing the generated `ctx.remote.session` namespace. */
export declare class SessionController extends TypertRemoteService {
    static inject: string[];
    static Config: z<Config, ResolvedConfig>;
    private historyController;
    private stateController;
    private webController;
    private agents;
    private commands;
    private controlState;
    private listState;
    private readonly listWorkSliceMs;
    private readonly promotions;
    /**
     * @param ctx - Host context containing the Session capability assembly.
     * @param config - list-scheduling deployment policy.
     */
    constructor(ctx: Context, config: Config);
    protected [Service.init](): Promise<void>;
    /**
     * Request background activation through the existing Session Agent controller.
     * @param observation - owned lease disposed by the background task; callers retain their own lease separately.
     */
    private promote;
    /**
     * Resolve or resume one ordinary Session for another Host API domain.
     * @param sessionId - Session identity whose Agent owns the operation.
     * @returns the live Agent or the stable Session-domain failure.
     */
    resolveAgent(sessionId: SessionId): Promise<ApiSessionAgentResult>;
    /**
     * Read all visible Session rows without resuming an Agent.
     * @param _request - reserved empty list request.
     * @param signal - cancellation for persistence reads and summary generation.
     * @returns visible Session summaries ordered by activity.
     */
    list(_request: SessionListRequest, signal: AbortSignal): Promise<SessionListValue>;
    /**
     * Search visible Session content without resuming an Agent. A non-owner
     * receives only the hits whose Session `allows()` admits; `hasMore`
     * describes the bounded result before that filtering.
     * @param request - literal message-content query.
     * @param signal - cancellation for list and search reads.
     * @returns authorized bounded Session search results.
     */
    search(request: SessionSearchRequest, signal: AbortSignal): Promise<SessionSearchValue>;
    /**
     * Create one ordinary Session for a new conversation, reusing the named blank Session while it is reusable.
     * @param request - optional blank Session to reuse, location, and Agent preset.
     * @returns the created or reused Session identity and its preset when configured.
     */
    create(request: SessionCreateRequest): Promise<SessionCreateValue>;
    /**
     * Select one Session-local model after explicitly resuming the Session; save the default in the background.
     * @param request - Session identity and requested model selection.
     * @returns the normalized selection installed for the Session, without waiting for default persistence.
     */
    selectModel(request: SessionSelectModelRequest): Promise<SessionSelectModelValue>;
    /**
     * Rename one Session after explicitly resuming it.
     * @param request - Session identity and proposed title.
     * @returns the accepted title and durable event sequence.
     */
    rename(request: SessionRenameRequest): Promise<SessionRenameValue>;
    /**
     * Fork one cold-readable exact event prefix into a new Session. An omitted
     * boundary selects the latest completed-turn prefix; an open cut receives
     * synthetic fork closers.
     * @param request - source Session, optional exact inclusive event boundary, migration preflight choice, and child origin.
     * @returns the new Session identity.
     */
    fork(request: SessionForkRequest): Promise<SessionForkValue>;
    /**
     * Admit one prompt after explicitly resuming its Session.
     * @param request - Session identity, prompt content, source metadata, and delivery mode.
     * @param signal - caller cancellation before prompt admission begins.
     * @returns acknowledgement that the Agent accepted the prompt.
     */
    prompt(request: SessionPromptRequest, signal: AbortSignal): Promise<SessionPromptValue>;
    /**
     * Read one image from the attachment store after gateway authorization.
     * @param request - image reference and gateway permission scope; Session existence is not checked.
     * @returns the durable attachment reference and base64-encoded bytes.
     */
    attachment(request: SessionAttachmentRequest): Promise<SessionAttachmentValue>;
    /**
     * Mutate one still-pending queue occurrence, resuming a cold Agent first.
     * @param request - Session, queue item, and requested mutation.
     * @returns acknowledgement that the queue mutation was applied.
     */
    updateQueue(request: SessionUpdateQueueRequest): Promise<SessionUpdateQueueValue>;
    /**
     * Cancel one active Agent turn without dropping its pending inbox.
     * @param request - Session whose active Agent turn is cancelled.
     * @returns acknowledgement that cancellation was requested.
     */
    cancel(request: SessionCancelRequest): SessionCancelValue;
    /**
     * Read one cold-safe, message-aligned Session history page.
     * @deprecated Use `events`; this entry point remains for existing Web callers.
     * @param request - durable address, optional fixed cut, backward cursor, and page budget.
     * @param signal - cancellation for persistence reads.
     * @returns one chronological page with its inclusive cursor; an omitted `throughSeq` selects the observed log end.
     */
    page(request: SessionPageRequest, signal: AbortSignal): Promise<SessionEventsPage>;
    /**
     * Read one cold-safe, message-aligned Session history page.
     * @param request - durable address, optional fixed cut, backward cursor, and page budget.
     * @param signal - cancellation for persistence reads.
     * @returns one chronological page with its inclusive cursor.
     */
    events(request: SessionPageRequest, signal: AbortSignal): Promise<SessionEventsPage>;
    /**
     * Subscribe to Session events without reading a snapshot.
     * @param request - Session address.
     * @param signal - subscription cancellation.
     * @returns readiness and subsequent events, without a snapshot.
     */
    observeEvent(request: SessionObserveEventRequest, signal: AbortSignal): AsyncIterable<SessionEventFrame>;
    /**
     * Subscribe to Session projection changes.
     * @param request - target Session.
     * @param signal - subscription cancellation.
     * @returns readiness followed by one projection change frame per driven event.
     */
    observeProjections(request: SessionProjectionsRequest, signal: AbortSignal): AsyncIterable<SessionProjectionFrame>;
    /**
     * Read passive Session state.
     * @param request - target Session.
     * @param signal - read cancellation.
     * @returns current passive state.
     */
    state(request: SessionStateRequest, signal: AbortSignal): Promise<SessionState>;
    /**
     * Subscribe to complete Session state replacements.
     * @param request - target Session.
     * @param signal - subscription cancellation.
     * @returns complete passive state replacements.
     */
    observeState(request: SessionStateRequest, signal: AbortSignal): AsyncIterable<SessionState>;
    /**
     * Wait for Session quiescence or pending input with bounded assistant output.
     * @param request - Session, wait bounds and output window.
     * @param signal - caller cancellation.
     * @returns stopping state and bounded assistant output.
     */
    wait(request: SessionWaitRequest, signal: AbortSignal): Promise<SessionWaitValue>;
    /**
     * Follow one Session log from its opening or resume cursor.
     * @param request - durable address and last committed sequence already held by the caller.
     * @param signal - cancellation owned by the Remote stream carrier.
     * @returns a complete opening snapshot followed by gap-free durable event
     *   frames and optional cursorless assistant-stream frames.
     */
    follow(request: SessionFollowRequest, signal: AbortSignal): AsyncIterable<SessionFollowFrame>;
    /**
     * Read exact projections, returning cached hints only when migration is required.
     * @param request - Session whose current values are required.
     * @param signal - cancellation for the Session read.
     * @returns a sequenced baseline, cached hints when migration is deferred, or null when absent.
     */
    projections(request: SessionProjectionsRequest, signal: AbortSignal): Promise<SessionProjectionsValue>;
    /**
     * Stream a complete live-control baseline followed by replacement frames.
     * @param signal - cancellation owned by the Remote stream carrier.
     * @returns one complete baseline followed by live replacement frames.
     */
    control(signal: AbortSignal): AsyncIterable<SessionControlFrame>;
}
export default SessionController;
//# sourceMappingURL=index.d.ts.map