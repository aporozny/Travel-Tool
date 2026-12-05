# Product Descriptions: Drift Live Media

Nine products. Each has a purpose, what it is made of, what it comes from, the quality criteria it must meet, and how that is checked.

## LM-P1 Location privacy controls
- **Purpose.** A post shows only as much location as its author chose.
- **Composition.** Migration 050 columns (location_precision, location_visible_at), shared masking applied on every read path, composer precision selector.
- **Derivation.** Executive decision D3. Location exposure audit (task 1.2). Existing Trip Mode and location retention rules.
- **Quality criteria.** Default is delayed. Exact needs an explicit choice per post. Masked posts return no lat, lng, place link or region on any read path. The check covers feed, discover, detail, search, recommendations, notifications, Trip Mode nearby and the live channel payload.
- **Quality method.** Automated leak test across all routes. Manual review of the audit list. Reviewer agent reads the diff.
- **Responsible.** Claude builds. Andre accepts.

## LM-P2 Fast photo pipeline
- **Purpose.** Photos upload quickly on weak connections and never create duplicate posts.
- **Composition.** Binary upload endpoint, web size and thumbnail, idempotent post creation, nginx changes, tests.
- **Derivation.** Existing /community/upload, sharp re-encoding and magic byte check.
- **Quality criteria.** Metadata removed from stored files. File type checked by content. 20 MB photo limit holds. Replaying a post request returns the same post. Old base64 route still works until LM-2 is signed off.
- **Quality method.** API tests and a live check on production with a real phone photo.
- **Responsible.** Claude builds. Andre accepts.

## LM-P3 Live channel and live feed
- **Purpose.** Other members see allowed posts within seconds without refreshing.
- **Composition.** Redis pub/sub, server sent events endpoint, moderation hook, nginx location, web live feed with polling fallback, stuck pending alert.
- **Derivation.** Existing moderation pipeline, Redis, drift-alert.sh. Existing polling in messages and the app shell.
- **Quality criteria.** Events fire only when content becomes allowed. Never for held, blocked, pending, private or deleted content. Never to a blocked viewer. Events carry ids only and the viewer reads through the normal checked route. Reconnect works. Polling fallback works. A moderation outage leaves posts pending and raises an alert.
- **Quality method.** API and live channel tests, soak test inside container limits, outage drill.
- **Responsible.** Claude builds. Andre accepts.

## LM-P4 Blog
- **Purpose.** A longer post becomes a public page that search engines and link previews can read, with a share path and separate consent.
- **Composition.** Migration 051 (title, slug, post_consents), server rendered /blog/:slug with Open Graph tags, ShareButtons component, composer long post mode, age and no follow checks.
- **Derivation.** Old plan Phase 1b and decisions of 29 Sep 2026.
- **Quality criteria.** Only allowed, public posts render. All text escaped. Consent off by default and stored with wording version and hash. Minimum age 16 enforced. No follow or message surface.
- **Quality method.** Hostile input tests, 404 tests for non public states, manual share test on web and phone.
- **Responsible.** Claude builds. Andre accepts. Andre's counsel reviews the wording.

## LM-P5 Visit confirmation and rewards
- **Purpose.** Show which posts come from a real visit and record rewards without hard coding their shape.
- **Composition.** Migration 052, auto confirmation from flight_orders and tripgic_orders, reviewer path, reward ledger with weekly cap, Contributor reward label, translation side by side, Visit confirmed badge.
- **Derivation.** Old plan Phase 2. Decision on badge wording. Decision to translate Indonesian through Claude.
- **Quality criteria.** Only real ticketed or confirmed orders confirm a visit. Weekly cap holds. Reward label always shown. Original and translation shown together.
- **Quality method.** State mapping tests, cap tests, manual reviewer walkthrough.
- **Responsible.** Claude builds. Andre accepts.

## LM-P6 Self-hosted video pipeline
- **Purpose.** Members post video that Drift processes on its own server.
- **Composition.** Migration 053, resumable tus upload, media worker container, one Redis queue at concurrency 1, ffmpeg transcode and poster, caps and quotas, player, moderation of frames and audio.
- **Derivation.** Old plan Phase 3 and the 20 Sep media research. The voice worker as the container pattern.
- **Quality criteria.** One H.264 rendition and a poster per video. Metadata removed. 500 MB and 60 second caps, 3 per post, 5 a day, 2 GB per user, uploads stop at 80 percent disk. A killed worker or failed check leaves the video pending and hidden. Worker limited to 2 CPUs and 2 GB.
- **Quality method.** Resume test, transcode benchmark, cap tests, kill test, restore test.
- **Responsible.** Claude builds. Andre accepts.

## LM-P7 Moderation extensions
- **Purpose.** Keep the fail closed rule true for new content types and new delivery paths.
- **Composition.** Event hook on allow, stuck pending alert, video frame and audio checks, translation for reviewers.
- **Derivation.** Existing moderation.ts, moderationAdmin.ts and the moderation design document.
- **Quality criteria.** A stage never changes verdict logic by accident. Any failure leaves content pending. Reviewer sees the original and the translation.
- **Quality method.** Existing moderation tests stay green. New failure tests. Reviewer agent reads every moderation diff.
- **Responsible.** Claude builds. Andre accepts.

## LM-P8 Operations and capacity
- **Purpose.** Know the server can carry this, and recover if it cannot.
- **Composition.** Baseline report, capacity gate, soak test, media backups offsite, R2 move runbook, DR runbook updates, alerts.
- **Derivation.** DR-RUNBOOK.md and the 20 Sep research numbers, re-measured.
- **Quality criteria.** Numbers measured, not assumed. A restore of one media file from the offsite copy is proven. Alert paths tested.
- **Quality method.** Measurements saved to the repo. Restore drill. Alert drill.
- **Responsible.** Claude builds. Andre accepts.

## LM-P9 Project management documents
- **Purpose.** Run the project and let any later session pick it up cold.
- **Composition.** PID, product descriptions, stage plans, risk, quality, issue and decision registers, lessons log, end stage reports.
- **Derivation.** PRINCE2 and the existing docs/pm set.
- **Quality criteria.** Every task traces to a product. Every product has criteria. Every decision is recorded with its date. Registers current at each gate.
- **Quality method.** Executive review at each gate.
- **Responsible.** Claude writes. Andre approves.
