/**
 * Below this turn rate (absolute, degrees per second) the target
 * is considered to be flying straight. A standard rate turn is 3°/s.
 * ADS-B track resolution is ~0.7° to ~1.4°, which produces turn rate
 * noise well under this threshold once a few seconds of history exist.
 */
export declare const StraightTurnRateThresholdDegreesPerSecond: number;
export declare enum PredictionType {
    Straight = "straight",
    Turning = "turning"
}
export declare enum TurnDirection {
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
    turnCenter: {
        Lat: number;
        Lng: number;
    } | null;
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
 * Predict the path of a target over the given amount of time.
 *
 * @param input The target's current state.
 * @param secondsAhead How far into the future to predict.
 * @returns The prediction. Turning predictions may be shortened so they do not exceed a full circle.
 */
export declare function predictFlightPath(input: FlightPathInput, secondsAhead: number): FlightPathPrediction;
