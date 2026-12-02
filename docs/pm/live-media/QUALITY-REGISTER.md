# Quality Register: Drift Live Media

All results are Planned until the stage runs. Nothing has been built or tested yet.

## Approach
- Builder and reviewer are separate passes. The reviewer gets the saved diff and the actual command text.
- Every check is repeated against production after deploy, not only in a local build.
- Live API test scripts follow the existing backend/scripts naming, for example live-media-phase1-api-test.js.
- Existing community phase 0 and moderation test scripts must stay green at every gate.
- Test data is created with the seeded QA accounts and deleted afterward.

| ID | Product | Check | Method | Stage | Result |
|---|---|---|---|---|---|
| QL1 | P8 | Baseline numbers measured and saved (disk, CPU, memory, swap, ffmpeg, Postgres version, upload limits) | Read only commands on the VPS, output saved to the repo | LM-1 | Planned |
| QL2 | P1 | Every read path audited and listed | Code trace and live requests, results in the Issue Register | LM-1 | Planned |
| QL3 | P1 | Masked post returns no lat, lng, place link or region on any read path | Automated leak test against production | LM-1 | Planned |
| QL4 | P1 | Migration 050 applies to a restored copy of the live schema | Restore a dump, apply, compare | LM-1 | Planned |
| QL5 | P1 | New post defaults to delayed precision | UI check and API check | LM-1 | Planned |
| QL6 | P2 | Metadata removed from stored photos | Inspect stored file metadata | LM-2 | Planned |
| QL7 | P2 | Replaying a post request returns the same post | API test | LM-2 | Planned |
| QL8 | P3 | Event only after allowed. Never for held, blocked, pending, private, deleted or blocked viewers | API and live channel test | LM-2 | Planned |
| QL9 | P3, P7 | A moderation outage leaves the post pending and raises the stuck alert | Outage drill with the provider key removed in a test container | LM-2 | Planned |
| QL10 | P3 | Post to visible time meets the agreed target | Timed live runs, 30 or more posts, report p50 and p95 | LM-2 | Planned |
| QL11 | P3 | Live connections stay inside the memory budget | Soak test inside container limits | LM-2 | Planned |
| QL12 | P4 | Hostile title and body cannot inject markup | Security test on /blog/:slug | LM-3 | Planned |
| QL13 | P4 | Non public states return 404 | API test | LM-3 | Planned |
| QL14 | P4 | Consent off by default, stored with wording version and hash | API and database check | LM-3 | Planned |
| QL15 | P5 | Only real ticketed or confirmed orders confirm a visit | State mapping tests | LM-4 | Planned |
| QL16 | P5 | Weekly reward cap holds | Repeat posting test | LM-4 | Planned |
| QL17 | P6 | Upload resumes after a cut connection | Interrupt and resume test | LM-5 | Planned |
| QL18 | P6 | 60 second clip transcodes inside budget at concurrency 1 without starving the API | Benchmark with API latency measured during the run | LM-5 | Planned |
| QL19 | P6 | All caps and the 80 percent disk stop are enforced | Cap tests | LM-5 | Planned |
| QL20 | P6, P7 | Killed worker or failed video check leaves the video pending and hidden | Kill test | LM-5 | Planned |
| QL21 | P8 | One media file restored from the offsite copy | Restore drill | LM-5 | Planned |
| QL22 | P9 | Every task traces to a product and every product has criteria | Document check at each gate | All | Planned |
| QL23 | All | Backend and web type check clean. Existing test suites green | npm run build, tsc --noEmit, existing test scripts | All | Planned |

## Notes
- Type check and test commands follow the Discovery Engine register: npm run build for the backend, tsc --noEmit for the web.
- Deploy gotcha from the Discovery Engine register: a rebuild through compose ships changes, a restart does not.
