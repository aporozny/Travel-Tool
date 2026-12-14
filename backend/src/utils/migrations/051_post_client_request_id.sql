-- Migration 051: idempotent post creation (Drift Live Media, LM-2 task 2.2).
--
-- The web composer makes one random request ID per post and sends it again on every retry. If a post
-- was saved but the reply was lost, the retry finds the saved post and returns it, so the member never
-- gets a duplicate. The ID is unique per author, so two members can never clash.
--
-- Additive only: one nullable column and one partial unique index. Existing rows keep NULL and are not
-- touched. Posts sent without an ID behave exactly as before. Safe to run twice. Like 048 and 050,
-- wrapped in BEGIN/COMMIT because migrations here are applied by hand to production.

BEGIN;

ALTER TABLE community_posts ADD COLUMN IF NOT EXISTS client_request_id UUID;

CREATE UNIQUE INDEX IF NOT EXISTS community_posts_author_request_uniq
  ON community_posts (author_id, client_request_id)
  WHERE client_request_id IS NOT NULL;

COMMIT;
