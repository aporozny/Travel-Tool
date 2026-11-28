/**
 * Read-time masking of a community post's location (Drift Live Media, LM-1 task 1.4).
 *
 * Every query that returns post location to a member goes through these helpers, so the rule lives
 * in one place. Precision values come from migration 050:
 *   exact    everything visible at once
 *   city     region visible, lat/lng/place never visible to others
 *   delayed  nothing visible to others until location_visible_at has passed
 * The author always sees their own post in full.
 *
 * Fail closed: an unknown precision, a delayed post with no location_visible_at, or no viewer id
 * all evaluate to "hidden". A masked value comes back as NULL.
 */

/** Alias and viewer parameter come from our own code, never from request input. */
const SAFE_ALIAS = /^[a-z_][a-z0-9_]*$/i;
const SAFE_PARAM = /^\$\d+(::uuid)?$/;

function check(alias: string, viewer: string): void {
	if (!SAFE_ALIAS.test(alias)) throw new Error(`Unsafe SQL alias: ${alias}`);
	if (!SAFE_PARAM.test(viewer)) throw new Error(`Unsafe viewer parameter: ${viewer}`);
}

/** True when the viewer may see lat, lng and the place of the post. */
export function fullLocationVisible(alias: string, viewer: string): string {
	check(alias, viewer);
	return `(
    ${alias}.author_id = ${viewer}
    OR ${alias}.location_precision = 'exact'
    OR (${alias}.location_precision = 'delayed'
        AND ${alias}.location_visible_at IS NOT NULL
        AND ${alias}.location_visible_at <= NOW())
  )`;
}

/** True when the viewer may see the region of the post. Wider than fullLocationVisible. */
export function regionVisible(alias: string, viewer: string): string {
	check(alias, viewer);
	return `(${fullLocationVisible(alias, viewer)} OR ${alias}.location_precision = 'city')`;
}

/** SQL for one masked column. Name is a plain output column name. */
export function maskedFull(alias: string, viewer: string, expr: string, name: string): string {
	if (!SAFE_ALIAS.test(name)) throw new Error(`Unsafe column name: ${name}`);
	return `CASE WHEN ${fullLocationVisible(alias, viewer)} THEN ${expr} END AS ${name}`;
}

export function maskedRegion(alias: string, viewer: string, expr: string, name: string): string {
	if (!SAFE_ALIAS.test(name)) throw new Error(`Unsafe column name: ${name}`);
	return `CASE WHEN ${regionVisible(alias, viewer)} THEN ${expr} END AS ${name}`;
}

/**
 * Same rule as fullLocationVisible for a query with no viewer, such as a public count. The author
 * clause is dropped, and a 'city' post never counts because its place is never shown.
 */
export function publicLocationVisible(alias: string): string {
	if (!SAFE_ALIAS.test(alias)) throw new Error(`Unsafe SQL alias: ${alias}`);
	return `(
    ${alias}.location_precision = 'exact'
    OR (${alias}.location_precision = 'delayed'
        AND ${alias}.location_visible_at IS NOT NULL
        AND ${alias}.location_visible_at <= NOW())
  )`;
}

export type LocationPrecision = 'exact' | 'city' | 'delayed';

/**
 * How long a delayed post keeps its location hidden. A setting, not a decision baked into code:
 * LOCATION_DELAY_HOURS. 24 is a placeholder until the owner confirms the delay (decision D12).
 * A missing, non-numeric or out-of-range value falls back to 24, the longer and safer choice.
 */
export const DEFAULT_LOCATION_DELAY_HOURS = 24;
const MAX_LOCATION_DELAY_HOURS = 720;

export function locationDelayHours(raw: string | undefined = process.env.LOCATION_DELAY_HOURS): number {
	if (raw === undefined || raw.trim() === '') return DEFAULT_LOCATION_DELAY_HOURS;
	if (!/^\d+$/.test(raw.trim())) return DEFAULT_LOCATION_DELAY_HOURS;
	const n = parseInt(raw.trim(), 10);
	return n <= MAX_LOCATION_DELAY_HOURS ? n : DEFAULT_LOCATION_DELAY_HOURS;
}

/** The moment a delayed post's location becomes visible, or null for exact and city posts. */
export function locationVisibleAtFor(
	precision: LocationPrecision,
	now: Date = new Date(),
	hours: number = locationDelayHours(),
): Date | null {
	if (precision !== 'delayed') return null;
	return new Date(now.getTime() + hours * 3_600_000);
}
