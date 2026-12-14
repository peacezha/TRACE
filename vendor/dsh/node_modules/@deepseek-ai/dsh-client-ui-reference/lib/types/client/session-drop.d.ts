/** Session rows dragged from the Session list onto a composer become Session references in its draft. */
import type { Context } from '@deepseek-ai/cordis';
import { type ObservableSnapshot } from '@deepseek-ai/dsh-client-store';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import { type ReferenceKey } from './locales.ts';
import { type ComposerDropInjected, type SessionDrag } from './SessionDrop.tsx';
/**
 * Track Session rows dragged from the Session list while composers are registered.
 * Document listeners exist only while at least one composer is registered.
 * @param accepts - whether a composer's draft can take a reference to the dragged Session when the drag starts.
 * @returns the drag in flight with the composers that accept it, the composer registration, whether a registered
 * composer of a Session shows its draft editable, and the disposer that forgets every composer and removes the listeners.
 */
export declare function trackSessionDrops(accepts: (composer: SessionId, dragged: SessionId) => boolean): {
    readonly source: ObservableSnapshot<SessionDrag | undefined>;
    readonly register: ComposerDropInjected['registerComposer'];
    readonly editable: (composer: SessionId) => boolean;
    readonly dispose: () => void;
};
/**
 * Let a Session row dropped on a composer insert a reference to that Session into the composer's draft.
 * @param ctx - reference plugin's Session, Conversation, and Slot dependencies.
 * @param t - localized failure feedback.
 */
export declare function registerSessionDrop(ctx: Context, t: (key: ReferenceKey) => string): void;
//# sourceMappingURL=session-drop.d.ts.map