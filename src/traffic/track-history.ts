"use strict";

import { getHeadingDelta } from "../geography/angles";

/**
 * How far back in time track samples are kept and used to estimate the turn rate.
 */
const TrackHistoryWindowSeconds: number = 8;

/**
 * Minimum requirements before a turn rate can be estimated from history.
 */
const MinimumSamplesForTurnRate: number = 3;
const MinimumSpanSecondsForTurnRate: number = 2;

/**
 * Identical reports that arrive faster than this are ignored
 * so a burst of duplicate messages does not dominate the estimate.
 */
const MinimumSecondsBetweenDuplicateSamples: number = 1;

/**
 * Get the slope of the least-squares line fit through the points.
 *
 * @returns The slope, or null if all of the x values are the same.
 */
function getLeastSquaresSlope(
    xs: number[],
    ys: number[]
): number | null {
    const meanX: number = xs.reduce((sum, value) => sum + value, 0) / xs.length;
    const meanY: number = ys.reduce((sum, value) => sum + value, 0) / ys.length;

    let covariance: number = 0;
    let variance: number = 0;
    xs.forEach((x, i) => {
        covariance += (x - meanX) * (ys[i] - meanY);
        variance += (x - meanX) ** 2;
    });

    return variance > 0 ? covariance / variance : null;
}

interface TrackSample {
    /** Milliseconds since epoch. */
    time: number;
    track: number;
    latitude: number;
    longitude: number;
}

/**
 * Keeps a short rolling history of a target's track
 * so the turn rate can be estimated.
 *
 * Stratux does not reliably provide a turn rate,
 * so it is derived from successive track reports.
 */
export class TrackHistory {
    private samples: TrackSample[] = [];

    /**
     * Record a newly reported track.
     *
     * @param time Milliseconds since epoch that the report was received.
     */
    public addSample(
        time: number,
        track: number,
        latitude: number,
        longitude: number
    ): void {
        const sample: TrackSample = { time, track, latitude, longitude };

        if (this.shouldIgnore(sample)) {
            return;
        }

        this.samples.push(sample);
        this.prune(time);
    }

    /**
     * Samples that are out of order, or rapid repeats of
     * the previous sample, add nothing to the estimate.
     */
    private shouldIgnore(
        sample: TrackSample
    ): boolean {
        const last: TrackSample = this.samples[this.samples.length - 1];

        if (last == null) {
            return false;
        }

        const isDuplicate: boolean = last.track == sample.track
            && last.latitude == sample.latitude
            && last.longitude == sample.longitude;
        const isRapid: boolean = (sample.time - last.time) / 1000 < MinimumSecondsBetweenDuplicateSamples;

        return sample.time <= last.time || (isDuplicate && isRapid);
    }

    /**
     * Drop samples that are too old to be relevant.
     */
    public prune(
        now: number
    ): void {
        const oldestAllowed: number = now - TrackHistoryWindowSeconds * 1000;

        this.samples = this.samples.filter(sample => sample.time >= oldestAllowed);
    }

    public get sampleCount(): number {
        return this.samples.length;
    }

    /**
     * Estimate the turn rate using a least-squares fit of
     * track vs time across the history window.
     *
     * @returns Signed degrees per second (positive is right), or null if there is not enough history.
     */
    public getTurnRateDegreesPerSecond(): number | null {
        if (!this.hasEnoughHistoryForTurnRate()) {
            return null;
        }

        const firstTime: number = this.samples[0].time;
        const secondsSinceFirst: number[] = this.samples.map(sample => (sample.time - firstTime) / 1000);

        return getLeastSquaresSlope(secondsSinceFirst, this.getUnwrappedTracks());
    }

    private hasEnoughHistoryForTurnRate(): boolean {
        if (this.samples.length < MinimumSamplesForTurnRate) {
            return false;
        }

        const spanSeconds: number = (this.samples[this.samples.length - 1].time - this.samples[0].time) / 1000;

        return spanSeconds >= MinimumSpanSecondsForTurnRate;
    }

    /**
     * Get the tracks with the 360° wrap removed, so
     * crossing north (359° -> 1°) is continuous (359° -> 361°).
     */
    private getUnwrappedTracks(): number[] {
        let unwrappedTrack: number = this.samples[0].track;

        return this.samples.map((sample, index) => {
            if (index > 0) {
                unwrappedTrack += getHeadingDelta(this.samples[index - 1].track, sample.track);
            }

            return unwrappedTrack;
        });
    }
}
