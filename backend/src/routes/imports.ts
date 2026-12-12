/** @file Account-owned food/weight import endpoints with validated conflict policies and atomic persistence. */

import express from 'express';
import multer from 'multer';
import { Prisma } from '@prisma/client';
import prisma from '../config/database';
import { parseWeightToGrams, isWeightUnit, type WeightUnit } from '../utils/units';
import { MS_PER_MINUTE } from '../utils/time';
import { isPolicyWeight } from '../../../shared/caloriePolicy';
import { markCurrentCaloriePlanForReviewIfUnsafe } from '../services/caloriePlanReview';
import { lockCaloriePlanningInputs } from '../services/caloriePlanningLock';
import { correctSameDayGoalStartingWeight, recordCorrectedGoalStartingWeight } from '../services/goalStartingWeight';
import type { MutationDatabase } from '../services/clientOperations';
import { getSafeUtcTodayDateOnlyInTimeZone, parseLocalDateOnly } from '../utils/date';
import { refreshMaterializedWeightTrendsBestEffort } from '../services/materializedWeightTrend';
import { reconcileGoalsAfterWeight } from '../services/goalAssessment';
import {
  inferLoseItWeightUnit,
  partitionLoseItWeightImportsByAsOfDate,
  parseLoseItExport,
  type LoseItFoodLogImport,
  type LoseItWeightImport,
} from '../services/loseItImport';
import { getAuthenticatedUser, requireAuthenticatedUser } from '../middleware/authenticatedUser';

/**
 * Import endpoints for Lose It zip exports (preview + execute).
 */
const router = express.Router();

const MAX_LOSE_IT_ZIP_BYTES = 25 * 1024 * 1024; // Protects memory usage for zip parsing.
const FOOD_INSERT_BATCH_SIZE = 250; // Keeps createMany payloads small for Prisma + Postgres.
const FOOD_DATE_BATCH_SIZE = 200; // Keeps deleteMany IN lists manageable.
const WEIGHT_BATCH_SIZE = 250; // Bound parameter counts for per-date weights and body fat.

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_LOSE_IT_ZIP_BYTES },
});

type FoodConflictMode = 'MERGE' | 'REPLACE' | 'SKIP';
type WeightConflictMode = 'KEEP' | 'OVERWRITE';

type LoseItImportOptions = {
  weightUnit: WeightUnit;
  foodConflictMode: FoodConflictMode;
  weightConflictMode: WeightConflictMode;
  includeBodyFat: boolean;
};

function buildFutureWeightWarning(count: number): string | null {
  if (count <= 0) return null;
  return `${count} future-dated weight ${count === 1 ? 'entry was' : 'entries were'} excluded.`;
}

function partitionWeightsByPolicy(imports: LoseItWeightImport[], unit: WeightUnit) {
  return imports.reduce<{ eligible: LoseItWeightImport[]; invalid: LoseItWeightImport[] }>((result, entry) => {
    try {
      const weightGrams = parseWeightToGrams(entry.weightValue, unit);
      (isPolicyWeight(weightGrams) ? result.eligible : result.invalid).push(entry);
    } catch {
      result.invalid.push(entry);
    }
    return result;
  }, { eligible: [], invalid: [] });
}

function buildInvalidWeightWarning(count: number): string | null {
  if (count <= 0) return null;
  return `${count} weight ${count === 1 ? 'entry was' : 'entries were'} outside the supported range and excluded.`;
}

router.use(requireAuthenticatedUser);

router.post('/loseit/preview', upload.single('file'), async (req, res) => {
  const user = getAuthenticatedUser(req);
  if (!req.file) {
    return res.status(400).json({ message: 'Missing export zip' });
  }

  let parsed;
  try {
    parsed = parseLoseItExport(req.file.buffer);
  } catch (err) {
    return res.status(400).json({ message: 'Unable to read that export zip.' });
  }

  const fallbackUnit = isWeightUnit(user?.weight_unit) ? user.weight_unit : 'KG';
  const unitGuess = inferLoseItWeightUnit(parsed.profile, fallbackUnit);
  const currentLocalDate = getSafeUtcTodayDateOnlyInTimeZone(user.timezone);
  const partitionedWeights = partitionLoseItWeightImportsByAsOfDate(parsed.weights, currentLocalDate);
  const boundedWeights = partitionWeightsByPolicy(partitionedWeights.eligible, unitGuess.unit);
  const futureWeightWarning = buildFutureWeightWarning(partitionedWeights.future.length);
  const invalidWeightWarning = buildInvalidWeightWarning(boundedWeights.invalid.length);

  const foodDates = new Set(parsed.foodLogs.map((log) => log.localDate));
  const weightDates = new Set(boundedWeights.eligible.map((weight) => weight.localDate));
  const { startDate, endDate } = computeDateRange([...foodDates, ...weightDates]);

  const existingFoodDays = foodDates.size > 0 ? await countExistingFoodDays(user.id, foodDates) : 0;
  const existingWeightDays = weightDates.size > 0 ? await countExistingWeightDays(user.id, weightDates) : 0;

  res.json({
    summary: {
      foodLogs: parsed.foodLogs.length,
      foodLogDays: foodDates.size,
      weights: parsed.weights.length,
      bodyFat: parsed.bodyFat.length,
      startDate,
      endDate,
    },
    conflicts: {
      foodLogDays: existingFoodDays,
      weightDays: existingWeightDays,
    },
    warnings: [...parsed.warnings, ...[futureWeightWarning, invalidWeightWarning].filter((warning): warning is string => warning !== null)],
    weightUnitGuess: unitGuess.unit,
    weightUnitGuessSource: unitGuess.source,
    foodDayCompletionStatus: parsed.foodDayCompletionStatus,
    foodDayCompletionMessage:
      'Lose It does not include day completion history. Imported food days remain open until you resolve them in Calibrate.',
  });
});

router.post('/loseit/execute', upload.single('file'), async (req, res) => {
  const user = getAuthenticatedUser(req);
  if (!req.file) {
    return res.status(400).json({ message: 'Missing export zip' });
  }

  const options = parseImportOptions(req.body);
  if (!options.ok) {
    return res.status(400).json({ message: options.message });
  }

  let parsed;
  try {
    parsed = parseLoseItExport(req.file.buffer);
  } catch (err) {
    return res.status(400).json({ message: 'Unable to read that export zip.' });
  }

  const bodyFatByDate = new Map(parsed.bodyFat.map((entry) => [entry.localDate, entry.value]));

  const weightResult = await prisma.$transaction(async (tx) => {
    await lockCaloriePlanningInputs(tx, user.id);
    const food = await resolveFoodLogsToInsert({
      database: tx,
      userId: user.id,
      imports: parsed.foodLogs,
      conflictMode: options.value.foodConflictMode
    });
    for (const batch of chunkArray(food.rows, FOOD_INSERT_BATCH_SIZE)) {
      await tx.foodLog.createMany({ data: batch });
    }

    const currentUser = await tx.user.findUniqueOrThrow({ where: { id: user.id }, select: { timezone: true } });
    const today = getSafeUtcTodayDateOnlyInTimeZone(currentUser.timezone);
    const partitionedWeights = partitionLoseItWeightImportsByAsOfDate(parsed.weights, today);
    const boundedWeights = partitionWeightsByPolicy(partitionedWeights.eligible, options.value.weightUnit);
    const result = await applyWeightImports({
      database: tx,
      userId: user.id,
      imports: boundedWeights.eligible,
      bodyFatByDate,
      weightUnit: options.value.weightUnit,
      conflictMode: options.value.weightConflictMode,
      includeBodyFat: options.value.includeBodyFat,
      baselineDate: today,
    });
    const correctedGoal = result.baselineWeightGrams === null ? null : await correctSameDayGoalStartingWeight(tx, {
      userId: user.id, metricDate: today, weightGrams: result.baselineWeightGrams, timezone: currentUser.timezone, today
    });
    if (result.imported > 0 || result.updated > 0) {
      await markCurrentCaloriePlanForReviewIfUnsafe(tx, user.id);
      const earliest = boundedWeights.eligible.reduce((first, entry) => entry.localDateValue < first ? entry.localDateValue : first, today);
      await reconcileGoalsAfterWeight(tx, user.id, currentUser.timezone, today, undefined, earliest);
    }
    if (correctedGoal) await recordCorrectedGoalStartingWeight(tx, user.id, correctedGoal.id);
    return {
      ...result, futureCount: partitionedWeights.future.length, invalidCount: boundedWeights.invalid.length,
      importedFoodLogs: food.rows.length, skippedFoodLogs: food.skippedCount
    };
  }, { timeout: MS_PER_MINUTE });

  const { importedFoodLogs, skippedFoodLogs } = weightResult;

  const importedWeights = weightResult.imported;
  const updatedWeights = weightResult.updated;
  const skippedWeights = weightResult.skipped + weightResult.futureCount + weightResult.invalidCount;
  const updatedBodyFat = weightResult.bodyFatUpdated;
  const futureWeightWarning = buildFutureWeightWarning(weightResult.futureCount);
  const invalidWeightWarning = buildInvalidWeightWarning(weightResult.invalidCount);
  if (importedWeights > 0 || updatedWeights > 0) {
    await refreshMaterializedWeightTrendsBestEffort(user.id);
  }

  res.json({
    food_logs: {
      total: parsed.foodLogs.length,
      valid: importedFoodLogs,
      invalid: skippedFoodLogs,
    },
    weights: {
      total: parsed.weights.length,
      valid: importedWeights + updatedWeights,
      invalid: skippedWeights,
    },
    importedFoodLogs,
    skippedFoodLogs,
    importedWeights,
    updatedWeights,
    skippedWeights,
    updatedBodyFat,
    warnings: [...parsed.warnings, ...[futureWeightWarning, invalidWeightWarning].filter((warning): warning is string => warning !== null)],
    foodDayCompletionStatus: parsed.foodDayCompletionStatus,
    foodDayCompletionMessage:
      'Completion history was unavailable, so imported food days remain unresolved.',
  });
});

export default router;

/**
 * Parse the import options payload and validate conflict modes.
 */
function parseImportOptions(body: Record<string, unknown> | undefined):
  | { ok: true; value: LoseItImportOptions }
  | { ok: false; message: string } {
  const weightUnit = body?.weight_unit;
  if (!isWeightUnit(weightUnit)) {
    return { ok: false, message: 'Invalid weight unit' };
  }

  const foodConflictMode = body?.food_conflict_mode;
  if (foodConflictMode !== 'MERGE' && foodConflictMode !== 'REPLACE' && foodConflictMode !== 'SKIP') {
    return { ok: false, message: 'Invalid food conflict mode' };
  }

  const weightConflictMode = body?.weight_conflict_mode;
  if (weightConflictMode !== 'KEEP' && weightConflictMode !== 'OVERWRITE') {
    return { ok: false, message: 'Invalid weight conflict mode' };
  }

  const includeBodyFatRaw = body?.include_body_fat;
  const includeBodyFat =
    includeBodyFatRaw === true ||
    includeBodyFatRaw === 'true' ||
    includeBodyFatRaw === '1' ||
    includeBodyFatRaw === 1;

  return {
    ok: true,
    value: {
      weightUnit,
      foodConflictMode,
      weightConflictMode,
      includeBodyFat,
    },
  };
}

/**
 * Count the number of import food log days that already exist for the user.
 */
async function countExistingFoodDays(userId: number, importDates: Set<string>): Promise<number> {
  const { minDate, maxDate } = computeDateRangeAsDates(importDates);
  if (!minDate || !maxDate) return 0;

  const existing = await prisma.foodLog.groupBy({
    by: ['local_date'],
    where: {
      user_id: userId,
      local_date: { gte: minDate, lte: maxDate },
    },
  });

  const existingDates = new Set(existing.map((row) => formatUtcDateKey(row.local_date)));
  let count = 0;
  for (const date of importDates) {
    if (existingDates.has(date)) count += 1;
  }
  return count;
}

/**
 * Count the number of import weight days that already exist for the user.
 */
async function countExistingWeightDays(userId: number, importDates: Set<string>): Promise<number> {
  const { minDate, maxDate } = computeDateRangeAsDates(importDates);
  if (!minDate || !maxDate) return 0;

  const existing = await prisma.bodyMetric.findMany({
    where: {
      user_id: userId,
      date: { gte: minDate, lte: maxDate },
    },
    select: { date: true },
  });

  const existingDates = new Set(existing.map((row) => formatUtcDateKey(row.date)));
  let count = 0;
  for (const date of importDates) {
    if (existingDates.has(date)) count += 1;
  }
  return count;
}

/**
 * Build createMany rows for food logs, respecting conflict mode semantics.
 */
async function resolveFoodLogsToInsert(opts: {
  database: MutationDatabase;
  userId: number;
  imports: LoseItFoodLogImport[];
  conflictMode: FoodConflictMode;
}): Promise<{ rows: Prisma.FoodLogCreateManyInput[]; skippedCount: number }> {
  if (opts.imports.length === 0) {
    return { rows: [], skippedCount: 0 };
  }

  const dateMap = new Map<string, Date>();
  for (const entry of opts.imports) {
    dateMap.set(entry.localDate, entry.localDateValue);
  }

  const existingByDate = new Map<string, Set<string>>();
  for (const batch of chunkArray([...dateMap.values()], FOOD_DATE_BATCH_SIZE)) {
    const where = { user_id: opts.userId, local_date: { in: batch } };
    if (opts.conflictMode === 'REPLACE') {
      await opts.database.foodLog.deleteMany({ where });
    } else if (opts.conflictMode === 'SKIP') {
      const dates = await opts.database.foodLog.groupBy({ by: ['local_date'], where });
      for (const row of dates) existingByDate.set(formatUtcDateKey(row.local_date), new Set());
    } else {
      const previous = await opts.database.foodLog.findMany({
        where,
        select: {
          local_date: true, meal_period: true, name: true, calories: true,
          servings_consumed: true, serving_unit_label_snapshot: true
        }
      });
      for (const row of previous) {
        const localDate = formatUtcDateKey(row.local_date);
        const fingerprints = existingByDate.get(localDate) ?? new Set<string>();
        fingerprints.add(buildFoodFingerprint({
          localDate, mealPeriod: row.meal_period, name: row.name, calories: row.calories,
          servingsConsumed: row.servings_consumed, servingUnitLabel: row.serving_unit_label_snapshot
        }));
        existingByDate.set(localDate, fingerprints);
      }
    }
  }

  const rows: Prisma.FoodLogCreateManyInput[] = [];
  let skippedCount = 0;

  for (const entry of opts.imports) {
    const dateKey = entry.localDate;

    if (opts.conflictMode === 'SKIP' && existingByDate.has(dateKey)) {
      skippedCount += 1;
      continue;
    }

    if (opts.conflictMode === 'MERGE') {
      const fingerprint = buildFoodFingerprint(entry);
      const existingSet = existingByDate.get(dateKey) ?? new Set<string>();
      if (existingSet.has(fingerprint)) {
        skippedCount += 1;
        continue;
      }
      existingSet.add(fingerprint);
      existingByDate.set(dateKey, existingSet);
    }

    rows.push({
      user_id: opts.userId,
      name: entry.name,
      calories: entry.calories,
      meal_period: entry.mealPeriod,
      date: entry.entryTimestamp,
      local_date: entry.localDateValue,
      servings_consumed: entry.servingsConsumed ?? null,
      serving_size_quantity_snapshot: entry.servingSizeQuantity ?? null,
      serving_unit_label_snapshot: entry.servingUnitLabel ?? null,
      calories_per_serving_snapshot: entry.caloriesPerServing ?? null,
    });
  }

  return { rows, skippedCount };
}

/** Compare only immutable fields shared by the export and the historical log. */
function buildFoodFingerprint(entry: Pick<LoseItFoodLogImport,
  'localDate' | 'mealPeriod' | 'name' | 'calories' | 'servingsConsumed' | 'servingUnitLabel'>): string {
  const normalizedName = entry.name.trim().toLowerCase();
  const servingsKey = entry.servingsConsumed !== null ? roundForFingerprint(entry.servingsConsumed) : '';
  const unitKey = entry.servingUnitLabel ? entry.servingUnitLabel.trim().toLowerCase() : '';
  return `${entry.localDate}|${entry.mealPeriod}|${normalizedName}|${entry.calories}|${servingsKey}|${unitKey}`;
}

/**
 * Apply weight imports, honoring KEEP/OVERWRITE behavior and optional body fat updates.
 */
async function applyWeightImports(opts: {
  database: MutationDatabase;
  userId: number;
  imports: LoseItWeightImport[];
  bodyFatByDate: Map<string, number>;
  weightUnit: WeightUnit;
  conflictMode: WeightConflictMode;
  includeBodyFat: boolean;
  baselineDate: Date;
}): Promise<{ imported: number; updated: number; skipped: number; bodyFatUpdated: number; baselineWeightGrams: number | null }> {
  if (opts.imports.length === 0) {
    return { imported: 0, updated: 0, skipped: 0, bodyFatUpdated: 0, baselineWeightGrams: null };
  }

  const existingByDate = new Map<string, { id: number; bodyFat: number | null }>();
  for (const batch of chunkArray(opts.imports, WEIGHT_BATCH_SIZE)) {
    const existing = await opts.database.bodyMetric.findMany({
      where: { user_id: opts.userId, date: { in: batch.map(entry => entry.localDateValue) } },
      select: { id: true, date: true, body_fat_percent: true }
    });
    for (const row of existing) {
      existingByDate.set(formatUtcDateKey(row.date), { id: row.id, bodyFat: row.body_fat_percent });
    }
  }

  let imported = 0;
  let updated = 0;
  let skipped = 0;
  let bodyFatUpdated = 0;
  let baselineWeightGrams: number | null = null;

  if (opts.conflictMode === 'KEEP') {
    const createRows = [];
    for (const entry of opts.imports) {
      const dateKey = entry.localDate;
      if (existingByDate.has(dateKey)) {
        skipped += 1;
        continue;
      }

      const bodyFatValue = opts.includeBodyFat ? opts.bodyFatByDate.get(dateKey) ?? null : null;
      if (bodyFatValue !== null) {
        bodyFatUpdated += 1;
      }
      createRows.push({
        user_id: opts.userId,
        date: entry.localDateValue,
        weight_grams: parseWeightToGrams(entry.weightValue, opts.weightUnit),
        body_fat_percent: bodyFatValue,
      });
    }

    if (createRows.length > 0) {
      for (const data of chunkArray(createRows, WEIGHT_BATCH_SIZE)) {
        await opts.database.bodyMetric.createMany({ data });
      }
      imported = createRows.length;
      baselineWeightGrams = createRows.find(row => row.date.getTime() === opts.baselineDate.getTime())?.weight_grams ?? null;
    }

    if (opts.includeBodyFat) {
      for (const batch of chunkArray(opts.imports, WEIGHT_BATCH_SIZE)) {
        const values = batch.flatMap(entry => {
          const fat = opts.bodyFatByDate.get(entry.localDate);
          const metric = existingByDate.get(entry.localDate);
          return fat !== undefined && metric?.bodyFat === null
            ? [Prisma.sql`(${metric.id}::int, ${fat}::double precision)`] : [];
        });
        if (!values.length) continue;
        bodyFatUpdated += await opts.database.$executeRaw`
          UPDATE "BodyMetric" AS metric SET "body_fat_percent" = incoming.fat
          FROM (VALUES ${Prisma.join(values)}) AS incoming(id, fat)
          WHERE metric.id = incoming.id AND metric.user_id = ${opts.userId}
            AND metric.body_fat_percent IS NULL
        `;
      }
    }

    return { imported, updated, skipped, bodyFatUpdated, baselineWeightGrams };
  }

  // The parser keeps one weight per date. A set-based upsert preserves metric IDs and
  // retains body fat when an export omits it, without a round trip per weigh-in.
  for (const batch of chunkArray(opts.imports, WEIGHT_BATCH_SIZE)) {
    const values = batch.map(entry => {
      const grams = parseWeightToGrams(entry.weightValue, opts.weightUnit);
      const fat = opts.includeBodyFat ? opts.bodyFatByDate.get(entry.localDate) ?? null : null;
      return Prisma.sql`(${opts.userId}::int, ${entry.localDate}::date, ${grams}::int, ${fat}::double precision)`;
    });
    await opts.database.$executeRaw`
      INSERT INTO "BodyMetric" ("user_id", "date", "weight_grams", "body_fat_percent")
      VALUES ${Prisma.join(values)}
      ON CONFLICT ("user_id", "date") DO UPDATE SET
        "weight_grams" = EXCLUDED."weight_grams",
        "body_fat_percent" = COALESCE(EXCLUDED."body_fat_percent", "BodyMetric"."body_fat_percent")
    `;
  }

  for (const entry of opts.imports) {
    if (entry.localDateValue.getTime() === opts.baselineDate.getTime()) {
      baselineWeightGrams = parseWeightToGrams(entry.weightValue, opts.weightUnit);
    }
    if (existingByDate.has(entry.localDate)) {
      updated += 1;
    } else {
      imported += 1;
    }
  }

  if (opts.includeBodyFat) {
    for (const entry of opts.imports) {
      if (opts.bodyFatByDate.has(entry.localDate)) {
        bodyFatUpdated += 1;
      }
    }
  }

  return { imported, updated, skipped, bodyFatUpdated, baselineWeightGrams };
}

/**
 * Compute min/max ISO date strings for an ordered range.
 */
function computeDateRange(dates: string[]): { startDate: string | null; endDate: string | null } {
  if (dates.length === 0) return { startDate: null, endDate: null };
  let startDate = dates[0];
  let endDate = dates[0];
  for (const date of dates) {
    if (date < startDate) startDate = date;
    if (date > endDate) endDate = date;
  }
  return { startDate, endDate };
}

/**
 * Compute min/max Date values from a set of ISO date strings.
 */
function computeDateRangeAsDates(dates: Set<string>): { minDate: Date | null; maxDate: Date | null } {
  if (dates.size === 0) return { minDate: null, maxDate: null };
  const values = Array.from(dates).map((date) => parseLocalDateOnly(date));
  const minDate = values.reduce((min, value) => (value < min ? value : min));
  const maxDate = values.reduce((max, value) => (value > max ? value : max));
  return { minDate, maxDate };
}

/**
 * Convert a Date to a stable YYYY-MM-DD key (UTC).
 */
function formatUtcDateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Round to a fixed precision for fingerprint comparisons.
 */
function roundForFingerprint(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

/**
 * Split an array into fixed-size batches.
 */
function chunkArray<T>(items: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let idx = 0; idx < items.length; idx += size) {
    result.push(items.slice(idx, idx + size));
  }
  return result;
}
