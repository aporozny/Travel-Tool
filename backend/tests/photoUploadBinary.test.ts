/**
 * LM-2 task 2.1: POST /community/upload-image takes the raw image file and saves a web size and a thumbnail.
 * Pure and CI-safe: a throwaway folder, real image processing (sharp), everything else mocked.
 */
jest.mock('../src/utils/db', () => ({ pool: { query: jest.fn(), connect: jest.fn() } }));
jest.mock('../src/middleware/authenticate', () => {
  const stub = (req: any, _res: any, next: any) => { req.user = { id: '11111111-1111-4111-8111-111111111111' }; next(); };
  return { authenticate: stub, optionalAuth: stub };
});
jest.mock('../src/middleware/rateLimit', () => {
  const pass = (_req: any, _res: any, next: any) => next();
  return { postCreateRateLimit: pass, commentCreateRateLimit: pass, uploadRateLimit: pass, reportRateLimit: pass };
});
jest.mock('../src/services/moderation', () => ({ moderateAndPersist: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../src/services/memberPlaces', () => ({
  resolveOrCreatePlace: jest.fn(), DailyPlaceLimitError: class extends Error {}, NEW_PLACE_DAILY_LIMIT: 5,
}));

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import express from 'express';
import request from 'supertest';
import sharp from 'sharp';
import { communityRouter } from '../src/routes/community';
import { imageBody } from '../src/middleware/imageBody';
import { SENTINEL_NAME } from '../src/services/mediaStorage';

const app = express();
app.use('/api/v1/community/upload-image', ...imageBody);
app.use(express.json());
app.use('/api/v1/community', communityRouter);

const URL_PATH = '/api/v1/community/upload-image';
let dir: string;
const saved = { upload: process.env.UPLOAD_DIR, req: process.env.MEDIA_REQUIRE_SENTINEL };

const photo = (w: number, h: number, fmt: 'jpeg' | 'png' | 'webp' = 'jpeg', withExif = false) => {
  let img = sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 100, b: 50 } } });
  if (fmt === 'jpeg') img = withExif ? img.jpeg().withExif({ IFD0: { Copyright: 'secret-gps' } }) : img.jpeg();
  if (fmt === 'png') img = img.png();
  if (fmt === 'webp') img = img.webp();
  return img.toBuffer();
};
const send = (body: Buffer | string, type: string) =>
  request(app).post(URL_PATH).set('Content-Type', type).send(body);
const filesSaved = () => fs.readdirSync(dir).filter((f) => f !== SENTINEL_NAME);
const meta = (name: string) => sharp(path.join(dir, name)).metadata();

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drift-upload-'));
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

describe('a good photo', () => {
  it('saves a web size and a thumbnail and returns both addresses', async () => {
    const res = await send(await photo(3000, 2000), 'image/jpeg');
    expect(res.status).toBe(201);
    expect(res.body.url).toMatch(/^\/uploads\/[0-9a-f-]{36}\.jpg$/);
    expect(res.body.thumbUrl).toBe(res.body.url.replace('.jpg', '.thumb.jpg'));
    expect(filesSaved().sort()).toEqual([path.basename(res.body.url), path.basename(res.body.thumbUrl)].sort());
    const web = await meta(path.basename(res.body.url));
    const thumb = await meta(path.basename(res.body.thumbUrl));
    expect(Math.max(web.width!, web.height!)).toBe(2048);
    expect(Math.max(thumb.width!, thumb.height!)).toBe(400);
  });

  it('removes metadata from both files', async () => {
    const input = await photo(1200, 800, 'jpeg', true);
    expect((await sharp(input).metadata()).exif).toBeDefined();
    const res = await send(input, 'image/jpeg');
    expect(res.status).toBe(201);
    expect((await meta(path.basename(res.body.url))).exif).toBeUndefined();
    expect((await meta(path.basename(res.body.thumbUrl))).exif).toBeUndefined();
  });

  it('never enlarges a small photo', async () => {
    const res = await send(await photo(300, 200), 'image/jpeg');
    expect(res.status).toBe(201);
    expect((await meta(path.basename(res.body.url))).width).toBe(300);
    expect((await meta(path.basename(res.body.thumbUrl))).width).toBe(300);
  });

  it.each([['png' as const, 'image/png'], ['webp' as const, 'image/webp']])('accepts %s and keeps the type', async (fmt, type) => {
    const res = await send(await photo(900, 600, fmt), type);
    expect(res.status).toBe(201);
    expect(res.body.url.endsWith(`.${fmt}`)).toBe(true);
    expect(res.body.thumbUrl.endsWith(`.thumb.${fmt}`)).toBe(true);
  });
});

describe('a bad upload saves nothing', () => {
  it('refuses a type that is not JPEG, PNG or WebP', async () => {
    const res = await send('hello', 'text/plain');
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/Invalid image type/);
    expect(filesSaved()).toEqual([]);
  });

  it('refuses a file whose bytes are not the type it claims', async () => {
    const res = await send('<html>not an image</html>', 'image/png');
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('That file is not a valid image');
    expect(filesSaved()).toEqual([]);
  });

  it('refuses a corrupt image that has the right first bytes', async () => {
    const corrupt = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('garbage garbage')]);
    const res = await send(corrupt, 'image/png');
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('That file is not a valid image');
    expect(filesSaved()).toEqual([]);
  });

  it('refuses an empty body', async () => {
    const res = await request(app).post(URL_PATH).set('Content-Type', 'image/jpeg').send(Buffer.alloc(0));
    expect(res.status).toBe(400);
    expect(filesSaved()).toEqual([]);
  });

  it('refuses a file a little over 10 MB with the proper message', async () => {
    const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(10.5 * 1024 * 1024)]);
    const res = await send(big, 'image/jpeg');
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Image too large (max 10MB)');
    expect(filesSaved()).toEqual([]);
  });

  it('refuses a file far over the limit before reading it', async () => {
    const huge = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(12 * 1024 * 1024)]);
    const res = await send(huge, 'image/jpeg');
    expect(res.status).toBe(413);
    expect(res.body.message).toBe('Image too large (max 10MB)');
    expect(filesSaved()).toEqual([]);
  });
});

describe('photo storage trouble', () => {
  it('answers 503 and writes nothing when the NAS marker is missing', async () => {
    process.env.MEDIA_REQUIRE_SENTINEL = 'true';
    const res = await send(await photo(800, 600), 'image/jpeg');
    expect(res.status).toBe(503);
    expect(res.body.message).toMatch(/unavailable/);
    expect(filesSaved()).toEqual([]);
  });

  it('removes the web size file if the thumbnail cannot be saved', async () => {
    const real = fs.promises.writeFile.bind(fs.promises);
    jest.spyOn(fs.promises, 'writeFile')
      .mockImplementationOnce(real as never)
      .mockRejectedValueOnce(Object.assign(new Error('disk'), { code: 'EIO' }));
    const res = await send(await photo(800, 600), 'image/jpeg');
    expect(res.status).toBe(503);
    expect(filesSaved()).toEqual([]);
  });
});
