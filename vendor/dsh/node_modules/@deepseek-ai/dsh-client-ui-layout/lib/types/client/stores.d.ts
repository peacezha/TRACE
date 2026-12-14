/**
 * Root-owned frame measurement, panel preferences, and presentation reports.
 * The registration supplies a fresh store, binds its actions to ctx.layout,
 * and saves its width preferences.
 */
import { type EngineStoreHandle, type ObservableSnapshot, type SnapshotStore } from '@deepseek-ai/dsh-client-store';
import type { MainPanelId } from './service.ts';
/** localStorage key of the saved sidebar and right panel widths. */
export declare const LAYOUT_WIDTHS_STORAGE_KEY = "dsh.layout.widths";
/**
 * Layout preferences. Only the sidebar and right panel widths survive a
 * reload; responsive concessions never rewrite widths, and the right panel's
 * expanded state belongs to its occupant.
 */
type LayoutState = {
    panelInfo: {
        /** Null selects the Conversation; global panels keep the current Session intact. */
        activePanelId: MainPanelId | null;
    };
    layoutInfo: LayoutInfo;
};
type LayoutInfo = {
    sidebar: number;
    /** Last positive frame measurement; window width bootstraps the first render. */
    viewportWidth: number;
    narrowExpanded: boolean;
    /**
     * Saved right panel width in px, or null before its first opening. Resizing
     * the frame and closing the panel preserve this preference.
     */
    rightbar: number | null;
    /**
     * Whether the right panel is drawn at all, in either presentation.
     *
     * Derived chrome, not a source of truth: whether the right surface is
     * expanded is a recorded fact owned by that surface, reported here so the
     * frame can place the panel's resize handle. The occupant reports it; nothing
     * else writes it.
     */
    rightbarShown: boolean;
    /**
     * Whether the normal panel width reserves a grid track, including beneath
     * fullscreen. Reported by the occupant; always false while hidden.
     */
    rightbarTrack: boolean;
    /** Reported fullscreen presentation; hides the outer resize handle. */
    rightbarFullscreen: boolean;
    /** Suppress transitions for a fullscreen exit until another geometry action. */
    rightbarInstant: boolean;
};
/**
 * Annotation twin of the actions literal below (the export needs a declared
 * return type); drift fails assignability at the defineStore call.
 */
type LayoutActions = {
    selectPanel: (draft: LayoutState, panelId: MainPanelId | null) => void;
    retainMainPanels: (draft: LayoutState, panelIds: readonly string[]) => void;
    setSidebar: (draft: LayoutState, px: number) => void;
    toggleSidebar: (draft: LayoutState) => void;
    setViewportWidth: (draft: LayoutState, width: number) => void;
    setRightbar: (draft: LayoutState, px: number) => void;
    openRightbar: (draft: LayoutState, track: boolean, fullscreen: boolean) => void;
    closeRightbar: (draft: LayoutState) => void;
};
/**
 * Create the layout panel store handle. For the sidebar the preference IS the
 * width, so closing it forgets its drag width — reopening restores the contract
 * default. The right panel initializes at 45% of the frame on first opening
 * and keeps that px preference across resizes and close. Drag writes clamp to
 * the current frame's range. Narrow sidebar toggles change only the expansion
 * override; opening the right panel clears that override.
 * @param saved - widths previously written by {@link saveLayoutWidths}, unvalidated; omitted starts from the defaults.
 * @returns the store handle (spec + type + identity + factory in one).
 */
export declare function createLayoutStore(saved?: unknown): EngineStoreHandle<LayoutState, LayoutActions>;
/**
 * Write a layout instance's sidebar and right panel widths whenever either
 * changes, including on every frame of a drag. The right panel's first-open
 * default (45% of the frame) stays unsaved, so a later reload computes it from
 * the frame at that time; only widths the panel takes after that are saved.
 * @param instance - the live layout store instance.
 * @param target - persisted store that receives `{ sidebar, rightbar }`.
 * @returns a disposer that stops saving.
 */
export declare function saveLayoutWidths(instance: ObservableSnapshot<LayoutState>, target: SnapshotStore<unknown>): () => void;
export {};
//# sourceMappingURL=stores.d.ts.map