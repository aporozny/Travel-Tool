# LM-1 Task 1.2: Location exposure audit

Date: 2026-11-19. Method: read only trace of the Drift repo (main at 4c21ab5). No production request was made and no live data was read. Anything that depends on live data is marked.

## Result in one line
Three post read paths return exact post coordinates today. Two of them work without logging in. The web app leaves those values empty, but the API accepts and stores them from any client, so the exposure is real for any API client and certain to matter once live posting sends location.

## Every reader of community_posts
A search of all backend source found these files. Nothing else reads posts.

| Path | File | What it returns about location | Login needed | Verdict | Action |
|---|---|---|---|---|---|
| GET /community/feed | routes/community.ts, selects at lines 138 and 139 | cp.lat, cp.lng, region, place name and category | Yes | Exposes exact coordinates | Mask in task 1.4 |
| GET /community/discover | routes/community.ts, selects at lines 219 and 220 | cp.lat, cp.lng, region, place name and category | No (optional login) | Exposes exact coordinates to anyone | Mask in task 1.4. Highest priority |
| GET /community/posts/:id | routes/community.ts, select cp.* | All post columns including lat and lng, plus place name, place address, category | No (optional login) | Exposes exact coordinates to anyone | Mask in task 1.4 |
| Member profile posts list | routes/community.ts around line 790 | Region only. No lat, lng or place | Yes | Region only | Region must follow the precision rule |
| Recommendations | services/recommendations.ts around line 596 | Venue latitude and longitude from places_cache plus a count of distinct authors who posted at the venue | Yes | Venue location, not post location, but see issue LI10 | Decide in task 1.4 |
| Member places | services/memberPlaces.ts | Creates a new venue at the point the poster picked. It is searchable at once | Yes | A post made from where the member stands publishes that spot immediately | Decide in task 1.4. See LI10 |
| Moderation admin | services/moderationAdmin.ts | Admin only | Admin | No change | None |
| Moderation service | services/moderation.ts | Updates moderation status only | Internal | No change | None |
| Trips router | routes/trips.ts | Comment only. Does not read posts | n/a | No change | None |

## Other surfaces reviewed
| Surface | Finding | Verdict |
|---|---|---|
| Web composer (CommunityScreen.web.tsx, lines 578 to 594) | Sends region, media, visibility and either a place id or a new place with its own lat and lng. It never sends a top level lat or lng for the post | The post lat and lng columns are empty for web made posts today |
| API post create (createPostSchema and the insert) | Accepts optional lat and lng and stores them in community_posts | Any non web client can store exact coordinates |
| Web client reads | Nothing in web/src reads a post lat or lng | The client ignores the values the API sends |
| Trip Mode nearby (routes/members.ts and utils/geoPresence.ts) | Only members with Trip Mode on appear. Distance is rounded to the nearest whole km. Presence expires after 24 hours | A separate consented feature. Not changed by this project |
| Uploaded photos | Re-encoded with sharp, which removes metadata (read in the earlier review) | No GPS in stored photos |
| Search and notifications | Neither route nor service reads community_posts | No exposure |

## Not yet known (needs the live server)
- How many live posts have a non empty lat or lng. This decides whether the exposure is current or only possible. Task 1.1 collects it.
- The live enum values for visibility. The SQL refers to a members value that the migration enum may not have (issue LI3).

## What this changes in the plan
- Task 1.4 gets a specific list: feed, discover, post detail, profile posts list, and the place link and venue creation path. The live channel payload carries ids only, so it adds no new exposure.
- Task 1.4 also masks the cp.lat and cp.lng selects even for posts that have no precision set yet, because discover and detail are public.
- No scope or effort change. The 12 hour estimate for 1.4 stands.
