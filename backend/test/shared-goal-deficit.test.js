/** @file Lock the allowed magnitudes and check their signed equivalents against the shared parser. */

const test = require('node:test');
const assert = require('node:assert/strict');

const { ALLOWED_DAILY_DEFICIT_ABS_VALUES, parseDailyDeficit } = require('../../shared/goalDeficit');

test('shared goal magnitudes cover maintenance, loss and gain', () => {
  assert.deepEqual(ALLOWED_DAILY_DEFICIT_ABS_VALUES, [0, 250, 500, 750, 1000]);
  for (const value of ALLOWED_DAILY_DEFICIT_ABS_VALUES) {
    assert.equal(parseDailyDeficit(value), value);
    if (value > 0) assert.equal(parseDailyDeficit(-value), -value);
  }
});
