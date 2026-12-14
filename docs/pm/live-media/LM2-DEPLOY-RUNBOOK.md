# LM-2 step 1: move photo storage to the NAS (draft, nothing run)

Status: written 15 Dec 2026. Not run. Each step that touches the server needs the owner's go-ahead. The commands avoid backslashes and asterisks because the owner's terminal garbles them.

## What ships
Photos are saved in and served from the Drift media folder on the NAS. The backend does both, because only its user can read the folder. If the NAS is not mounted, uploads answer 503 and nothing is written to the local disk. Photo addresses stay /uploads/xxxx.jpg.

## Facts this relies on (measured 15 Dec 2026)
- Share mounted at /mnt/quantmsnas by autofs (CIFS, 14 TB, 5.6 TB free). The folder drift-media exists, mode 700, owner andre (uid 1000).
- The backend container runs as user node (uid 1000). A test with that user wrote and read the folder.
- /var/www/drift/uploads on the VPS held 0 files at 01:21 on 15 Dec. One test photo was uploaded at 01:24 (916591fc-8796-476c-ad8e-f2906b4ff8c0.png). Re-check the folder before deploy and copy any photo to the NAS folder, or its address will answer 404 after the switch: cp /var/www/drift/uploads/FILENAME /mnt/quantmsnas/drift-media/

## Before
1. Create the marker: touch /mnt/quantmsnas/drift-media/.drift-media-ready
2. Find out how nginx loads the site file (answer first, do not edit): ls -la /etc/nginx/sites-enabled /etc/nginx/conf.d
3. Check the env file exists (do not print it, it holds secrets): ls -la ~/projects/drift/.env

## Deploy
1. Add the two settings: cd ~/projects/drift && echo "" >> .env && echo "MEDIA_HOST_DIR=/mnt/quantmsnas/drift-media" >> .env && echo "MEDIA_REQUIRE_SENTINEL=true" >> .env
2. Pull: git pull --ff-only origin main
3. Rebuild the backend: docker compose up -d --build backend
4. Check the container name straight away: docker ps | grep backend  (it must be traveller-backend. If it has a hash prefix, run docker rename OLDNAME traveller-backend)
5. Update nginx: copy or sync deploy/nginx/drift.conf the same way it was installed (step 2 of Before tells us how), then sudo nginx -t and, only if that says ok, sudo systemctl reload nginx

## Verify
1. Upload a photo in a new post as the owner. Check the file is on the NAS: ls /mnt/quantmsnas/drift-media
2. Open the photo address in the browser. It must show the image.
3. Fail closed test: mv /mnt/quantmsnas/drift-media/.drift-media-ready /mnt/quantmsnas/drift-media/.drift-media-ready.off and try to upload. The site must say photo storage is unavailable. Then move the marker back and confirm uploads work again. ls /var/www/drift/uploads must still be empty.
4. Idle test: leave it 10 minutes with no photo activity, then view a photo and upload another. This proves the automount does not break the running container.

## Rollback
1. Remove the two lines from .env, rebuild the backend, and put the nginx file back to the old alias block.
2. Photos already saved stay on the NAS. Copy them back to /var/www/drift/uploads first if any matter.


# LM-2 task 2.1: raw photo upload with web size and thumbnail (draft, nothing run)

Status: written 15 Dec 2026. Each server step needs the owner's go-ahead. Step 1 above is already deployed.

## What ships
- New route POST /api/v1/community/upload-image takes the raw file (JPEG, PNG or WebP, up to 10 MB). No base64.
- The backend saves two files per photo on the NAS: NAME.ext (longest side 2048) and NAME.thumb.ext (longest side 400). Metadata is removed from both.
- The web composer shows upload progress and blocks Post until uploads finish.
- nginx gets a new exact location for the route with an 11 MB body limit.
- The old base64 route stays unchanged as a rollback.

## Deploy (order matters: backend and nginx first, then web)
1. Back up the nginx file: cp /etc/nginx/sites-enabled/drift.conf ~/backups/nginx-drift-before-lm2-1
   (use the same path as in step 1 of the LM-2 runbook if it differs)
2. Pull: cd ~/projects/drift && git pull --ff-only origin main
3. Rebuild the backend: docker compose up -d --build backend
4. Check the name straight away: docker ps | grep -E "backend|postgres"  (backend must be traveller-backend, Postgres must still be Up for a long time)
5. Install the nginx file the same way as before, then sudo nginx -t and, only if it says ok, sudo systemctl reload nginx
6. Deploy the web: bash deploy/deploy-web.sh

## Verify
1. Upload one large photo (over 3000 pixels) in a new post.
2. List the NAS folder, newest first: ls -lt /mnt/quantmsnas/drift-media | head -5  (expect two new files, NAME.jpg and NAME.thumb.jpg, the thumb much smaller)
3. Open the post. The photo must show. Check the feed grid of a post with two or more photos loads the thumbnails.
4. Upload a text file renamed to .jpg. The site must refuse it, and no new file appears on the NAS.

## Rollback
1. git revert the merge commit, rebuild the backend, redeploy the web with bash deploy/deploy-web.sh.
2. Put the saved nginx file back, sudo nginx -t, then reload.
3. Photos already saved stay valid. The old base64 route keeps working throughout.
