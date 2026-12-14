import type { PinSessionInjected, SessionRowActionProps } from '../contract/slots.ts';
/**
 * Hover button (order 200), also visible without hover when pinned; absent on
 * archived rows and while the Session's access snapshot excludes that toggle.
 * The button is the entry's root element so hoverless rows can show Unpin
 * without revealing other quick actions.
 * @param props - owner share, the access Hook, and the pin share.
 * @returns the button, or null for an archived or refused Session.
 */
export declare function PinSessionRowButton(props: SessionRowActionProps<PinSessionInjected>): import("react").JSX.Element | null;
//# sourceMappingURL=PinSession.d.ts.map