/** @file Opt-in query budgets against synthetic data in an isolated, migrated Postgres schema. */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

test('database query budgets', { skip: !process.env.PERFORMANCE_DATABASE_URL, timeout: 120000 }, async t => {
  const { databaseUrlForSchema, migrateDeploy } = await import('../../scripts/postgres-populated-upgrade-smoke.mjs');
  const schema = 'calibrate_upgrade_smoke_perf_' + randomBytes(6).toString('hex');
  const admin = new (require('pg').Client)({ connectionString: process.env.PERFORMANCE_DATABASE_URL });
  await admin.connect();
  let disconnect;
  try {
    await admin.query('CREATE SCHEMA "' + schema + '"');
    process.env.DATABASE_URL = databaseUrlForSchema(process.env.PERFORMANCE_DATABASE_URL, schema);
    process.env.DB_POOL_MAX = '3';
    migrateDeploy(process.env.DATABASE_URL, path.resolve('prisma/schema.prisma'));
    const { default: db, disconnectDatabase, pgPool } = require('../src/config/database');
    disconnect = disconnectDatabase;
    let sample;
    // Count actual adapter statements and result rows, without retaining SQL or parameters.
    pgPool.on('connect', client => {
      const query = client.query.bind(client);
      client.query = (...args) => {
        const current = sample;
        if (!current) return query(...args);
        current.statements++;
        const sql = args[0].text ?? args[0];
        if (/^BEGIN/i.test(sql)) current.begin = performance.now();
        const record = response => {
          current.rows += response?.rows?.length ?? 0;
          if (/^COMMIT/i.test(sql)) current.transactionMs += performance.now() - current.begin;
        };
        const callback = args.at(-1);
        if (typeof callback === 'function') {
          args[args.length - 1] = (error, response) => {
            record(response);
            callback(error, response);
          };
          return query(...args);
        }
        const result = query(...args);
        result?.then(record, () => {});
        return result;
      };
    });
    async function measure(name, run, budget) {
      const start = performance.now();
      sample = { statements: 0, rows: 0, transactionMs: 0 };
      const value = await run();
      const { statements, rows, transactionMs } = sample;
      sample = undefined;
      t.diagnostic(JSON.stringify({ name, statements, rows, transactionMs, elapsedMs: performance.now() - start }));
      assert.ok(statements > 0 && statements <= budget, name + ' statements: ' + statements);
      return { value, rows, statements };
    }
    const user = await db.user.create({ data: {
      email: 'perf@synthetic.invalid', password_hash: 'synthetic', timezone: 'UTC', created_at: new Date('2020-01-01Z')
    } });
    const { getEffectiveFoodDay, getEffectiveFoodDayRange } = require('../src/services/foodTracking');
    const at = day => new Date(Date.UTC(2026, 5, day));
    await measure('empty day', () => getEffectiveFoodDay(user.id, at(1), at(31)), 4);
    await db.foodLog.createMany({ data: Array.from({ length: 300 }, (_, i) => ({
      user_id: user.id, name: 'sample', local_date: at(i % 30 + 1), meal_period: 'LUNCH', calories: 100
    })) });
    const month = await measure('calendar', () => getEffectiveFoodDayRange(user.id, at(1), at(30), at(31)), 5);
    assert.equal(month.value.length, 30);
    assert.equal(month.rows, 31);

    // Each transaction needs a fresh guard even when it observes the same account.
    const { lockCaloriePlanningInputs } = require('../src/services/caloriePlanningLock');
    const guards = await measure('one guard per transaction', async () => {
      for (let i = 0; i < 2; i++) {
        await db.$transaction(async tx => {
          await lockCaloriePlanningInputs(tx, user.id);
          await lockCaloriePlanningInputs(tx, user.id);
        });
      }
    }, 6);
    assert.equal(guards.statements, 6); // BEGIN, guard, COMMIT for each transaction.

    // Invoke the same final route handlers used by HTTP, without network or auth overhead.
    async function request(router, method, route, { query = {}, body = {}, headers = {}, device = 'phone', file } = {}) {
      const layer = router.stack.find(item => item.route?.path === route && item.route.methods[method]);
      const res = {
        locals: { mobileDeviceId: device }, statusCode: 200, status(code) { this.statusCode = code; return this; },
        json(data) { this.body = data; return this; }
      };
      await layer.route.stack.at(-1).handle({ user, query, body, headers, file }, res);
      assert.ok(res.statusCode < 400, route + ' failed with ' + res.statusCode);
      return res.body;
    }
    await db.bodyMetric.createMany({ data: Array.from({ length: 1800 }, (_, i) => ({
      user_id: user.id, date: at(30 - i), weight_grams: 80000 + i
    })) });
    const metrics = require('../src/routes/metrics').default;
    const trend = await measure('five years, monthly trend', () => request(metrics, 'get', '/', {
      query: { include_trend: 'true', range: 'month', end: '2026-06-30' }
    }), 7);
    assert.equal(trend.value.meta.total_points, 1800);
    assert.ok(trend.rows <= 151);
    const latest = await measure('bounded prefill', () => request(metrics, 'get', '/', {
      query: { latest_only: 'true', end: '2026-06-01' }
    }), 1);
    assert.equal(latest.rows, 1);
    assert.equal(latest.value[0].date.getTime(), at(1).getTime());

    const activity = require('../src/routes/activity').default;
    const sync = (operation, body) => request(activity, 'post', '/health-connect/sync', {
      headers: { 'x-client-operation-id': operation }, body
    });
    const page = {
      sync_mode: 'incremental', record_type: 'STEPS', previous_changes_token: null, next_changes_token: 'first',
      upserts: Array.from({ length: 500 }, (_, i) => ({
        record_id: 'steps-' + i, data_origin: 'synthetic', source_updated_at: '2026-06-01T12:15:00Z',
        start_time: '2026-06-01T12:00:00Z', end_time: '2026-06-01T12:15:00Z', count: 800
      })),
      day_summaries: Array.from({ length: 366 }, (_, i) => ({
        local_date: at(30 - i).toISOString().slice(0, 10), steps: 1000, observed_at: at(30 - i).toISOString()
      }))
    };
    const ingestion = await measure('maximum Health Connect page', () => sync('health-sync-new', page), 155);
    assert.equal(ingestion.value.upserted, 500);
    assert.equal(ingestion.value.day_summaries_upserted, 366);
    assert.deepEqual(await sync('health-sync-new', page), ingestion.value);
    assert.equal(await db.syncChange.count({ where: { user_id: user.id } }), 866);
    const overview = await measure('summary-only activity', () => request(activity, 'get', '/days', {
      query: { start: '2026-06-01', end: '2026-06-14', include_records: 'false' }
    }), 2);
    assert.equal(overview.rows, 15);
    assert.equal(overview.value.days[0].has_records, true);
    assert.equal(overview.value.days[0].records.length, 0);

    const eventIds = await db.syncChange.findMany({
      where: { user_id: user.id }, orderBy: { id: 'asc' }, select: { entity_id: true }
    });
    assert.deepEqual(eventIds.slice(0, 500).map(row => row.entity_id),
      page.upserts.map(row => 'phone:STEPS:' + row.record_id));
    const publishDay = (device, steps, observed_at) => request(activity, 'post', '/health-connect/sync', {
      device, headers: { 'x-client-operation-id': 'summary-' + device },
      body: { ...page, upserts: [], day_summaries: [{ local_date: '2026-06-01', steps, observed_at }] }
    });
    await Promise.all([
      publishDay('device-one', 3000, '2026-06-01T20:00:00Z'),
      publishDay('device-two', 2000, '2026-06-01T19:00:00Z')
    ]);
    const final = await db.activityDaySummary.findUniqueOrThrow({
      where: { user_id_local_date: { user_id: user.id, local_date: at(1) } }
    });
    assert.equal(final.steps, 3000);

    const imports = require('../src/routes/imports').default;
    const zip = new (require('adm-zip'))();
    const dateString = date => [date.getUTCMonth() + 1, date.getUTCDate(), date.getUTCFullYear()].join('/');
    zip.addFile('weights.csv', Buffer.from(['Date,Weight,Last Updated,Deleted',
      ...Array.from({ length: 250 }, (_, i) => dateString(at(1 - i)) + ',77.5,,')
    ].join('\n')));
    zip.addFile('food-logs.csv', Buffer.from('Date,Meal,Name,Calories,Quantity,Units,Deleted\n6/1/2026,Lunch,Soup,300,1,cup,'));
    zip.addFile('body-fat.csv', Buffer.from('Date,Value\n6/1/2026,20\n5/31/2026,21'));
    const firstDay = { user_id_date: { user_id: user.id, date: at(1) } };
    await db.bodyMetric.update({ where: firstDay, data: { body_fat_percent: 19 } });
    const file = { buffer: zip.toBuffer() };
    const execute = (mode, weightMode, includeBodyFat = false) => request(imports, 'post', '/loseit/execute', {
      file, body: { include_body_fat: includeBodyFat, food_conflict_mode: mode, weight_conflict_mode: weightMode, weight_unit: 'KG' }
    });
    const imported = await measure('overwrite 250 weights', () => execute('REPLACE', 'OVERWRITE'), 35);
    assert.equal(imported.value.updatedWeights, 250);
    assert.equal(imported.value.importedFoodLogs, 1);
    const preserved = await db.bodyMetric.findUniqueOrThrow({ where: firstDay });
    assert.equal(preserved.body_fat_percent, 19);
    assert.equal(preserved.weight_grams, 77500);
    for (const mode of ['SKIP', 'MERGE']) {
      const repeated = await measure(mode + ' and keep weights', () => execute(mode, 'KEEP'), 20);
      assert.equal(repeated.value.skippedFoodLogs, 1);
      assert.equal(repeated.value.skippedWeights, 250);
    }

    assert.equal((await execute('MERGE', 'KEEP', true)).updatedBodyFat, 1);
    assert.equal((await db.bodyMetric.findUniqueOrThrow({ where: firstDay })).body_fat_percent, 19);
    assert.equal((await execute('MERGE', 'OVERWRITE', true)).updatedBodyFat, 2);
    assert.equal((await db.bodyMetric.findUniqueOrThrow({ where: firstDay })).body_fat_percent, 20);

    const foods = require('../src/routes/myFoods').default;
    await db.myFood.createMany({ data: Array.from({ length: 2000 }, (_, i) => ({
      user_id: user.id, name: 'Food ' + i, serving_size_quantity: 1,
      serving_unit_label: 'serving', calories_per_serving: 100, type: 'FOOD'
    })) });
    const library = cursor => request(foods, 'get', '/library', { query: { limit: '24', cursor } });
    const first = await measure('2000 saved foods, first page', () => library(), 1);
    const second = await measure('saved foods, continuation', () => library(first.value.next_cursor), 1);
    assert.equal(new Set([...first.value.items, ...second.value.items].map(item => item.id)).size, 48);
    assert.equal(second.rows, 25);

    // Populate enough independent snapshots for the planner to choose the recent-food access path.
    await admin.query('SET search_path TO "' + schema + '"');
    await admin.query(`
      INSERT INTO "FoodLog"(user_id, name, calories, meal_period, local_date, created_at)
      SELECT $1, 'sample', 100, 'LUNCH', current_date, now() - i * interval '1 minute'
      FROM generate_series(1, 10000) i
    `, [user.id]);
    await admin.query('ANALYZE "FoodLog"');
    const recent = await admin.query(`
      EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT * FROM "FoodLog"
      WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 200
    `, [user.id]);
    const plan = recent.rows[0]['QUERY PLAN'][0].Plan;
    assert.equal(plan['Actual Rows'], 200);
    assert.equal(plan.Plans[0]['Index Name'], 'FoodLog_user_id_created_at_id_idx');
    const links = await admin.query(`
      SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND indexname IN
        ('FoodLog_my_food_id_linked_idx', 'RecipeIngredient_source_my_food_id_linked_idx')
        AND indexdef LIKE '%IS NOT NULL%'
    `, [schema]);
    assert.equal(links.rowCount, 2);

    const { createAndSendScheduledReminders } = require('../src/services/reminderScheduler');
    await db.user.createMany({ data: Array.from({ length: 100 }, (_, i) => ({
      email: 'reminder-' + i + '@synthetic.invalid', password_hash: 'synthetic', email_verified_at: at(1),
      timezone: 'UTC', reminder_log_weight_enabled: true, reminder_log_food_enabled: true,
      reminder_log_weight_minute: 540, reminder_log_food_minute: 540
    })) });
    await measure('100 users before schedule', () => createAndSendScheduledReminders(new Date('2026-06-30T08:30Z')), 1);
  } finally {
    try {
      await disconnect?.();
    } finally {
      await admin.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
      await admin.end();
    }
  }
});
