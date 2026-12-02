# Lessons Log: Drift Live Media

| ID | Date | Lesson | Action in this project |
|---|---|---|---|
| L1 | 2026-11-19 | Read the repo and the recorded decisions before recommending an approach. An early recommendation for this work ignored the decision to self-host video and the existing moderation pipeline | Every stage starts by reading the repo and the decision logs |
| L2 | carried from Drift | Verify the live database schema with \d before writing queries or migrations. Past bugs came from columns that did not exist | Standing rule for every migration (risk LR22) |
| L3 | carried from Drift | Container name is not the image name. The backend container is traveller-backend and its image is drift-backend | Check names before concluding anything is duplicated |
| L4 | carried from Drift | Deploy through compose only. Never docker cp as a permanent fix. Never docker-compose down -v | Standing rule in STAGE-PLANS.md |
| L5 | carried from the moderation build | Attack a pipeline with a live hostile payload, not only a design review. Two real bugs were found this way | Hostile input tests in LM-3 and failure drills in LM-2 and LM-5 |
| L6 | carried from the moderation build | An environment variable mapped for one service is not available to another. ANTHROPIC_API_KEY was once set only for the voice worker | Check environment mapping for the new media worker |
| L7 | carried from the moderation build | The database driver returns timestamp columns as Date objects, not strings. A sort crashed on it | Check types in every new query |
| L8 | carried from Drift | Any script that touches data is committed to the repo before it counts as done | Standing rule |
| L9 | 27 Nov 2026 | Two traps found while building 1.3. A migration backfill that selects on the default value flips new rows if the file is run twice, so the backfill is guarded to run only when the column is first added. Also the owner's web terminal and chat view drop asterisks, so count(*) arrived as count() and failed. Give commands that avoid asterisks, for example count(id). | Check re-runs and paste behaviour before giving any migration or command |
