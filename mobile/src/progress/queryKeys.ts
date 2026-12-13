/** @file Plan Check uses a stable prefix so dated summaries survive upgrades and refresh together. */

// Existing offline workspaces persist this exact string.
export const planCheckQueryKey = ['mobile-calibration-status'] as const;
