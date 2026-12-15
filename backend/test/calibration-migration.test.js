/** @file Exercise the pending-only migration on populated Postgres and verify legacy exports, targets and cancellation. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { Client } = require('pg');

const prisma = path.resolve(__dirname, '../prisma');
const migration = path.join(prisma, 'migrations/0050_retire_pending_calibration_recommendations/migration.sql');
const databaseUrl = process.env.CALIBRATE_AUTH_TEST_DATABASE_URL;

test('0050 only retires pending calibration recommendations', () => {
  const sql = fs.readFileSync(migration, 'utf8').replace(/--[^\n]*/g, '').trim().replace(/\s+/g, ' ');
  assert.equal(sql, `UPDATE "CalibrationRecommendation" SET "status" = 'STALE' WHERE "status" = 'PENDING';`);
});

test('0049 upgrade keeps approved corrections usable and changes only pending export statuses', {
  skip: !databaseUrl, timeout: 120000
}, async () => {
  const { createLegacyMigrationTree, databaseUrlForSchema, discoverMigrationNames, migrateDeploy } =
    await import('../../scripts/postgres-populated-upgrade-smoke.mjs');
  const url = new URL(databaseUrl);
  assert.ok(['localhost', '127.0.0.1'].includes(url.hostname));
  assert.match(url.pathname, /^\/(calibrate_ci|calibrate_test[^/]*)$/);
  const schema = 'calibrate_upgrade_smoke_calibration_' + randomBytes(8).toString('hex');
  const scopedUrl = databaseUrlForSchema(databaseUrl, schema);
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  let legacy, disconnect, created = false;
  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
    created = true;
    await client.query(`SET search_path TO "${schema}"`);
    legacy = createLegacyMigrationTree(discoverMigrationNames(), 49);
    migrateDeploy(scopedUrl, legacy.schemaPath);
    await client.query(`
      INSERT INTO "User" (id, email, password_hash, date_of_birth, sex, height_mm, activity_level)
        VALUES (7, 'plan@synthetic.invalid', 'unused', '1990-01-01', 'MALE', 1800, 'MODERATE');
      INSERT INTO "Goal" (id, user_id, start_weight_grams, target_weight_grams, daily_deficit, created_at)
        VALUES (4, 7, 90000, 75000, 500, '2026-01-01');
      INSERT INTO "BodyMetric" (user_id, date, weight_grams) VALUES (7, '2026-07-20', 85000);
      INSERT INTO "CalibrationRecommendation" (id, user_id, source_goal_id, input_fingerprint, model_version,
        as_of_local_date, current_target_adjustment_kcal, recommended_target_adjustment_kcal,
        current_target_kcal, recommended_target_kcal, status, result_snapshot, applied_at)
        VALUES (1, 7, 4, 'older', 3, '2026-01-01', 0, -50, 2300, 2250, 'PENDING', '{"old":true}', NULL),
               (2, 7, 4, 'stale', 4, '2026-02-01', 0, 50, 2300, 2350, 'STALE', '{}', NULL),
               (3, 7, 4, 'active', 4, '2026-03-01', 0, -125, 2300, 2175, 'APPLIED', '{}', '2026-03-02'),
               (4, 7, 4, 'future', 4, '2026-07-19', -125, 100, 2175, 2400, 'APPLIED', '{}', '2026-07-20'),
               (5, 7, 4, 'latest', 4, '2026-07-20', -125, 25, 2175, 2325, 'PENDING', '{}', NULL);
      INSERT INTO "CaloriePlanRevision" (user_id, source_goal_id, recommendation_id, target_adjustment_kcal, effective_local_date)
        VALUES (7, 4, 3, -125, '2026-03-03'), (7, 4, 4, 100, '2026-07-21');
    `);
    const recommendations = 'SELECT * FROM "CalibrationRecommendation" ORDER BY id';
    const revisions = 'SELECT * FROM "CaloriePlanRevision" ORDER BY id';
    const before = (await client.query(recommendations)).rows;
    const approved = (await client.query(revisions)).rows;
    const expected = before.map(row => row.status === 'PENDING' ? { ...row, status: 'STALE' } : row);

    migrateDeploy(scopedUrl, path.join(prisma, 'schema.prisma'));
    assert.deepEqual((await client.query(recommendations)).rows, expected);
    assert.deepEqual((await client.query(revisions)).rows, approved);
    assert.equal((await client.query(fs.readFileSync(migration, 'utf8'))).rowCount, 0);

    process.env.DATABASE_URL = scopedUrl;
    disconnect = require('../src/config/database').disconnectDatabase;
    const { exportAccountData } = require('../src/services/accountLifecycle');
    const { getStoredCaloriePlanningSnapshot } = require('../src/services/caloriePlanning');
    const { buildCalibrationStatus, cancelScheduledCalibrationChange } = require('../src/services/calibration');
    const now = new Date('2026-07-20T12:00:00Z');
    const data = await exportAccountData(7, now);
    assert.deepEqual(data.calibration_recommendations.map(row => row.status), expected.map(row => row.status));
    assert.deepEqual(data.calorie_plan_revisions.map(row => row.target_adjustment_kcal), [-125, 100]);
    const plan = await getStoredCaloriePlanningSnapshot(7, now);
    assert.equal(plan.evaluation.targetAdjustment, -125);
    assert.equal(plan.evaluation.dailyCalorieTarget, Math.round(plan.evaluation.tdee - 500 - 125));
    const status = await buildCalibrationStatus(7, now);
    assert.equal(status.recommendation, null);
    assert.equal(status.scheduledChange.recommendationId, 4);
    assert.equal(status.scheduledChange.targetAdjustmentKcal, 100);
    const canceled = await cancelScheduledCalibrationChange({ userId: 7, recommendationId: 4, now });
    assert.equal(canceled.scheduledChange, null);
    assert.deepEqual((await client.query(revisions)).rows, [approved[0]]);
  } finally {
    if (disconnect) await disconnect();
    if (created) await client.query(`DROP SCHEMA "${schema}" CASCADE`);
    await client.end();
    if (legacy) fs.rmSync(legacy.temporaryRoot, { recursive: true, force: true });
  }
});
