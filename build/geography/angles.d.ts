/**
 * Convert degrees to radians.
 */
export declare function toRadians(degrees: number): number;
/**
 * Convert radians to degrees.
 */
export declare function toDegrees(radians: number): number;
/**
 * Normalize an angle into [0, 360).
 */
export declare function normalizeDegrees(degrees: number): number;
/**
 * Get the signed, shortest difference between two headings.
 * @returns A value in (-180, 180]. Positive means `to` is clockwise (right) of `from`.
 */
export declare function getHeadingDelta(from: number, to: number): number;
