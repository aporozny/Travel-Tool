# Drift Live Media: PRINCE2 project pack

Written 2026-11-19. Status: awaiting gate 0 approval. Nothing has been built, committed or pushed.

Read in this order:
1. PID.md (brief, business case, roles, controls, gate 0 request)
2. PRODUCT-DESCRIPTIONS.md (nine products and their quality criteria)
3. STAGE-PLANS.md (five stages, 42 tasks, ratings, tests, rollback, traceability)
4. RISK-REGISTER.md
5. QUALITY-REGISTER.md
6. ISSUE-REGISTER.md
6a. LM1-LOCATION-EXPOSURE-AUDIT.md (task 1.2 result, 2026-11-19)
6b. LM1-BASELINE-2026-11-19.md (task 1.1 result, production measurements)
7. DECISION-LOG.md (decisions made and open decisions D5 to D10)
8. LESSONS-LOG.md

## LM-1 progress 27 Nov 2026
- 1.1 baseline done (re-measured 27 Nov). 1.2 audit done.
- 1.3 migration 050 and 1.4 read-path masking built on local branch lm1-safe-foundation in the read-only clone. Not pushed. Not applied to production. The migration must wait for 1.5 to set location_visible_at.
- 1.7 leak test written (13 tests). Real Postgres matrix passed for stranger, author and signed-out viewers. 4 other suites fail without a database or Redis, same on unchanged main.
- Still open: LI10 (new place on delayed posts is searchable at once, memberPlaces.ts) and 1.5, 1.6, 1.8.
- 1.5 built 28 Nov 2026 on the same local branch: post create accepts locationPrecision (default delayed), reveal time from LOCATION_DELAY_HOURS (24 placeholder), a new place is refused on non-exact posts until LI10 is decided, and the web composer has a selector. Mobile app unchanged. 59 tests pass across the touched suites, web type check and production build pass. Not visually checked in a browser. Not pushed.
- Next: 1.6 wording and delay confirmation (D12), 1.8 deploy dark and rollback rehearsal. Migration 050 may now be applied together with this code, never before it.
