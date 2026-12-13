/** @file Serve the legacy status response and undo approved changes only before their effective local date. */

import { Prisma } from '@prisma/client';
import { CALIBRATION_ASSESSMENT_VERSION, CALIBRATION_MIN_TARGET_KCAL, CALIBRATION_MODEL_VERSION, type CalibrationResult } from '../../../shared/calibration';
import type { CaloriePlanReasonCode, CaloriePlanStatus } from '../../../shared/caloriePolicy';
import prisma from '../config/database';
import { buildStoredCaloriePlanningSnapshot } from './caloriePlanning';
import { lockCaloriePlanningInputs } from './caloriePlanningLock';
import { observeCurrentCaloriePlan } from './dailyCaloriePlans';
import { addUtcDays, getSafeUtcTodayDateOnlyInTimeZone } from '../utils/date';
import { executeIdempotentMutation, recordSyncChange } from './clientOperations';

export type ScheduledCalibrationChange = {
    recommendationId: number | null;
    targetAdjustmentKcal: number;
    dailyCalorieBudgetKcal: number | null;
    effectiveLocalDate: string;
};

export type CalibrationStatus = {
    generatedAt: string;
    inputFingerprint: null;
    evaluation: CalibrationResult;
    recommendation: null;
    scheduledChange: ScheduledCalibrationChange | null;
    planStatus: CaloriePlanStatus;
    planReasonCode: CaloriePlanReasonCode | null;
};

export class CalibrationConflictError extends Error {
    /** Signal a missing account or a scheduled change that can no longer be canceled. */
    constructor(message: string) {
        super(message);
        this.name = 'CalibrationConflictError';
    }
}

function toDateKey(date: Date): string { return date.toISOString().slice(0, 10); }

/** Older clients expect the configured pace in both sections, even when no recommendation is available. */
function buildLegacyEvaluation(asOfDate: string, weightUnit: CalibrationResult['weightUnit'], dailyDeficit = 0): CalibrationResult {
    const goalRateKgPerWeek = -(dailyDeficit * 7) / 7_700;
    return {
        modelVersion: CALIBRATION_MODEL_VERSION,
        asOfDate,
        weightUnit,
        status: 'not_ready',
        headline: 'Plan check has changed',
        summary: 'Update the app to view descriptive tracking summaries and weekly reports.',
        nextStep: null,
        historyProgress: null,
        selectedWindowDays: null,
        dataQuality: {
            observationDays: 0,
            completeDays: 0,
            confidentDays: 0,
            suspiciousDays: 0,
            incompleteDays: 0,
            missingDays: 0,
            weightPoints: 0,
            weightSpanDays: 0
        },
        missingCriteria: [],
        assumptions: [],
        estimates: {
            averageIntakeKcal: null,
            observedWeeklyWeightChangeKg: null,
            targetAdjustmentKcal: null,
            configuredWeeklyWeightChangeKg: goalRateKgPerWeek
        },
        recommendation: null,
        activityContext: null,
        assessment: {
            version: CALIBRATION_ASSESSMENT_VERSION,
            state: 'waiting',
            paceStatus: null,
            window: null,
            recentWeightTrendKgPerWeek: null,
            goalRateKgPerWeek,
            blocker: 'plan_unavailable',
            targetDecision: 'waiting',
            targetDecisionBlocker: null,
            minimumDailyCalorieTargetKcal: CALIBRATION_MIN_TARGET_KCAL
        }
    };
}

/** Read an account's plan and next approved revision in one snapshot. A missing account raises a conflict. */
export function buildCalibrationStatus(userId: number, now = new Date()): Promise<CalibrationStatus> {
    return prisma.$transaction(async tx => {
        const planning = await buildStoredCaloriePlanningSnapshot(tx, userId, now);
        if (!planning) throw new CalibrationConflictError('User not found.');
        const today = getSafeUtcTodayDateOnlyInTimeZone(planning.user.timezone, now);
        const revision = planning.nextRevision;
        const target = revision && planning.evaluation.tdee !== null && planning.goal
            ? Math.round(planning.evaluation.tdee - planning.goal.daily_deficit + revision.target_adjustment_kcal) : null;
        return {
            generatedAt: now.toISOString(), inputFingerprint: null,
            evaluation: buildLegacyEvaluation(toDateKey(addUtcDays(today, -1)), planning.user.weight_unit, planning.goal?.daily_deficit),
            recommendation: null,
            scheduledChange: revision ? {
                recommendationId: revision.recommendation_id, targetAdjustmentKcal: revision.target_adjustment_kcal,
                dailyCalorieBudgetKcal: planning.evaluation.status === 'available' && revision.calorie_plan_review_status === 'CLEAR' && target !== null && target >= (planning.evaluation.minimumDailyCalorieTarget ?? Infinity) ? target : null,
                effectiveLocalDate: toDateKey(revision.effective_local_date)
            } : null,
            planStatus: planning.evaluation.status, planReasonCode: planning.evaluation.reasonCode
        };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

/** Undo a not-yet-effective calibration revision without reactivating retired recommendations. */
export async function cancelScheduledCalibrationChange(options: {
    userId: number;
    recommendationId: number;
    operationId?: string;
    now?: Date;
}): Promise<CalibrationStatus> {
    const user = await prisma.user.findUnique({
        where: { id: options.userId },
        select: { timezone: true }
    });
    if (!user) throw new CalibrationConflictError('User not found.');

    const today = getSafeUtcTodayDateOnlyInTimeZone(user.timezone, options.now ?? new Date());
    await executeIdempotentMutation<{ recommendationId: number; canceled: true }>({
        userId: options.userId,
        operationId: options.operationId,
        operationKind: 'calibration_recommendation.cancel',
        requestPayload: { recommendation_id: options.recommendationId },
        mutate: async (tx, claimedOperationId) => {
            await lockCaloriePlanningInputs(tx, options.userId);
            const recommendation = await tx.calibrationRecommendation.findFirst({
                where: {
                    id: options.recommendationId,
                    user_id: options.userId,
                    status: 'APPLIED'
                },
                include: { plan_revision: true }
            });
            const revision = recommendation?.plan_revision;
            if (!recommendation || !revision) {
                throw new CalibrationConflictError('This calorie budget update is no longer scheduled. Refresh calibration to see the latest plan.');
            }
            if (revision.effective_local_date <= today) {
                throw new CalibrationConflictError('This calorie budget update has already started and can no longer be undone as a scheduled change.');
            }

            await tx.caloriePlanRevision.delete({ where: { id: revision.id } });
            await tx.calibrationRecommendation.update({
                where: { id: recommendation.id },
                data: { status: 'STALE', applied_at: null }
            });
            await observeCurrentCaloriePlan(tx, options.userId, options.now);
            await recordSyncChange({
                tx,
                userId: options.userId,
                entityType: 'calorie_plan_revision',
                entityId: revision.id,
                action: 'delete',
                operationId: claimedOperationId,
                payload: {
                    recommendationId: recommendation.id,
                    effectiveLocalDate: toDateKey(revision.effective_local_date)
                }
            });
            return {
                status: 200,
                body: { recommendationId: recommendation.id, canceled: true }
            };
        }
    });

    return buildCalibrationStatus(options.userId, options.now);
}
