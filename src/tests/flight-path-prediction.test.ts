"use strict";

import * as assert from 'assert';
import { getHeadingDelta, normalizeDegrees } from '../geography/angles';
import { FlightPathInput, predictFlightPath, PredictionType, TurnDirection } from '../traffic/flight-path-prediction';
import { TrackHistory } from '../traffic/track-history';
import { getDistance, getStatuteMilesToNauticalMiles } from '../geography/distance';
import { Coordinate } from '../types/coordinate';

function isClose(
    actual: number,
    expected: number,
    epsilon: number
): boolean {
    return Math.abs(actual - expected) <= epsilon;
}

function getNauticalMilesBetween(
    first: { Lat: number; Lng: number; },
    second: { Lat: number; Lng: number; }
): number {
    return getStatuteMilesToNauticalMiles(
        getDistance(new Coordinate(first.Lng, first.Lat), new Coordinate(second.Lng, second.Lat))
    );
}

// Near Arlington, WA
const baseInput: FlightPathInput = {
    latitude: 48.1608,
    longitude: -122.1522,
    altitude: 3000,
    track: 90,
    speedKnots: 120,
    verticalSpeedFeetPerMinute: 0,
    turnRateDegreesPerSecond: 0
};

function testAngleHelpers(): void {
    assert.strictEqual(normalizeDegrees(370), 10);
    assert.strictEqual(normalizeDegrees(-10), 350);
    assert.strictEqual(getHeadingDelta(359, 1), 2);
    assert.strictEqual(getHeadingDelta(1, 359), -2);
    assert.strictEqual(getHeadingDelta(90, 270), 180);

    console.log("PASSED: Angle helper tests.");
}

function testStraightPrediction(): void {
    // 120 knots for 60 seconds is 2 NM.
    const prediction = predictFlightPath({ ...baseInput, verticalSpeedFeetPerMinute: 500 }, 60);

    assert.strictEqual(prediction.type, PredictionType.Straight);
    assert.strictEqual(prediction.points.length, 2);
    assert.strictEqual(prediction.turnDirection, null);
    assert.strictEqual(prediction.turnCenter, null);

    const start = prediction.points[0];
    const end = prediction.points[1];

    assert.strictEqual(start.Lat, baseInput.latitude);
    assert.strictEqual(start.Lng, baseInput.longitude);
    assert.strictEqual(end.secondsAhead, 60);
    assert.ok(isClose(getNauticalMilesBetween(start, end), 2.0, 0.02));

    // Heading due east: latitude holds, longitude increases.
    assert.ok(isClose(end.Lat, baseInput.latitude, 1e-6));
    assert.ok(end.Lng > baseInput.longitude);

    // Climbing 500 fpm for a minute.
    assert.ok(isClose(end.Alt, 3500, 1e-6));
    assert.strictEqual(end.Track, 90);

    // Turn rates below the threshold are treated as straight.
    assert.strictEqual(predictFlightPath({ ...baseInput, turnRateDegreesPerSecond: 0.5 }, 60).type, PredictionType.Straight);

    console.log("PASSED: Straight prediction tests.");
}

function testTurningPrediction(): void {
    // Standard rate (3°/s) right turn for 30 seconds = 90° of turn.
    const prediction = predictFlightPath({ ...baseInput, track: 0, turnRateDegreesPerSecond: 3 }, 30);

    assert.strictEqual(prediction.type, PredictionType.Turning);
    assert.strictEqual(prediction.turnDirection, TurnDirection.Right);
    assert.ok(isClose(prediction.turnSweepDegrees, 90, 1e-9));
    assert.ok(prediction.points.length >= 10);

    // Radius = v / ω = (120/3600 NM/s) / (3° in radians) ≈ 0.6366 NM
    const expectedRadius: number = (120 / 3600) / (3 * Math.PI / 180);
    assert.ok(isClose(prediction.turnRadiusNauticalMiles, expectedRadius, 1e-9));

    // Heading north, turning right: center is due east of the aircraft.
    assert.ok(isClose(prediction.turnCenter.Lat, baseInput.latitude, 1e-9));
    assert.ok(prediction.turnCenter.Lng > baseInput.longitude);

    // Every point on the arc is one radius from the center.
    prediction.points.forEach(point => {
        assert.ok(isClose(getNauticalMilesBetween(point, prediction.turnCenter), expectedRadius, 0.01));
    });

    // After a quarter turn the aircraft is heading east, one radius north and east of the start.
    const end = prediction.points[prediction.points.length - 1];
    assert.ok(isClose(end.Track, 90, 1e-9));
    assert.ok(end.Lat > baseInput.latitude);
    assert.ok(isClose(
        getNauticalMilesBetween(prediction.points[0], { Lat: end.Lat, Lng: baseInput.longitude }),
        expectedRadius,
        0.01
    ));
    assert.ok(isClose(end.Lng, prediction.turnCenter.Lng, 1e-9));

    // Left turns put the center on the other side.
    const leftTurn = predictFlightPath({ ...baseInput, track: 0, turnRateDegreesPerSecond: -3 }, 30);
    assert.strictEqual(leftTurn.turnDirection, TurnDirection.Left);
    assert.ok(leftTurn.turnCenter.Lng < baseInput.longitude);
    assert.ok(isClose(leftTurn.points[leftTurn.points.length - 1].Track, 270, 1e-9));

    // Turns are capped at a full circle.
    const longTurn = predictFlightPath({ ...baseInput, turnRateDegreesPerSecond: 6 }, 120);
    assert.ok(isClose(longTurn.secondsAhead, 60, 1e-9));
    assert.ok(isClose(longTurn.turnSweepDegrees, 360, 1e-9));
    const last = longTurn.points[longTurn.points.length - 1];
    assert.ok(getNauticalMilesBetween(last, longTurn.points[0]) < 0.001);

    console.log("PASSED: Turning prediction tests.");
}

function testTrackHistory(): void {
    const start: number = 1000000;

    // Not enough samples yet.
    const history = new TrackHistory();
    assert.strictEqual(history.getTurnRateDegreesPerSecond(), null);

    // Turning left at 3°/s across north (6° -> 354°).
    [6, 3, 0, 357, 354].forEach((track, index) => {
        history.addSample(start + index * 1000, track, 48 + index * 0.001, -122);
    });
    assert.ok(isClose(history.getTurnRateDegreesPerSecond(), -3, 1e-9));

    // Straight flight with constant track.
    const straight = new TrackHistory();
    [90, 90, 90, 90].forEach((track, index) => {
        straight.addSample(start + index * 1000, track, 48, -122 + index * 0.001);
    });
    assert.ok(isClose(straight.getTurnRateDegreesPerSecond(), 0, 1e-9));

    // Rapid duplicate reports are ignored.
    const duplicates = new TrackHistory();
    duplicates.addSample(start, 90, 48, -122);
    duplicates.addSample(start + 100, 90, 48, -122);
    duplicates.addSample(start + 200, 90, 48, -122);
    assert.strictEqual(duplicates.sampleCount, 1);

    // Old samples age out of the window.
    const aging = new TrackHistory();
    aging.addSample(start, 0, 48, -122);
    aging.addSample(start + 1000, 10, 48.001, -122);
    aging.addSample(start + 20000, 20, 48.002, -122);
    assert.strictEqual(aging.sampleCount, 1);

    console.log("PASSED: Track history tests.");
}

testAngleHelpers();
testStraightPrediction();
testTurningPrediction();
testTrackHistory();
