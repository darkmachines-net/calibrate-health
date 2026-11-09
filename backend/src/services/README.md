# Domain services

Routes authenticate and parse requests; services own account-scoped writes and their
transaction/serialization contracts. Shared pure calculations live in
[shared](../../../shared/README.md). Keep request-derived IDs qualified by the
authenticated account throughout every service call.

## Planning and daily comparisons

[caloriePlanningLock.ts](caloriePlanningLock.ts) serializes profile, goal, metric,
calorie-plan, and food-day changes for an account. Acquire this guard before metric
rows, food-day writes, or Wear revision checks; sample time and reread timezone
inside the guard. [goalStartingWeight.ts](goalStartingWeight.ts) corrects the active
goal baseline only when goal creation, metric date, and current local day all match.
Historical writes, body-fat-only changes, and KEEP imports do not correct it. A
late offline replay cannot assert an unverified original-submission date.

[dailyCaloriePlans.ts](dailyCaloriePlans.ts) retains the last server-observed plan
for each account-local date, including explicit unavailability and original
timezone/input revisions. Only current-day observations write this evidence;
previews, historical imports, and backfills cannot reconstruct it. Completion
freezes the retained comparison, separately recording observation and capture times.
Reopen/edit/recomplete preserves captured values, including unavailable results.
Timezone conflicts invalidate saved-value eligibility without rewriting provenance.

[foodDayComparison.ts](foodDayComparison.ts) serializes only saved evidence. The
client may display a labeled current-target fallback on completed or populated past
OPEN days; that fallback never enters API `calorie_comparison` or calendar bands.
Daily observations create no food-day row and change no inferred status or Wear revision.

## Weight trend and calibration

[goalAssessment.ts](goalAssessment.ts) fits the same bounded model as the chart inside the
planning transaction. A current sufficient trend can complete a directional goal.
Revalidate a recorded crossing against its original local date when the source evidence
changes. A later fluctuation keeps the achievement, and a correction never rolls back a
goal the user already accepted. The legacy raw weight milestone remains a separate receipt.

[maintenanceGoals.ts](maintenanceGoals.ts) binds goal reviews to the current weight,
profile, goal, budget, and pause. Goal transitions and their tracking choices commit
together. Resetting a maintenance target records the previous settings on the same goal.
Maintenance calorie tracking uses the estimated maintenance budget. Historical manual offsets
remain in exports and saved comparisons. The existing pause records represent tracking state,
and range guidance depends on weight evidence even when calorie tracking is off.

[materializedWeightTrend.ts](materializedWeightTrend.ts) bounds modeling to a
120-day active horizon plus 30-day warmup, anchored by the latest eligible reading.
Recomputation takes a transaction advisory lock at RepeatableRead and retries the
whole transaction on serialization/unique conflicts. Fit before replacing rows;
failure retains the last good batch. One source fingerprint binds metric IDs,
dates, and weights, including warmup. A same-date edit must invalidate it.

Metrics responses derive bands, counts, freshness and summary from one queried raw
snapshot. Historical end dates get an as-of pass; future local dates are excluded.
Trend pages can supply a separate `as_of` date to hold the model steady across
display windows. These requests read only the display interval and bounded model
inputs, and report the earliest eligible reading for navigation.
Unavailable trends retain factual observation recency and raw measurements but
expose null model estimates. Legacy fallback values must never masquerade as an
available trend. Older context has no invented model interval.

[planCheck.ts](planCheck.ts) reads descriptive 7/14/28-day windows in a consistent
account-local snapshot. [planCheckSummary.ts](planCheckSummary.ts) computes simple
observed rates and logged-day averages without calorie-plan eligibility, inferred intake,
or target decisions. [Weekly reports](weeklyReports/README.md) persist optional Sunday AI
analysis separately from the read path.

[calibration.ts](calibration.ts) only supports older clients reading or undoing previously
accepted future revisions. New recommendation applications are rejected; no production
request calls the retired calibration evaluator. Existing approved corrections continue
to preserve the configured deficit and profile-estimated TDEE.

## Replay, snapshots, and reminders

[clientOperations.ts](clientOperations.ts) claims an operation ID per user and hashes
its kind/canonical request. Claim, domain write, ordered SyncChange, and original wire
response commit atomically. Identical replay returns that receipt; changed input
conflicts. An in-flight claim remains retryable. Receipts and sync changes require an
explicit retention policy before pruning; the change feed is a reconciliation log.
Wear writes additionally compare entity revisions and reject stale overwrites.

In-app notification records are canonical. SSE, web push and native push only prompt
refresh/delivery; absence of provider configuration cannot prevent creation of the
record. Dedupe uses account, reminder and local day. [Notification clients](../../../mobile/src/notifications/README.md)
describe delivery capability negotiation and reminder limitations.

Food provider adapters are under [foodData](foodData/); nutrition OCR is under
[nutritionLabels](nutritionLabels/README.md). Account access/security is documented
once in [the backend README](../../README.md).
