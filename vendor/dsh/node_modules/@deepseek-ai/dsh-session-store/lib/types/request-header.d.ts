/**
 * Request-header reconstruction utilities over full `request/header` session
 * events. Anyone holding a session log reconstructs the {@link EpochHeader}
 * any request was built under by taking the latest canonical snapshot; the
 * loop uses the same equality helper to avoid logging unchanged headers. The
 * route metadata of `request/context` events is reconstructed the same way.
 *
 * @module @deepseek-ai/dsh-session-store/request-header
 */
import type { EpochHeader, RequestContext, SessionEvent } from '@deepseek-ai/dsh-session';
/**
 * Normalize a header to canonical form: an empty tool list becomes an absent
 * field, matching how requests are built. Logging, folding, and comparison use
 * this one representation.
 * @param header - the header to normalize (not mutated).
 * @returns the canonical header.
 */
export declare function canonicalHeader(header: EpochHeader): EpochHeader;
/**
 * Field-wise equality over canonical headers. Tool schemas compare in order.
 * @param a - one canonical header.
 * @param b - the other.
 * @returns whether config, adapter defaults, and tools all match.
 */
export declare function headerEquals(a: EpochHeader, b: EpochHeader): boolean;
/** Request-header transition: a `request/header` event yields its canonical header; any other event returns `state` itself. */
declare function applyRequestHeader(state: EpochHeader | null, event: SessionEvent): EpochHeader | null;
/** Request-context transition: a `request/context` event yields a copy of its route metadata; any other event returns `state` itself. */
declare function applyRequestContext(state: RequestContext | null, event: SessionEvent): RequestContext | null;
/**
 * State definition that `Session.requestHeader()` reads: the canonical
 * {@link EpochHeader} of the latest `request/header` event, or `null` before
 * the first one.
 */
export declare const requestHeaderStateDefinition: {
    key: "requestHeader";
    init: () => null;
    apply: typeof applyRequestHeader;
};
/**
 * State definition that `Session.requestContext()` reads: a copy of the latest
 * `request/context` event's route metadata, or `null` before the first one.
 */
export declare const requestContextStateDefinition: {
    key: "requestContext";
    init: () => null;
    apply: typeof applyRequestContext;
};
export {};
//# sourceMappingURL=request-header.d.ts.map