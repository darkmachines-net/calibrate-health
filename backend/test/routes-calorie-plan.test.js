/** @file Exercises draft parsing, authentication and local-day eligibility through the calorie preview router. */

const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('../src/routes/caloriePlan').default;

const draft = {
  timezone: 'America/Los_Angeles',
  date_of_birth: '1995-08-08',
  sex: 'MALE',
  activity_level: 'SEDENTARY',
  height: { unit: 'CM', centimeters: '180' },
  weight: { unit: 'KG', value: 80 }
};

function preview(body, user = { id: 7, timezone: 'UTC' }) {
  return new Promise((resolve, reject) => {
    router({ method: 'POST', url: '/options', body, user, isAuthenticated: () => Boolean(user) }, {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(payload) { resolve({ status: this.statusCode, body: payload }); }
    }, reject);
  });
}

test('plan preview authenticates before validating the submitted profile', async () => {
  assert.equal((await preview(null, null)).status, 401);
  for (const [body, field] of [
    [null, 'body'],
    [{ ...draft, sex: 'unknown' }, 'sex'],
    [{ ...draft, height: { unit: 'M' } }, 'height.unit'],
    [{ ...draft, weight: { unit: 'G' } }, 'weight.unit']
  ]) {
    const result = await preview(body);
    assert.equal(result.status, 400);
    assert.equal(result.body.code, 'INVALID_REQUEST');
    assert.equal(result.body.retryable, false);
    assert.deepEqual(Object.keys(result.body.field_errors), [field]);
  }
});

test('metric and imperial drafts use the proposed timezone on the eve of a birthday', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-08-08T06:30:00Z') });
  const metric = await preview(draft);
  assert.equal(metric.status, 200);
  assert.equal(metric.body.eligibility.localDate, '2026-08-07');
  assert.equal(metric.body.bmr, 1780);
  assert.equal(metric.body.tdee, 2136);
  const target = deficit => metric.body.planOptions.find(option => option.dailyDeficit === deficit).dailyCalorieTarget;
  assert.equal(target(-250), 2386);
  assert.equal(target(0), 2136);
  assert.equal(target(250), 1886);
  assert.equal(target(500), null);

  const imperial = await preview({
    ...draft,
    height: { unit: 'FT_IN', feet: '5', inches: '10' },
    weight: { unit: 'LB', value: '160' }
  });
  assert.equal(imperial.body.bmr, 1692);
  assert.equal(imperial.body.tdee, 2030.4);
});

test('unfinished measurements return unavailable options instead of a fabricated target', async () => {
  const { status, body } = await preview({ ...draft, weight: { unit: 'KG', value: '' } });
  assert.equal(status, 200);
  assert.equal(body.tdee, null);
  assert.ok(body.planOptions.length > 0);
  for (const option of body.planOptions) {
    assert.equal(option.available, false);
    assert.equal(option.dailyCalorieTarget, null);
    assert.equal(option.reasonCode, 'LATEST_WEIGHT_REQUIRED');
  }
});
