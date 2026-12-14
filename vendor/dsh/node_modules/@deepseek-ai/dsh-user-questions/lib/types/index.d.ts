/**
 * Service Definition for the user-questions capability seam (`ctx.userQuestions`): a UI-backed service for
 * pausing an agent tool call until the human answers a question. The model-
 * facing tool lives in `@deepseek-ai/dsh-tool-ask-user`; UI packages compose
 * answerers on the Agent-scoped Cordis waterfall.
 *
 * @module @deepseek-ai/dsh-user-questions
 */
import { Context, Service } from '@deepseek-ai/cordis';
import { HarnessError, type ToolCallId } from '@deepseek-ai/dsh-llm';
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import type { Agent } from '@deepseek-ai/dsh-agent';
import z from '@deepseek-ai/schemastery';
declare module '@deepseek-ai/cordis' {
    interface Context {
        userQuestions: UserQuestionService;
    }
}
import type { AskUserQuestionAnswer, AskUserQuestionRequestEvent } from './types.ts';
export type { AskUserQuestionAnswer, AskUserQuestionAnswerItem, AskUserQuestionIntent, AskUserQuestionItem, AskUserQuestionOption, PendingUserQuestion, SettledUserQuestion, UserQuestionProjectionView, UserQuestionState, } from './types.ts';
export { isTimedAskUserQuestionSchema, TIMED_WAIT_PARAMETER } from './projection.ts';
/** Request for a human answer. */
export interface AskUserQuestionRequest extends AskUserQuestionRequestEvent {
}
/** Timed ask result returned when the foreground answer window closes. */
export type TimedUserQuestionResult = AskUserQuestionAnswer | {
    pending: true;
    callId: ToolCallId;
};
/** Stable error taxonomy for user-questions failures. */
export declare class UserQuestionError extends HarnessError {
    constructor(message: string, code: string, options?: ErrorOptions);
}
/** `ctx.userQuestions`: validation plus the scoped answerer waterfall. */
export declare class UserQuestionService extends TypertRemoteService {
    static Config: z<Schemastery.ObjectS<{}>, Schemastery.ObjectT<{}>, "plain">;
    private userQuestionProjectionHandle;
    private readonly waits;
    private readonly queuedReplies;
    constructor(ctx: Context);
    private releaseReply;
    protected [Service.init](): Promise<void>;
    private assertLiveRoot;
    private continued;
    /**
     * Answer a continued question. The reply is steered into the agent as a
     * user message whose source names the call; that message is also the
     * record that closes the question in the projection.
     *
     * The only call this method can answer is one the projection lists as
     * `continued` on this Session, and it steers a user message into the running
     * turn, so it speaks for the person the Session runs for. A LiveShare reader
     * reaches it through the Session read role, which is safe only while an
     * approval question cannot become `continued`: the projection tracks only
     * calls made under the timed `ask_user_question` schema, and a call becomes
     * `continued` only by returning the pending result a timed wait produces (or,
     * for PTC, a pending dispatch) or by resume repair recording
     * `TOOL_OUTCOME_UNKNOWN` for a call the process never finished. Plan review
     * (`plan-review`) and the CUA approvals (`approval`) reach `ctx.userQuestions.ask`
     * without a `wait` and without a `timeout`, so their result is a settled
     * answer, an abort, or a failure, never a pending result, and they stay out
     * of the projection. A future approval surface must keep asking without
     * `wait`/`timeout`, or it must gain its own owner-only gate; giving it a timed
     * form makes an approval answerable by a share viewer.
     * @param agent - Live root agent for the owning Session.
     * @param callId - Continued question identity.
     * @param answer - Complete structured answer batch, one item per question of the call.
     * @returns Whether the question is still continued (`false` when this Session
     *   lists no such continued call, or its composition carries no Session
     *   projections); an accepted reply stays queued until the agent admits its
     *   user message.
     * @throws {UserQuestionError} `BAD_ANSWER` when the batch does not name each
     *   question of the call exactly once, or `REPLY_QUEUED` when a reply is
     *   already waiting for admission.
     */
    answer(agent: Agent, callId: ToolCallId, answer: AskUserQuestionAnswer): boolean;
    /**
     * Let one answer UI hold a live timed wait. Closing the stream releases its claim.
     * @param agent - Live root agent owning the question.
     * @param callId - Foreground tool call to attach to.
     * @param signal - Remote stream cancellation, including Client disconnect.
     * @returns One Host-computed remaining duration, or no frames once the wait ended.
     */
    attachWait(agent: Agent, callId: ToolCallId, signal: AbortSignal): AsyncIterable<{
        remainingMs: number;
    }>;
    /**
     * Foreground wait whose first settlement the Client decides: the Client
     * rejects with `ASK_TIMED_OUT` when its countdown ends, and this method maps
     * that code to the pending result.
     * @param request - Questions, live owner agent, and abort signal.
     * @param callId - Tool call identity the Client card is keyed by.
     * @param timeoutMs - Positive foreground wait in milliseconds.
     * @returns The answer when it arrives inside the window, otherwise a pending
     *   result, also when no connected Client claimed the request by the deadline.
     * @throws {UserQuestionError} `BAD_TIMEOUT` for a non-integer, non-positive,
     *   or oversized wait.
     */
    askTimed(request: AskUserQuestionRequest & {
        agent: Agent;
    }, callId: ToolCallId, timeoutMs: number): Promise<TimedUserQuestionResult>;
    /**
     * Ask the scoped answerer waterfall and wait for the user's answer.
     *
     * When a caller supplies an agent, human interaction is valid only for the
     * exact live instance of an ordinary Session. Explicit subagent origin
     * rejects delegated callers; historical ordinary forks may retain parent
     * metadata and still ask normally.
     *
     * @param request Questions, owner agent, and abort signal.
     * @returns The answer chosen or typed by the human.
     * @throws {UserQuestionError} code `ASK_ABORTED` when the supplied signal
     *   is already or becomes aborted, `CALLER_NOT_LIVE` when a supplied agent
     *   is not the registry's exact live instance, `DELEGATED_CALLER` when
     *   that live agent has subagent origin, or `PROVIDER_ERROR`, keeping the
     *   original message, when an answerer fails with a value that is not a
     *   `HarnessError`; a coded `HarnessError` from an answerer keeps its `name`
     *   and `code`.
     */
    ask(request: AskUserQuestionRequest): Promise<AskUserQuestionAnswer>;
}
export default UserQuestionService;
//# sourceMappingURL=index.d.ts.map