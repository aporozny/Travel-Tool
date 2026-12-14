/**
 * Where member photos live on disk, and the one place that reads or writes them (LM-2, decision D11).
 *
 * In production the folder is on the NAS. Two rules keep that safe:
 *  1. Fail closed. When MEDIA_REQUIRE_SENTINEL is true, every read and write first checks that a marker
 *     file exists in the folder. If the NAS is down or not mounted, the marker is missing, so nothing is
 *     written to the server's own small disk by mistake. The caller gets MediaUnavailableError.
 *  2. Only server made file names. A name must be a UUID plus jpg, png or webp, so no caller can reach
 *     any other path.
 *
 * The folder comes from UPLOAD_DIR, read at call time so tests can point it elsewhere.
 */
import * as fs from 'fs';
import * as path from 'path';

// <uuid>.<ext> is the web size photo. <uuid>.thumb.<ext> is its thumbnail.
export const MEDIA_FILE_RE = /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}(\.thumb)?\.(jpg|png|webp)$/;

export const MEDIA_MIME: Record<string, 'image/jpeg' | 'image/png' | 'image/webp'> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

/** The marker file an operator creates once in the media folder on the NAS. */
export const SENTINEL_NAME = '.drift-media-ready';

export const MEDIA_UNAVAILABLE_MESSAGE = 'Photo storage is unavailable right now. Please try again in a few minutes.';

const CHECK_TIMEOUT_MS = 4000;

export class MediaUnavailableError extends Error {
  constructor() {
    super('Photo storage is unavailable');
    this.name = 'MediaUnavailableError';
  }
}

export class MediaNotFoundError extends Error {
  constructor() {
    super('Photo not found');
    this.name = 'MediaNotFoundError';
  }
}

const mediaRoot = () => process.env.UPLOAD_DIR || '/app/uploads';
const sentinelRequired = () => process.env.MEDIA_REQUIRE_SENTINEL === 'true';

/** A stuck network share can hang a call for a long time, so every storage call gets a time limit. */
function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new MediaUnavailableError()), CHECK_TIMEOUT_MS);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

/** Throws MediaUnavailableError unless storage is ready. Does nothing when the marker is not required. */
export async function assertMediaReady(): Promise<void> {
  if (!sentinelRequired()) return;
  try {
    await withTimeout(fs.promises.stat(path.join(mediaRoot(), SENTINEL_NAME)));
  } catch {
    throw new MediaUnavailableError();
  }
}

export async function saveMedia(filename: string, data: Buffer): Promise<void> {
  if (!MEDIA_FILE_RE.test(filename)) throw new Error('Invalid media file name');
  await assertMediaReady();
  try {
    // Without the marker rule (local development) the folder may not exist yet. With it, the folder
    // is the NAS mount and is never created here.
    if (!sentinelRequired()) await fs.promises.mkdir(mediaRoot(), { recursive: true });
    // 'wx' refuses to overwrite an existing file.
    await withTimeout(fs.promises.writeFile(path.join(mediaRoot(), filename), data, { flag: 'wx' }));
  } catch (err) {
    if (err instanceof MediaUnavailableError) throw err;
    console.error('Media write failed:', (err as NodeJS.ErrnoException).code ?? err);
    throw new MediaUnavailableError();
  }
}

export async function readMedia(filename: string): Promise<Buffer> {
  if (!MEDIA_FILE_RE.test(filename)) throw new MediaNotFoundError();
  await assertMediaReady();
  try {
    return await withTimeout(fs.promises.readFile(path.join(mediaRoot(), filename)));
  } catch (err) {
    if (err instanceof MediaUnavailableError) throw err;
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new MediaNotFoundError();
    console.error('Media read failed:', (err as NodeJS.ErrnoException).code ?? err);
    throw new MediaUnavailableError();
  }
}

/** Best effort clean up of a file this server just wrote. Never throws. */
export async function removeMedia(filename: string): Promise<void> {
  if (!MEDIA_FILE_RE.test(filename)) return;
  try {
    await withTimeout(fs.promises.unlink(path.join(mediaRoot(), filename)));
  } catch {
    // A leftover file is harmless: its name was never given to any post.
  }
}
