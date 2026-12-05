# LM-1 Task 1.1: Production baseline

> STALE as of 2026-11-27: the owner cleaned the server and added several TB of disk after this was measured. Every disk, RAM, CPU, container and database figure here must be re-measured before it is used.

Measured by Andre on the VPS on 2026-11-19 at 17:23 AEDT using lm1-baseline.sh (read only). Source: his pasted output.

## Results

| Item | Measured | Compared with the 20 Sep 2026 research |
|---|---|---|
| Disk (one filesystem, /dev/sda2, holds the OS, Docker volumes, uploads and backups) | 394 GB total, 354 GB used, **24 GB free, 94 percent used** | Research said about 122 GB free. Now 24 GB |
| Uploads folder (/var/www/drift/uploads) | 4 KB, empty | No photo has ever been uploaded in production |
| CPU | Intel Xeon E3-1220 v6, 4 cores, 3.0 GHz. **AVX and AVX2 present** | Research said no AVX. That is not true of this host |
| Memory | 32 GB total, 21.7 GB available, 4 GB swap unused | Better than assumed |
| Load at measurement | 1.55 on 4 cores. One other container was using about 94 percent of a core | Shared server, other workloads compete for CPU |
| Container memory limits | None set (every container shows the full 29.43 GiB as its limit) | The media worker will need explicit limits |
| ffmpeg | 6.1.1 with libx264, libx265, libvpx and libvpx-vp9 | Matches |
| PostgreSQL | 15.4 (postgis/postgis:15-3.3 image) | Earlier notes said 16. They were wrong |
| Backend and Redis memory | Backend 45 MiB, Postgres 51 MiB, Redis 35 MiB | Very light |
| Posts | 2 live posts, both allowed. 0 with lat. 0 with lng. 1 with a place | The location exposure is in the code but affects no live data today |
| Media rows | 0 | No photo posts exist yet |
| community_posts columns | Already has place_name, country, is_pinned, is_hidden alongside the columns the code reads. visibility is a plain text column, not an enum | The visibility enum question (LI3) is resolved |
| Latest migration file | 049_moderation_reviewer_question.sql | Next migration is 050 |
| nginx upload limit | client_max_body_size 15m on the drift site | Photos near the 20 MB cap cannot pass today. A base64 photo over about 11 MB fails |

## What this changes
1. **Disk is the headline.** At 94 percent with 24 GB free, the server is already below the 50 GB free trigger that the earlier plan set for moving media to R2. It is also past the 80 percent stop threshold set for video uploads. The database, its dumps and every other container share this disk. This is a production risk with or without this project.
2. **Video is more feasible on CPU than the research said.** AVX and AVX2 are present and memory is plentiful. The 0.66 times real time figure should be re-benchmarked in task 5.1. Disk, not CPU, is now the main video constraint.
3. **Live location exposure is latent, not active.** No live post holds coordinates. The code still returns them, so the fix in task 1.4 is still needed before live posting.
4. **Migration risk is low.** Two posts and no media rows mean migration 050 touches almost no data.
5. **Plan notes.** The media worker needs explicit CPU and memory limits. The nginx upload limit needs raising on the upload route in task 2.1.
