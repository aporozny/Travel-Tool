/**
 * LM-2: member photo storage. Pure and CI-safe: it uses a throwaway folder, no database, no network.
 * The rule that matters most is fail closed: with the marker rule on and the marker missing (the NAS is
 * not mounted), nothing is written and nothing is served.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import express from 'express';
import request from 'supertest';
import {
  saveMedia, readMedia, removeMedia, assertMediaReady, SENTINEL_NAME,
  MediaUnavailableError, MediaNotFoundError,
} from '../src/services/mediaStorage';
import { mediaRouter } from '../src/routes/media';

const NAME = '3b80ac4f-22fa-4080-a2b4-065145ad9eda.jpg';
const OTHER = '2f2c15b6-590f-4cc5-9205-55c4b873687c.png';
const BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

let dir: string;
const saved = { upload: process.env.UPLOAD_DIR, req: process.env.MEDIA_REQUIRE_SENTINEL };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drift-media-'));
  process.env.UPLOAD_DIR = dir;
  delete process.env.MEDIA_REQUIRE_SENTINEL;
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
  if (saved.upload === undefined) delete process.env.UPLOAD_DIR; else process.env.UPLOAD_DIR = saved.upload;
  if (saved.req === undefined) delete process.env.MEDIA_REQUIRE_SENTINEL; else process.env.MEDIA_REQUIRE_SENTINEL = saved.req;
});

describe('without the marker rule (local development)', () => {
  it('saves a file and reads it back', async () => {
    await saveMedia(NAME, BYTES);
    expect((await readMedia(NAME)).equals(BYTES)).toBe(true);
  });

  it('creates the folder if it does not exist yet', async () => {
    fs.rmSync(dir, { recursive: true, force: true });
    await saveMedia(NAME, BYTES);
    expect(fs.existsSync(path.join(dir, NAME))).toBe(true);
  });

  it('never overwrites an existing file', async () => {
    await saveMedia(NAME, BYTES);
    await expect(saveMedia(NAME, Buffer.from('other'))).rejects.toBeInstanceOf(MediaUnavailableError);
    expect((await readMedia(NAME)).equals(BYTES)).toBe(true);
  });

  it('says not found for a file that does not exist', async () => {
    await expect(readMedia(OTHER)).rejects.toBeInstanceOf(MediaNotFoundError);
  });
});

describe('thumbnails and cleanup', () => {
  const THUMB = '3b80ac4f-22fa-4080-a2b4-065145ad9eda.thumb.jpg';
  it('saves and reads a thumbnail name', async () => {
    await saveMedia(THUMB, BYTES);
    expect((await readMedia(THUMB)).equals(BYTES)).toBe(true);
  });
  it('refuses a doubled thumbnail suffix', async () => {
    await expect(saveMedia('3b80ac4f-22fa-4080-a2b4-065145ad9eda.thumb.thumb.jpg', BYTES)).rejects.toThrow('Invalid media file name');
  });
  it('removeMedia deletes a file and never throws', async () => {
    await saveMedia(NAME, BYTES);
    await removeMedia(NAME);
    expect(fs.existsSync(path.join(dir, NAME))).toBe(false);
    await expect(removeMedia(NAME)).resolves.toBeUndefined();
    await expect(removeMedia('../escape.jpg')).resolves.toBeUndefined();
  });
});

describe('file names', () => {
  const bad = ['../etc/passwd', '..%2f..%2fx.jpg', 'a.jpg', `${NAME}.html`, NAME.replace('.jpg', '.gif'),
    NAME.toUpperCase(), `x/${NAME}`, '', '.drift-media-ready'];
  it.each(bad)('refuses to save %p', async (name) => {
    await expect(saveMedia(name, BYTES)).rejects.toThrow('Invalid media file name');
    expect(fs.readdirSync(dir)).toEqual([]);
  });
  it.each(bad)('treats %p as not found when reading', async (name) => {
    await expect(readMedia(name)).rejects.toBeInstanceOf(MediaNotFoundError);
  });
});

describe('with the marker rule on (production, folder on the NAS)', () => {
  beforeEach(() => { process.env.MEDIA_REQUIRE_SENTINEL = 'true'; });

  it('refuses to write and writes nothing when the marker is missing', async () => {
    await expect(saveMedia(NAME, BYTES)).rejects.toBeInstanceOf(MediaUnavailableError);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it('does not create the folder when it is missing (an unmounted NAS must not become a local folder)', async () => {
    fs.rmSync(dir, { recursive: true, force: true });
    await expect(saveMedia(NAME, BYTES)).rejects.toBeInstanceOf(MediaUnavailableError);
    expect(fs.existsSync(dir)).toBe(false);
  });

  it('refuses to read when the marker is missing, even if the file is there', async () => {
    fs.writeFileSync(path.join(dir, NAME), BYTES);
    await expect(readMedia(NAME)).rejects.toBeInstanceOf(MediaUnavailableError);
    await expect(assertMediaReady()).rejects.toBeInstanceOf(MediaUnavailableError);
  });

  it('works once the marker is there', async () => {
    fs.writeFileSync(path.join(dir, SENTINEL_NAME), '');
    await saveMedia(NAME, BYTES);
    expect((await readMedia(NAME)).equals(BYTES)).toBe(true);
  });
});

describe('GET /uploads/:filename', () => {
  const app = express();
  app.use('/uploads', mediaRouter);

  it('serves a photo with the cache and safety headers', async () => {
    await saveMedia(NAME, BYTES);
    const res = await request(app).get(`/uploads/${NAME}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toBe("default-src 'none'; img-src 'self'; sandbox");
    expect(Buffer.from(res.body).equals(BYTES)).toBe(true);
  });

  it('answers 404 for a missing file and for a name that is not a photo name', async () => {
    expect((await request(app).get(`/uploads/${OTHER}`)).status).toBe(404);
    expect((await request(app).get('/uploads/..%2f..%2fetc%2fpasswd')).status).toBe(404);
    expect((await request(app).get('/uploads/notes.html')).status).toBe(404);
  });

  it('answers 503 and does not cache the answer while storage is unavailable', async () => {
    process.env.MEDIA_REQUIRE_SENTINEL = 'true';
    fs.writeFileSync(path.join(dir, NAME), BYTES);
    const res = await request(app).get(`/uploads/${NAME}`);
    expect(res.status).toBe(503);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['retry-after']).toBe('30');
  });
});
