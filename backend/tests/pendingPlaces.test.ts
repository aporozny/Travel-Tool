/**
 * The sweep that creates a delayed post's new place once the delay has passed (decision LI10).
 * Pure and CI-safe: the database and the place service are mocked.
 */
const mockQuery = jest.fn();
jest.mock('../src/utils/db', () => ({ pool: { query: (...a: unknown[]) => mockQuery(...a) } }));
const mockResolve = jest.fn();
class MockLimitError extends Error {}
jest.mock('../src/services/memberPlaces', () => ({
  resolveOrCreatePlace: (...a: unknown[]) => mockResolve(...a),
  DailyPlaceLimitError: MockLimitError,
  NEW_PLACE_DAILY_LIMIT: 5,
}));

import { processPendingPlaces } from '../src/services/pendingPlaces';

const PENDING = { name: 'Warung Test', lat: -8.7, lng: 115.5, category: 'food' };
const post = (over: Record<string, unknown> = {}) => ({
  id: 'p1', author_id: 'u1', region: 'Bali', pending_new_place: PENDING,
  moderation_status: 'allowed', is_deleted: false, ...over,
});

beforeEach(() => {
  mockQuery.mockReset();
  mockResolve.mockReset().mockResolvedValue('place-1');
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

function queueRows(rows: unknown[]) {
  mockQuery.mockImplementation(async (sql: string) =>
    /SELECT id, author_id/.test(sql) ? { rows } : { rows: [], rowCount: 1 });
}
const updates = () => mockQuery.mock.calls.filter((c) => /^\s*UPDATE/.test(String(c[0])));

describe('processPendingPlaces', () => {
  it('only looks at delayed posts whose reveal time has passed', async () => {
    queueRows([]);
    await processPendingPlaces();
    const sql = String(mockQuery.mock.calls[0][0]);
    expect(sql).toMatch(/pending_new_place IS NOT NULL/);
    expect(sql).toMatch(/location_precision = 'delayed'/);
    expect(sql).toMatch(/location_visible_at <= NOW\(\)/);
  });

  it('creates the place for an allowed post and clears the pending details', async () => {
    queueRows([post()]);
    const n = await processPendingPlaces();
    expect(n).toBe(1);
    expect(mockResolve).toHaveBeenCalledWith(expect.objectContaining({ name: 'Warung Test', region: 'Bali', submittedBy: 'u1' }));
    const [sql, params] = updates()[0];
    expect(String(sql)).toMatch(/SET place_id = \$1, pending_new_place = NULL/);
    expect(params).toEqual(['place-1', 'p1']);
  });

  it.each(['pending', 'held'])('waits while moderation is %s and creates nothing', async (moderation_status) => {
    queueRows([post({ moderation_status })]);
    await processPendingPlaces();
    expect(mockResolve).not.toHaveBeenCalled();
    expect(updates()).toHaveLength(0);
  });

  it('drops the pending place of a blocked post without creating it', async () => {
    queueRows([post({ moderation_status: 'blocked' })]);
    await processPendingPlaces();
    expect(mockResolve).not.toHaveBeenCalled();
    expect(String(updates()[0][0])).toMatch(/SET pending_new_place = NULL/);
  });

  it('drops the pending place of a deleted post without creating it', async () => {
    queueRows([post({ is_deleted: true })]);
    await processPendingPlaces();
    expect(mockResolve).not.toHaveBeenCalled();
    expect(updates()).toHaveLength(1);
  });

  it('drops the pending place when the daily limit is hit, and keeps going', async () => {
    mockResolve.mockRejectedValueOnce(new MockLimitError('limit'));
    queueRows([post({ id: 'p1' }), post({ id: 'p2' })]);
    const n = await processPendingPlaces();
    expect(n).toBe(1);
    expect(updates()).toHaveLength(2); // p1 cleared, p2 set
  });

  it('leaves the post pending after an unexpected error so the next run retries', async () => {
    mockResolve.mockRejectedValueOnce(new Error('db down'));
    queueRows([post()]);
    const n = await processPendingPlaces();
    expect(n).toBe(0);
    expect(updates()).toHaveLength(0);
  });
});
