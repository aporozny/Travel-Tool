/**
 * Post create is safe to retry (Drift Live Media, LM-2 task 2.2).
 * Pure and CI-safe: the database, rate limiter, moderation and place creation are all mocked, so these tests
 * prove the route logic. The unique rule itself lives in migration 051, which the last test reads.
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
const mockModerate = jest.fn().mockResolvedValue(undefined);
jest.mock('../src/services/moderation', () => ({ moderateAndPersist: (...a: unknown[]) => mockModerate(...a) }));
const mockResolvePlace = jest.fn();
class MockLimitError extends Error {}
jest.mock('../src/services/memberPlaces', () => ({
  resolveOrCreatePlace: (...a: unknown[]) => mockResolvePlace(...a),
  DailyPlaceLimitError: MockLimitError,
  NEW_PLACE_DAILY_LIMIT: 5,
}));

import * as fs from 'fs';
import * as path from 'path';
import express from 'express';
import request from 'supertest';
import { communityRouter } from '../src/routes/community';

const app = express();
app.use(express.json());
app.use('/api/v1/community', communityRouter);

const USER = '11111111-1111-4111-8111-111111111111';
const POST_ID = '22222222-2222-4222-8222-222222222222';
const REQ_ID = '44444444-4444-4444-8444-444444444444';
const SAVED = {
  id: POST_ID, created_at: new Date('2026-12-15T03:00:00Z'), place_id: null,
  location_precision: 'delayed', location_visible_at: null,
};

let existing: any[]; // what the "already saved?" lookup finds
let insertRows: any[]; // what the INSERT returns ([] means the unique rule refused it)

const lookupCalls = () => mockPoolQuery.mock.calls.filter((c) => /client_request_id/.test(String(c[0])));
const insertCalls = () => mockClientQuery.mock.calls.filter((c) => /INSERT INTO community_posts/.test(String(c[0])));
const mediaInserts = () => mockClientQuery.mock.calls.filter((c) => /INSERT INTO post_media/.test(String(c[0])));

beforeEach(() => {
  existing = [];
  insertRows = [{ id: POST_ID, created_at: SAVED.created_at, location_precision: 'delayed', location_visible_at: null }];
  mockPoolQuery.mockReset().mockImplementation(async (sql: string) =>
    /client_request_id/.test(sql) ? { rows: existing } : { rows: [] });
  mockClientQuery.mockReset().mockImplementation(async (sql: string) =>
    /INSERT INTO community_posts/.test(sql) ? { rows: insertRows } : { rows: [] });
  mockModerate.mockClear();
  mockResolvePlace.mockReset().mockResolvedValue('33333333-3333-4333-8333-333333333333');
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

const send = (extra: object = {}) =>
  request(app).post('/api/v1/community/posts').send({ body: 'hello', clientRequestId: REQ_ID, ...extra });

describe('POST /posts with a request ID', () => {
  it('saves the first post and stores the ID', async () => {
    const res = await send();
    expect(res.status).toBe(201);
    expect(res.body.postId).toBe(POST_ID);
    expect(insertCalls()).toHaveLength(1);
    const params = insertCalls()[0][1] as unknown[];
    expect(params[12]).toBe(REQ_ID);
    expect(String(insertCalls()[0][0])).toMatch(/ON CONFLICT \(author_id, client_request_id\)/);
  });

  it('a retry returns the saved post and creates nothing', async () => {
    existing = [SAVED];
    const res = await send();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      postId: POST_ID, createdAt: SAVED.created_at.toISOString(), placeId: null,
      locationPrecision: 'delayed', locationVisibleAt: null,
    });
    expect(insertCalls()).toHaveLength(0);
    expect(mockClientQuery).not.toHaveBeenCalled();
    expect(mockModerate).not.toHaveBeenCalled();
  });

  it('a retry does not create the new place a second time', async () => {
    existing = [SAVED];
    const res = await send({
      region: 'Bali', locationPrecision: 'exact',
      newPlace: { name: 'Warung Test', lat: -8.7, lng: 115.5, category: 'food' },
    });
    expect(res.status).toBe(200);
    expect(mockResolvePlace).not.toHaveBeenCalled();
  });

  it('looks the post up for this member only', async () => {
    existing = [SAVED];
    await send();
    expect(lookupCalls()).toHaveLength(1);
    expect(lookupCalls()[0][1]).toEqual([USER, REQ_ID]);
    expect(String(lookupCalls()[0][0])).toMatch(/author_id = \$1 AND client_request_id = \$2/);
  });

  it('two requests at the same instant make one post: the loser rolls back, returns the winner, runs no moderation', async () => {
    insertRows = [];
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (!/client_request_id/.test(sql)) return { rows: [] };
      return { rows: lookupCalls().length <= 1 ? [] : [SAVED] };
    });
    const res = await send();
    expect(res.status).toBe(200);
    expect(res.body.postId).toBe(POST_ID);
    expect(mockClientQuery.mock.calls.some((c) => /ROLLBACK/.test(String(c[0])))).toBe(true);
    expect(mockClientQuery.mock.calls.some((c) => /COMMIT/.test(String(c[0])))).toBe(false);
    expect(mediaInserts()).toHaveLength(0);
    expect(mockModerate).not.toHaveBeenCalled();
  });

  it('race lost and no post can be found (it was deleted): answers 409, saves nothing', async () => {
    insertRows = [];
    const res = await send();
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/already submitted/);
    expect(mockModerate).not.toHaveBeenCalled();
  });

  it('refuses an ID that is not a UUID and runs nothing', async () => {
    const res = await send({ clientRequestId: 'not-a-uuid' });
    expect(res.status).toBe(400);
    expect(mockPoolQuery).not.toHaveBeenCalled();
    expect(mockClientQuery).not.toHaveBeenCalled();
  });
});

describe('POST /posts without a request ID', () => {
  it('works as before: no lookup, ID stored as null', async () => {
    const res = await request(app).post('/api/v1/community/posts').send({ body: 'hello' });
    expect(res.status).toBe(201);
    expect(lookupCalls()).toHaveLength(0);
    expect((insertCalls()[0][1] as unknown[])[12]).toBeNull();
  });
});

describe('migration 051', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../src/utils/migrations/051_post_client_request_id.sql'), 'utf8');
  it('adds one nullable column and a partial unique index per author, and nothing destructive', () => {
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS client_request_id UUID;/);
    expect(sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS community_posts_author_request_uniq/);
    expect(sql).toMatch(/\(author_id, client_request_id\)\s+WHERE client_request_id IS NOT NULL/);
    expect(sql).not.toMatch(/DROP |DELETE |UPDATE |NOT NULL DEFAULT/i);
    expect(sql).toMatch(/^BEGIN;/m);
    expect(sql).toMatch(/^COMMIT;/m);
  });
});
