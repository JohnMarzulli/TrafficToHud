"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TrackHistory = void 0;
var angles_1 = require("../geography/angles");
/**
 * How far back in time track samples are kept and used to estimate the turn rate.
 */
var TrackHistoryWindowSeconds = 8;
/**
 * Minimum requirements before a turn rate can be estimated from history.
 */
var MinimumSamplesForTurnRate = 3;
var MinimumSpanSecondsForTurnRate = 2;
/**
 * Identical reports that arrive faster than this are ignored
 * so a burst of duplicate messages does not dominate the estimate.
 */
var MinimumSecondsBetweenDuplicateSamples = 1;
/**
 * Get the slope of the least-squares line fit through the points.
 *
 * @returns The slope, or null if all of the x values are the same.
 */
function getLeastSquaresSlope(xs, ys) {
    var meanX = xs.reduce(function (sum, value) { return sum + value; }, 0) / xs.length;
    var meanY = ys.reduce(function (sum, value) { return sum + value; }, 0) / ys.length;
    var covariance = 0;
    var variance = 0;
    xs.forEach(function (x, i) {
        covariance += (x - meanX) * (ys[i] - meanY);
        variance += Math.pow((x - meanX), 2);
    });
    return variance > 0 ? covariance / variance : null;
}
/**
 * Keeps a short rolling history of a target's track
 * so the turn rate can be estimated.
 *
 * Stratux does not reliably provide a turn rate,
 * so it is derived from successive track reports.
 */
var TrackHistory = /** @class */ (function () {
    function TrackHistory() {
        this.samples = [];
    }
    /**
     * Record a newly reported track.
     *
     * @param time Milliseconds since epoch that the report was received.
     */
    TrackHistory.prototype.addSample = function (time, track, latitude, longitude) {
        var sample = { time: time, track: track, latitude: latitude, longitude: longitude };
        if (this.shouldIgnore(sample)) {
            return;
        }
        this.samples.push(sample);
        this.prune(time);
    };
    /**
     * Samples that are out of order, or rapid repeats of
     * the previous sample, add nothing to the estimate.
     */
    TrackHistory.prototype.shouldIgnore = function (sample) {
        var last = this.samples[this.samples.length - 1];
        if (last == null) {
            return false;
        }
        var isDuplicate = last.track == sample.track
            && last.latitude == sample.latitude
            && last.longitude == sample.longitude;
        var isRapid = (sample.time - last.time) / 1000 < MinimumSecondsBetweenDuplicateSamples;
        return sample.time <= last.time || (isDuplicate && isRapid);
    };
    /**
     * Drop samples that are too old to be relevant.
     */
    TrackHistory.prototype.prune = function (now) {
        var oldestAllowed = now - TrackHistoryWindowSeconds * 1000;
        this.samples = this.samples.filter(function (sample) { return sample.time >= oldestAllowed; });
    };
    Object.defineProperty(TrackHistory.prototype, "sampleCount", {
        get: function () {
            return this.samples.length;
        },
        enumerable: false,
        configurable: true
    });
    /**
     * Estimate the turn rate using a least-squares fit of
     * track vs time across the history window.
     *
     * @returns Signed degrees per second (positive is right), or null if there is not enough history.
     */
    TrackHistory.prototype.getTurnRateDegreesPerSecond = function () {
        if (!this.hasEnoughHistoryForTurnRate()) {
            return null;
        }
        var firstTime = this.samples[0].time;
        var secondsSinceFirst = this.samples.map(function (sample) { return (sample.time - firstTime) / 1000; });
        return getLeastSquaresSlope(secondsSinceFirst, this.getUnwrappedTracks());
    };
    TrackHistory.prototype.hasEnoughHistoryForTurnRate = function () {
        if (this.samples.length < MinimumSamplesForTurnRate) {
            return false;
        }
        var spanSeconds = (this.samples[this.samples.length - 1].time - this.samples[0].time) / 1000;
        return spanSeconds >= MinimumSpanSecondsForTurnRate;
    };
    /**
     * Get the tracks with the 360° wrap removed, so
     * crossing north (359° -> 1°) is continuous (359° -> 361°).
     */
    TrackHistory.prototype.getUnwrappedTracks = function () {
        var _this = this;
        var unwrappedTrack = this.samples[0].track;
        return this.samples.map(function (sample, index) {
            if (index > 0) {
                unwrappedTrack += angles_1.getHeadingDelta(_this.samples[index - 1].track, sample.track);
            }
            return unwrappedTrack;
        });
    };
    return TrackHistory;
}());
exports.TrackHistory = TrackHistory;
//# sourceMappingURL=track-history.js.map