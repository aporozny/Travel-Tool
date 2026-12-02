# Stage Plans: Drift Live Media

Version 1.0 draft for Executive approval. Written 2026-11-19. Each stage becomes its own file in docs/pm when approved, in the same style as STAGE-PLAN-1 to 13.

## How to read the ratings

Every task carries the same six ratings. Size is S (1 to 2 files), M (3 to 5 files) or L (6 or more, split before building). Urgency, Risk, ROI use H, M, L. Risk means what could go wrong if the task is built badly. Blast is the part of the product affected if it goes wrong. LOE is build effort in hours for AI development. Executive review and acceptance testing time is not included.

The Files column counts files changed. No task is sized L. Every task that changes files is S with 1 to 2 files or M with 3 to 5 files. Read only measurement and audit tasks (1.1, 1.2 and 5.1) change no files and are sized by effort. Tasks inside one stage do not edit the same file at the same time except where the Depends column orders them.

## LM-1: Safe foundation: measure, map location exposure, build location privacy

Estimated duration: about 1 week. Build effort: 43 hours across 8 tasks.

**Objective.** Make it safe to post live before anything goes live. Measure the real server, find every place a post can reveal where a traveller is, and build the location privacy controls Andre chose (delayed by default, exact only by choice per post).

**Entry criteria.** PID approved at gate 0. Live database schema checked with \d before any migration is written.

**Exit criteria and gate.** No read path returns exact coordinates, place link or region for a post whose precision is delayed or city. Composer defaults to delayed. Everything deployed dark with no live feed yet. Executive approves going on to LM-2.

**Tolerances.** Time plus or minus 20 percent of the stage estimate. Scope fixed to the tasks below. Any new product is a change request. Quality: no known failing test at the gate. Risk: any new High risk goes to the Executive before work continues.

### Implementation plan

| # | Task | Product | Size | Files | Urgency | Risk | ROI | Blast | LOE | Depends on | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1.1 | Baseline measurement on the live VPS: disk, CPU, memory, swap, ffmpeg and encoders, nginx and tunnel upload limits, current post and upload volumes, live schema | P8 | S | 0 | H | L | H | None, read only | 3h | - | New |
| 1.2 | Location exposure audit: trace every read path (feed, discover, post detail, search, member places, recommendations, notifications, Trip Mode nearby) for lat, lng, place link and region, then log results in the Issue Register. Reads about 8 files and changes none | P1 | M | 0 | H | L | H | None, read only | 5h | - | New |
| 1.3 | Migration 050: location_precision and location_visible_at on community_posts, media status and thumbnail columns on post_media, idempotency key on posts. Verify live schema first | P1 | S | 2 | H | M | H | community_posts, post_media | 4h | 1.1 | New |
| 1.4 | Shared location masking applied to every read path found in 1.2, so lat, lng, place link and region stay hidden until the visible time | P1 | M | 5 | H | H | H | All post reads | 12h | 1.2, 1.3 | New |
| 1.5 | Composer precision selector with delayed as the default and plain wording | P1 | M | 3 | H | L | H | Community compose modal | 6h | 1.3 | New |
| 1.6 | Executive decision on the delay length and matching privacy policy wording | P1 | S | 1 | H | M | M | Legal text only | 2h | - | New |
| 1.7 | Automated test that no exact coordinate leaves any read path for a masked post | P1 | M | 3 | H | L | H | Test scripts | 8h | 1.4 | New |
| 1.8 | Deploy dark, verify on production, rehearse rollback | P1 | S | 2 | H | M | H | Production backend | 3h | 1.4, 1.5, 1.7 | New |

### Impact analysis

| Area | What is touched | Risk | Notes |
| --- | --- | --- | --- |
| Database | Migration 050 (3 tables touched) | M | Additive, nullable columns with defaults |
| Backend routes | community.ts, search.ts, discover.ts, recommendations.ts, notifications | H | Every read path must be masked or the control is false |
| Services | memberPlaces.ts, recommendations.ts (corroboration), safety Trip Mode nearby | H | Place link can reveal a live position even with lat and lng hidden |
| Web | CommunityScreen compose modal | M | Default value changes for every new post |
| Tests | New masking test, existing community and moderation tests | M | Existing suites must stay green |

### Test plan

| Type | What to test | Priority |
| --- | --- | --- |
| API | Masked post returns no lat, lng, place link or region on feed, discover, detail, search, recommendations | High |
| Regression | Existing community-phase0 and moderation API tests still pass | High |
| Migration | Migration 050 applies cleanly to a restored copy of the live schema | High |
| UI | New post defaults to delayed. Exact needs an explicit choice | Medium |

### Rollback

| Scenario | Rollback action |
| --- | --- |
| Migration | Columns are nullable with defaults, so leave them in place and revert code only |
| Masking bug | Revert the commit and rebuild the backend through compose. Never run docker-compose down -v |
| Data | Take a pre-change database dump before deploy, same as Blog Phase 0 |

## LM-2: Live photo posting: fast upload, live channel, live feed, go-live gate

Estimated duration: about 1.5 weeks. Build effort: 60 hours across 10 tasks.

**Objective.** Travellers post photos and text and other members see them within seconds of the automated check allowing them. The author sees their own post at once.

**Entry criteria.** LM-1 exit approved. Proposed target agreed: for photo and text posts that moderation allows, p95 time from post to visible for other members is under 15 seconds.

**Exit criteria and gate.** Live feed works end to end on production for photos and text. Held, blocked and pending content never reaches another member. A moderation outage leaves posts pending and alerts the reviewer. Executive approves go live.

**Tolerances.** Time plus or minus 20 percent of the stage estimate. Scope fixed to the tasks below. Any new product is a change request. Quality: no known failing test at the gate. Risk: any new High risk goes to the Executive before work continues.

### Implementation plan

| # | Task | Product | Size | Files | Urgency | Risk | ROI | Blast | LOE | Depends on | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2.1 | Binary photo upload with web size and thumbnail. EXIF stripping and magic byte check kept. Old base64 route stays for rollback | P2 | M | 5 | H | M | H | Upload path | 10h | 1.3 | New |
| 2.2 | Idempotent post creation so a dropped connection and retry never makes a duplicate post | P2 | S | 2 | H | L | H | POST /community/posts | 4h | 1.3 | New |
| 2.3 | Live channel: Redis pub/sub, server sent events endpoint, heartbeat, reconnect with last event id. Events carry ids only and the viewer reads the post through the normal checked route | P3 | M | 4 | H | M | H | New API surface | 10h | 1.4 | New |
| 2.4 | Moderation hook: publish an event when content becomes allowed, both automatic and by admin Allow | P7 | S | 2 | H | H | H | Moderation safety path | 4h | 2.3 | New |
| 2.5 | nginx location for the live channel with buffering off and a long read timeout. Confirm through the Cloudflare tunnel | P3 | S | 1 | H | M | M | nginx drift.conf | 2h | 2.3 | New |
| 2.6 | Web live feed: subscribe, new posts pill, own post shown as being checked, upload progress, retry, polling fallback | P3 | M | 5 | H | M | H | Community screen | 12h | 2.1, 2.3 | New |
| 2.7 | Posting limits sized for live travellers (today: 20 uploads an hour and 10 posts an hour per member). Numbers agreed with the Executive | P2 | S | 1 | M | L | M | Rate limits | 2h | 2.1 | New |
| 2.8 | Stuck pending alert: page the reviewer when content stays pending past a threshold. Reuse drift-alert.sh | P7 | S | 2 | M | L | H | Alerting | 4h | 2.4 | New |
| 2.9 | Soak test of live connections inside the real container limits | P8 | S | 1 | M | M | H | Production capacity | 4h | 2.3 | New |
| 2.10 | Tests, live verification, rollback rehearsal and the go-live gate pack | P3 | M | 3 | H | L | H | Test scripts | 8h | 2.1 to 2.9 | New |

### Impact analysis

| Area | What is touched | Risk | Notes |
| --- | --- | --- | --- |
| Backend routes | community.ts upload and post routes, new live route, index.ts | H | New public-facing surface and a changed upload path |
| Services | moderation.ts and moderationAdmin.ts (event emit), new live service | H | Moderation is the safety gate. A mistake here could show unchecked content |
| Infra | nginx location and upload size limit (15 MB today), Redis channel, container memory | M | Connection count on a single Node process |
| Web | CommunityScreen and a new live hook | M | Feed behaviour changes for all members |
| Tests | New upload, idempotency, live channel and outage tests | M | Existing suites must stay green |

### Test plan

| Type | What to test | Priority |
| --- | --- | --- |
| API | Upload at the size limit, wrong file type, metadata removed from the stored file | High |
| API | Replaying the same post request returns the same post, never a second one | High |
| Live channel | Event reaches viewers only after allowed. Never for held, blocked or pending. Never to blocked viewers or for private posts | High |
| Failure | Claude outage leaves the post pending, visible only to its author, and raises the stuck pending alert | High |
| Soak | Target number of open live connections stays inside the memory budget | Medium |
| UI | Network drop then reconnect, and polling fallback when the live channel is unavailable | Medium |

### Rollback

| Scenario | Rollback action |
| --- | --- |
| Live channel | Environment flag turns the channel off and the feed returns to normal loading. Redis channel data is temporary |
| Upload | Old base64 route remains in place until LM-2 is signed off |
| nginx | Restore the previous drift.conf and reload nginx |
| Moderation hook | Revert the commit. The hook only adds an event and must never change the verdict logic |

## LM-3: Blog: public pages, sharing and consent (absorbs old plan Phase 1b)

Estimated duration: about 1 week. Build effort: 41 hours across 7 tasks.

**Objective.** A member can write a longer post that becomes a public page real enough for link previews and search, and can share it out. Consent to feature a post on Drift's own channels is separate and unticked by default.

**Entry criteria.** LM-2 live and stable. Minimum age 16 and no follow or message surface on the blog already decided by the Executive (29 Sep 2026).

**Exit criteria and gate.** Public blog page renders only allowed, public posts with safe HTML. Share buttons work. Consent is recorded per post with the wording version. Executive approves.

**Tolerances.** Time plus or minus 20 percent of the stage estimate. Scope fixed to the tasks below. Any new product is a change request. Quality: no known failing test at the gate. Risk: any new High risk goes to the Executive before work continues.

### Implementation plan

| # | Task | Product | Size | Files | Urgency | Risk | ROI | Blast | LOE | Depends on | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 3.1 | Migration 051: title and unique slug on community_posts, new post_consents table | P4 | S | 2 | M | M | H | community_posts | 3h | LM-2 | Old plan 1b |
| 3.2 | Server rendered /blog/:slug with Open Graph tags. Shows allowed public posts only. All text escaped | P4 | M | 4 | M | H | H | New public unauthenticated surface | 12h | 3.1 | Old plan 1b |
| 3.3 | Share buttons: Web Share API plus Facebook, X, WhatsApp, LinkedIn and Pinterest links | P4 | S | 2 | M | L | H | Blog page and feed posts | 4h | 3.2 | Old plan 1b |
| 3.4 | Composer long post mode with title and the separate unticked Drift channel consent | P4 | M | 4 | M | M | H | Compose modal | 10h | 3.1 | Old plan 1b |
| 3.5 | Check and enforce minimum age 16 and confirm no follow or message surface on the blog | P4 | M | 3 | H | M | H | Signup and blog | 4h | - | Old plan decisions |
| 3.6 | Privacy policy and terms wording for use of content on Drift channels (counsel item) | P4 | S | 1 | M | M | M | Legal text only | 2h | 3.4 | Old plan 1b |
| 3.7 | Tests, live verification, rollback rehearsal | P4 | M | 3 | H | L | H | Test scripts | 6h | 3.1 to 3.6 | New |

### Impact analysis

| Area | What is touched | Risk | Notes |
| --- | --- | --- | --- |
| Database | Migration 051 | M | Additive. Consent rows are never deleted |
| Backend routes | New blog route, community.ts | H | First unauthenticated HTML surface in the product |
| Infra | nginx route for /blog/ | L | Small |
| Web | Compose modal, ShareButtons component | M | Optional mode, normal posts unchanged |
| Legal | Privacy policy and terms | M | Counsel review is the blocker, not code |

### Test plan

| Type | What to test | Priority |
| --- | --- | --- |
| Security | Hostile title and body cannot inject markup into the blog page | High |
| API | Held, blocked, private and deleted posts return 404 on the blog route | High |
| API | Consent is off by default and stored with wording version and hash | High |
| UI | Share links open correctly on web and on a phone share sheet | Medium |

### Rollback

| Scenario | Rollback action |
| --- | --- |
| Blog route | Remove the nginx location and route. Columns stay in place |
| Consent data | Never delete consent records on rollback |

## LM-4: Confirmed visits and rewards (absorbs old plan Phase 2)

Estimated duration: about 1.5 weeks. Build effort: 52 hours across 7 tasks.

**Objective.** Posts about a place the member really visited carry a Visit confirmed badge, confirmed automatically from real bookings or by a reviewer. Rewards are built as configuration because the reward shape is still undecided.

**Entry criteria.** LM-3 live. Executive aware that the reward shape is deferred and can be set later without rework.

**Exit criteria and gate.** Auto confirmation works on real ticketed or confirmed orders only. Reviewer path works in the admin screen. Reward ledger and disclosed label exist. Executive approves.

**Tolerances.** Time plus or minus 20 percent of the stage estimate. Scope fixed to the tasks below. Any new product is a change request. Quality: no known failing test at the gate. Risk: any new High risk goes to the Executive before work continues.

### Implementation plan

| # | Task | Product | Size | Files | Urgency | Risk | ROI | Blast | LOE | Depends on | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 4.1 | Migration 052: visit_confirmations, reward_ledger and reward_config tables | P5 | S | 2 | M | M | M | New tables | 4h | LM-3 | Old plan 2 |
| 4.2 | Auto confirmation from flight_orders and tripgic_orders in a real ticketed or confirmed state, never sandbox or cancelled | P5 | M | 4 | M | H | H | Booking tables read only | 12h | 4.1 | Old plan 2 |
| 4.3 | Manual confirmation path in the moderation admin screen with the agent's specific question and short answer buttons | P5 | M | 4 | M | M | M | Admin screen | 10h | 4.1 | Old plan 2 |
| 4.4 | Reward ledger as configuration, weekly cap, disclosed label Contributor reward | P5 | M | 3 | L | M | M | New ledger | 8h | 4.1 | Old plan 2 |
| 4.5 | Indonesian and English side by side for reviewers, translated through Claude | P7 | M | 3 | M | M | M | Admin screen | 8h | 4.3 | Old plan decision 5 |
| 4.6 | Visit confirmed badge on posts and blog pages | P5 | S | 2 | M | L | M | Feed and blog | 4h | 4.2 | Old plan 2 |
| 4.7 | Tests, live verification, rollback rehearsal | P5 | M | 3 | H | L | H | Test scripts | 6h | 4.1 to 4.6 | New |

### Impact analysis

| Area | What is touched | Risk | Notes |
| --- | --- | --- | --- |
| Database | Migration 052 | M | New tables only |
| Services | New visit confirmation service reading flight_orders and tripgic_orders | H | Wrong state mapping would confirm visits that never happened |
| Web | Admin screen, feed and blog badge | M | Admin only plus one badge |
| Cost | Claude calls for translation | L | Small and capped |

### Test plan

| Type | What to test | Priority |
| --- | --- | --- |
| API | Only real ticketed or confirmed orders confirm a visit. Sandbox and cancelled never do | High |
| API | Weekly reward cap holds under repeated posting | High |
| UI | Original Indonesian and English translation shown side by side | Medium |

### Rollback

| Scenario | Rollback action |
| --- | --- |
| Badge and rewards | Configuration flag hides both. Ledger rows are kept |
| Auto confirmation | Disable the job. Confirmed rows stay and can be reviewed |

## LM-5: Self-hosted video (absorbs old plan Phase 3)

Estimated duration: about 3 weeks. Build effort: 90 hours across 10 tasks.

**Objective.** Members post video from the road. Video is processed on Drift's own server as decided. It appears after processing and moderation, in minutes, not seconds.

**Entry criteria.** LM-2 and LM-3 live. Capacity gate 5.1 passed. If 5.1 fails, stop and bring a managed video service back to the Executive as a change request.

**Exit criteria and gate.** Resumable upload, transcode, frame and audio moderation, caps and quotas, offsite backup and the R2 move trigger are all in place. A killed worker never leaves a video public. Executive approves.

**Tolerances.** Time plus or minus 20 percent of the stage estimate. Scope fixed to the tasks below. Any new product is a change request. Quality: no known failing test at the gate. Risk: any new High risk goes to the Executive before work continues.

### Implementation plan

| # | Task | Product | Size | Files | Urgency | Risk | ROI | Blast | LOE | Depends on | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 5.1 | Capacity gate: re-measure disk, CPU, swap and a real 60 second transcode benchmark on the production server. Go or no go | P8 | S | 0 | H | L | H | None, read only | 3h | LM-2 | Old plan 3 |
| 5.2 | Migration 053: video asset columns, processing status, poster | P6 | S | 2 | M | M | M | post_media | 3h | 5.1 | Old plan 3 |
| 5.3 | Resumable upload (tus) with 8 MB chunks, file checks by content, nginx and Cloudflare size check | P6 | M | 5 | M | M | H | New upload path | 12h | 5.2 | Old plan 3 |
| 5.4 | Media worker container limited to 2 CPUs and 2 GB, built like the voice worker, one Redis queue at concurrency 1 | P6 | M | 4 | M | H | H | Docker compose, server load | 12h | 5.2 | Old plan 3 |
| 5.5 | ffmpeg transcode to one H.264 rendition plus poster frame, metadata stripped, duration and size caps, failure handling | P6 | M | 3 | M | H | H | Worker only | 12h | 5.4 | Old plan 3 |
| 5.6 | Moderation for video: sampled frames and audio transcription through the same fail closed pipeline | P7 | M | 4 | H | H | H | Moderation safety path | 14h | 5.5 | Old plan 3 |
| 5.7 | Caps and quotas: 500 MB and 60 s, 3 per post, 5 a day, 2 GB per user, stop uploads at 80 percent disk | P6 | M | 3 | M | M | M | Upload and rate limits | 8h | 5.3 | Old plan 3 |
| 5.8 | Web video player, processing state in the feed, and the live event when a video is ready and allowed | P6 | M | 5 | M | M | H | Community screen | 10h | 5.5, 5.6 | Old plan 3 |
| 5.9 | Offsite backup of media and a runbook for the move to Cloudflare R2 at about 300 active posters or under 50 GB free disk | P8 | M | 3 | H | M | H | Backups and runbook | 8h | 5.1 | Old plan 3 |
| 5.10 | Tests, live verification, rollback rehearsal | P6 | M | 4 | H | L | H | Test scripts | 8h | 5.1 to 5.9 | New |

### Impact analysis

| Area | What is touched | Risk | Notes |
| --- | --- | --- | --- |
| Infra | New container, Redis queue, disk growth, nginx upload path | H | Shares a 4 core server with production. Backups sit on the same disk today |
| Services | moderation.ts extended to frames and audio | H | Safety gate must still fail closed |
| Database | Migration 053 | M | Additive |
| Web | Player, processing state | M | Feed rendering changes |
| Cost | Moderation calls per video, storage | M | Old research says tens of dollars a month at first. Unverified |

### Test plan

| Type | What to test | Priority |
| --- | --- | --- |
| Upload | Cut the connection mid upload and resume without starting again | High |
| Worker | A 60 second clip transcodes inside the agreed budget at concurrency 1 without starving the API | High |
| Caps | Every cap and the 80 percent disk stop is enforced | High |
| Safety | A killed worker or a moderation failure leaves the video pending and hidden | High |
| Backup | Restore one video from the offsite copy | Medium |

### Rollback

| Scenario | Rollback action |
| --- | --- |
| Worker | Stop the media worker container. Posts with videos stay pending and hidden |
| Uploads | Feature flag disables video upload. Existing files are kept |
| Disk | Stop threshold and a cleanup runbook for orphaned partial uploads |

## Project totals

| Stage | Tasks | Build hours |
| --- | --- | --- |
| LM-1 | 8 | 43 |
| LM-2 | 10 | 60 |
| LM-3 | 7 | 41 |
| LM-4 | 7 | 52 |
| LM-5 | 10 | 90 |
| Total | 42 | 286 |

## Traceability

### From the spec to the tasks

| Requirement | Covered by |
| --- | --- |
| Solo travellers post photos and text as they travel | 2.1, 2.2, 2.6 (LM-2) |
| Other members see posts live | 2.3, 2.5, 2.6 (LM-2) |
| Live means after the automated check allows it (D2) | 2.3, 2.4 (LM-2) |
| Author sees their own post at once | 2.6 (LM-2) |
| Location delayed by default, exact only by choice (D3) | 1.2 to 1.8 (LM-1) |
| Unchecked content never shown, even in an outage | 2.4, 2.8 (LM-2), 5.6 (LM-5) |
| Video posting, self-hosted, after photos (D1) | LM-5, gated by 5.1 |
| Blog pages, sharing and consent (D4) | LM-3 |
| Confirmed visits and rewards as configuration (D4) | LM-4 |
| Server can carry it, and can recover | 1.1, 2.9, 5.1, 5.9 |

### From the earlier blog plan to this project

| Earlier plan item | Status | Where it sits now |
| --- | --- | --- |
| Phase 0 remainder (metadata stripping, blocks on reads, rate limits, closed database ports) | Done 28 Sep 2026 | Not repeated. Rate limits revisited in 2.7 |
| Phase 1 moderation (pipeline, admin screen, reporting, appeals) | Done 29 Sep 2026 | Not repeated. Extended in 2.4, 2.8, 4.5 and 5.6 |
| Phase 1b the blog | Not built | LM-3 |
| Phase 2 confirmed visits and rewards | Not built | LM-4 |
| Phase 3 video | Not built | LM-5 |

Product P9 (project documents) has no build tasks. It is delivered by LM-0 and updated at every gate.

Standing rules for every stage: verify the live database schema with \d before writing any migration. Deploy through compose only. Never run docker-compose down -v. Take a database dump before each deploy. Commit after each change with documentation. Nothing is pushed or published without Andre's explicit word.
