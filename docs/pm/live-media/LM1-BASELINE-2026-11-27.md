# LM-1 Task 1.1: Production baseline, re-measured 27 Nov 2026

Supersedes LM1-BASELINE-2026-11-19.md, which is stale. Measured on PMX-AndreOC01 by the owner running a read-only script. Server clock 2026-11-27 17:16 +11:00, up 2 days 23 hours.

## Disk
- Local disk /dev/sda2 ext4: 394G total, 327G used, 50G free, 87 percent used. Was 94 percent and 24G free on 19 Nov.
- The added terabytes are a network share, not the local disk: the NAS share, type cifs, mounted at /mnt/quantmsnas, 14T total, 7.4T used, 6.3T free, 55 percent.
- /var/www/drift/uploads is 4.0K. No media has ever been stored.
- Docker: images 36.36GB (12.57GB reclaimable), containers 2.97GB, local volumes 1.15GB (115.8MB reclaimable), build cache 43.28GB (39.32GB reclaimable, 0 active).
- Against the inherited rules: 50G free is at the R2 trigger (under 50GB free) and 87 percent used is above the 80 percent video stop. Pruning the build cache would free about 39GB.

## CPU and memory
- 4 CPUs, Intel Xeon E3-1220 v6 at 3.00GHz. AVX and AVX2 present. Load average 1.75, 1.34, 1.06.
- RAM 32,092MB total, 11,556MB used, 20,535MB available. Swap 4,095MB, none used.
- Only one container has a memory limit (mads-zernio-private-db, 512MiB). All others show the full 31.34GiB.
- The server is shared. 19 containers run, including gold-trader, tradingagents, n8n, hindsight, livekit, waha and several bridge agents. A video worker limited to 2 CPUs would take half the machine.

## Software
- ffmpeg 6.1.1 on the host with libx264, libx265, libvpx and libvpx-vp9.
- Drift Postgres: 15.4 with PostGIS 15-3.3. The Postgres 16 containers belong to the mads services, not Drift.
- Latest migration 049_moderation_reviewer_question.sql. Next number is 050.
- nginx client_max_body_size 15m in sites-available/drift (line 75), also 15M in sites-available/travel-tool (line 21). A backup file drift.bak-20260921b also exists.

## Database
- community_posts columns: id, author_type, author_id, body, place_id, place_name, region, country, visibility (text, not an enum), reaction_count, comment_count, is_pinned, is_hidden, created_at, updated_at, lat, lng, save_count, is_deleted, operator_id, moderation_status. No location_precision or location_visible_at yet.
- post_media rows: 0.
- Post counts measured 2026-11-27 19:24: 2 live posts (not deleted), 0 with lat, 0 with lng, 1 with a place link. Both moderation_status allowed. No coordinates are exposed today, but one post carries a place link, so the place exposure in task 1.4 is live for that post.

## What this changes
- D11 is no longer "free space or R2". There are now four options: prune cache and keep media local, store media on the NAS share, R2, or a mix.
- The NAS is a network share over CIFS. Owner confirmed 2026-11-27 that the share and everything on this server belong to him, so there is no ownership question. Risks to settle before use: a network or cable fault (one took n8n down on 11 Nov), speed for video, file permissions. Postgres must never live on it.
