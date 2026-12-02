-- Rollback of migration 050. Run only after the code is reverted. Drops the new columns, the index and the check.
BEGIN;
DROP INDEX IF EXISTS idx_community_posts_pending_place;
ALTER TABLE community_posts DROP CONSTRAINT IF EXISTS community_posts_location_precision_check;
ALTER TABLE community_posts DROP COLUMN IF EXISTS pending_new_place;
ALTER TABLE community_posts DROP COLUMN IF EXISTS location_visible_at;
ALTER TABLE community_posts DROP COLUMN IF EXISTS location_precision;
COMMIT;
