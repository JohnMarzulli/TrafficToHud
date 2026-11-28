/**
 * Keeps a short rolling history of a target's track
 * so the turn rate can be estimated.
 *
 * Stratux does not reliably provide a turn rate,
 * so it is derived from successive track reports.
 */
export declare class TrackHistory {
    private samples;
    /**
     * Record a newly reported track.
     *
     * @param time Milliseconds since epoch that the report was received.
     */
    addSample(time: number, track: number, latitude: number, longitude: number): void;
    /**
     * Samples that are out of order, or rapid repeats of
     * the previous sample, add nothing to the estimate.
     */
    private shouldIgnore;
    /**
     * Drop samples that are too old to be relevant.
     */
    prune(now: number): void;
    get sampleCount(): number;
    /**
     * Estimate the turn rate using a least-squares fit of
     * track vs time across the history window.
     *
     * @returns Signed degrees per second (positive is right), or null if there is not enough history.
     */
    getTurnRateDegreesPerSecond(): number | null;
    private hasEnoughHistoryForTurnRate;
    /**
     * Get the tracks with the 360° wrap removed, so
     * crossing north (359° -> 1°) is continuous (359° -> 361°).
     */
    private getUnwrappedTracks;
}
