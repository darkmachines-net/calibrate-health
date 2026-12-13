/** @file Verify synthetic Plan check inputs, the shared preview bundle and the read-only lab server. */

import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCalibrationLabBundle, createCalibrationLabServer } from './calibration-lab.mjs';
import { scenarios, trackingEvidence } from '../tools/calibration-lab/history.mjs';

test('presets cover the first week, all windows, stale readings and weight-only tracking', () => {
  const presets = new Map(scenarios.map(({ id, input }) => [id, trackingEvidence(input)]));
  assert.equal(presets.size, scenarios.length);
  assert.equal(presets.get('not-ready').food.length, 6);
  assert.equal(presets.get('one-week').weightUnit, 'LB');
  assert.equal(presets.get('full-history').food.length, 28);
  assert.equal(presets.get('stale').weights.at(-1).date.toISOString().slice(0, 10), '2026-07-29');
  assert.equal(presets.get('weight-only').food.length, 0);
  assert.equal(presets.get('full-history').weights[0].weight_grams, 82000);
});

test('empty open days do not start tracking and completed empty days stay separate from logged food', () => {
  const input = {
    asOfDate: '2026-07-31', weightUnit: 'KG', weightPoints: [],
    foodDays: [
      { date: '2026-07-01', calories: null, isComplete: false },
      { date: '2026-07-05', calories: null, isComplete: true },
      { date: '2026-07-06', calories: 700, isComplete: false }
    ]
  };
  const result = trackingEvidence(input);
  assert.equal(result.trackingSince.toISOString().slice(0, 10), '2026-07-05');
  assert.deepEqual(result.days, [{ local_date: new Date('2026-07-05'), status: 'COMPLETE' }]);
  assert.deepEqual(result.food, [{ local_date: new Date('2026-07-06'), calories: 700 }]);
  assert.equal(trackingEvidence({ ...input, foodDays: [] }).trackingSince, null);
});

test('reject malformed or duplicate rows before computing a summary', () => {
  const { input } = scenarios[0];
  const invalid = patch => () => trackingEvidence({ ...input, ...patch });
  assert.throws(invalid({ weightUnit: 'STONE' }), /weightUnit/);
  assert.throws(invalid({ asOfDate: '2026-02-30' }), /YYYY-MM-DD/);
  assert.throws(invalid({ foodDays: [input.foodDays[0], input.foodDays[0]] }), /Duplicate/);
  assert.throws(invalid({ foodDays: [{ ...input.foodDays[0], calories: '1900' }] }), /calories/);
  assert.throws(invalid({ weightPoints: [{ date: input.asOfDate, weightKg: 0 }] }), /weightKg/);
  assert.throws(invalid({ weightPoints: [{ date: '2026-08-01', weightKg: 82 }] }), /asOfDate/);
});

test('the shared preview is served without accepting uploaded history', async (context) => {
  const browserBundle = await buildCalibrationLabBundle();
  const server = createCalibrationLabServer(browserBundle);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  context.after(() => new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  }));

  const url = 'http://127.0.0.1:' + server.address().port;
  const response = await fetch(url + '/main.js');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^text\/javascript/);
  const script = await response.text();
  assert.match(script, /PlanCheckCardView/);
  assert.match(script, /summarizeTracking/);
  assert.equal((await fetch(url + '/api/evaluate', { method: 'POST' })).status, 404);
});
