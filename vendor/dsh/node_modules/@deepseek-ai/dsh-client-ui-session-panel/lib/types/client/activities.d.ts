/**
 * Session activities: the `sessionPanelActivities` middleware through which plugins
 * report the work of a Session, holding registered activities and per-Session
 * observed item lists for the Session panel and derived Session island.
 */
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store';
import type { ContextMenuTarget } from '@deepseek-ai/dsh-client-ui-context-menu/client';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import type { SessionPanelActivityItemsBySession } from './slots.ts';
/** Where one activity item is in its life. */
export type SessionPanelActivityItemStatus = 
/** At work now. */
'running'
/** Needs human attention, such as approval or review. */
 | 'attention'
/** Waiting for a trigger, dependency, or turn before running. */
 | 'waiting'
/** Completed on its own. */
 | 'done'
/** Ended in a failure. */
 | 'failed'
/** Stopped or canceled before finishing. */
 | 'canceled'
/** Idle or not started: it neither runs nor waits to run. */
 | 'inactive';
/** Mutually exclusive activity item action: either expand an inline drawer or navigate elsewhere. */
export type SessionPanelActivityItemAction = 
/** Toggle this activity's entry in `conversation.session.panel.activity.item.content`. */
{
    readonly kind: 'expand';
}
/**
 * Invoke `onClick` and close any open panel overlay; draws a top-right
 * navigation arrow at the row's end unless the activity occupies
 * `conversation.session.panel.activity.item.actions`.
 */
 | {
    readonly kind: 'goto';
    readonly onClick: () => void;
};
/** Optional usage measures shown at the bottom of an activity item's hover card. */
export interface SessionPanelActivityItemUsage {
    /** Non-negative token count, formatted compactly by the panel (such as "3.3M tok"). */
    readonly tokens?: number | undefined;
    /** Total run duration in milliseconds; rendered only for stopped items. */
    readonly durationMs?: number | undefined;
}
/**
 * Optional hover-card template overrides for an activity item. The panel lays
 * out `title`, then `state` (item status icon + status label + time), then
 * `description`, then `usage`. Omitted fields fall back to what the item
 * already displays.
 */
export interface SessionPanelActivityItemDetails {
    /** Full title at the top of the hover card; defaults to the item's `text`, or `null` to omit the title. */
    readonly title?: string | null | undefined;
    /** Custom status label in the state line; defaults to the localized label of `status`. */
    readonly statusText?: string | undefined;
    /** Optional secondary description lines (such as owner, kind, or task summary). */
    readonly description?: readonly string[] | undefined;
    /** Optional usage measures (tokens, and duration for stopped items). */
    readonly usage?: SessionPanelActivityItemUsage | undefined;
}
/** One item of a Session's activity, such as one background job or one subagent. */
export interface SessionPanelActivityItem {
    /** Identity within its activity, the same for as long as the activity lists the item. */
    readonly id: string;
    /** Where the item is in its life. */
    readonly status: SessionPanelActivityItemStatus;
    /** Primary one-line text of the item, such as a command, title, or task subject. */
    readonly text: string;
    /** Optional image URL (such as a native PNG data URL) rendered as a 16px icon instead of the default status glyph. */
    readonly icon?: string | undefined;
    /**
     * Optional trailing time or status-change timestamp for this item:
     * - `number`: epoch ms when the item entered its current `status`; drives
     *   live elapsed time (`running`), compact relative time (`done`, `failed`,
     *   `canceled`), and newest-first ordering.
     * - `string`: literal trailing label shown directly in the row's time slot
     *   (and in the hover card's state line), with no automatic timer.
     * - `null`: explicitly no trailing time; the hub does not synthesize a
     *   fallback timestamp and the panel omits the time slot.
     * - `undefined`: the hub falls back to the moment it first observed this
     *   status so the panel calculates elapsed/relative duration automatically.
     */
    readonly time?: number | string | null | undefined;
    /** Optional click behavior: at most one of inline `expand` or navigation `goto`. */
    readonly action?: SessionPanelActivityItemAction | undefined;
    /**
     * Optional context-menu target for this item. When provided, right-click,
     * Shift+F10, and the ContextMenu key on the row open the shared context menu
     * for this target.
     */
    readonly contextMenu?: ContextMenuTarget | undefined;
    /**
     * Optional stop callback, offered for `running`, `attention`, and `waiting`
     * items. The panel owns the two-press stop confirmation; while a returned
     * Promise stays pending and the item remains active, the row renders the
     * localized stopping label in place of its trailing time (even when no
     * duration would otherwise show), clearing when the Promise settles or the
     * item becomes non-active, and shows a brief failure hint if the callback
     * throws, returns `false`, or rejects.
     */
    readonly onStop?: (() => Promise<boolean> | Promise<void> | boolean | void) | undefined;
    /** Optional hover-card template data rendered through `PanelDetails`. */
    readonly details?: SessionPanelActivityItemDetails | undefined;
    /**
     * Optional priority weight (defaults to `1` when unspecified) used when
     * total budgeted activity items across the Session panel exceed 10. Sections
     * whose collapsible items have the lowest total weight auto-collapse first.
     */
    readonly weight?: number | undefined;
}
/**
 * One activity a plugin reports for Sessions (such as Subagents or Background
 * jobs). It owns its title, panel order, which activity items it lists, and
 * each item's metadata and callbacks. Its Session island icon registers under
 * `id` in `conversation.session.panel.activity.icon`, optional per-item status
 * override or custom glyph in `conversation.session.panel.activity.item.status`,
 * optional hover-card body in `conversation.session.panel.activity.item.details`,
 * optional expanded body in `conversation.session.panel.activity.item.content`,
 * and optional row-end controls in `conversation.session.panel.activity.item.actions`.
 */
export interface SessionPanelActivity {
    /**
     * Unique id of the activity, which also names its activity section in the
     * Session panel and keys its entries in the activity icon, item status, item
     * details, item content, and item actions slots.
     */
    readonly id: string;
    /**
     * Name of the activity, such as "Subagents".
     * @returns the name in the active locale.
     */
    readonly title: () => string;
    /**
     * Ascending sort order in the Session panel until the reader drags sections
     * into another order. Defaults to `200`.
     */
    readonly order?: number | undefined;
    /**
     * Set for work without a number, such as a single process: its island part
     * then shows the icon and title without a count.
     */
    readonly uncounted?: boolean | undefined;
    /**
     * Whether ongoing items from this activity appear in the header toggle's
     * Session island. Defaults to `true`.
     */
    readonly showOnIsland?: boolean | undefined;
    /**
     * Return an observable snapshot of one Session's activity items. The service
     * calls this once for each Session it holds (a Session whose toggle or panel
     * is mounted) and subscribes to the returned snapshot for as long as the
     * hold and activity last, so an activity keeps data live — such as a roster
     * stream — only while subscribed.
     * @param sessionId - Session whose activity items to observe.
     * @returns an observable snapshot carrying the Session's complete current list of activity items.
     */
    readonly observe: (sessionId: SessionId) => ObservableSnapshot<readonly SessionPanelActivityItem[]>;
}
/** The `sessionPanelActivities` service: where plugins report the activities of Sessions. */
export interface SessionPanelActivities {
    /**
     * Register an activity; the caller holds the returned disposer in its own
     * `ctx.effect`, so the activity lives as long as its plugin.
     * @param activity - the activity to report.
     * @returns the idempotent disposer, which also releases the activity's open reports.
     * @throws when an activity with the same id is registered.
     */
    register(activity: SessionPanelActivity): () => void;
}
/**
 * Provider of the `sessionPanelActivities` service and owner of registered
 * activities and per-Session observed item lists. Activities register for as
 * long as their plugin runs and are asked to report a Session only while a
 * toggle or panel holds it.
 */
export declare class SessionPanelActivityHub implements SessionPanelActivities {
    /** Registered activities in registration order; identity-stable between registrations. */
    readonly registeredActivities: ObservableSnapshot<readonly SessionPanelActivity[]>;
    /** Current activity item lists by Session and activity id; identity-stable between changes. */
    readonly items: ObservableSnapshot<SessionPanelActivityItemsBySession>;
    private readonly registryListeners;
    private readonly itemListeners;
    /** Registered activities by id, in registration order. */
    private readonly activities;
    private readonly held;
    private activitiesCache;
    private activitiesDirty;
    private itemsCache;
    private itemsDirty;
    private disposed;
    /** Create the activity hub. */
    constructor();
    register(activity: SessionPanelActivity): () => void;
    /**
     * Hold one Session's activity items live while its toggle or panel is
     * mounted. Holds are counted, so several mounted views of one Session share
     * one report per activity, and the last release ends it.
     * @param sessionId - Session whose activities to hold.
     * @returns the idempotent release for this hold.
     */
    hold(sessionId: SessionId): () => void;
    /** Release every open report and clear listeners. */
    dispose(): void;
    /** Start one activity's reports for one held Session. */
    private observe;
    /** Notify roster and item listeners once after an activity joins or leaves. */
    private registryChanged;
    /** Mark the item snapshot stale and notify subscribers. */
    private dataChanged;
    private readActivities;
    private readItems;
}
//# sourceMappingURL=activities.d.ts.map