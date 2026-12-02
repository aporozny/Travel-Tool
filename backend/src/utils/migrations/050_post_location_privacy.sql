-- Migration 050: per-post location privacy for community posts (Drift Live Media, LM-1 task 1.3).
--
-- location_precision decides how much of a post's location other members can see:
--   'exact'   everything is visible at once (lat, lng, place, region).
--   'city'    the region is visible. lat, lng and the place are never shown to others.
--   'delayed' nothing is visible to others until location_visible_at has passed, then everything is.
--
-- The authors always see their own post in full. Masking happens at read time (see
-- utils/locationPrivacy.ts), so changing a post's precision or time takes effect at once and no
-- stored coordinates are altered.
--
-- Column default is 'delayed', not 'exact' -- fail-closed for any future INSERT that forgets to set
-- it. A 'delayed' row with a NULL location_visible_at stays hidden, so a forgotten value hides the
-- location and never leaks it. Every EXISTING row was already public, so the backfill UPDATE sets
-- them to 'exact' in the SAME transaction, and only in the run that first adds the column, before
-- anything can read the intermediate state. That keeps what members see today unchanged. Like 048,
-- wrapped in BEGIN/COMMIT because migrations here are applied by hand to production.
--
-- IMPORTANT: do not apply this to production before the post INSERT sets location_visible_at
-- (task 1.5). Until then every new post would keep its location hidden.

BEGIN;

-- The backfill runs only in the run that adds the column. A second run of this file must never touch
-- rows written since, because it would turn a new 'delayed' post into 'exact' and leak its location.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'community_posts' AND column_name = 'location_precision'
  ) THEN
    ALTER TABLE community_posts ADD COLUMN location_precision TEXT NOT NULL DEFAULT 'delayed';
    UPDATE community_posts SET location_precision = 'exact';
  END IF;
END $$;

ALTER TABLE community_posts ADD COLUMN IF NOT EXISTS location_visible_at TIMESTAMPTZ;

-- A brand new place tagged on a delayed post is NOT created at post time, because a new place is
-- searchable by every member at once and would show where the post was made. The details wait here
-- and services/pendingPlaces.ts creates the place once the delay has passed and the post is allowed.
ALTER TABLE community_posts ADD COLUMN IF NOT EXISTS pending_new_place JSONB;
CREATE INDEX IF NOT EXISTS idx_community_posts_pending_place
  ON community_posts (location_visible_at) WHERE pending_new_place IS NOT NULL;

ALTER TABLE community_posts DROP CONSTRAINT IF EXISTS community_posts_location_precision_check;
ALTER TABLE community_posts ADD CONSTRAINT community_posts_location_precision_check
  CHECK (location_precision IN ('exact', 'city', 'delayed'));

COMMIT;
