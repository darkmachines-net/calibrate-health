/** @file Legacy calibration response types and version markers for previously accepted calorie corrections. */

import type { WeightUnit } from './domain';
import { ABSOLUTE_MIN_TARGET_KCAL } from './caloriePolicy';

export const CALIBRATION_MODEL_VERSION = 4;
export const CALIBRATION_MIN_TARGET_KCAL = ABSOLUTE_MIN_TARGET_KCAL;
export const CALIBRATION_ASSESSMENT_VERSION = 1;

export type CalibrationInterval = {
    low: number;
    midpoint: number;
    high: number;
};

export type CalibrationDataQuality = {
    observationDays: number;
    completeDays: number;
    confidentDays: number;
    suspiciousDays: number;
    incompleteDays: number;
    missingDays: number;
    weightPoints: number;
    weightSpanDays: number;
};

export type CalibrationRecommendation = {
    currentTargetKcal: number;
    recommendedTargetKcal: number;
    adjustmentStepKcal: number;
    currentTargetAdjustmentKcal: number;
    recommendedTargetAdjustmentKcal: number;
};

export type CalibrationPaceStatus =
    | 'faster'
    | 'aligned'
    | 'slower'
    | 'above_maintenance'
    | 'below_maintenance';

export type CalibrationAssessmentBlocker =
    | 'tracking_paused'
    | 'plan_unavailable'
    | 'trend_unavailable'
    | 'weight_history'
    | 'current_weigh_in'
    | 'food_history'
    | 'food_uncertainty'
    | 'weight_uncertainty';

export type CalibrationTargetDecision =
    | 'waiting'
    | 'no_change_recommended'
    | 'change_available'
    | 'safety_limited'
    | 'policy_unavailable';

export type CalibrationAssessment = {
    version: 1;
    state: 'waiting' | 'on_track' | 'off_track';
    paceStatus: CalibrationPaceStatus | null;
    window: {
        startDate: string;
        endDate: string;
        spanDays: number;
        confidenceLevel: 0.95;
    } | null;
    recentWeightTrendKgPerWeek: CalibrationInterval | null;
    goalRateKgPerWeek: number;
    blocker: CalibrationAssessmentBlocker | null;
    targetDecision: CalibrationTargetDecision;
    targetDecisionBlocker: CalibrationAssessmentBlocker | null;
    minimumDailyCalorieTargetKcal: number;
};

export type CalibrationResult = {
    modelVersion: number;
    asOfDate: string;
    weightUnit: WeightUnit;
    status: 'not_ready' | 'learning' | 'insight' | 'recommendation';
    headline: string;
    summary: string;
    nextStep: string | null;
    historyProgress: {
        stage: 'pace_check' | 'budget_review';
        observedDays: number;
        requiredDays: number;
        completeFoodDays: number;
        requiredCompleteFoodDays: number;
        weightSpanDays: number;
        requiredWeightSpanDays: number;
        weightPoints: number;
        requiredWeightPoints: number;
        restartedAfterPause: boolean;
    } | null;
    selectedWindowDays: number | null;
    dataQuality: CalibrationDataQuality;
    missingCriteria: string[];
    assumptions: string[];
    estimates: {
        averageIntakeKcal: CalibrationInterval | null;
        observedWeeklyWeightChangeKg: CalibrationInterval | null;
        targetAdjustmentKcal: CalibrationInterval | null;
        configuredWeeklyWeightChangeKg: number;
    };
    recommendation: CalibrationRecommendation | null;
    activityContext: {
        observedDays: number;
        averageSteps: number | null;
        averageActiveCaloriesKcal: number | null;
    } | null;
    assessment: CalibrationAssessment;
};
