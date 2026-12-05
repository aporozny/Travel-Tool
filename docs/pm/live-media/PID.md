# Project Initiation Documentation (PID)
## Project: Drift Live Media

| | |
|---|---|
| **Project name** | Drift Live Media |
| **Date** | 2026-11-19 |
| **Version** | 1.0 draft for gate 0 |
| **Executive / Senior User** | Andre (product owner) |
| **Senior Supplier** | Claude (AI development) |
| **Method** | PRINCE2, tailored for solo owner and AI team delivery, same tailoring as the Drift Discovery Engine PID |
| **Status** | Stage 0 (initiation) complete. Waiting for the gate 0 decision from the Executive |

## 0. Project brief in one page

Drift is for solo travellers who post photos and videos of their trip as it happens. Today the community feed takes photos and text, strips photo metadata, and runs every post through automated moderation. It has no live delivery to the feed (messages and the app shell poll every 8 to 15 seconds and the feed has no live channel), no video, no blog pages, and no control over how much of a traveller's location a post reveals.

This project adds live posting on the existing Drift stack. It also absorbs the unbuilt parts of the earlier blog plan (Phases 1b, 2 and 3 in TRAVELLER-BLOG-IMPLEMENTATION-PLAN.md), so one project owns blog, live feed, confirmed visits and video.

Four Executive decisions were made on 2026-11-19 and shape this plan:

1. Photos and text go live first. Video comes last and is self-hosted, as already decided.
2. Other members see a live post after the automated check allows it. The author sees it at once.
3. Location is delayed by default. Exact live location only if the member chooses it for that post.
4. This is a new project that absorbs blog Phases 1b to 3.

## 1. Project definition

### Background
Drift (drifttravel.app) is a safety focused community for solo travellers. The community feed, photo upload, post reactions and comments, blocking, rate limits and a full moderation pipeline (rule check, optional OpenAI, Claude, admin review, reporting, appeals) already exist. Trip Mode already records live location for safety. The server is one VPS running Docker Compose with Node, Express and TypeScript, Postgres with PostGIS, Redis and nginx behind a Cloudflare tunnel.

### Why not Immich
Immich was reviewed on 2026-11-18 as a possible media store. It is a private photo library for a household or small group. Accounts are created by an admin. It has no public feed, comments or posting model. It is licensed AGPL-3.0, so modifying it and offering it to members would oblige Drift to publish those changes. It is kept as a reference for upload, thumbnail and job queue ideas only. No Immich code is copied.

### Objectives
1. A member can post a photo or text and other members see it within seconds of the automated check allowing it. Proposed target: p95 under 15 seconds. Needs Executive confirmation (decision D8).
2. No post reveals more location than its author chose. Target: zero exact location leaks across every read path, proven by an automated test.
3. Unchecked, held or blocked content is never shown to another member, including during a moderation outage.
4. Members can write a longer post that becomes a public, shareable page, with separate consent for Drift to feature it.
5. Posts about places a member really visited can carry a Visit confirmed badge.
6. Members can post video, processed on Drift's own server inside agreed caps, appearing after processing and moderation.
7. Every stage is documented well enough to rebuild from scratch, and the Drift runbook is kept current.

### Scope
**In scope:** backend routes and services for upload, live channel, location masking, blog pages, visit confirmation, rewards as configuration, video upload and processing, moderation extension, nginx changes, web app changes, tests, backups for media, project documents.

**Out of scope:** the React Native mobile app (open decision D5), follows and direct messages on the blog (decided out at launch), operator billing, any change to booking, flights or stays, paid vendors not approved by the Executive, the legal review itself (Andre's own action).

### Assumptions
- Web first. Members post from the web app, including on a phone browser.
- Balanced risk tolerance and a normal timeline with no external deadline. Needs confirmation (decision D9).
- The server facts in the 20 Sep 2026 research were re-measured on 2026-11-19 (LM1-BASELINE-2026-11-19.md). CPU and memory are better than assumed (AVX and AVX2, 32 GB RAM). Disk is much worse: 24 GB free at 94 percent used, against about 122 GB free in the research. See issue LI12 and decision D11.
- Costs for moderation and storage quoted in the old research are unverified.

### Constraints
- One server shared by production and this work.
- Moderation fails closed. A stuck check means a hidden post, never a visible one.
- Nothing is pushed or published without Andre's explicit word.
- Minimum member age 16 and no follow or message surface on the blog at launch, both already decided.

## 2. Business case (summary)

| Option | Result |
|---|---|
| Do nothing | Members cannot post as they travel and see others do the same. The feed has no live updates. No public pages for search or sharing. Core promise of the product stays unmet |
| Use Immich as the media store | Rejected. Wrong product shape and AGPL obligations |
| Managed video service from the start | Rejected by the Executive on 2026-11-19. Kept as the fallback if the capacity gate in task 5.1 fails |
| **Build on the existing stack in stages** | **Recommended and approved in principle.** Reuses moderation, uploads, rate limits, Redis, nginx and the media rules already in place |

**Cost.** Build effort is estimated at 286 hours of AI development across 5 stages and 42 tasks (see STAGE-PLANS.md). Running cost grows with use: moderation calls first, then storage. The 20 Sep research put these at tens of dollars a month at first and about US$12 a month of R2 storage at 1,000 posters. Those figures are unverified and will be re-checked at the capacity gate.

**Benefits.** Live posting is the product's central promise for solo travellers. Public blog pages give search and sharing reach for the launch marketing. Confirmed visits strengthen the community trust that Drift positions as its edge. Location controls and fail closed moderation protect members and Drift.

**Dis-benefits.** More surface to attack and moderate. More server load. Video uses disk and CPU on the shared server. A real time feature raises the stakes of any moderation outage.

**Benefit measures.** Post to visible time. Number of exact location leaks found (target zero). Number of unchecked items shown (target zero). Moderation cost per post. Blog page views and share actions. Cost per processed video. Baselines are taken in task 1.1.

## 3. Project approach
- Build in house on the current stack. No new vendor without Executive approval.
- Photos and text first. Video last and gated on a measured capacity check.
- New features ship dark behind environment flags, are verified on production, then switched on at a stage gate.
- Every stage has a builder pass and a separate reviewer pass. The reviewer receives the saved artifacts and the actual command text, not only a summary. This is Andre's standing requirement.
- Schema before code. The live database schema is checked with \d before every migration, because earlier bugs came from columns that did not exist.

## 4. Project management team and roles

| Role | Who | Responsibilities |
|---|---|---|
| Project Executive | Andre | Owns the business case. Approves each stage gate. Decides tolerances and open decisions |
| Senior User | Andre | Accepts products against the quality criteria. Confirms what live means for members |
| Senior Supplier | Claude (AI) | Designs, builds, tests and documents |
| Project Manager | Claude (AI) acting under the Executive | Plans stages, keeps registers, raises exception reports |
| Project Assurance | Andre, the automated tests, and a separate reviewer agent | Checks the diff, runs acceptance, challenges the plan |
| Counsel | Andre's own lawyer | Terms, privacy policy, age and consent wording. Not scheduled or chased by this project |

## 5. Stage plan structure

| Stage | Content | Effort | Duration estimate | Status |
|---|---|---|---|---|
| LM-0 | Initiation. This document set | n/a | done | Awaiting gate 0 |
| LM-1 | Safe foundation: measure, map location exposure, build location privacy | 43 h | about 1 week | Not started |
| LM-2 | Live photo posting: fast upload, live channel, live feed, go live gate | 60 h | about 1.5 weeks | Not started |
| LM-3 | Blog pages, sharing and consent (old plan Phase 1b) | 41 h | about 1 week | Not started |
| LM-4 | Confirmed visits and rewards (old plan Phase 2) | 52 h | about 1.5 weeks | Not started |
| LM-5 | Self-hosted video (old plan Phase 3) | 90 h | about 3 weeks | Not started |
| **Total** | | **286 h** | **about 8 weeks of build** | |

Duration does not include Executive review time, counsel turnaround or time spent waiting on decisions. Details are in STAGE-PLANS.md.

Why this order. Location privacy comes first because a live feed with leaky location is worse than no live feed. Live photos come next because they are the core promise and carry the least server risk. Blog and visits reuse that base. Video is last because the server transcodes at about 0.66 times real time per the research, so it needs its own capacity gate.

## 6. Project controls

### Stage gates
Each stage ends with an End Stage Report and a Next Stage Plan. The Executive says go or no go before the next stage starts. This matches Andre's standing way of working: explicit go or no go gates between phases.

### Tolerances

| Area | Project tolerance | Stage tolerance |
|---|---|---|
| Time | Plus 20 percent of the total estimate | Plus or minus 20 percent of the stage estimate |
| Cost | No new paid vendor. Running cost watched at every gate | Any new monthly cost goes to the Executive |
| Scope | The 5 stages and 9 products are fixed | Any new product is a change request |
| Quality | No known failing test at any gate | Same |
| Risk | Any new High risk goes to the Executive before work continues | Same |
| Benefit | Live target, zero leaks, zero unchecked items shown | Same |

### Reporting
- Highlight report at the end of each working session by updating PROGRESS.md. The session ritual stays: read PROGRESS.md at the start of a Drift session and continue from there.
- Exception report to the Executive as soon as a tolerance is forecast to be broken.
- Registers reviewed at every stage boundary.

### Change control
Issues, requests for change and off-specifications go in the Issue Register. The Executive decides. No change to scope, a decision or a tolerance without a recorded decision. Existing documents that this project supersedes are marked, never silently edited.

### Configuration management
- Code in git. One branch per stage. Commit after every meaningful change with documentation. Nothing pushed without Andre's word.
- Migrations numbered from 050 (the last existing one in the repo is 049).
- Deploy only through docker-compose (hyphenated, version 1). Never docker run for managed services. Never docker-compose down -v.
- Any script that touches data is committed to the repo before it counts as done.
- Documents live in docs/pm alongside the Discovery Engine documents.

### Quality management approach
- Each product has a description with quality criteria (PRODUCT-DESCRIPTIONS.md).
- Each stage has a test plan (STAGE-PLANS.md) and results are logged in the Quality Register.
- Live API test scripts follow the existing backend/scripts naming style.
- Existing suites (community phase 0, moderation) must stay green at every gate.
- Every claim of done is backed by a live check on production, not only a passing build.

### Risk management approach
Likelihood and impact are rated H, M or L. Each risk has an owner and a response. The register is reviewed at each stage boundary and new High risks are raised at once. See RISK-REGISTER.md.

### Communication
Andre and Claude work in direct sessions. Gate decisions, open decisions and exceptions are written into the registers so a later session can pick them up cold.

## 7. PRINCE2 principles and themes: how they are applied

| Principle | Application |
|---|---|
| Continued business justification | Business case rechecked at each gate. The capacity gate in 5.1 can stop video |
| Learn from experience | LESSONS-LOG.md starts with this project's first lesson and the earlier Drift lessons |
| Defined roles and responsibilities | Section 4 |
| Manage by stages | Five delivery stages with gates |
| Manage by exception | Tolerances in section 6 |
| Focus on products | Nine products with quality criteria |
| Tailor to environment | One owner, AI team, one shared server, no formal board |

| Theme | Where it lives |
|---|---|
| Business case | Section 2 |
| Organisation | Section 4 |
| Quality | Section 6 and QUALITY-REGISTER.md |
| Plans | STAGE-PLANS.md |
| Risk | RISK-REGISTER.md |
| Change | ISSUE-REGISTER.md and DECISION-LOG.md |
| Progress | Gates, tolerances and PROGRESS.md |

## 8. Gate 0 request

The Executive is asked to:
1. Approve this PID and the five stage plans.
2. Answer the open decisions D5 to D9 in DECISION-LOG.md or accept the proposed defaults.
3. Confirm that the documents may be added to docs/pm and committed, and that the earlier blog plan may be marked as superseded for Phases 1b to 3.

Nothing has been built, changed in the repo, committed or pushed.
