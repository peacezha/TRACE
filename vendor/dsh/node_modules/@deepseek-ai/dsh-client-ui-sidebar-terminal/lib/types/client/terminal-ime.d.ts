/** Delivery of input-method commits that the emulator leaves unsent. */
import type { IDisposable, Terminal } from '@xterm/xterm';
/**
 * Deliver text a composition-aware input method commits but the emulator never sends.
 *
 * Such an input method reports every key as keyCode 229 and inserts the character afterwards, so
 * xterm.js leaves the commit to a deferred helper-textarea diff; when that diff runs before the
 * text lands, nothing is delivered (xtermjs/xterm.js#5835). Only a commit that follows such a key is
 * considered, and it is delivered only when the emulator sent nothing carrying its text since that
 * key, so text the emulator sends itself is never repeated. Composing text stays with the emulator.
 * @param terminal - opened emulator whose commits this observes.
 * @param container - element above the emulator's textarea, so this runs before its own listeners.
 * @returns listener and data-event disposers; a commit still pending when disposed is discarded.
 */
export declare function observeImeCommits(terminal: Terminal, container: HTMLElement): IDisposable;
//# sourceMappingURL=terminal-ime.d.ts.map