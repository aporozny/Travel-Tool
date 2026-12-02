# LM-1 task 1.8: deploy runbook and rollback (draft, nothing run)

Status: written 29 Nov 2026. Not run. Needs the owner's go-ahead for each step that touches the server. The commands avoid backslashes and asterisks because the owner's terminal garbles them.

## What ships
Migration 050, location masking on every read path, post create with a location setting, the web composer selector, the LOCATION_DELAY_MINUTES setting (default 30, decision D12), and the job that creates a delayed post's new place after the delay (LI10). Branch lm1-safe-foundation. The owner merges it to main before the server pulls it.

## Order matters
Migration first, then backend, then web. New code on the old database would fail because the columns do not exist yet. The old code on the new database is harmless.

## Before
1. Confirm a recent backup exists: ls -lt ~/backups/drift-db | head -3
2. Take a fresh dump: docker exec traveller-postgres pg_dump -U traveller -Fc traveller_dev > ~/backups/drift-db/before-050.dump
3. Check the columns are not there yet: docker exec traveller-postgres psql -U traveller -d traveller_dev -c "select column_name from information_schema.columns where table_name='community_posts' and column_name like 'location%'"  (expect no rows)

## Deploy
1. cd ~/projects/drift && git pull
2. Migration: docker exec -i traveller-postgres psql -U traveller -d traveller_dev < backend/src/utils/migrations/050_post_location_privacy.sql  (expect BEGIN, DO, ALTER TABLE, ALTER TABLE, CREATE INDEX, ALTER TABLE, ALTER TABLE, COMMIT)
3. Backend: docker compose up -d --build backend  (use docker-compose with a hyphen if docker compose is not found)
4. Web: bash deploy/deploy-web.sh  (its first run on this server has not been done yet, per STATUS.md)

## Verify
1. Both existing posts are exact: docker exec traveller-postgres psql -U traveller -d traveller_dev -c "select moderation_status, location_precision, count(id) from community_posts group by 1,2"
2. Backend logs show no errors and no line saying Pending places skipped: docker logs --tail 40 traveller-backend
3. With two test accounts: post as account A with the default setting and a catalog place. As account B open the feed and the post. The place and region must be missing. As account A the place and region must show. Then post as A with Exact place now and confirm B sees it at once. Last, post as A with the default setting and a brand new place. After the delay (30 minutes) the place appears for everyone, and the backend log shows Pending places: created 1.
4. Health: https://drifttravel.app/health/places returns ok true.

## Rollback
1. Revert the commits and rebuild: git revert the three commits, then docker compose up -d --build backend, then bash deploy/deploy-web.sh.
2. The new columns can stay. Old code ignores them. A delayed post's pending new place is then never created, which is harmless.
3. Only if the columns must go: docker exec -i traveller-postgres psql -U traveller -d traveller_dev < LM1-ROLLBACK-050.sql
   Rehearsed on a throwaway Postgres on 29 Nov: columns removed, all rows kept, and the migration applied cleanly again afterwards.

## Privacy warning for any rollback
The old code does not mask anything. Once it runs, every post location shows, including posts made as delayed or region-only after this deploy. Re-applying the migration later marks every existing post exact, because the choice is lost when the columns drop. If real members have posted delayed posts, decide with the owner before rolling back. During a dark deploy with no live posting this is low risk.

## Dark means
No new live channel, photo upload or video is in this stage. The selector is visible to members as soon as the web deploy runs.
