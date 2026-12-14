/**
 * Keeps one ongoing loader's three CSS animations on the document clock by
 * writing their negative `animation-delay`.
 *
 * Mount writes a commit-time fallback and requests one anchoring frame. An
 * accepted run does no further work. A late report or a natural CSS cancel
 * suspends the animations and restores them on the next rendered frame; that
 * recovery attempt alone samples following frames to confirm the new run.
 * `animationstart` and `animationcancel` are observed passively: the clock
 * never reads running animations, computed styles, layout, or a timer.
 */
export declare class OngoingLoaderClock {
    private readonly element;
    private anchorFrame;
    private sampleFrame;
    private interrupted;
    private phase;
    /** @param element - the loader root whose inline phase property is written. */
    constructor(element: HTMLElement);
    /**
     * Write the commit fallback, observe animation events, and request the single
     * creation frame. Call once per element; pair with {@link OngoingLoaderClock.stop}.
     */
    start(): void;
    /** Cancel owned frames and remove both listeners. Safe to call more than once. */
    stop(): void;
    private write;
    private stopSampling;
    /**
     * Restore on the next rendered frame. Without `afterFrame` this is the sole
     * creation rAF; with it, the restore frame R0 starts cadence sampling.
     */
    private restoreOnFrame;
    /** Suspend the current run and anchor a fresh one on the next rendered frame. */
    private restart;
    private readonly sample;
    private readonly onCancel;
    private readonly onStart;
}
//# sourceMappingURL=ongoingLoaderClock.d.ts.map