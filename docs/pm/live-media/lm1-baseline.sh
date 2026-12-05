#!/usr/bin/env bash
# LM-1 task 1.1: read only baseline for Drift Live Media.
# Run on the VPS as a user that can use docker. It changes nothing.
# Usage: bash lm1-baseline.sh | tee /home/andre/logs/lm1-baseline-$(date +%F).txt

PG="docker exec traveller-postgres psql -U traveller -d traveller_dev -At"

echo "== date"
date -Is

echo "== disk"
df -h /var/www/drift /home/andre 2>&1
du -sh /var/www/drift/uploads 2>&1

echo "== cpu and memory"
nproc
grep -m1 'model name' /proc/cpuinfo
for f in avx avx2; do
  if grep -qw "$f" /proc/cpuinfo; then echo "$f: yes"; else echo "$f: no"; fi
done
free -m
uptime

echo "== ffmpeg"
ffmpeg -version 2>&1 | head -1
ffmpeg -hide_banner -encoders 2>/dev/null | grep -E 'libx264|libx265|libvpx' || echo "no x264 or vpx encoder found"

echo "== containers"
docker ps --format '{{.Names}}  {{.Image}}  {{.Status}}'

echo "== postgres version"
$PG -c "select version();"

echo "== community_posts columns"
$PG -c "select column_name, data_type from information_schema.columns where table_name='community_posts' order by ordinal_position;"

echo "== visibility enum values"
$PG -c "select t.typname, e.enumlabel from pg_type t join pg_enum e on e.enumtypid=t.oid where t.typname ilike '%visib%' order by e.enumsortorder;"

echo "== post counts"
$PG -c "select count(*) as posts, count(lat) as with_lat, count(lng) as with_lng, count(place_id) as with_place from community_posts where is_deleted = false;"
$PG -c "select moderation_status, count(*) from community_posts where is_deleted = false group by 1 order by 2 desc;"

echo "== media counts"
$PG -c "select count(*) as media_rows from post_media;"

echo "== latest migration"
ls /home/andre/projects/drift/backend/src/utils/migrations 2>/dev/null | tail -3

echo "== nginx upload limits"
grep -rn "client_max_body_size" /etc/nginx 2>/dev/null

echo "== backend memory and limits"
docker stats --no-stream --format '{{.Name}}  cpu {{.CPUPerc}}  mem {{.MemUsage}}' 2>&1
