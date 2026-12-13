/** @file Validate seeded meal and weight histories against the current Plan check and local-day rules. */

const test = require('node:test');
const assert = require('node:assert/strict');
const { summarizeTracking } = require('../src/services/planCheckSummary');

const {
  addUtcDays,
  buildCompletedFoodLogDays,
  buildMealLogsForDay,
  DEV_SEED_FOOD_HISTORY_DAYS,
  getPastDateRangeDates,
  getMealTemplatesForSeedDayIndex,
  getSeedUserCreatedAt,
  getSeedWeightGramsForDayIndex
} = require('../src/services/devTestDataUtils');

test('seed history covers every Plan check window and excludes today from food averages', () => {
  const now = new Date('2026-08-01T19:00:00Z');
  const foodDates = getPastDateRangeDates('America/Los_Angeles', DEV_SEED_FOOD_HISTORY_DAYS, now);
  const metricDates = getPastDateRangeDates('America/Los_Angeles', 120, now);
  const result = summarizeTracking({
    localDate: metricDates.at(-1),
    trackingSince: metricDates[0],
    weightUnit: 'KG',
    weights: metricDates.map((date, index) => ({
      date, weight_grams: getSeedWeightGramsForDayIndex(index, 82000)
    })),
    food: foodDates.flatMap((day, index) => buildMealLogsForDay(1, day, index)),
    days: buildCompletedFoodLogDays(1, foodDates, now)
  });

  assert.deepEqual(result.windows.map(window => window.days), [7, 14, 28]);
  for (const window of result.windows) {
    const expectedDays = Math.min(window.days, DEV_SEED_FOOD_HISTORY_DAYS - 1);
    assert.equal(window.loggedFoodDays, expectedDays);
    assert.equal(window.completeFoodDays, expectedDays);
    assert.ok(window.averageLoggedCalories > 0);
    assert.equal(window.weighIns, window.days + 1);
    assert.ok(Number.isFinite(window.weeklyWeightChangeKg));
  }
});

test('devTestDataUtils: addUtcDays adds days using UTC math without mutating the input', () => {
  const input = new Date('2025-01-15T12:34:56Z');
  const result = addUtcDays(input, 2);

  assert.equal(input.toISOString(), '2025-01-15T12:34:56.000Z');
  assert.equal(result.toISOString(), '2025-01-17T12:34:56.000Z');
});

test('devTestDataUtils: getPastDateRangeDates returns 7 UTC date-only values ending on the local day', () => {
  // 05:00Z is prior local day in America/Los_Angeles (UTC-8 in winter).
  const now = new Date('2025-01-02T05:00:00Z');
  const dates = getPastDateRangeDates('America/Los_Angeles', 7, now);

  assert.equal(dates.length, 7);

  // Local day is 2025-01-01, so the seed week ends at that local day.
  assert.equal(dates[6].toISOString(), '2025-01-01T00:00:00.000Z');
  assert.equal(dates[0].toISOString(), '2024-12-26T00:00:00.000Z');

  for (const date of dates) {
    assert.equal(date.getUTCHours(), 0);
    assert.equal(date.getUTCMinutes(), 0);
    assert.equal(date.getUTCSeconds(), 0);
    assert.equal(date.getUTCMilliseconds(), 0);
  }
});

test('devTestDataUtils: getPastDateRangeDates returns a date-only range with requested length', () => {
  const now = new Date('2025-01-02T05:00:00Z');
  const dates = getPastDateRangeDates('America/Los_Angeles', 30, now);

  assert.equal(dates.length, 30);
  assert.equal(dates[29].toISOString(), '2025-01-01T00:00:00.000Z');
  assert.equal(dates[0].toISOString(), '2024-12-03T00:00:00.000Z');
});

test('devTestDataUtils: getSeedUserCreatedAt picks a UTC hour that preserves the earliest seed local day', () => {
  const seedDays = [new Date('2025-01-01T00:00:00Z')];

  const laCreatedAt = getSeedUserCreatedAt(seedDays, 'America/Los_Angeles');
  assert.equal(laCreatedAt.toISOString(), '2025-01-01T12:00:00.000Z');

  // Pacific/Kiritimati is UTC+14; noon UTC would land on the next local day, so we use 00:00 UTC.
  const kiritimatiCreatedAt = getSeedUserCreatedAt(seedDays, 'Pacific/Kiritimati');
  assert.equal(kiritimatiCreatedAt.toISOString(), '2025-01-01T00:00:00.000Z');
});

test('devTestDataUtils: getSeedUserCreatedAt falls back when the timezone is invalid', () => {
  const seedDays = [new Date('2025-01-01T00:00:00Z')];
  const createdAt = getSeedUserCreatedAt(seedDays, 'Not/AZone');
  assert.equal(createdAt.toISOString(), '2025-01-01T12:00:00.000Z');
});

test('devTestDataUtils: getMealTemplatesForSeedDayIndex returns deterministic week plans', () => {
  const day0 = getMealTemplatesForSeedDayIndex(0);
  assert.ok(day0.length > 0);
  assert.equal(day0[0].name, 'Spinach omelet');

  const day7 = getMealTemplatesForSeedDayIndex(7);
  assert.deepEqual(
    day7.map((item) => item.name),
    day0.map((item) => item.name)
  );

  assert.deepEqual(getMealTemplatesForSeedDayIndex(-1), []);
});

test('devTestDataUtils: buildMealLogsForDay stamps log timestamps using the template time-of-day', () => {
  const userId = 123;
  const day = new Date('2025-01-01T00:00:00Z');

  const logs = buildMealLogsForDay(userId, day, 0);
  assert.ok(logs.length > 0);

  assert.equal(logs[0].user_id, userId);
  assert.equal(logs[0].local_date.toISOString(), day.toISOString());
  assert.equal(logs[0].name, 'Spinach omelet');
  assert.equal(logs[0].date.toISOString(), '2025-01-01T07:00:00.000Z');
});

test('devTestDataUtils: buildCompletedFoodLogDays marks every seeded day as representative import data', () => {
  const days = [new Date('2025-01-01T00:00:00Z'), new Date('2025-01-02T00:00:00Z')];
  const completedAt = new Date('2025-01-03T08:00:00Z');

  assert.deepEqual(buildCompletedFoodLogDays(123, days, completedAt), [
    {
      user_id: 123,
      local_date: days[0],
      status: 'COMPLETE',
      origin: 'IMPORT',
      completed_at: completedAt
    },
    {
      user_id: 123,
      local_date: days[1],
      status: 'COMPLETE',
      origin: 'IMPORT',
      completed_at: completedAt
    }
  ]);
});

test('devTestDataUtils: getSeedWeightGramsForDayIndex yields a long-term downtrend with daily volatility', () => {
  const startWeight = 82000;
  const samples = Array.from({ length: 120 }, (_, dayIndex) =>
    getSeedWeightGramsForDayIndex(dayIndex, startWeight)
  );

  assert.equal(samples[0], getSeedWeightGramsForDayIndex(0, startWeight));
  assert.ok(samples[119] < samples[0] - 3000, 'expected at least ~3kg downward change over 120 days');

  const dayToDayChanges = samples.slice(1).map((weight, index) => weight - samples[index]);
  assert.ok(dayToDayChanges.some((change) => change > 0), 'expected at least one upward day');
  assert.ok(dayToDayChanges.some((change) => change < 0), 'expected at least one downward day');
});
