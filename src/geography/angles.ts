"use strict";

/**
 * Convert degrees to radians.
 */
export function toRadians(
    degrees: number
): number {
    return degrees * (Math.PI / 180);
}

/**
 * Convert radians to degrees.
 */
export function toDegrees(
    radians: number
): number {
    return radians * (180 / Math.PI);
}

/**
 * Normalize an angle into [0, 360).
 */
export function normalizeDegrees(
    degrees: number
): number {
    const normalized: number = degrees % 360;

    return normalized < 0 ? normalized + 360 : normalized;
}

/**
 * Get the signed, shortest difference between two headings.
 * @returns A value in (-180, 180]. Positive means `to` is clockwise (right) of `from`.
 */
export function getHeadingDelta(
    from: number,
    to: number
): number {
    const delta: number = normalizeDegrees(to - from);

    return delta > 180 ? delta - 360 : delta;
}
