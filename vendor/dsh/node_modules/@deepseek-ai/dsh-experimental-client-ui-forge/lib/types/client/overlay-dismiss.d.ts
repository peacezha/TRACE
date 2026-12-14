/** How a panel that opens over a view closes: on a press outside what it owns, or on Escape. */
import { type KeyboardEvent, type RefObject } from 'react';
/** The handlers of an overlay panel, for every element that belongs to it: its opener and the panel itself. */
export interface OverlayDismiss {
    /** Marks a press as the overlay's own. React routes a press in a menu that the panel portals elsewhere through it too. */
    readonly onPointerDownCapture: () => void;
    /** Closes the overlay on Escape and hands the keyboard back to the opener; a menu inside closes itself first. */
    readonly onKeyDown: (event: KeyboardEvent) => void;
}
/**
 * Close an overlay panel on a press outside it, or on Escape. Opening hands the keyboard to the panel, and Escape hands
 * it back to the opener. A press or a key in a menu that the panel opened belongs to that menu.
 * @param open - whether the panel shows.
 * @param close - closes the panel; the same function across renders, since a new one hands the keyboard to the panel again.
 * @param panel - the panel, which takes the focus when it opens.
 * @param opener - the control that opens the panel, which takes the focus back after Escape.
 * @returns the handlers to put on the opener and the panel, or on one element around both.
 */
export declare function useOverlayDismiss(open: boolean, close: () => void, panel: RefObject<HTMLElement | null>, opener: RefObject<HTMLElement | null>): OverlayDismiss;
//# sourceMappingURL=overlay-dismiss.d.ts.map