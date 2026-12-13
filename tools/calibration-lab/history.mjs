/** @file Synthetic Plan check presets and conversion of editable daily totals into tracking evidence. */

const asOfDate = '2026-07-31';

// All presets fit within July and include today's weight when available.
function july(day) {
  return '2026-07-' + String(day).padStart(2, '0');
}

function history(days, weightUnit = 'KG') {
  return {
    asOfDate,
    weightUnit,
    foodDays: Array.from({ length: days }, (_, i) => ({
      date: july(31 - days + i), calories: 1900 + (i % 3) * 50, isComplete: true
    })),
    weightPoints: Array.from({ length: days + 1 }, (_, i) => ({
      date: july(31 - days + i), weightKg: (82000 - 50 * i + 100 * (i % 3)) / 1000
    }))
  };
}

const fortnight = history(14);
export const scenarios = [
  {
    id: 'full-history', name: 'Four weeks', description: 'All three windows with a fresh weigh-in.',
    input: history(28)
  },
  {
    id: 'not-ready', name: 'First week', description: 'Six completed days of tracking.',
    input: history(6)
  },
  {
    id: 'one-week', name: 'One week in pounds', description: 'The first window opens after seven days.',
    input: history(7, 'LB')
  },
  {
    id: 'after-pause', name: 'Partial food history', description: 'Missing days, a partial log and a completed empty day.',
    input: {
      ...fortnight,
      foodDays: [
        ...fortnight.foodDays.slice(0, 5),
        { date: july(29), calories: 1250, isComplete: false },
        { date: july(30), calories: null, isComplete: true }
      ]
    }
  },
  {
    id: 'stale', name: 'Stale weigh-in', description: 'The last reading was two days ago.',
    input: { ...fortnight, weightPoints: fortnight.weightPoints.slice(0, -2) }
  },
  {
    id: 'clustered', name: 'Clustered weigh-ins', description: 'Recent readings span too little time for a rate.',
    input: { ...fortnight, weightPoints: fortnight.weightPoints.slice(-2) }
  },
  {
    id: 'weight-only', name: 'Weight only', description: 'Weight trends are available without food logs.',
    input: { ...fortnight, foodDays: [] }
  }
];

/** Reject duplicate, future or invalid calendar dates before mapping a single row per local day. */
function checkDate(value, latest, seen) {
  const date = new Date(value);
  if (typeof value !== 'string' || !Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value) {
    throw new Error('Use calendar dates in YYYY-MM-DD format.');
  }
  if (value > latest) throw new Error('Dates must be on or before asOfDate.');
  if (seen.has(value)) throw new Error('Duplicate date ' + value);
  seen.add(value);
  return date;
}

/** Validate the edited JSON and map it to the same date-only rows the server reads. Null calories mean no entries. */
export function trackingEvidence(input) {
  if (!Array.isArray(input?.foodDays) || !Array.isArray(input?.weightPoints)) {
    throw new Error('Provide foodDays and weightPoints arrays.');
  }
  const { asOfDate, weightUnit } = input;
  if (weightUnit !== 'KG' && weightUnit !== 'LB') throw new Error('Use KG or LB for weightUnit.');
  const localDate = checkDate(asOfDate, asOfDate, new Set());
  const weightDates = new Set();
  const weights = input.weightPoints.map(({ date, weightKg }) => {
    if (!Number.isFinite(weightKg) || weightKg <= 0) throw new Error('Enter a positive weightKg.');
    return { date: checkDate(date, asOfDate, weightDates), weight_grams: Math.round(weightKg * 1000) };
  });
  const foodDates = new Set();
  const food = [];
  const days = [];
  for (const { date, calories, isComplete } of input.foodDays) {
    const local_date = checkDate(date, asOfDate, foodDates);
    if (typeof isComplete !== 'boolean') throw new Error('Set isComplete to true or false.');
    if (calories !== null) {
      if (!Number.isFinite(calories) || calories < 0) throw new Error('Use non-negative calories or null.');
      food.push({ local_date, calories });
    }
    if (isComplete) days.push({ local_date, status: 'COMPLETE' });
  }
  const dates = [...weights.map(row => row.date), ...food.map(row => row.local_date), ...days.map(row => row.local_date)];
  const trackingSince = dates.sort((a, b) => a - b)[0] ?? null;
  return { localDate, weightUnit, trackingSince, weights, food, days };
}
