/**
 * Session panel plugin, browser half: a Session header toggle and a floating
 * panel in the Chat View's aside. The panel draws the titles of custom
 * environment/context sections registered in `conversation.session.panel.section`
 * alongside live activity sections rendered uniformly from the
 * `sessionPanelActivities` service, lays out marked rows, offers the fold control
 * and row hover details Factories, and ships the Environment section with the
 * working folder row.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis';
import { type SessionPanelActivities } from './activities.ts';
import { type SessionPanelKey } from './locales.ts';
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
    interface LocaleNamespaceMap {
        /** Session panel copy. */
        sessionPanel: SessionPanelKey;
    }
}
export type { PanelDetailsFact, PanelDetailsProps, PanelDetailsStatus, PanelFoldProps, SessionPanelActivityItemActionsOwnerProps, SessionPanelActivityItemContentOwnerProps, SessionPanelActivityItemDetailsOwnerProps, SessionPanelActivityItemStatusOwnerProps, SessionPanelPresentation, SessionPanelSectionOwnerProps, } from './slots.ts';
export type { SessionPanelActivities, SessionPanelActivity, SessionPanelActivityItem, SessionPanelActivityItemAction, SessionPanelActivityItemDetails, SessionPanelActivityItemStatus, SessionPanelActivityItemUsage, } from './activities.ts';
declare module '@deepseek-ai/cordis' {
    interface Context {
        /** Where plugins report the work of Sessions; the Session panel and Session island read from it. */
        sessionPanelActivities: SessionPanelActivities;
    }
}
/**
 * Required services: the slot registry, dictionaries, the Host facts of the Remote carrier, and the `uiResponsive`
 * owner of the panel's `useMediaQuery` prop.
 */
export declare const inject: string[];
/**
 * Client plugin body: register the dictionaries, provide `sessionPanelActivities`,
 * and register the fold control and row details Factories, the header toggle,
 * the panel, and the Environment section with its project row.
 * @param ctx - client root context.
 */
export declare function apply(ctx: ClientContext): void;
//# sourceMappingURL=index.d.ts.map