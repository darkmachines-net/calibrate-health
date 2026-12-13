# Postgres schema and migrations

[schema.prisma](schema.prisma) is the relational model. Commit forward migrations
under ordinal directories (`0001_init`, etc.), not timestamp names. Root
`npm run db:migrate:create -- --name <name>` uses the current worktree database;
`npm run db:migrate` applies committed migrations. Production startup migrates
before opening HTTP readiness. [Connection configuration](../src/config/README.md)
is shared with the Prisma CLI; preserve URL schema parameters.

Back up before upgrades. Reverting an image is safe only when it supports the applied
schema; a schema rollback uses a verified pre-upgrade encrypted backup and an empty
restore target. [deploy](../../deploy/README.md) owns the actual backup/restore procedure.
Migration 0029 deliberately revokes legacy web-push subscriptions whose session owner
cannot be inferred; restoring the old image does not recreate those subscriptions.
Identity-foundation mappings are metadata, never an implicit Firebase authority switch.
Migration 0047 adds the last reconciled provider security stamp and durable deletion
intent to those immutable mappings. Firebase runtime selection is explicit; it
revokes local credential families when provider security changes. Retained bcrypt
hashes cannot authenticate in Firebase mode.

Migration 0048 adds nullable goal metadata and maintenance settings history. Existing
maintenance users keep their tracking state and confirm their own range. Prior settings
belong to the goal they revised and are removed with it on account deletion.

Migration 0049 adds account-owned weekly progress reports. The unique account/Sunday
key and expiring worker lease support retry-safe generation; account deletion cascades
to report content and aggregate evidence. Credentials remain environment-only. The
[report service](../src/services/weeklyReports/README.md) owns generation and export rules.

Migration 0050 retains the 0047 pending timestamp and gives each immutable binding a
random operation key. Only the key and completion time survive account deletion.
The partial pending index orders work by least recent attempt, then age. Keep the
additive schema on image rollback. Drain pending work with the updated worker
before reverting to a worker that cannot record receipts.

## Disposable validation

`npm run test:db:upgrade` migrates a random isolated schema, seeds representative
owned data, upgrades it, checks preservation and removes only that schema.
`npm run test:db:backup-restore` exercises production encrypted backup and guarded
restore using owned local Docker resources. Their `:unit` commands need no database.

`npm run test:db:rollback` freezes its predecessor and candidate ledgers in
[postgres-rollback-smoke.mjs](../../scripts/postgres-rollback-smoke.mjs). It verifies
tag/source/ledger identity before Docker, seeds the predecessor, encrypts a backup,
upgrades, restores into a proven empty target, and upgrades again. It refuses caller
database URLs, remote Docker, non-loopback published ports, name collisions, and
cleanup without ownership labels. Retained results contain sanitized identities and
booleans, never credentials or raw subprocess output. This tests repository mechanics,
not an operator's off-host backup, production keys, traffic shutdown, or restore drill.

The optional real-Postgres daily-plan test uses `DAILY_CALORIE_PLAN_DATABASE_URL`
and owns only its generated schema. The weight-trend concurrency smoke uses
`npm run test:weight-trend:postgres` and a disposable schema on `DATABASE_URL`.
Close Prisma and its adapter-owned pool with `disconnectDatabase()` in finite scripts.
