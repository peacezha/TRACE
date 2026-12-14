/**
 * Complete session log validation without constructing a Session.
 * @module @deepseek-ai/dsh-session-store/validation
 */
import { SessionLogOffset } from '@deepseek-ai/dsh-session';
import type { SessionEvent, SessionHeader, SessionMessageProjection, SessionSeedEventState } from '@deepseek-ai/dsh-session';
import { SurfaceManager } from './surface.ts';
/**
 * Replay validated events through the surface in order and push each accepted event into `log`, which `surface` reads.
 * Each event passes the surface transition before it enters `log`.
 * @param events - events accepted by `checkSessionLog`.
 * @param log - empty log that `surface` was constructed over.
 * @param surface - incremental surface validator carrying the message interpreters.
 * @throws on the first invalid surface transition; `log` then holds the accepted prefix.
 */
export declare function replaySurfaceEvents(events: readonly SessionEvent[], log: SessionEvent[], surface: SurfaceManager): void;
/**
 * Validate a header and event log without constructing a Session. It runs the
 * two stages Session construction runs: first the structural checks on the
 * header, event envelopes, sequences, and inherited cut, then surface replay
 * in event order. Because the stages do not interleave, a log with several
 * invalid points can report a different first error than an interleaved
 * per-event check.
 * Without `eventState` the checks use the borrowed seed mode: events and header
 * are copied before validation. With it they validate and deeply freeze
 * `header` in place and leave events uncopied.
 * Embedded Assistant streams are not replayed.
 * @param header - header whose `id` is the Session identity.
 * @param events - seed events; omitted means no seed.
 * @param inheritedEventCount - exact fork-inherited prefix length; required when `header.isSeeded`.
 * @param eventState - aliasing state of adopted events; omitted for borrowed events.
 * @param projections - message interpreters for plugin-owned events.
 * @throws on the first invalid header field, event envelope, sequence, or inherited cut, then on the first invalid surface transition.
 */
export declare function validateSessionLog(header: SessionHeader, events?: readonly SessionEvent[], inheritedEventCount?: SessionLogOffset, eventState?: SessionSeedEventState, projections?: readonly SessionMessageProjection[]): void;
//# sourceMappingURL=validation.d.ts.map