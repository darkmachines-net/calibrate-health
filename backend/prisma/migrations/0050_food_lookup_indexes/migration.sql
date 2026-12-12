-- Local databases that tested the draft at ordinal 0048 already have these indexes.
-- Match recent-food lookup order, including the deterministic tie break.
CREATE INDEX IF NOT EXISTS "FoodLog_user_id_created_at_id_idx"
ON "FoodLog" ("user_id", "created_at" DESC, "id" DESC);

-- SET NULL on saved-food deletion only needs linked snapshots.
CREATE INDEX IF NOT EXISTS "FoodLog_my_food_id_linked_idx"
ON "FoodLog" ("my_food_id") WHERE "my_food_id" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "RecipeIngredient_source_my_food_id_linked_idx"
ON "RecipeIngredient" ("source_my_food_id") WHERE "source_my_food_id" IS NOT NULL;
