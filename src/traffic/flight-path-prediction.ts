"use strict";

import { normalizeDegrees, toDegrees, toRadians } from "../geography/angles";
import { EarthRadiusNauticalMiles } from "../geography/earth";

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

const SecondsPerHour: number = 3600;
const SecondsPerMinute: number = 60;

/**
 * Below this turn rate (absolute, degrees per second) the target
 * is considered to be flying straight. A standard rate turn is 3°/s.
 * ADS-B track resolution is ~0.7° to ~1.4°, which produces turn rate
 * noise well under this threshold once a few seconds of history exist.
 */
export const StraightTurnRateThresholdDegreesPerSecond: number = 1.0;

/**
 * Turns will never be drawn past a full circle.
 */
const MaximumTurnSweepDegrees: number = 360;

/**
 * Turns are broken into segments that each sweep at most this much,
 * keeping the polyline smooth when drawn.
 */
const MaximumDegreesPerArcSegment: number = 10;

export enum PredictionType {
    Straight = "straight",
    Turning = "turning"
}

export enum TurnDirection {
    Left = "left",
    Right = "right"
}

/**
 * A single location along the predicted path.
 */
export interface PredictedPoint {
    /** Seconds after the target's last report that it is predicted to be here. */
    secondsAhead: number;
    Lat: number;
    Lng: number;
    /** Predicted altitude in feet (same reference as the input altitude). */
    Alt: number;
    /** Predicted track, in degrees true [0, 360). */
    Track: number;
}

export interface FlightPathPrediction {
    type: PredictionType;
    /** How far ahead in time the prediction extends. */
    secondsAhead: number;
    /** Ground speed used for the prediction, in knots. */
    speedKnots: number;
    /** Signed turn rate in degrees per second. Positive is a right (clockwise) turn. 0 when straight. */
    turnRateDegreesPerSecond: number;
    /** null when straight. */
    turnDirection: TurnDirection | null;
    /** Radius of the turn in nautical miles. null when straight. */
    turnRadiusNauticalMiles: number | null;
    /** Center of the turn's circle. null when straight. */
    turnCenter: { Lat: number; Lng: number; } | null;
    /** Total degrees of track change across the prediction. Signed like the turn rate. 0 when straight. */
    turnSweepDegrees: number;
    /**
     * The path to draw. points[0] is the current position.
     * Straight predictions have exactly two points (start and end).
     * Turning predictions have enough points to draw a smooth arc.
     */
    points: PredictedPoint[];
}

export interface FlightPathInput {
    latitude: number;
    longitude: number;
    /** Altitude in feet. */
    altitude: number;
    /** Track in degrees true. */
    track: number;
    /** Ground speed in knots. */
    speedKnots: number;
    /** Vertical speed in feet per minute. Positive is climbing. */
    verticalSpeedFeetPerMinute: number;
    /** Signed turn rate in degrees per second. Positive is a right turn. */
    turnRateDegreesPerSecond: number;
}

/**
 * Offset a lat/lng by a distance east and north.
 * Uses a local flat-earth approximation, which is accurate
 * for the few nautical miles a prediction covers.
 */
function offsetPosition(
    latitude: number,
    longitude: number,
    eastNauticalMiles: number,
    northNauticalMiles: number
): { Lat: number; Lng: number; } {
    const newLatitude: number = latitude + toDegrees(northNauticalMiles / EarthRadiusNauticalMiles);
    const newLongitude: number = longitude
        + toDegrees(eastNauticalMiles / (EarthRadiusNauticalMiles * Math.cos(toRadians(latitude))));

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
function getOffsetAfter(
    seconds: number,
    input: FlightPathInput
): { east: number; north: number; } {
    const speedNauticalMilesPerSecond: number = input.speedKnots / SecondsPerHour;
    const initialTrack: number = toRadians(input.track);
    const turnRate: number = toRadians(input.turnRateDegreesPerSecond);

    if (Math.abs(turnRate) < 1e-9) {
        const distance: number = speedNauticalMilesPerSecond * seconds;

        return {
            east: distance * Math.sin(initialTrack),
            north: distance * Math.cos(initialTrack)
        };
    }

    const signedRadius: number = speedNauticalMilesPerSecond / turnRate;
    const finalTrack: number = initialTrack + turnRate * seconds;

    return {
        east: signedRadius * (Math.cos(initialTrack) - Math.cos(finalTrack)),
        north: signedRadius * (Math.sin(finalTrack) - Math.sin(initialTrack))
    };
}

function getPointAfter(
    seconds: number,
    input: FlightPathInput
): PredictedPoint {
    const offset = getOffsetAfter(seconds, input);
    const position = offsetPosition(input.latitude, input.longitude, offset.east, offset.north);

    return {
        secondsAhead: seconds,
        Lat: position.Lat,
        Lng: position.Lng,
        Alt: input.altitude + (input.verticalSpeedFeetPerMinute / SecondsPerMinute) * seconds,
        Track: normalizeDegrees(input.track + input.turnRateDegreesPerSecond * seconds)
    };
}

function predictStraightPath(
    input: FlightPathInput,
    secondsAhead: number
): FlightPathPrediction {
    const straightInput: FlightPathInput = { ...input, turnRateDegreesPerSecond: 0 };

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

function predictTurningPath(
    input: FlightPathInput,
    requestedSecondsAhead: number
): FlightPathPrediction {
    const turnRate: number = input.turnRateDegreesPerSecond;
    const absoluteTurnRate: number = Math.abs(turnRate);

    // Never draw more than a full circle.
    const secondsAhead: number = Math.min(requestedSecondsAhead, MaximumTurnSweepDegrees / absoluteTurnRate);
    const sweepDegrees: number = turnRate * secondsAhead;
    const segmentCount: number = Math.max(1, Math.ceil(Math.abs(sweepDegrees) / MaximumDegreesPerArcSegment));

    const points: PredictedPoint[] = [];
    for (let segment = 0; segment <= segmentCount; ++segment) {
        points.push(getPointAfter((secondsAhead * segment) / segmentCount, input));
    }

    const speedNauticalMilesPerSecond: number = input.speedKnots / SecondsPerHour;
    const signedRadius: number = speedNauticalMilesPerSecond / toRadians(turnRate);
    const initialTrack: number = toRadians(input.track);

    // The center sits 90° to the side of the current track, toward the turn.
    const center = offsetPosition(
        input.latitude,
        input.longitude,
        signedRadius * Math.cos(initialTrack),
        -signedRadius * Math.sin(initialTrack)
    );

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
export function predictFlightPath(
    input: FlightPathInput,
    secondsAhead: number
): FlightPathPrediction {
    return Math.abs(input.turnRateDegreesPerSecond) < StraightTurnRateThresholdDegreesPerSecond
        ? predictStraightPath(input, secondsAhead)
        : predictTurningPath(input, secondsAhead);
}
