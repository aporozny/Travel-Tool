# Decision Log: Drift Live Media

## Decided by the Executive on 2026-11-19

| ID | Decision | Alternatives not chosen | Effect on the plan |
|---|---|---|---|
| D1 | Photos and text go live first. Video comes later and is self-hosted | Managed video service from the start. Self-hosted video with a visible delay accepted as the first release | Video is stage LM-5 behind a capacity gate. A managed service returns only as a fallback if the gate fails |
| D2 | Other members see a live post after the automated check allows it. The author sees it at once | Visible to everyone instantly and checked afterwards. Instant to connections only | The live channel fires on the allow event. Moderation stays fail closed |
| D3 | Location is delayed by default. Exact live location only if the member chooses it for that post | City level only, never exact. Exact by default | Stage LM-1 builds masking and the composer selector before anything goes live |
| D4 | New project that absorbs blog Phases 1b to 3 | A project for live media only. Live feed and photos only | LM-3 blog, LM-4 visits and rewards and LM-5 video sit in this project |

## Inherited decisions (from the blog plan, 29 Sep 2026)

| ID | Decision |
|---|---|
| H1 | Video is self-hosted and phased last. Caps of 500 MB and 60 seconds, 3 per post, 5 a day, 2 GB per user, stop uploads at 80 percent disk. Move to Cloudflare R2 at about 300 active posters or under 50 GB free disk |
| H2 | Badge wording is Visit confirmed |
| H3 | Reward shape is deferred. Built as configuration |
| H4 | Minimum age 16. No follows or direct messages on the blog at launch |
| H5 | Lawyer engagement is Andre's own action, not scheduled by engineering |
| H6 | Indonesian review runs through translation by Claude with original and English side by side |

## Open decisions for gate 0

| ID | Question | Proposed default | Needed by |
|---|---|---|---|
| D5 | Is the React Native mobile app in scope for posting? | Web first. Decide at the LM-2 gate | LM-2 gate |
| D6 | How long is a delayed location delayed? | 24 hours | Task 1.6 |
| D7 | What are the posting limits for live travellers? | Review today's limits (20 uploads an hour and 10 posts an hour per member) and raise only if real use needs it | Task 2.7 |
| D8 | What does live mean as a measurable target? | p95 under 15 seconds from post to visible for photo and text posts that moderation allows | LM-2 entry |
| D9 | Risk tolerance and timeline | Balanced risk. Normal timeline. No external deadline | Gate 0 |
| D10 | May these documents be added to docs/pm, committed, and may the old blog plan be marked superseded for Phases 1b to 3? | Yes, but only on Andre's explicit word. Nothing is pushed | Gate 0 |
| D11 | The disk is 94 percent used with 24 GB free. How should media storage be handled? | First identify what uses the 354 GB with a read only check, then choose between freeing space on this server, adding a volume, or storing media on Cloudflare R2 from the start of LM-2. Do not store media on this disk at 94 percent | Before LM-2 go live |

> D11 note 2026-11-27: STALE as of 2026-11-27: the owner cleaned the server and added several TB of disk after this was measured. Every disk, RAM, CPU, container and database figure here must be re-measured before it is used. The 94 percent and 24 GB free figures no longer hold. D11 stays open until a new baseline is read.

> D11 update 2026-11-27 (supersedes the note above): re-measured. Local disk 87 percent used, 50G free of 394G. NAS share mounted at /mnt/quantmsnas has 6.3T free. Prune would free about 39GB. D11 needs the owner to choose where media lives. See LM1-BASELINE-2026-11-27.md.

> D11 correction 2026-11-27: the owner confirmed the NAS share and all servers belong to him. Ownership is not a question. The only open point is where media lives.

> D12 (new 2026-11-28): reveal delay for delayed posts. Built as the setting LOCATION_DELAY_HOURS with 24 as a placeholder. Needs the owner to confirm or change it. LI10 interim: new places are refused on non-exact posts until the owner decides.

## Decisions made by the owner on 2026-12-03 (gate 0 approved)
- D12 DECIDED: the reveal delay is 30 minutes. Setting: LOCATION_DELAY_MINUTES, default 30.
- LI10 DECIDED: a new place on a delayed post is created after the delay ends, once moderation has allowed the post. A region-only post cannot add a new place.
- D11 DECIDED: media lives on the NAS (/mnt/quantmsnas). Reading used: all Drift media, photos and video. The storage root must be one setting so it can move later. Risk to design for: a network fault stops media, so reads must fail soft and Postgres must never use the NAS.
- D10 DECIDED yes: the PM docs go into the Drift repo under docs/pm/live-media, the old blog plan is marked superseded, and STATUS.md gets an entry.
- D5 mobile scope yes: web first. D7 posting limits yes as proposed. D8 live target yes: p95 under 15 seconds. D9 risk and timeline yes: balanced, normal.
- Push and pull request for the LM-1 code branch approved. Merge and deploy remain the owner's call.

> D11 final 2026-12-15: the owner chose the existing NAS share (about 14 TB, 5.6 TB free), in a new folder drift-media. The 50 TB drive he mentioned is not visible from the VPS and is not used. The folder is mode 700 owned by andre (uid 1000), the backend runs as uid 1000, nginx cannot read it, so the backend serves photos. The share's permissions are not to be loosened because it holds other data. A marker file in the folder makes writes fail closed when the NAS is not mounted.
