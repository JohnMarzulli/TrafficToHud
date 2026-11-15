"use strict";
var __assign = (this && this.__assign) || function () {
    __assign = Object.assign || function(t) {
        for (var s, i = 1, n = arguments.length; i < n; i++) {
            s = arguments[i];
            for (var p in s) if (Object.prototype.hasOwnProperty.call(s, p))
                t[p] = s[p];
        }
        return t;
    };
    return __assign.apply(this, arguments);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.predictFlightPath = exports.TurnDirection = exports.PredictionType = exports.StraightTurnRateThresholdDegreesPerSecond = void 0;
var angles_1 = require("../geography/angles");
var earth_1 = require("../geography/earth");
/**
 * Predicts where a target is heading so a client (the HUD)
 * can draw a line showing its projected path.
 *
 * Two shapes are produced:
 *  - STRAIGHT: The target is holding a (mostly) constant track.
 *              A start and end point are returned; draw a line between them.
 *  - TURNING:  The target's track is changing. The arc of the turn is described
 *              (center, radius, direction, sweep) and a polyline approximating
 *              the arc is returned so a client can simply connect the dots.
 *
 * In both cases `points[0]` is the target's current reported position, and
 * every point carries the same fields, so a client that only wants a polyline
 * can treat both shapes the same.
 *
 * Turn rate is estimated from the recent history of the target's
 * reported track (see TrackHistory).
 */
var SecondsPerHour = 3600;
var SecondsPerMinute = 60;
/**
 * Below this turn rate (absolute, degrees per second) the target
 * is considered to be flying straight. A standard rate turn is 3°/s.
 * ADS-B track resolution is ~0.7° to ~1.4°, which produces turn rate
 * noise well under this threshold once a few seconds of history exist.
 */
exports.StraightTurnRateThresholdDegreesPerSecond = 1.0;
/**
 * Turns will never be drawn past a full circle.
 */
var MaximumTurnSweepDegrees = 360;
/**
 * Turns are broken into segments that each sweep at most this much,
 * keeping the polyline smooth when drawn.
 */
var MaximumDegreesPerArcSegment = 10;
var PredictionType;
(function (PredictionType) {
    PredictionType["Straight"] = "straight";
    PredictionType["Turning"] = "turning";
})(PredictionType = exports.PredictionType || (exports.PredictionType = {}));
var TurnDirection;
(function (TurnDirection) {
    TurnDirection["Left"] = "left";
    TurnDirection["Right"] = "right";
})(TurnDirection = exports.TurnDirection || (exports.TurnDirection = {}));
/**
 * Offset a lat/lng by a distance east and north.
 * Uses a local flat-earth approximation, which is accurate
 * for the few nautical miles a prediction covers.
 */
function offsetPosition(latitude, longitude, eastNauticalMiles, northNauticalMiles) {
    var newLatitude = latitude + angles_1.toDegrees(northNauticalMiles / earth_1.EarthRadiusNauticalMiles);
    var newLongitude = longitude
        + angles_1.toDegrees(eastNauticalMiles / (earth_1.EarthRadiusNauticalMiles * Math.cos(angles_1.toRadians(latitude))));
    return {
        Lat: newLatitude,
        Lng: newLongitude
    };
}
/**
 * Get the position offset after flying for the given time.
 *
 * For a constant turn rate ω (radians/s), speed v, and initial track h0:
 *   east(t)  = (v/ω) * (cos(h0) - cos(h0 + ωt))
 *   north(t) = (v/ω) * (sin(h0 + ωt) - sin(h0))
 * which reduces to a straight line as ω approaches zero.
 */
function getOffsetAfter(seconds, input) {
    var speedNauticalMilesPerSecond = input.speedKnots / SecondsPerHour;
    var initialTrack = angles_1.toRadians(input.track);
    var turnRate = angles_1.toRadians(input.turnRateDegreesPerSecond);
    if (Math.abs(turnRate) < 1e-9) {
        var distance = speedNauticalMilesPerSecond * seconds;
        return {
            east: distance * Math.sin(initialTrack),
            north: distance * Math.cos(initialTrack)
        };
    }
    var signedRadius = speedNauticalMilesPerSecond / turnRate;
    var finalTrack = initialTrack + turnRate * seconds;
    return {
        east: signedRadius * (Math.cos(initialTrack) - Math.cos(finalTrack)),
        north: signedRadius * (Math.sin(finalTrack) - Math.sin(initialTrack))
    };
}
function getPointAfter(seconds, input) {
    var offset = getOffsetAfter(seconds, input);
    var position = offsetPosition(input.latitude, input.longitude, offset.east, offset.north);
    return {
        secondsAhead: seconds,
        Lat: position.Lat,
        Lng: position.Lng,
        Alt: input.altitude + (input.verticalSpeedFeetPerMinute / SecondsPerMinute) * seconds,
        Track: angles_1.normalizeDegrees(input.track + input.turnRateDegreesPerSecond * seconds)
    };
}
function predictStraightPath(input, secondsAhead) {
    var straightInput = __assign(__assign({}, input), { turnRateDegreesPerSecond: 0 });
    return {
        type: PredictionType.Straight,
        secondsAhead: secondsAhead,
        speedKnots: input.speedKnots,
        turnRateDegreesPerSecond: 0,
        turnDirection: null,
        turnRadiusNauticalMiles: null,
        turnCenter: null,
        turnSweepDegrees: 0,
        points: [
            getPointAfter(0, straightInput),
            getPointAfter(secondsAhead, straightInput)
        ]
    };
}
function predictTurningPath(input, requestedSecondsAhead) {
    var turnRate = input.turnRateDegreesPerSecond;
    var absoluteTurnRate = Math.abs(turnRate);
    // Never draw more than a full circle.
    var secondsAhead = Math.min(requestedSecondsAhead, MaximumTurnSweepDegrees / absoluteTurnRate);
    var sweepDegrees = turnRate * secondsAhead;
    var segmentCount = Math.max(1, Math.ceil(Math.abs(sweepDegrees) / MaximumDegreesPerArcSegment));
    var points = [];
    for (var segment = 0; segment <= segmentCount; ++segment) {
        points.push(getPointAfter((secondsAhead * segment) / segmentCount, input));
    }
    var speedNauticalMilesPerSecond = input.speedKnots / SecondsPerHour;
    var signedRadius = speedNauticalMilesPerSecond / angles_1.toRadians(turnRate);
    var initialTrack = angles_1.toRadians(input.track);
    // The center sits 90° to the side of the current track, toward the turn.
    var center = offsetPosition(input.latitude, input.longitude, signedRadius * Math.cos(initialTrack), -signedRadius * Math.sin(initialTrack));
    return {
        type: PredictionType.Turning,
        secondsAhead: secondsAhead,
        speedKnots: input.speedKnots,
        turnRateDegreesPerSecond: turnRate,
        turnDirection: turnRate > 0 ? TurnDirection.Right : TurnDirection.Left,
        turnRadiusNauticalMiles: Math.abs(signedRadius),
        turnCenter: center,
        turnSweepDegrees: sweepDegrees,
        points: points
    };
}
/**
 * Predict the path of a target over the given amount of time.
 *
 * @param input The target's current state.
 * @param secondsAhead How far into the future to predict.
 * @returns The prediction. Turning predictions may be shortened so they do not exceed a full circle.
 */
function predictFlightPath(input, secondsAhead) {
    return Math.abs(input.turnRateDegreesPerSecond) < exports.StraightTurnRateThresholdDegreesPerSecond
        ? predictStraightPath(input, secondsAhead)
        : predictTurningPath(input, secondsAhead);
}
exports.predictFlightPath = predictFlightPath;
//# sourceMappingURL=flight-path-prediction.js.map