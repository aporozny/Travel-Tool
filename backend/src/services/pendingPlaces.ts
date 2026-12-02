import { pool } from "../utils/db";
import { resolveOrCreatePlace, DailyPlaceLimitError, NEW_PLACE_DAILY_LIMIT } from "./memberPlaces";

// Creates the new place for a delayed post once the delay has passed (decision LI10).
//
// A new place is searchable by every member the moment it exists, so it must not be created while
// the post's location is still hidden. At post time the details are stored in
// community_posts.pending_new_place. This job runs every minute, and for each due post that has been
// allowed by moderation it creates the place, sets place_id and clears the pending details.
//
// Posts that are deleted or blocked never get a place created. Posts still pending or held wait.
const RUN_INTERVAL_MS = 60 * 1000;
const BATCH_SIZE = 50;
// Postgres error code for "column does not exist".
const UNDEFINED_COLUMN = "42703";

let running = false;

interface PendingPlace {
	name: string;
	lat: number;
	lng: number;
	category: "food" | "accommodation" | "activity" | "transport";
}

/** Throws DailyPlaceLimitError when the member already used today's new-place allowance. */
export async function assertNewPlaceAllowance(userId: string): Promise<void> {
	const { rows } = await pool.query(
		`SELECT
		   (SELECT COUNT(id) FROM places_cache
		     WHERE submitted_by = $1 AND created_at > NOW() - INTERVAL '1 day')
		 + (SELECT COUNT(id) FROM community_posts
		     WHERE author_id = $1 AND pending_new_place IS NOT NULL
		       AND created_at > NOW() - INTERVAL '1 day') AS used`,
		[userId],
	);
	if (parseInt(rows[0].used, 10) >= NEW_PLACE_DAILY_LIMIT) throw new DailyPlaceLimitError();
}

export async function processPendingPlaces(): Promise<number> {
	if (running) return 0;
	running = true;
	let created = 0;
	try {
		const { rows } = await pool.query(
			`SELECT id, author_id, region, pending_new_place, moderation_status, is_deleted
			 FROM community_posts
			 WHERE pending_new_place IS NOT NULL
			   AND location_precision = 'delayed'
			   AND location_visible_at IS NOT NULL
			   AND location_visible_at <= NOW()
			 ORDER BY location_visible_at
			 LIMIT $1`,
			[BATCH_SIZE],
		);
		for (const post of rows) {
			try {
				if (post.is_deleted || post.moderation_status === "blocked") {
					await pool.query(`UPDATE community_posts SET pending_new_place = NULL WHERE id = $1`, [post.id]);
					continue;
				}
				// pending or held: wait, a later run decides.
				if (post.moderation_status !== "allowed") continue;

				const p = post.pending_new_place as PendingPlace;
				const placeId = await resolveOrCreatePlace({
					name: p.name,
					lat: p.lat,
					lng: p.lng,
					region: post.region || "",
					category: p.category,
					submittedBy: post.author_id,
				});
				const upd = await pool.query(
					`UPDATE community_posts SET place_id = $1, pending_new_place = NULL
					 WHERE id = $2 AND pending_new_place IS NOT NULL`,
					[placeId, post.id],
				);
				created += upd.rowCount ?? 0;
			} catch (err: any) {
				if (err instanceof DailyPlaceLimitError) {
					// The post stays without a place. Retrying would only hit the limit again.
					await pool.query(`UPDATE community_posts SET pending_new_place = NULL WHERE id = $1`, [post.id]);
					console.warn("Pending place dropped for post " + post.id + ": daily new-place limit reached");
				} else {
					console.error("Pending place failed for post " + post.id + ":", err?.message ?? err);
				}
			}
		}
		if (created > 0) console.log("Pending places: created " + created);
	} catch (err: any) {
		if (err?.code === UNDEFINED_COLUMN) {
			console.warn(
				"Pending places skipped: community_posts.pending_new_place does not exist. " +
					"Apply backend/src/utils/migrations/050_post_location_privacy.sql.",
			);
		} else {
			console.error("Pending places run failed:", err?.message ?? err);
		}
	} finally {
		running = false;
	}
	return created;
}

export function startPendingPlaces(): void {
	processPendingPlaces().catch(() => {});
	const timer = setInterval(() => {
		processPendingPlaces().catch(() => {});
	}, RUN_INTERVAL_MS);
	timer.unref();
}
