-- Recommendations created after the safety-policy migration can no longer be applied.
UPDATE "CalibrationRecommendation"
SET "status" = 'STALE'
WHERE "status" = 'PENDING';
