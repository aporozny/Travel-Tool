/**
 * Post create stores how much location other members may see (Drift Live Media, LM-1 task 1.5).
 * Pure and CI-safe: the database, rate limiter, moderation and place creation are all mocked.
 */
const mockPoolQuery = jest.fn();
const mockClientQuery = jest.fn();
jest.mock('../src/utils/db', () => ({
  pool: {
    query: (...a: unknown[]) => mockPoolQuery(...a),
    connect: async () => ({ query: (...a: unknown[]) => mockClientQuery(...a), release: jest.fn() }),
  },
}));
jest.mock('../src/middleware/authenticate', () => {
  const stub = (req: any, _res: any, next: any) => { req.user = { id: '11111111-1111-4111-8111-111111111111' }; next(); };
  return { authenticate: stub, optionalAuth: stub };
});
jest.mock('../src/middleware/rateLimit', () => {
  const pass = (_req: any, _res: any, next: any) => next();
  return { postCreateRateLimit: pass, commentCreateRateLimit: pass, uploadRateLimit: pass, reportRateLimit: pass };
});
jest.mock('../src/services/moderation', () => ({ moderateAndPersist: jest.fn().mockResolvedValue(undefined) }));
const mockResolvePlace = jest.fn();
jest.mock('../src/services/memberPlaces', () => ({
  resolveOrCreatePlace: (...a: unknown[]) => mockResolvePlace(...a),
  DailyPlaceLimitError: class extends Error {},
}));

import express from 'express';
import request from 'supertest';
import { communityRouter } from '../src/routes/community';
import { locationDelayHours, locationVisibleAtFor, DEFAULT_LOCATION_DELAY_HOURS } from '../src/utils/locationPrivacy';

const app = express();
app.use(express.json());
app.use('/api/v1/community', communityRouter);

const POST_ID = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
  mockPoolQuery.mockReset().mockResolvedValue({ rows: [] }); // not an operator
  mockClientQuery.mockReset().mockImplementation(async (sql: string) =>
    /INSERT INTO community_posts/.test(sql)
      ? { rows: [{ id: POST_ID, created_at: new Date(), location_precision: 'delayed', location_visible_at: null }] }
      : { rows: [] });
  mockResolvePlace.mockReset().mockResolvedValue('33333333-3333-4333-8333-333333333333');
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

function insertCall() {
  const c = mockClientQuery.mock.calls.find((x) => /INSERT INTO community_posts/.test(String(x[0])));
  if (!c) throw new Error('no INSERT ran');
  return { sql: String(c[0]), params: c[1] as unknown[] };
}

const NEW_PLACE = { name: 'Warung Test', lat: -8.7, lng: 115.5, category: 'food' };

describe('POST /posts location precision', () => {
  it('defaults to delayed with a reveal time about 24 hours ahead when the client sends nothing', async () => {
    const before = Date.now();
    const res = await request(app).post('/api/v1/community/posts').send({ body: 'hello' });
    expect(res.status).toBe(201);
    const { sql, params } = insertCall();
    expect(sql).toMatch(/location_precision, location_visible_at/);
    expect(params[9]).toBe('delayed');
    const at = (params[10] as Date).getTime();
    expect(at - before).toBeGreaterThanOrEqual(DEFAULT_LOCATION_DELAY_HOURS * 3_600_000 - 5000);
    expect(at - before).toBeLessThanOrEqual(DEFAULT_LOCATION_DELAY_HOURS * 3_600_000 + 5000);
  });

  it('stores exact with no reveal time', async () => {
    await request(app).post('/api/v1/community/posts').send({ body: 'hi', locationPrecision: 'exact' });
    const { params } = insertCall();
    expect(params[9]).toBe('exact');
    expect(params[10]).toBeNull();
  });

  it('stores city with no reveal time', async () => {
    await request(app).post('/api/v1/community/posts').send({ body: 'hi', locationPrecision: 'city' });
    const { params } = insertCall();
    expect(params[9]).toBe('city');
    expect(params[10]).toBeNull();
  });

  it('rejects an unknown precision and inserts nothing', async () => {
    const res = await request(app).post('/api/v1/community/posts').send({ body: 'hi', locationPrecision: 'precise' });
    expect(res.status).toBe(400);
    expect(mockClientQuery).not.toHaveBeenCalled();
  });

  it('refuses a new place on a delayed or city post and creates no place', async () => {
    for (const locationPrecision of ['delayed', 'city', undefined]) {
      const res = await request(app).post('/api/v1/community/posts')
        .send({ body: 'hi', region: 'Bali', newPlace: NEW_PLACE, locationPrecision });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/exact location/);
    }
    expect(mockResolvePlace).not.toHaveBeenCalled();
    expect(mockClientQuery).not.toHaveBeenCalled();
  });

  it('still allows a new place on an exact post', async () => {
    const res = await request(app).post('/api/v1/community/posts')
      .send({ body: 'hi', region: 'Bali', newPlace: NEW_PLACE, locationPrecision: 'exact' });
    expect(res.status).toBe(201);
    expect(mockResolvePlace).toHaveBeenCalledTimes(1);
  });

  it('still allows an existing catalog place on a delayed post', async () => {
    const res = await request(app).post('/api/v1/community/posts')
      .send({ body: 'hi', placeId: '44444444-4444-4444-8444-444444444444' });
    expect(res.status).toBe(201);
    expect(insertCall().params[6]).toBe('44444444-4444-4444-8444-444444444444');
  });
});

describe('locationDelayHours', () => {
  it.each([
    [undefined, 24], ['', 24], ['12', 12], ['0', 0], ['720', 720],
    ['721', 24], ['-1', 24], ['1.5', 24], ['abc', 24], ['24h', 24], [' 6 ', 6],
  ])('%j gives %j', (raw, expected) => {
    expect(locationDelayHours(raw as string | undefined)).toBe(expected);
  });

  it('reveal time is null unless the post is delayed', () => {
    const now = new Date('2026-11-28T00:00:00Z');
    expect(locationVisibleAtFor('exact', now, 24)).toBeNull();
    expect(locationVisibleAtFor('city', now, 24)).toBeNull();
    expect(locationVisibleAtFor('delayed', now, 24)?.toISOString()).toBe('2026-11-29T00:00:00.000Z');
  });
});
