/** @file Canonical magnitudes and signed input validation for loss, maintenance and gain. */

/**
 * Allowed daily calorie deficit/surplus magnitudes (kcal/day).
 *
 * We validate goals using the absolute value of the daily calorie change so the same set
 * supports both loss (positive deficit) and gain (negative surplus) modes.
 */
export const ALLOWED_DAILY_DEFICIT_ABS_VALUES = [0, 250, 500, 750, 1000] as const;

const allowedDailyDeficitAbsValues = new Set<number>(ALLOWED_DAILY_DEFICIT_ABS_VALUES);

/**
 * Parse and validate the goal calorie change.
 *
 * Convention:
 * - positive => deficit (lose weight)
 * - zero => maintenance
 * - negative => surplus (gain weight)
 *
 * Accepts numbers and strings converted with `Number`; other inputs, non-finite
 * values, non-integers, and unsupported magnitudes return null. In particular,
 * an empty or whitespace-only string converts to zero (maintenance).
 */
export function parseDailyDeficit(input: unknown): number | null {
    const numeric = typeof input === 'number' ? input : typeof input === 'string' ? Number(input) : Number.NaN;
    if (!Number.isFinite(numeric) || !Number.isInteger(numeric)) {
        return null;
    }

    const absValue = Math.abs(numeric);
    if (!allowedDailyDeficitAbsValues.has(absValue)) {
        return null;
    }

    return numeric;
}
