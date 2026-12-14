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
