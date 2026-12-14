/**
 * Driver-owned durable agent inbox projection and command facade.
 *
 * @module @deepseek-ai/dsh-agent-loop/inbox
 */
import type { MessageId } from '@deepseek-ai/dsh-llm';
import type { Session, SessionEvent, UserMessage } from '@deepseek-ai/dsh-session';
import type { AgentEventDispatch, Inbox as InboxContract, InboxTarget, InboxWireState } from '@deepseek-ai/dsh-agent';
import { z } from 'zod';
/** `queues` is the wire view; one object lets the view reuse its reference across claim-only changes. */
declare const inboxStateSchema: z.ZodReadonly<z.ZodObject<{
    queues: z.ZodReadonly<z.ZodObject<{
        'next-turn': z.ZodReadonly<z.ZodArray<z.ZodCustom<UserMessage, UserMessage>>>;
        'next-step': z.ZodReadonly<z.ZodArray<z.ZodCustom<UserMessage, UserMessage>>>;
    }, z.core.$strip>>;
    claim: z.ZodReadonly<z.ZodObject<{
        pending: z.ZodReadonly<z.ZodArray<z.ZodCustom<UserMessage, UserMessage>>>;
        interrupted: z.ZodReadonly<z.ZodArray<z.ZodCustom<UserMessage, UserMessage>>>;
    }, z.core.$strip>>;
}, z.core.$strip>>;
/** Pending queues and the claims for an unopened step. */
export type InboxProjectionState = z.infer<typeof inboxStateSchema>;
/** Reconstruct the queues and claim settlement from the same validated splices. */
export declare const inboxProjectionDefinition: {
    key: "inbox";
    stateSchema: z.ZodReadonly<z.ZodObject<{
        queues: z.ZodReadonly<z.ZodObject<{
            'next-turn': z.ZodReadonly<z.ZodArray<z.ZodCustom<UserMessage, UserMessage>>>;
            'next-step': z.ZodReadonly<z.ZodArray<z.ZodCustom<UserMessage, UserMessage>>>;
        }, z.core.$strip>>;
        claim: z.ZodReadonly<z.ZodObject<{
            pending: z.ZodReadonly<z.ZodArray<z.ZodCustom<UserMessage, UserMessage>>>;
            interrupted: z.ZodReadonly<z.ZodArray<z.ZodCustom<UserMessage, UserMessage>>>;
        }, z.core.$strip>>;
    }, z.core.$strip>>;
    init: () => InboxProjectionState;
    apply(state: InboxProjectionState, event: SessionEvent): InboxProjectionState;
    wire: {
        viewSchema: z.ZodType<InboxWireState>;
        view: ({ queues }: NoInfer<Readonly<{
            queues: Readonly<{
                'next-turn': readonly UserMessage[];
                'next-step': readonly UserMessage[];
            }>;
            claim: Readonly<{
                pending: readonly UserMessage[];
                interrupted: readonly UserMessage[];
            }>;
        }>>) => InboxWireState;
    };
    stateVersion: number;
};
/**
 * Driver-owned durable Inbox implementation used by ReactLoopAgent and focused
 * provider tests.
 * @param readState - reader for the live Inbox projection state.
 * @param session - session whose durable events store pending input.
 * @param dispatch - agent-scoped notifications for Inbox lifecycle events.
 */
export declare class ReactLoopInbox implements InboxContract {
    private readonly readState;
    private readonly session;
    private readonly dispatch;
    /** Whether {@link clear} discarded the batch taken by the latest {@link claim}. */
    private claimDiscarded;
    constructor(readState: () => InboxProjectionState, session: Session, dispatch: AgentEventDispatch);
    /** Prompts awaiting individual turns. */
    get nextTurn(): readonly UserMessage[];
    /** Input awaiting the next step boundary. */
    get nextStep(): readonly UserMessage[];
    /**
     * Return the batch claimed for an unopened step to the next-turn head when
     * the turn ends before `step/start`, unless {@link clear} discarded it.
     * Call before `turn/end` settles the claim.
     * @throws when the Session refuses the return; the claim stays settled by `turn/end`.
     */
    returnClaims(): void;
    /** Return the claim an interrupted turn left for an unopened step; a no-op after a completed turn. */
    restoreInterrupted(): void;
    /** Prepend one claim list in order, skipping any occurrence already queued. */
    private returnClaim;
    /** Whether either pending-message list contains work. */
    get hasPending(): boolean;
    /** Durably cancel all pending input, clearing next-step before next-turn. */
    clear(): void;
    /**
     * Remove and return the complete batch proposed for one step.
     * @param target - whether this boundary also consumes one queued turn.
     * @param turn - turn that will own the claimed batch.
     * @returns next-step input followed by the queued turn, when requested.
     */
    claim(target: InboxTarget, turn: number): UserMessage[];
    /**
     * Append one message to a pending list.
     * @param target - pending list to extend.
     * @param message - message to append.
     */
    append(target: InboxTarget, message: UserMessage): void;
    /**
     * Prepend one message to a pending list.
     * @param target - pending list to extend.
     * @param message - message to prepend.
     */
    prepend(target: InboxTarget, message: UserMessage): void;
    /**
     * Replace one pending message in place.
     * @param messageId - identity of the pending message to replace.
     * @param newMessage - replacement message.
     * @returns whether the message was still pending.
     */
    replace(messageId: MessageId, newMessage: UserMessage): boolean;
    /**
     * Remove one pending message.
     * @param messageId - identity of the pending message to remove.
     * @returns whether the message was still pending.
     */
    remove(messageId: MessageId): boolean;
    /**
     * Apply standard splice semantics and durably record the normalized result.
     * @param target - pending list to mutate.
     * @param start - splice position.
     * @param deleteCount - maximum number of messages to remove.
     * @param inserted - messages to insert at the resolved position.
     * @returns messages removed by the splice.
     */
    splice(target: InboxTarget, start: number, deleteCount: number, inserted: UserMessage[]): UserMessage[];
    /** Locate one pending identity across both owned lists. */
    private locate;
    /** Commit one normalized mutation and publish its live events. */
    private mutate;
}
export {};
//# sourceMappingURL=inbox.d.ts.map