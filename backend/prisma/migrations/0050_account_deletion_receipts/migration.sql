-- Keep existing 0047 intents intact. Defaults also cover registrations by an older image.
ALTER TABLE "FirebaseIdentity"
  ADD COLUMN "deletion_operation_id" UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN "deletion_attempt" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "deletion_last_attempt_at" TIMESTAMP(3);
CREATE UNIQUE INDEX "FirebaseIdentity_deletion_operation_id_key" ON "FirebaseIdentity" ("deletion_operation_id");
CREATE INDEX "FirebaseIdentity_pending_queue" ON "FirebaseIdentity"
  ("project_id", "deletion_last_attempt_at" ASC NULLS FIRST, "deletion_pending_at", "user_id")
  WHERE "deletion_pending_at" IS NOT NULL;

CREATE TABLE "AccountDeletionReceipt" (
  "operation_id" UUID PRIMARY KEY,
  "completed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
