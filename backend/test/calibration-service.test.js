/** @file Check legacy status fields, approved future corrections and the local-day deadline for undo. */

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

function loadService(planning, mutationDatabase) {
    const paths = ['../src/config/database', '../src/services/caloriePlanning', '../src/services/clientOperations', '../src/services/dailyCaloriePlans', '../src/services/caloriePlanningLock'].map(require.resolve);
    const cached = paths.map(path => require.cache[path]);
    const exports = [
        { $transaction: async fn => fn({}), user: { findUnique: async () => ({ timezone: 'America/Los_Angeles' }) } },
        { buildStoredCaloriePlanningSnapshot: async () => planning },
        { executeIdempotentMutation: async options => {
            if (!mutationDatabase) throw new Error('Unexpected target mutation');
            return options.mutate(mutationDatabase, 'test-operation');
        }, recordSyncChange: async () => undefined },
        { observeCurrentCaloriePlan: async () => undefined }, { lockCaloriePlanningInputs: async () => undefined }
    ];
    paths.forEach((path, index) => { const stub = new Module(path); stub.exports = exports[index]; stub.loaded = true; require.cache[path] = stub; });
    delete require.cache[require.resolve('../src/services/calibration')];
    const service = require('../src/services/calibration');
    paths.forEach((path, index) => { if (cached[index]) require.cache[path] = cached[index]; else delete require.cache[path]; });
    return service;
}

function planning() {
    return { user: { timezone: 'America/Los_Angeles', weight_unit: 'KG' }, goal: { daily_deficit: 500 },
        evaluation: { status: 'available', reasonCode: null, tdee: 2400, minimumDailyCalorieTarget: 1500 }, nextRevision: null };
}

test('legacy status never reads tracking or materializes recommendations', async () => {
    const service = loadService(planning());
    const result = await service.buildCalibrationStatus(17, new Date('2026-11-08T07:30:00Z'));
    assert.equal(result.evaluation.asOfDate, '2026-11-06');
    assert.equal(result.inputFingerprint, null);
    assert.equal(result.evaluation.status, 'not_ready');
    assert.deepEqual(result.evaluation.missingCriteria, []);
    assert.equal(result.recommendation, null);
    assert.equal(result.evaluation.recommendation, null);
    assert.equal(result.evaluation.assessment.state, 'waiting');
    assert.equal(result.evaluation.assessment.blocker, 'plan_unavailable');
});

test('both legacy pace fields preserve the signed goal rate and default to zero without a goal', async () => {
    const input = planning();
    const service = loadService(input);
    for (const deficit of [500, -250, 0, null]) {
        input.goal = deficit === null ? null : { daily_deficit: deficit };
        const { evaluation } = await service.buildCalibrationStatus(17);
        const expected = -((deficit ?? 0) * 7) / 7700;
        assert.equal(evaluation.estimates.configuredWeeklyWeightChangeKg, expected);
        assert.equal(evaluation.assessment.goalRateKgPerWeek, expected);
    }
});

test('an approved future revision remains visible and unsafe budgets stay hidden', async () => {
    const input = planning();
    input.nextRevision = { recommendation_id: 9, target_adjustment_kcal: -100, effective_local_date: new Date('2026-11-09'), calorie_plan_review_status: 'CLEAR' };
    const service = loadService(input);
    const result = await service.buildCalibrationStatus(17, new Date('2026-11-08T12:00:00Z'));
    assert.deepEqual(result.scheduledChange, {
        recommendationId: 9, targetAdjustmentKcal: -100, dailyCalorieBudgetKcal: 1800, effectiveLocalDate: '2026-11-09'
    });
    input.evaluation.status = 'requires_review';
    assert.equal((await service.buildCalibrationStatus(17)).scheduledChange.dailyCalorieBudgetKcal, null);
});

test('undo remains owner-scoped and retires the canceled recommendation', async () => {
    let deleted = false;
    let update;
    let effective = new Date('2026-11-09');
    const tx = {
        caloriePlanRevision: { delete: async () => { deleted = true; } },
        calibrationRecommendation: {
            findFirst: async ({ where }) => {
                assert.equal(where.user_id, 17);
                assert.equal(where.id, 9);
                return { id: 9, plan_revision: { id: 42, effective_local_date: effective } };
            },
            update: async ({ data }) => { update = data; }
        }
    };
    const service = loadService(planning(), tx);
    const options = { userId: 17, recommendationId: 9, now: new Date('2026-11-08T12:00:00Z') };
    await service.cancelScheduledCalibrationChange(options);
    assert.equal(deleted, true);
    assert.equal(update.status, 'STALE');
    deleted = false;
    effective = new Date('2026-11-08');
    await assert.rejects(service.cancelScheduledCalibrationChange(options), /already started/);
    assert.equal(deleted, false);
});
