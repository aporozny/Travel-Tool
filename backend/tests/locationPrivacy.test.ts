/**
 * Location masking on every read path (Drift Live Media, LM-1 task 1.4 and 1.7).
 *
 * Pure and CI-safe: no real database. These tests check the SQL each route sends. They prove no
 * route selects a post's lat, lng, region, country, place id or place name without the masking
 * helper. The masking rule itself was checked against a real Postgres when this was written, see
 * the pull request description for that matrix.
 */
const mockQuery = jest.fn();
jest.mock('../src/utils/db', () => ({ pool: { query: (...a: unknown[]) => mockQuery(...a), connect: jest.fn() } }));

const VIEWER = '11111111-1111-4111-8111-111111111111';
jest.mock('../src/middleware/authenticate', () => {
  const stub = (req: any, _res: any, next: any) => { req.user = { id: VIEWER_ID() }; next(); };
  function VIEWER_ID() { return '11111111-1111-4111-8111-111111111111'; }
  return { authenticate: stub, optionalAuth: stub };
});

import express from 'express';
import request from 'supertest';
import { communityRouter } from '../src/routes/community';
import {
  fullLocationVisible, regionVisible, publicLocationVisible, maskedFull, maskedRegion,
} from '../src/utils/locationPrivacy';

const app = express();
app.use(express.json());
app.use('/api/v1/community', communityRouter);

const POST_ID = '22222222-2222-4222-8222-222222222222';

// A select line that returns a location column raw, such as "cp.lat," or "pc.name AS place_name,".
const RAW_LOCATION_LINES: RegExp[] = [
  /^\s*cp\.lat\s*,/m,
  /^\s*cp\.lng\s*,/m,
  /^\s*cp\.region\s*,/m,
  /^\s*cp\.country\s*,/m,
  /^\s*cp\.place_id\s*,/m,
  /^\s*cp\.\*/m,
  /^\s*pc\.name AS place_name/m,
  /^\s*pc\.address AS place_address/m,
  /^\s*pc\.category AS place_category/m,
  /cp\.id, cp\.body, cp\.region/,
];

async function sqlFor(path: string): Promise<string> {
  mockQuery.mockReset();
  mockQuery.mockResolvedValue({ rows: [{ id: POST_ID }], rowCount: 1 });
  await request(app).get(`/api/v1/community${path}`);
  const call = mockQuery.mock.calls.find((c) => /FROM community_posts cp/.test(String(c[0])));
  if (!call) throw new Error(`No community_posts query ran for ${path}`);
  return String(call[0]);
}

describe.each([
  ['feed', '/feed'],
  ['discover', '/discover'],
  ['post detail', `/posts/${POST_ID}`],
  ['member posts', '/posts'],
])('%s', (_name, path) => {
  it('returns no post location column without the masking rule', async () => {
    const sql = await sqlFor(path);
    for (const re of RAW_LOCATION_LINES) expect(sql).not.toMatch(re);
    expect(sql).toMatch(/location_precision/);
    expect(sql).toMatch(/location_visible_at/);
  });
});

describe('feed, discover and detail mask every location field', () => {
  it.each([
    ['feed', '/feed', ['region', 'lat', 'lng', 'place_name', 'place_category']],
    ['discover', '/discover', ['region', 'lat', 'lng', 'place_name', 'place_category']],
    ['post detail', `/posts/${POST_ID}`, ['place_id', 'region', 'country', 'lat', 'lng', 'place_name', 'place_address', 'place_category']],
    ['member posts', '/posts', ['region']],
  ])('%s', async (_n, path, cols) => {
    const sql = await sqlFor(path as string);
    for (const c of cols as string[]) {
      expect(sql).toMatch(new RegExp(`END AS ${c}\\b`));
    }
  });
});

describe('masking helpers', () => {
  it('lets the author, exact posts and elapsed delayed posts through, and nothing else', () => {
    const sql = fullLocationVisible('cp', '$1::uuid');
    expect(sql).toMatch(/cp\.author_id = \$1::uuid/);
    expect(sql).toMatch(/location_precision = 'exact'/);
    expect(sql).toMatch(/location_precision = 'delayed'/);
    expect(sql).toMatch(/location_visible_at IS NOT NULL/);
    expect(sql).toMatch(/location_visible_at <= NOW\(\)/);
    expect(sql).not.toMatch(/'city'/);
  });

  it('region is visible for city posts as well', () => {
    expect(regionVisible('cp', '$1::uuid')).toMatch(/location_precision = 'city'/);
  });

  it('the public rule has no author clause and never admits a city post', () => {
    const sql = publicLocationVisible('cp2');
    expect(sql).not.toMatch(/author_id/);
    expect(sql).not.toMatch(/'city'/);
  });

  it('a masked column is NULL when hidden', () => {
    expect(maskedFull('cp', '$1::uuid', 'cp.lat', 'lat')).toMatch(/^CASE WHEN [\s\S]+ THEN cp\.lat END AS lat$/);
    expect(maskedRegion('cp', '$1::uuid', 'cp.region', 'region')).toMatch(/END AS region$/);
  });

  it('refuses an unsafe alias, parameter or column name', () => {
    expect(() => fullLocationVisible('cp; DROP TABLE x', '$1')).toThrow();
    expect(() => fullLocationVisible('cp', "'x'")).toThrow();
    expect(() => maskedFull('cp', '$1', 'cp.lat', 'lat; --')).toThrow();
    expect(() => publicLocationVisible('1bad')).toThrow();
  });
});
