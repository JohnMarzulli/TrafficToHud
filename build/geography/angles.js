"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getHeadingDelta = exports.normalizeDegrees = exports.toDegrees = exports.toRadians = void 0;
/**
 * Convert degrees to radians.
 */
function toRadians(degrees) {
    return degrees * (Math.PI / 180);
}
exports.toRadians = toRadians;
/**
 * Convert radians to degrees.
 */
function toDegrees(radians) {
    return radians * (180 / Math.PI);
}
exports.toDegrees = toDegrees;
/**
 * Normalize an angle into [0, 360).
 */
function normalizeDegrees(degrees) {
    var normalized = degrees % 360;
    return normalized < 0 ? normalized + 360 : normalized;
}
exports.normalizeDegrees = normalizeDegrees;
/**
 * Get the signed, shortest difference between two headings.
 * @returns A value in (-180, 180]. Positive means `to` is clockwise (right) of `from`.
 */
function getHeadingDelta(from, to) {
    var delta = normalizeDegrees(to - from);
    return delta > 180 ? delta - 360 : delta;
}
exports.getHeadingDelta = getHeadingDelta;
//# sourceMappingURL=angles.js.map