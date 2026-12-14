/**
 * Border glow motion for the Session panel toggle: builds a clockwise
 * rounded-rectangle transform track at a constant pixel speed and drives
 * compositor-eligible Web Animations on a solid leading bead followed by
 * overlapping radial-gradient tail beads that fade to transparent across 30% of
 * the perimeter, remapping smoothly when the toggle resizes.
 */
/** Target linear speed of the glow bar along the border, in CSS pixels per second. */
export declare const GLOW_SPEED_PX_PER_SECOND = 48;
/** Shortest lap duration in milliseconds, keeping compact squares from spinning too quickly. */
export declare const GLOW_MIN_DURATION_MS = 3600;
/** Longest lap duration in milliseconds, keeping wide multi-source pills responsive. */
export declare const GLOW_MAX_DURATION_MS = 6750;
/** Share of the border perimeter covered by the moving gradient glow bar. */
export declare const GLOW_ARC_SHARE = 0.3;
/** Minimum bar length in CSS pixels so compact squares keep a clear gradient tail. */
export declare const GLOW_MIN_ARC_LENGTH_PX = 30;
/** CSS class names applied to mounted solid head and gradient tail bead spans. */
export interface GlowBeadClasses {
    /** Class for the solid leading head bead. */
    readonly head: string | undefined;
    /** Class for each radial-gradient tail bead that fades to transparent. */
    readonly tail: string | undefined;
}
/** Layout specification for one compositor-animated bead along the border track. */
export interface GlowBeadSpec {
    /** Solid leading head or radial-gradient trailing tail bead. */
    readonly kind: 'head' | 'tail';
    /** Clockwise lag distance behind the leading tip of the bar, in CSS pixels. */
    readonly lag: number;
    /** Circle diameter in CSS pixels. */
    readonly diameter: number;
    /** Element opacity in `(0, 1]`. */
    readonly opacity: number;
}
/** Precomputed rounded-rectangle perimeter track for one toggle box. */
export interface GlowTrack {
    /** Measured border-box width in CSS pixels. */
    readonly width: number;
    /** Measured border-box height in CSS pixels. */
    readonly height: number;
    /** Effective corner radius clamped to half the shorter side. */
    readonly radius: number;
    /** Length of each horizontal straight edge. */
    readonly top: number;
    /** Length of each vertical straight edge. */
    readonly side: number;
    /** Arc length of one quarter-circle corner. */
    readonly arc: number;
    /** Total clockwise perimeter length in CSS pixels. */
    readonly perimeter: number;
    /** Duration of one full lap in milliseconds, clamped between {@link GLOW_MIN_DURATION_MS} and {@link GLOW_MAX_DURATION_MS}. */
    readonly duration: number;
    /** Linearly spaced transform keyframes from offset 0 to 1 around the border. */
    readonly keyframes: Keyframe[];
}
/** Lifecycle controller for one toggle's border glow element pair. */
export interface BorderGlowController {
    /**
     * Update whether the glow should run. When turned off without `immediate`,
     * the animation pauses in place while the glow fades out and cancels once the
     * fade completes; when turned back on mid-fade it resumes without resetting.
     * @param active - whether work is ongoing and motion is allowed.
     * @param immediate - cancel immediately without waiting for the opacity fade (e.g. reduced motion).
     */
    setActive(active: boolean, immediate: boolean): void;
    /** Cancel any animation, observer, listener, and timer on unmount. */
    dispose(): void;
}
/**
 * Compute paint-ordered bead specifications for one border box: telescoping
 * radial-gradient tail beads that grow with lag behind the leading tip (kept
 * clear of both the leading tip and the opposite border) followed by the solid
 * leading head bead on top, spanning
 * `max(GLOW_MIN_ARC_LENGTH_PX, perimeter * GLOW_ARC_SHARE)`.
 * @param perimeter - total border perimeter in CSS pixels.
 * @param minSide - shorter box side in CSS pixels, bounding trailing bead radii clear of the opposite border.
 * @returns paint-ordered bead specifications ending with the solid leading head.
 */
export declare function glowBeadSpecs(perimeter: number, minSide: number): readonly GlowBeadSpec[];
/**
 * Build the clockwise rounded-rectangle border track and Web Animations
 * keyframes for a box of the given size and corner radius.
 * @param width - border-box width in CSS pixels.
 * @param height - border-box height in CSS pixels.
 * @param radius - computed corner radius in CSS pixels.
 * @returns the track and keyframes, or null when the box has no area.
 */
export declare function buildGlowTrack(width: number, height: number, radius: number): GlowTrack | null;
/**
 * Map a clockwise perimeter distance from a previous box onto a resized box
 * while preserving each edge and corner arc's normalized progress, so the
 * beam's angular position on the border stays stable across width and height
 * transitions without corner stalls or cross-segment jumps.
 * @param previous - track the animation was running on.
 * @param distance - current clockwise distance along `previous` (any real number, wrapped modulo perimeter).
 * @param next - track for the resized box.
 * @returns the corresponding clockwise distance along `next`, in `[0, next.perimeter)`.
 */
export declare function remapGlowDistance(previous: GlowTrack, distance: number, next: GlowTrack): number;
/**
 * Create a border-glow controller for one toggle's glow overlay and masked
 * ring track. When active, it observes box resizes and drives
 * compositor-eligible linear `transform` Web Animations on a solid head bead
 * and overlapping gradient tail beads at {@link GLOW_SPEED_PX_PER_SECOND}. When
 * inactive, it holds no bead elements, animations, observer, listener, or timer.
 * @param glow - the border overlay element whose box defines the track and fade transition.
 * @param track - the masked ring element carrying `data-active` and hosting the bead spans.
 * @param beadClasses - CSS class names applied to head and tail bead spans.
 * @returns the controller.
 */
export declare function createBorderGlowController(glow: HTMLElement, track: HTMLElement, beadClasses: GlowBeadClasses): BorderGlowController;
//# sourceMappingURL=glow.d.ts.map