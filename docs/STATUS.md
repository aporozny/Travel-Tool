# Drift: current status

Last updated: 30 Dec 2026. This is the single source of truth. Update it whenever a decision is made or work finishes. Written from the Claude Code side plus the claude.ai ad-copy document; items marked **(unverified)** came from memory or documents not re-checked.

## Launch

Drift is launching worldwide.

### Deployed and verified
- Location history purge job: Trip Mode location history deleted 7 days after it is recorded (PR #9; migration 035).
- Privacy policy and terms say 7-day retention (PR #10).
- Consent banner: Meta Pixel loads only after Accept; privacy policy updated for worldwide use incl. EEA/UK rights, legal bases and transfer safeguards (PR #11).
- Fonts self-hosted, no Google Fonts requests (PR #12).
- `deploy/deploy-web.sh` one-command website deploy (PR #13). Its first run on the VPS has not been done yet.
- Safety Line tested end to end several times by the owner; works.
- Uptime check "Drift places health" on `/health/places`, with email and SMS alerts. A $50 monthly Google billing alert exists.

### Open
- A lawyer should review the privacy and terms page, including the EU/UK rights wording and the seller-of-travel position.
- `TERMS_VERSION` in `backend/src/routes/auth.ts` is still `terms_of_service_v0.2` although the Terms changed.
- Cause of the earlier Cloudflare 530 outage was never found.
- Old backups `web/dist.bak-4nov` and `web/dist.bak-5nov` on the VPS can be deleted.
- CI was failing on 2 lint errors **(unverified, check)**.
- Later: scan Safety Line call transcripts (`sos_ai_calls`) with a local script once there is real call volume. Do not send transcripts to a third-party session store (privacy).

## Live media (photos and video posted as members travel)

PRINCE2 project "Drift Live Media", pack in `docs/pm/live-media/`. It absorbs the unbuilt blog phases 1b, 2 and 3.

### Decided (owner, 3 Dec 2026)
- Photos and text go live first. Video comes later and is self-hosted.
- Other members see a post once the automated moderation check allows it. The author sees it at once.
- Location is delayed by default (30 minutes, setting `LOCATION_DELAY_MINUTES`). Exact location only if the member chooses it for that post. A new place on a delayed post is created after the delay.
- Media is stored on the existing NAS share (CIFS, about 14 TB, 5.6 TB free on 15 Dec 2026), in a new folder `drift-media` under the mount `/mnt/quantmsnas` on the VPS. The Postgres data never goes on it. The owner chose this on 15 Dec 2026. A separate 50 TB drive the owner mentioned could not be seen from the VPS and is not used.
- The share and the folder are mode 700 owned by `andre` (uid 1000). The backend container runs as user `node` (uid 1000) and can use the folder. Nginx (`www-data`) cannot, so the backend serves `/uploads/` itself. Do not loosen the share's permissions: it also holds other data.
- Web first, mobile later.

### Deployed
- Stage LM-1 (safe foundation) went to production on 15 Dec 2026: migration 050, location masking on every read path, post create with a location setting, web composer selector, deferred new-place job. Checked on the live site: a delayed post shows no region, place or coordinates to an anonymous visitor, and an exact post shows its region and place at once. A delayed post's new place (Garden Villa) appeared 30 minutes later, region and place together, and the backend log showed Pending places: created 1. Steps and rollback: `docs/pm/live-media/LM1-DEPLOY-RUNBOOK.md`.
- Lesson: `docker compose up -d --build backend` recreated the Postgres container (data was safe on its volume) and left the new backend under a temporary name. Fixed with `docker rename`. Check `docker ps` after every backend rebuild.
- Stage LM-2 step 1 (storage on the NAS) is deployed and checked live on 15 Dec 2026: new photos land in the NAS folder drift-media, the address answers 200 with the right headers. Not checked live: the "storage unavailable" message and the 10 minute idle test (both covered by unit tests only). Two old test photos remain in /var/www/drift/uploads and now answer 404. The owner will clear test data later.
- Stage LM-2 step 1 (storage on the NAS), design: photo storage moved behind one service (`backend/src/services/mediaStorage.ts`) with the folder set by `UPLOAD_DIR`. With `MEDIA_REQUIRE_SENTINEL=true` a marker file `.drift-media-ready` must exist in the folder, so an unmounted NAS can never fill the local disk: uploads answer 503 instead. The backend serves `/uploads/` (`backend/src/routes/media.ts`) and nginx proxies to it. Deploy steps and rollback: `docs/pm/live-media/LM2-DEPLOY-RUNBOOK.md`.
- Stage LM-2 task 2.1 (faster photo upload) is deployed and checked live on 15 Dec 2026: the web sends the raw file to POST /api/v1/community/upload-image (up to 10 MB, 120 second timeout, progress shown), the backend makes a web size (longest side 2048) and a thumbnail (longest side 400), strips metadata, and saves both on the NAS. The feed shows thumbnails in multi-photo grids. The old base64 route stays as a rollback. Live check: one upload through the new route answered 201 and put both files on the NAS, and the thumbnail loaded from the live site. Not checked live: a large photo resized to 2048 (covered by unit tests). The 03:14 test photo used the old route because the browser page was open from before the deploy. Steps and rollback: `docs/pm/live-media/LM2-DEPLOY-RUNBOOK.md`, section 2.1.

### Built, in pull request, not deployed
- Stage LM-2 task 2.2 (safe retry of a post): the composer makes one request ID per post and sends it on every retry (`clientRequestId`). Migration 051 adds a nullable `client_request_id` column to `community_posts` and a partial unique index on author and ID. A retry of a saved post returns that post with HTTP 200 and creates no second post, place, photo link or moderation run. Two identical requests at once make one post. Posts sent without an ID work as before. Tests use mocks, so the unique rule itself is proved by reading the migration and checked live at deploy. Steps and rollback: `docs/pm/live-media/LM2-DEPLOY-RUNBOOK.md`, section 2.2, and `docs/pm/live-media/LM2-ROLLBACK-051.sql`.

### Open
- Not started yet in LM-2: live channel, moderation hook for live posts, posting limits, soak test, go-live gate. Video is later.
- Local VPS disk was 88 percent used with 48 GB free on 15 Dec 2026. Do not put media on it.

## Flights (Duffel)

Full guide (how it works, fixing, deploying, rebuilding): `docs/DUFFEL-FLIGHTS.md`.

### Built, in pull request, not deployed (30 Dec 2026)
- Airport search by city or name; included bags and refund/change rules; extra bags and seats at checkout; traveller cancellation; no retry after an order fails with a 500, 502 or lost connection (it could book twice).
- Needs migration 052 before the backend is deployed.
- Not run against Duffel or a real database. Flights stays hidden on the live site.

### Decisions (made while building, owner to confirm)
- Extras are sold at Duffel's price plus the markup percentage, at least 2.00 more per paid item.
- On cancellation the owner refunds the airline's amount by hand; Drift keeps its booking fee.

### Open
- Ask Duffel whether this account can use Payment Intents with a live key (their docs say no new customers), and about Stays access (403).
- Is the 12% markup on SYD, MEL and BNE to DPS intended? It overrides the global 8%.
- Check keeping the booking fee against Australian Consumer Law.
- Decide fees and refunds for booking changes (not built).
- Add Duffel's legal notices and traveller device headers; hide Duffel's cost prices in the extras response.
- Run live test checkout E-061 to E-065.

## TripGic (flights, hotels and other products)

Sandbox only. Base `https://serviceapi.tripgic.com`, headers `apikey` + `secretecode`. Docs: https://developer.tripgic.com (portal launched 2026-11-15; changelog has no change list). On 23 Nov TripGic said the sandbox balance was topped up, and asked for a screenshot of the `/hotel/cancel-booking` error.

Test plan: `docs/pm/TEST-AND-ACCEPTANCE-PLAN-TRIPGIC.md`.

### Left to test (hotels and flights)
- F-20 flight ticketing with a funded wallet. Then read TripGic's real "ticketed" wording and tighten `backend/src/services/tripgicStatus.ts`.
- H-13 hotel confirmed with a funded wallet.
- Cancel re-test on a fresh hold. Our request matches their doc (`member_id`, `tracking_id`, `reason`), so the failure is not a field-name problem. Capture the logged `TripGic cancel failed for <id>:` reason for TripGic. (Logs had rotated on 23 Nov; a new attempt is needed.)
- Move test dates forward (plan uses 15 Nov 2026, now past).
- Manual browser tests: F-10, F-12, F-14 to F-17, F-19, F-22, H-10, H-11, H-14, O-02, O-06, O-07, R-01 to R-08. R-09 never exercised. O-04 needs customer payments.
- Hotel endpoints not used yet: `/hotel/get-hotel-details`, `/hotel/cancellation-policy`, `/hotel/rooms-price-comparison`.

### Launch gates for booking
Stripe card payment before supplier booking plus a refund path; USD vs AUD decision; TripGic per-transaction fee ($2 to $10) in the markup (rule today: 8%, min $5, max $150); legal review; support process; alerts (low wallet, failed ticketing); rollback by unsetting `TRIPGIC_PAYMENT_MODE`. Until then booking is admin-only.

### Other TripGic products (assessed from docs on 23 Nov, endpoint details not yet read)
Same auth and same search, validate, update travellers, create booking pattern as ours.
- Best fit: eSIM (13 endpoints), Activity (6), Transfer (6). Also useful: Bookings API (`/booking-list`, `/booking-details`, `/booking-processing-verify`, `/reports/service-status`).
- Good fit with care: Travel insurance (5; regulated in Australia), Car rental (6).
- Medium: Visa (11), Tour package (11). Low: Train (9), Business lounge, Fast track, Meet and greet (5 each).
- Suggested order: finish hotel and flight testing, then eSIM, Transfer, Activity.

## Marketing and ads

Meta (Facebook and Instagram) account exists; TikTok account exists; Buffer is dropped. No ads have run yet. No TikTok pixel on the site; if added it must wait for the banner's Accept.

Source: claude.ai artifact "Drift Ad Copy: Deals, Safety, Share Everywhere" (26 Oct 2026), based on the "Drift Launch Plan" doc of 12 Oct 2026 (not yet read). Other claude.ai items not yet read: task "Drift Social Automation Design" (14 Nov), artifact "Drift Meta Ads" (21 Nov).

- Three ad sets for Australia, ages 21 to 45 cold: Set 1 "Travel smarter, spend less" (sign-ups); Set 2 "Travel safer" (ads 2A to 2C use features that work today: free SOS, emergency contacts, emergency numbers for 30+ countries); Set 3 "Post once, share everywhere".
- On hold: ad 2D (needs Safety+ missed-check-in alerts, not built); Set 3 (needs blog-to-socials sharing, not built); any "cheaper" or "save X%" ad (no member rates exist).
- Budget split while Set 3 is on hold: solo traveller ads 30%, Set 1 40%, Set 2 30%. Review after 7 days; pause anything over twice the average cost per sign-up.
- Needed before launch: two landing pages (deals; safety with the "not an emergency service" line); upload the member email list to Meta for exclusions; visuals 1080x1080 and 1080x1920.
- Retargeting audiences built from site visits will be small because the Pixel counts only visitors who accepted the banner.
- Rules: see `CLAUDE.md` (brand and ad rules).

### From the claude.ai chats (Oct to Nov 2026, relayed by the owner, not re-checked)
- Ad images exist: claude.ai Design file "Drift Meta Ads" (7 artboards: square for 1A, 2A, 2C and solo travellers; story for deals, free SOS and solo travellers). Text and graphics only, no place names. Needs export as PNG and upload in Ads Manager.
- Suggested starting budget about A$20 a day: A$8 set 1, A$6 solo travellers, A$6 safety. Campaign objective Leads, conversion event CompleteRegistration.
- **Fix before paying for ads:** the homepage testimonial is from "Andre" about a Nusa Penida dive operator. A founder review shown as a member review is a fake-review risk under Australian Consumer Law, and it names a place. Replace it with a real member quote or label it as from the founder.
- **Pixel check:** in Meta Events Manager use Test Events on drifttravel.app and confirm PageView and CompleteRegistration appear (accept the banner first, or nothing fires). If CompleteRegistration is missing, it must be added to the sign-up code.
- Meta Business Suite checks: Facebook Page and Instagram connected, ad account with a card, drifttravel.app domain verified.
- New sign-up alert (email and WhatsApp per sign-up, daily total at 8pm) is half done: n8n's database login points at a dev pipeline database, not Drift's, so n8n cannot see Drift sign-ups yet. Needs a read-only look at Drift's user table and a new n8n database login.
- Social posting hub (brand posts, n8n) as of about 30 Oct: nothing has posted yet. Blockers: expired Gmail login in n8n; Facebook cannot post automatically (Meta refused app access to the Drift Travel page, so it is an assisted channel); X login for @drifttravelau not created in n8n; one test row in the Drift posts table is marked `publish_failed` and needs setting back to `approved`. Instagram, LinkedIn, Threads, Bluesky and Pinterest not started.
- **Security:** a Facebook access token was pasted into a chat on 29 Oct. It must be revoked (remove the app connection or generate a new token).
- This hub posts Drift's own brand content. The member feature (share a Drift blog post to their own socials) is a separate build, not started.
- n8n (n8n.quantms.com.au) ran on the server that also hosts Drift (PMX-AndreOC01) and went down on 11 Nov because of a cable fault. Check that its tunnel and containers are up before relying on any n8n alert.

## Product plan (from claude.ai docs, not re-checked against the code)

Sources, all in claude.ai Artifacts: "Drift Launch Plan: Free Community, Paid Safety" (12 Oct 2026), "Drift Travel Agent Design" (12 Oct), "Social Posting Hub: PRINCE2 Project Pack" (6 Nov, last change record 29 Oct), "Drift Privacy & Terms Draft" (31 Aug), "Trip Mode QA Plan" (2 Sep). The older "drifttravel.app" claude.ai Project holds four chats from June and July and has no instructions or files.

### Free vs paid (decided 12 Oct)
- Free: community, Explore, search, messaging, AI travel agent, SOS button, emergency numbers (56 numbers, 30+ countries), 1 emergency contact, manual check-ins.
- **Drift Safety+, A$50 a month or A$450 a year** (decided; the doc itself says this is far above competitors such as Life360 Gold at A$15.99): scheduled check-ins with automatic alert if missed, escalation ladder (you, then contacts by email and SMS, then embassy details), live location for family, trip plan watch, Get me home, SMS alerts, unlimited contacts. Fully automated, no human monitoring centre at launch.
- Ideas listed in the plan to make the price hold: cover up to 4 travellers per plan, 7-day trial, a founding-member price (for example the first 500 at A$29 a month), a human monitoring layer later. Open questions still unanswered in the doc: group cover or single, trial or none, founding price, GST registration and ABN for Stripe, which lawyer.
- The planned launch date was 5 Nov 2026 (free signup and Safety+ together). That date has passed; free signup is open, Safety+ is not live.
- Build workstreams: A harden (secrets, key rotation), B open signup (waitlist gate removed, Turnstile, rate limits), C Safety+ engine (separate `traveller-worker` container, missed check-in scheduler, 60 second loop), D Stripe subscriptions (Checkout, webhook, `requireSafetyPlus`), E legal, F launch. **Whether C and D are built is not confirmed here; check the code.** The missed check-in scheduler was called the biggest build item and "does not exist yet" as of 12 Oct; the ad copy of 26 Oct still treats it as unbuilt.
- **Conflict to resolve:** the plan keeps location history 48 hours (free) and 30 days (Safety+). We set a flat 7 days for everyone on 23 Nov (PR #9 and #10). Decide which is right and make the code, the privacy policy and the plan agree.

### Ask Drift (AI travel agent), designed but not confirmed built
In-app chat, web first. Jobs: destination ideas from Drift's place catalog, and a stopover calculator. Emergency keyword check runs before the AI; visa, entry and medication rules are never stated as fact (links to official sites). Claude Sonnet via the Anthropic API, about US$0.10 per conversation, limits of 40 messages per member per day and a US$10 a day overall cutoff. Free during the beta. Launch blockers named in the doc: Google Maps Platform terms on sending Places content to an AI and on how long the places cache keeps data (the current cache may already break the terms); legal advice on misleading-conduct risk (ACL s18); a sourced list of emergency numbers per country; confirm signup enforces 18+.

### Social Posting Hub (brand posts via n8n), decisions
Gate 0 approved 29 Oct: brands Drift, The Pasta Lab Osteria, Tapasita, fullcb.com.au; build Facebook and X first; Reddit is an assisted channel. Decision D7 (29 Oct): Drift Facebook runs as an assisted channel (the workflow emails the approved text and the owner posts it by hand) because Meta access to the Drift Travel Page could not be set up. X posting costs about US$0.015 per post and US$0.20 per post with a link (every Drift draft has a link); no X credits bought and not approved to spend as of 29 Oct. Standing rule restated: confirm the plan before executing.

## Planned, not built
- Safety+ (family alerts on a missed check-in).
- Blog post sharing to connected social accounts (Facebook and Instagram need business or creator accounts; TikTok needs approval; X charges for API posting).
- Member rates on flights, hotels and activities.
