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
var assert = require("assert");
var angles_1 = require("../geography/angles");
var flight_path_prediction_1 = require("../traffic/flight-path-prediction");
var track_history_1 = require("../traffic/track-history");
var distance_1 = require("../geography/distance");
var coordinate_1 = require("../types/coordinate");
function isClose(actual, expected, epsilon) {
    return Math.abs(actual - expected) <= epsilon;
}
function getNauticalMilesBetween(first, second) {
    return distance_1.getStatuteMilesToNauticalMiles(distance_1.getDistance(new coordinate_1.Coordinate(first.Lng, first.Lat), new coordinate_1.Coordinate(second.Lng, second.Lat)));
}
// Near Arlington, WA
var baseInput = {
    latitude: 48.1608,
    longitude: -122.1522,
    altitude: 3000,
    track: 90,
    speedKnots: 120,
    verticalSpeedFeetPerMinute: 0,
    turnRateDegreesPerSecond: 0
};
function testAngleHelpers() {
    assert.strictEqual(angles_1.normalizeDegrees(370), 10);
    assert.strictEqual(angles_1.normalizeDegrees(-10), 350);
    assert.strictEqual(angles_1.getHeadingDelta(359, 1), 2);
    assert.strictEqual(angles_1.getHeadingDelta(1, 359), -2);
    assert.strictEqual(angles_1.getHeadingDelta(90, 270), 180);
    console.log("PASSED: Angle helper tests.");
}
function testStraightPrediction() {
    // 120 knots for 60 seconds is 2 NM.
    var prediction = flight_path_prediction_1.predictFlightPath(__assign(__assign({}, baseInput), { verticalSpeedFeetPerMinute: 500 }), 60);
    assert.strictEqual(prediction.type, flight_path_prediction_1.PredictionType.Straight);
    assert.strictEqual(prediction.points.length, 2);
    assert.strictEqual(prediction.turnDirection, null);
    assert.strictEqual(prediction.turnCenter, null);
    var start = prediction.points[0];
    var end = prediction.points[1];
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
    assert.strictEqual(flight_path_prediction_1.predictFlightPath(__assign(__assign({}, baseInput), { turnRateDegreesPerSecond: 0.5 }), 60).type, flight_path_prediction_1.PredictionType.Straight);
    console.log("PASSED: Straight prediction tests.");
}
function testTurningPrediction() {
    // Standard rate (3°/s) right turn for 30 seconds = 90° of turn.
    var prediction = flight_path_prediction_1.predictFlightPath(__assign(__assign({}, baseInput), { track: 0, turnRateDegreesPerSecond: 3 }), 30);
    assert.strictEqual(prediction.type, flight_path_prediction_1.PredictionType.Turning);
    assert.strictEqual(prediction.turnDirection, flight_path_prediction_1.TurnDirection.Right);
    assert.ok(isClose(prediction.turnSweepDegrees, 90, 1e-9));
    assert.ok(prediction.points.length >= 10);
    // Radius = v / ω = (120/3600 NM/s) / (3° in radians) ≈ 0.6366 NM
    var expectedRadius = (120 / 3600) / (3 * Math.PI / 180);
    assert.ok(isClose(prediction.turnRadiusNauticalMiles, expectedRadius, 1e-9));
    // Heading north, turning right: center is due east of the aircraft.
    assert.ok(isClose(prediction.turnCenter.Lat, baseInput.latitude, 1e-9));
    assert.ok(prediction.turnCenter.Lng > baseInput.longitude);
    // Every point on the arc is one radius from the center.
    prediction.points.forEach(function (point) {
        assert.ok(isClose(getNauticalMilesBetween(point, prediction.turnCenter), expectedRadius, 0.01));
    });
    // After a quarter turn the aircraft is heading east, one radius north and east of the start.
    var end = prediction.points[prediction.points.length - 1];
    assert.ok(isClose(end.Track, 90, 1e-9));
    assert.ok(end.Lat > baseInput.latitude);
    assert.ok(isClose(getNauticalMilesBetween(prediction.points[0], { Lat: end.Lat, Lng: baseInput.longitude }), expectedRadius, 0.01));
    assert.ok(isClose(end.Lng, prediction.turnCenter.Lng, 1e-9));
    // Left turns put the center on the other side.
    var leftTurn = flight_path_prediction_1.predictFlightPath(__assign(__assign({}, baseInput), { track: 0, turnRateDegreesPerSecond: -3 }), 30);
    assert.strictEqual(leftTurn.turnDirection, flight_path_prediction_1.TurnDirection.Left);
    assert.ok(leftTurn.turnCenter.Lng < baseInput.longitude);
    assert.ok(isClose(leftTurn.points[leftTurn.points.length - 1].Track, 270, 1e-9));
    // Turns are capped at a full circle.
    var longTurn = flight_path_prediction_1.predictFlightPath(__assign(__assign({}, baseInput), { turnRateDegreesPerSecond: 6 }), 120);
    assert.ok(isClose(longTurn.secondsAhead, 60, 1e-9));
    assert.ok(isClose(longTurn.turnSweepDegrees, 360, 1e-9));
    var last = longTurn.points[longTurn.points.length - 1];
    assert.ok(getNauticalMilesBetween(last, longTurn.points[0]) < 0.001);
    console.log("PASSED: Turning prediction tests.");
}
function testTrackHistory() {
    var start = 1000000;
    // Not enough samples yet.
    var history = new track_history_1.TrackHistory();
    assert.strictEqual(history.getTurnRateDegreesPerSecond(), null);
    // Turning left at 3°/s across north (6° -> 354°).
    [6, 3, 0, 357, 354].forEach(function (track, index) {
        history.addSample(start + index * 1000, track, 48 + index * 0.001, -122);
    });
    assert.ok(isClose(history.getTurnRateDegreesPerSecond(), -3, 1e-9));
    // Straight flight with constant track.
    var straight = new track_history_1.TrackHistory();
    [90, 90, 90, 90].forEach(function (track, index) {
        straight.addSample(start + index * 1000, track, 48, -122 + index * 0.001);
    });
    assert.ok(isClose(straight.getTurnRateDegreesPerSecond(), 0, 1e-9));
    // Rapid duplicate reports are ignored.
    var duplicates = new track_history_1.TrackHistory();
    duplicates.addSample(start, 90, 48, -122);
    duplicates.addSample(start + 100, 90, 48, -122);
    duplicates.addSample(start + 200, 90, 48, -122);
    assert.strictEqual(duplicates.sampleCount, 1);
    // Old samples age out of the window.
    var aging = new track_history_1.TrackHistory();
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
//# sourceMappingURL=flight-path-prediction.test.js.map