-- Rollback for migration 051. Removes the index and the column. Posts stay as they are.
BEGIN;
DROP INDEX IF EXISTS community_posts_author_request_uniq;
ALTER TABLE community_posts DROP COLUMN IF EXISTS client_request_id;
COMMIT;
