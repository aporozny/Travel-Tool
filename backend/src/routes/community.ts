import { maskedFull, maskedRegion, locationVisibleAtFor } from '../utils/locationPrivacy';
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { pool } from '../utils/db';
import { authenticate, optionalAuth, AuthenticatedRequest } from '../middleware/authenticate';
import { resolveOrCreatePlace, DailyPlaceLimitError } from '../services/memberPlaces';
import { assertNewPlaceAllowance } from '../services/pendingPlaces';
import * as crypto from 'crypto';
import sharp from 'sharp';
import { looksLikeImage, makeWebAndThumb, isAllowedMime, ALLOWED_TYPES, MAX_UPLOAD_BYTES, InvalidImageError } from '../services/imageProcessing';
import { postCreateRateLimit, commentCreateRateLimit, uploadRateLimit, reportRateLimit } from '../middleware/rateLimit';
import { moderateAndPersist, type ModerationImage } from '../services/moderation';
import { saveMedia, readMedia, removeMedia, MEDIA_MIME, MediaUnavailableError, MediaNotFoundError, MEDIA_UNAVAILABLE_MESSAGE } from '../services/mediaStorage';
import { sendReviewerAlert } from '../services/notifications';

export const communityRouter = Router();

const UUID_RE = /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const isUuid = (s: unknown): s is string => typeof s === 'string' && UUID_RE.test(s);

// True when neither member has blocked the other (a block hides each from the
// other, in both directions). `author` and `viewer` are SQL expressions for user
// ids; a NULL viewer (signed out) is never blocked.
const notBlockedWith = (author: string, viewer: string) => `NOT EXISTS (
  SELECT 1 FROM user_blocks ub
  WHERE (ub.blocker_id = ${viewer} AND ub.blocked_id = ${author})
     OR (ub.blocker_id = ${author} AND ub.blocked_id = ${viewer})
)`;

// Who may see a post: everyone if it is public, its author always, any signed-in
// member if it is members-only, and accepted connections if it is connections-only
// -- unless the viewer and the author have blocked each other either way.
// `viewer` is a SQL expression for the viewer's user id (NULL when signed out).
const visibleToViewer = (post: string, viewer: string) => `((
  ${post}.visibility = 'public'
  OR ${post}.author_id = ${viewer}
  OR (${post}.visibility = 'members' AND ${viewer} IS NOT NULL)
  OR (${post}.visibility = 'connections' AND EXISTS (
    SELECT 1 FROM member_connections mc
    WHERE mc.status = 'accepted'
      AND ((mc.requester_id = ${post}.author_id AND mc.recipient_id = ${viewer})
        OR (mc.recipient_id = ${post}.author_id AND mc.requester_id = ${viewer}))
  ))
) AND ${notBlockedWith(`${post}.author_id`, viewer)}
  AND (${post}.moderation_status = 'allowed' OR ${post}.author_id = ${viewer}))`;

// Only files that came out of POST /community/upload may be attached to a post.
const UPLOAD_URL_RE = /^\/uploads\/[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}\.(jpg|png|webp)$/;

// Reads a post's already-uploaded (already re-encoded/EXIF-stripped) images back from the media folder
// for the moderation pipeline. Every mediaUrls entry has already passed UPLOAD_URL_RE, so its extension
// is always one of jpg/png/webp. Throws MediaUnavailableError or MediaNotFoundError (services/mediaStorage).
async function loadImagesForModeration(mediaUrls: string[]): Promise<ModerationImage[]> {
  return Promise.all(mediaUrls.map(async (url) => {
    const filename = url.split('/').pop() ?? '';
    const ext = filename.split('.').pop() ?? '';
    return { data: await readMedia(filename), mimeType: MEDIA_MIME[ext] };
  }));
}

// ─── SCHEMAS ─────────────────────────────────────────────────────────────────

const createPostSchema = z.object({
  body: z.string().min(1).max(2000).optional(),
  region: z.string().max(100).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  placeId: z.string().uuid().optional(),
  // Tag a place the catalog doesn't have yet -- resolved (matched to an
  // existing place) or created (source='member') in memberPlaces.ts before
  // the post itself is inserted. Mutually meaningful with placeId, but not
  // enforced as exclusive here -- if both are somehow sent, placeId wins
  // (see the handler below), same "explicit reference beats a derived one"
  // rule as everywhere else this pattern shows up.
  newPlace: z.object({
    name: z.string().min(1).max(200),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    category: z.enum(['food', 'accommodation', 'activity', 'transport']),
  }).optional(),
  operatorId: z.string().uuid().optional(),
  // One random ID per post, sent again on every retry (migration 051). A retry of a post that was already
  // saved returns that post instead of making a second one. Optional, so older clients work as before.
  clientRequestId: z.string().uuid().optional(),
  visibility: z.enum(['public', 'connections', 'private']).default('public'),
  // How much of the location other members see (migration 050). Delayed unless the member chooses
  // otherwise, so a client that does not send this field stays private.
  locationPrecision: z.enum(['exact', 'city', 'delayed']).default('delayed'),
  mediaUrls: z.array(z.string().regex(UPLOAD_URL_RE, 'Photos must be uploaded through Drift first')).max(5).optional(),
});

const commentSchema = z.object({
  body: z.string().min(1).max(1000),
});

const reportContentSchema = z.object({
  category: z.enum(['harassment', 'inappropriate_content', 'scam', 'other']),
  description: z.string().min(10).max(2000),
});

// How many distinct members must report the same content before it is automatically held for
// review, even though nothing automated flagged it. Matches the plan doc's "3 unique reporters".
const AUTO_HOLD_REPORTER_THRESHOLD = 3;

const appealSchema = z.object({
  note: z.string().min(1).max(1000),
});

// ─── FEED ─────────────────────────────────────────────────────────────────────

// GET /api/v1/community/feed
// Main feed — posts from followed members + same region
communityRouter.get('/feed', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { page = '1', limit = '20', region } = req.query;
    const offset = (parseInt(page as string) - 1) * parseInt(limit as string);

    const result = await pool.query(
      `SELECT
         cp.id,
         cp.body,
         ${maskedRegion('cp', '$1::uuid', 'cp.region', 'region')},
         ${maskedFull('cp', '$1::uuid', 'cp.lat', 'lat')},
         ${maskedFull('cp', '$1::uuid', 'cp.lng', 'lng')},
         cp.reaction_count,
         cp.comment_count,
         cp.save_count,
         cp.created_at,
         cp.author_type,
         cp.moderation_status,
         -- Author info
         u.id AS author_id,
         t.display_name,
         t.avatar_url,
         t.nationality,
         -- Place info
         ${maskedFull('cp', '$1::uuid', 'pc.name', 'place_name')},
         ${maskedFull('cp', '$1::uuid', 'pc.category', 'place_category')},
         -- Media
         COALESCE(
           json_agg(pm.url ORDER BY pm.sort_order) FILTER (WHERE pm.id IS NOT NULL),
           '[]'
         ) AS media,
         -- Viewer's reaction
         pr.reaction AS my_reaction,
         -- Viewer's save
         CASE WHEN ms.id IS NOT NULL THEN true ELSE false END AS is_saved,
         -- Only ever populated for the viewer's own non-allowed post (everyone else's rows here are
         -- always 'allowed', per the WHERE clause below) -- what the author's "under review" banner
         -- needs. A scalar subquery, not a LATERAL join, so it slots in without touching GROUP BY.
         (SELECT row_to_json(d) FROM (
            SELECT stage, verdict, categories, quoted_span, reason, reviewer_question
            FROM moderation_decisions WHERE post_id = cp.id ORDER BY created_at DESC LIMIT 1
          ) d) AS latest_moderation_decision
       FROM community_posts cp
       JOIN users u ON u.id = cp.author_id
       LEFT JOIN travelers t ON t.user_id = cp.author_id
       LEFT JOIN places_cache pc ON pc.id = cp.place_id
       LEFT JOIN post_media pm ON pm.post_id = cp.id
       LEFT JOIN post_reactions pr ON pr.post_id = cp.id AND pr.user_id = $1
       LEFT JOIN member_saves ms ON ms.user_id = $1 AND ms.entity_type = 'post' AND ms.entity_id = cp.id
       WHERE cp.is_deleted = FALSE
         AND cp.visibility = 'public'
         AND (
           cp.author_id IN (
             SELECT CASE WHEN requester_id = $1 THEN recipient_id ELSE requester_id END
             FROM member_connections
             WHERE (requester_id = $1 OR recipient_id = $1) AND status = 'accepted'
           )
           OR cp.author_id = $1
           ${region ? 'OR cp.region ILIKE $4' : ''}
         )
         AND ${notBlockedWith('cp.author_id', '$1::uuid')}
         AND (cp.moderation_status = 'allowed' OR cp.author_id = $1)
       GROUP BY cp.id, u.id, t.display_name, t.avatar_url, t.nationality,
                pc.name, pc.category, pr.reaction, ms.id
       ORDER BY cp.created_at DESC
       LIMIT $2 OFFSET $3`,
      region
        ? [req.user!.id, parseInt(limit as string), offset, `%${region}%`]
        : [req.user!.id, parseInt(limit as string), offset]
    );

    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Internal server error' });
  }
});

// GET /api/v1/community/discover
// Discover tab — top posts by engagement, no follow requirement
communityRouter.get('/discover', optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { page = '1', limit = '20', region } = req.query;
    const offset = (parseInt(page as string) - 1) * parseInt(limit as string);
    const userId = req.user?.id ?? null;

    const result = await pool.query(
      `SELECT
         cp.id,
         cp.body,
         ${maskedRegion('cp', '$1::uuid', 'cp.region', 'region')},
         ${maskedFull('cp', '$1::uuid', 'cp.lat', 'lat')},
         ${maskedFull('cp', '$1::uuid', 'cp.lng', 'lng')},
         cp.reaction_count,
         cp.comment_count,
         cp.save_count,
         cp.created_at,
         cp.author_type,
         cp.moderation_status,
         u.id AS author_id,
         t.display_name,
         t.avatar_url,
         t.nationality,
         ${maskedFull('cp', '$1::uuid', 'pc.name', 'place_name')},
         ${maskedFull('cp', '$1::uuid', 'pc.category', 'place_category')},
         COALESCE(
           json_agg(pm.url ORDER BY pm.sort_order) FILTER (WHERE pm.id IS NOT NULL),
           '[]'
         ) AS media,
         pr.reaction AS my_reaction,
         (SELECT row_to_json(d) FROM (
            SELECT stage, verdict, categories, quoted_span, reason, reviewer_question
            FROM moderation_decisions WHERE post_id = cp.id ORDER BY created_at DESC LIMIT 1
          ) d) AS latest_moderation_decision
       FROM community_posts cp
       JOIN users u ON u.id = cp.author_id
       LEFT JOIN travelers t ON t.user_id = cp.author_id
       LEFT JOIN places_cache pc ON pc.id = cp.place_id
       LEFT JOIN post_media pm ON pm.post_id = cp.id
       LEFT JOIN post_reactions pr ON pr.post_id = cp.id AND pr.user_id = $1
       WHERE cp.is_deleted = FALSE AND cp.visibility = 'public'
         AND ${notBlockedWith('cp.author_id', '$1::uuid')}
         AND (cp.moderation_status = 'allowed' OR cp.author_id = $1)
         ${region ? 'AND cp.region ILIKE $4' : ''}
       GROUP BY cp.id, u.id, t.display_name, t.avatar_url, t.nationality,
                pc.name, pc.category, pr.reaction
       ORDER BY (cp.reaction_count * 2 + cp.comment_count + cp.save_count) DESC,
                cp.created_at DESC
       LIMIT $2 OFFSET $3`,
      region
        ? [userId, parseInt(limit as string), offset, `%${region}%`]
        : [userId, parseInt(limit as string), offset]
    );

    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Internal server error' });
  }
});

// ─── POSTS ────────────────────────────────────────────────────────────────────

// POST /api/v1/community/posts
// The reply a successful create sends, for a post this member already saved under this request ID.
async function findPostByRequestId(authorId: string, requestId: string) {
  const found = await pool.query(
    `SELECT id, created_at, place_id, location_precision, location_visible_at
       FROM community_posts
      WHERE author_id = $1 AND client_request_id = $2 AND is_deleted = FALSE`,
    [authorId, requestId]
  );
  if (found.rows.length === 0) return null;
  const r = found.rows[0];
  return {
    postId: r.id,
    createdAt: r.created_at,
    placeId: r.place_id ?? null,
    locationPrecision: r.location_precision,
    locationVisibleAt: r.location_visible_at,
  };
}

communityRouter.post('/posts', authenticate, postCreateRateLimit, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const body = createPostSchema.parse(req.body);

    if (!body.body && (!body.mediaUrls || body.mediaUrls.length === 0)) {
      return res.status(400).json({ message: 'Post must have text or media' });
    }

    // A retry of a post that was already saved returns that post and does nothing else: no second post, no
    // second place, no second moderation run. Only runs when the client sent a request ID.
    if (body.clientRequestId) {
      const existing = await findPostByRequestId(req.user!.id, body.clientRequestId);
      if (existing) return res.status(200).json(existing);
    }

    // Read the photos now, before anything is saved. If photo storage is down the post stops here, cleanly,
    // instead of being saved with photos that moderation can never look at.
    let moderationImages: ModerationImage[];
    try {
      moderationImages = await loadImagesForModeration(body.mediaUrls ?? []);
    } catch (err) {
      if (err instanceof MediaUnavailableError) return res.status(503).json({ message: MEDIA_UNAVAILABLE_MESSAGE });
      if (err instanceof MediaNotFoundError) return res.status(400).json({ message: 'One of your photos could not be found. Please upload it again.' });
      throw err;
    }

    // Determine author type
    const operatorCheck = await pool.query(
      `SELECT id FROM operators WHERE user_id = $1`,
      [req.user!.id]
    );
    const authorType = operatorCheck.rows.length > 0 ? 'operator' : 'member';

    // Resolve a tagged-but-not-yet-cataloged place before the post itself is
    // inserted -- either matches an existing places_cache row (the
    // corroboration path) or creates a new source='member' one.
    let resolvedPlaceId = body.placeId ?? null;
    let pendingNewPlace: Record<string, unknown> | null = null;
    if (!resolvedPlaceId && body.newPlace) {
      // Decision LI10: a new place is searchable at once, so it is never created while the post's
      // location is hidden. A region-only post never shows its place, so it cannot add one. A delayed
      // post stores the details and services/pendingPlaces.ts creates the place after the delay.
      if (body.locationPrecision === 'city') {
        return res.status(400).json({ message: 'A new place cannot be added to a post that shows the region only. Choose "Location shown later" or "Exact place now".' });
      }
      if (!body.region) {
        return res.status(400).json({ message: 'Pick a region before adding a new place -- it needs somewhere to be found later.' });
      }
      try {
        if (body.locationPrecision === 'delayed') {
          await assertNewPlaceAllowance(req.user!.id);
          pendingNewPlace = {
            name: body.newPlace.name,
            lat: body.newPlace.lat,
            lng: body.newPlace.lng,
            category: body.newPlace.category,
          };
        } else {
          resolvedPlaceId = await resolveOrCreatePlace({
            name: body.newPlace.name,
            lat: body.newPlace.lat,
            lng: body.newPlace.lng,
            region: body.region || '',
            category: body.newPlace.category,
            submittedBy: req.user!.id,
          });
        }
      } catch (err) {
        if (err instanceof DailyPlaceLimitError) {
          return res.status(429).json({ message: err.message });
        }
        throw err;
      }
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const post = await client.query(
        `INSERT INTO community_posts
           (author_id, author_type, body, region, lat, lng, place_id, operator_id, visibility,
            location_precision, location_visible_at, pending_new_place, client_request_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13)
         ON CONFLICT (author_id, client_request_id) WHERE client_request_id IS NOT NULL DO NOTHING
         RETURNING id, created_at, location_precision, location_visible_at`,
        [req.user!.id, authorType, body.body ?? '', body.region ?? null,
         body.lat ?? null, body.lng ?? null, resolvedPlaceId,
         body.operatorId ?? null, body.visibility,
         body.locationPrecision, locationVisibleAtFor(body.locationPrecision),
         pendingNewPlace ? JSON.stringify(pendingNewPlace) : null,
         body.clientRequestId ?? null]
      );

      // Two identical requests at the same instant: the unique rule lets one win. This one lost, so it
      // saves nothing and returns the winner's post.
      if (post.rows.length === 0) {
        await client.query('ROLLBACK');
        const winner = body.clientRequestId ? await findPostByRequestId(req.user!.id, body.clientRequestId) : null;
        if (winner) return res.status(200).json(winner);
        return res.status(409).json({ message: 'This post was already submitted. Please check your feed.' });
      }

      const postId = post.rows[0].id;

      // Insert media URLs
      if (body.mediaUrls && body.mediaUrls.length > 0) {
        for (let i = 0; i < body.mediaUrls.length; i++) {
          await client.query(
            `INSERT INTO post_media (post_id, url, sort_order) VALUES ($1, $2, $3)`,
            [postId, body.mediaUrls[i], i]
          );
        }
      }

      await client.query('COMMIT');

      void moderateAndPersist({
        kind: 'post',
        id: postId,
        authorId: req.user!.id,
        body: body.body ?? '',
        images: moderationImages,
      }).catch((err) => console.error('moderateAndPersist (post) failed:', err));

      return res.status(201).json({
        postId,
        createdAt: post.rows[0].created_at,
        placeId: resolvedPlaceId,
        locationPrecision: post.rows[0].location_precision,
        locationVisibleAt: post.rows[0].location_visible_at,
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ message: 'Validation error', errors: err.errors });
    console.error(err);
    return res.status(500).json({ message: 'Internal server error' });
  }
});

// GET /api/v1/community/posts/:id
communityRouter.get('/posts/:id', optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user?.id ?? null;
    if (!isUuid(req.params.id)) return res.status(404).json({ message: 'Post not found' });

    const result = await pool.query(
      `SELECT
         cp.id, cp.author_type, cp.author_id, cp.body, cp.visibility,
         cp.reaction_count, cp.comment_count, cp.is_pinned, cp.is_hidden,
         cp.created_at, cp.updated_at, cp.save_count, cp.is_deleted,
         cp.operator_id, cp.moderation_status,
         ${maskedFull('cp', '$2::uuid', 'cp.place_id', 'place_id')},
         ${maskedRegion('cp', '$2::uuid', 'cp.region', 'region')},
         ${maskedRegion('cp', '$2::uuid', 'cp.country', 'country')},
         ${maskedFull('cp', '$2::uuid', 'cp.lat', 'lat')},
         ${maskedFull('cp', '$2::uuid', 'cp.lng', 'lng')},
         u.id AS author_user_id,
         t.display_name,
         t.avatar_url,
         t.nationality,
         ${maskedFull('cp', '$2::uuid', 'pc.name', 'place_name')},
         ${maskedFull('cp', '$2::uuid', 'pc.address', 'place_address')},
         ${maskedFull('cp', '$2::uuid', 'pc.category', 'place_category')},
         COALESCE(
           json_agg(pm.url ORDER BY pm.sort_order) FILTER (WHERE pm.id IS NOT NULL),
           '[]'
         ) AS media,
         pr.reaction AS my_reaction,
         (SELECT row_to_json(d) FROM (
            SELECT stage, verdict, categories, quoted_span, reason, reviewer_question
            FROM moderation_decisions WHERE post_id = cp.id ORDER BY created_at DESC LIMIT 1
          ) d) AS latest_moderation_decision
       FROM community_posts cp
       JOIN users u ON u.id = cp.author_id
       LEFT JOIN travelers t ON t.user_id = cp.author_id
       LEFT JOIN places_cache pc ON pc.id = cp.place_id
       LEFT JOIN post_media pm ON pm.post_id = cp.id
       LEFT JOIN post_reactions pr ON pr.post_id = cp.id AND pr.user_id = $2
       WHERE cp.id = $1 AND cp.is_deleted = FALSE
         AND ${visibleToViewer('cp', '$2::uuid')}
       GROUP BY cp.id, u.id, t.display_name, t.avatar_url, t.nationality,
                pc.name, pc.address, pc.category, pr.reaction`,
      [req.params.id, userId]
    );

    if (!result.rows.length) return res.status(404).json({ message: 'Post not found' });
    return res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Internal server error' });
  }
});

// DELETE /api/v1/community/posts/:id
communityRouter.delete('/posts/:id', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (!isUuid(req.params.id)) return res.status(404).json({ message: 'Post not found' });
    const result = await pool.query(
      `UPDATE community_posts SET is_deleted = TRUE
       WHERE id = $1 AND author_id = $2
       RETURNING id`,
      [req.params.id, req.user!.id]
    );
    if (!result.rows.length) return res.status(404).json({ message: 'Post not found' });
    return res.json({ success: true });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Internal server error' });
  }
});

// ─── REACTIONS ────────────────────────────────────────────────────────────────

// POST /api/v1/community/posts/:id/react
communityRouter.post('/posts/:id/react', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const reaction = req.body?.reaction ?? 'like';
    const valid = ['like', 'fire', 'heart', 'wave'];
    if (!valid.includes(reaction)) return res.status(400).json({ message: 'Invalid reaction' });

    if (!isUuid(req.params.id)) return res.status(404).json({ message: 'Post not found' });
    const visible = await pool.query(
      `SELECT 1 FROM community_posts cp WHERE cp.id = $1 AND cp.is_deleted = FALSE AND ${visibleToViewer('cp', '$2::uuid')}`,
      [req.params.id, req.user!.id]
    );
    if (!visible.rows.length) return res.status(404).json({ message: 'Post not found' });

    // A member has one reaction per post (unique on post + user).
    // Same reaction again removes it; a different one replaces it.
    const existing = await pool.query(
      `SELECT reaction FROM post_reactions WHERE post_id = $1 AND user_id = $2`,
      [req.params.id, req.user!.id]
    );

    if (existing.rows.length && existing.rows[0].reaction === reaction) {
      await pool.query(
        `DELETE FROM post_reactions WHERE post_id = $1 AND user_id = $2`,
        [req.params.id, req.user!.id]
      );
      return res.json({ action: 'removed', reaction });
    }

    await pool.query(
      `INSERT INTO post_reactions (post_id, user_id, reaction) VALUES ($1, $2, $3)
       ON CONFLICT (post_id, user_id) DO UPDATE SET reaction = EXCLUDED.reaction`,
      [req.params.id, req.user!.id, reaction]
    );
    return res.json({ action: existing.rows.length ? 'changed' : 'added', reaction });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Internal server error' });
  }
});

// ─── COMMENTS ────────────────────────────────────────────────────────────────

// GET /api/v1/community/posts/:id/comments
communityRouter.get('/posts/:id/comments', optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (!isUuid(req.params.id)) return res.status(404).json({ message: 'Post not found' });
    const result = await pool.query(
      `SELECT
         pc.id,
         pc.body,
         pc.created_at,
         pc.moderation_status,
         u.id AS author_id,
         t.display_name,
         t.avatar_url,
         (SELECT row_to_json(d) FROM (
            SELECT stage, verdict, categories, quoted_span, reason, reviewer_question
            FROM moderation_decisions WHERE comment_id = pc.id ORDER BY created_at DESC LIMIT 1
          ) d) AS latest_moderation_decision
       FROM post_comments pc
       JOIN community_posts cp ON cp.id = pc.post_id
       JOIN users u ON u.id = pc.user_id
       LEFT JOIN travelers t ON t.user_id = pc.user_id
       WHERE pc.post_id = $1 AND pc.is_deleted = FALSE AND pc.is_hidden = FALSE
         AND cp.is_deleted = FALSE AND ${visibleToViewer('cp', '$2::uuid')}
         AND ${notBlockedWith('pc.user_id', '$2::uuid')}
         AND (pc.moderation_status = 'allowed' OR pc.user_id = $2)
       ORDER BY pc.created_at ASC`,
      [req.params.id, req.user?.id ?? null]
    );
    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Internal server error' });
  }
});

// POST /api/v1/community/posts/:id/comments
communityRouter.post('/posts/:id/comments', authenticate, commentCreateRateLimit, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const body = commentSchema.parse(req.body);

    if (!isUuid(req.params.id)) return res.status(404).json({ message: 'Post not found' });
    const visible = await pool.query(
      `SELECT 1 FROM community_posts cp WHERE cp.id = $1 AND cp.is_deleted = FALSE AND ${visibleToViewer('cp', '$2::uuid')}`,
      [req.params.id, req.user!.id]
    );
    if (!visible.rows.length) return res.status(404).json({ message: 'Post not found' });

    const result = await pool.query(
      `INSERT INTO post_comments (post_id, user_id, body)
       VALUES ($1, $2, $3)
       RETURNING id, created_at`,
      [req.params.id, req.user!.id, body.body]
    );

    void moderateAndPersist({
      kind: 'comment',
      id: result.rows[0].id,
      authorId: req.user!.id,
      body: body.body,
      images: [],
    }).catch((err) => console.error('moderateAndPersist (comment) failed:', err));

    return res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ message: 'Validation error', errors: err.errors });
    console.error(err);
    return res.status(500).json({ message: 'Internal server error' });
  }
});

// DELETE /api/v1/community/posts/:postId/comments/:commentId
communityRouter.delete('/posts/:postId/comments/:commentId', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (!isUuid(req.params.postId) || !isUuid(req.params.commentId)) return res.status(404).json({ message: 'Comment not found' });
    const result = await pool.query(
      `UPDATE post_comments SET is_deleted = TRUE
       WHERE id = $1 AND post_id = $2 AND user_id = $3 AND is_deleted = FALSE
       RETURNING id`,
      [req.params.commentId, req.params.postId, req.user!.id]
    );
    if (!result.rows.length) return res.status(404).json({ message: 'Comment not found' });
    return res.json({ success: true });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Internal server error' });
  }
});

// ─── REPORTING ──────────────────────────────────────────────────────────────

// After a new report lands, holds the content for review once AUTO_HOLD_REPORTER_THRESHOLD distinct
// members have reported it -- but only the first time that threshold is crossed. The
// `moderation_status = 'allowed'` guard is the whole safety net: a post already 'held' just gets one
// more report recorded as evidence (no-op here), and a post already 'blocked' is left blocked --
// reports never "unblock" or re-queue an already-actioned item.
async function autoHoldIfReportedEnough(
  contentType: 'post' | 'comment',
  contentId: string
): Promise<void> {
  const table = contentType === 'post' ? 'community_posts' : 'post_comments';
  const reportColumn = contentType === 'post' ? 'reported_post_id' : 'reported_comment_id';
  const idColumn = contentType === 'post' ? 'post_id' : 'comment_id';

  const { rows: [{ count }] } = await pool.query(
    `SELECT count(DISTINCT reporter_id)::int AS count FROM safety_reports WHERE ${reportColumn} = $1`,
    [contentId]
  );
  if (count < AUTO_HOLD_REPORTER_THRESHOLD) return;

  const { rows } = await pool.query(
    `UPDATE ${table} SET moderation_status = 'held' WHERE id = $1 AND moderation_status = 'allowed' RETURNING id`,
    [contentId]
  );
  if (rows.length === 0) return; // already held or blocked -- the report above still counted as evidence

  await pool.query(
    `INSERT INTO moderation_decisions (${idColumn}, stage, verdict, categories, reason, policy_version)
     VALUES ($1, 'member_reports', 'held', $2, $3, 'v1')`,
    [contentId, ['member_reported'], `${AUTO_HOLD_REPORTER_THRESHOLD}+ unique members reported this content.`]
  );

  sendReviewerAlert({
    subject: 'Community report auto-held a post',
    body: `A ${contentType} (id ${contentId}) was automatically held after ${AUTO_HOLD_REPORTER_THRESHOLD}+ members reported it. Review it in the moderation queue.`,
    urgent: false,
  }).catch((err) => console.error('sendReviewerAlert (auto-hold) failed:', err));
}

async function handleReport(
  req: AuthenticatedRequest,
  res: Response,
  contentType: 'post' | 'comment',
  reportColumn: 'reported_post_id' | 'reported_comment_id'
): Promise<Response> {
  const body = reportContentSchema.parse(req.body);
  const contentId = req.params.id;
  if (!isUuid(contentId)) return res.status(404).json({ message: `${contentType === 'post' ? 'Post' : 'Comment'} not found` });

  const table = contentType === 'post' ? 'community_posts' : 'post_comments';
  const exists = await pool.query(`SELECT 1 FROM ${table} WHERE id = $1 AND is_deleted = FALSE`, [contentId]);
  if (!exists.rows.length) return res.status(404).json({ message: `${contentType === 'post' ? 'Post' : 'Comment'} not found` });

  try {
    await pool.query(
      `INSERT INTO safety_reports (reporter_id, category, description, ${reportColumn})
       SELECT t.id, $1, $2, $3 FROM travelers t WHERE t.user_id = $4`,
      [body.category, body.description, contentId, req.user!.id]
    );
  } catch (err: any) {
    if (err?.code === '23505') return res.status(409).json({ message: 'You have already reported this.' });
    throw err;
  }

  await autoHoldIfReportedEnough(contentType, contentId);
  return res.status(201).json({ success: true });
}

// POST /api/v1/community/posts/:id/report
communityRouter.post('/posts/:id/report', authenticate, reportRateLimit, async (req: AuthenticatedRequest, res: Response) => {
  try {
    return await handleReport(req, res, 'post', 'reported_post_id');
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ message: 'Validation error', errors: err.errors });
    console.error(err);
    return res.status(500).json({ message: 'Internal server error' });
  }
});

// POST /api/v1/community/posts/:postId/comments/:id/report
communityRouter.post('/posts/:postId/comments/:id/report', authenticate, reportRateLimit, async (req: AuthenticatedRequest, res: Response) => {
  try {
    return await handleReport(req, res, 'comment', 'reported_comment_id');
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ message: 'Validation error', errors: err.errors });
    console.error(err);
    return res.status(500).json({ message: 'Internal server error' });
  }
});

// ─── APPEAL ─────────────────────────────────────────────────────────────────

// Deliberately minimal: this never introduces a new moderation_status, and it never calls the
// pipeline again -- "never back to the same model automatically" means the item just re-enters the
// human queue (any admin GET /admin/moderation/queue picking up a latest decision of
// stage='appeal_requested' is the mechanism, not a new status column). The verdict/categories are
// copied forward unchanged from the decision being appealed: an appeal doesn't change what was
// decided, it flags that decision for a second human look.
async function handleAppeal(req: AuthenticatedRequest, res: Response, contentType: 'post' | 'comment'): Promise<Response> {
  const body = appealSchema.parse(req.body);
  const contentId = req.params.id;
  if (!isUuid(contentId)) return res.status(404).json({ message: `${contentType === 'post' ? 'Post' : 'Comment'} not found` });

  const table = contentType === 'post' ? 'community_posts' : 'post_comments';
  const authorColumn = contentType === 'post' ? 'author_id' : 'user_id';
  const idColumn = contentType === 'post' ? 'post_id' : 'comment_id';

  const content = await pool.query(
    `SELECT moderation_status FROM ${table} WHERE id = $1 AND ${authorColumn} = $2 AND is_deleted = FALSE`,
    [contentId, req.user!.id]
  );
  if (!content.rows.length) return res.status(404).json({ message: `${contentType === 'post' ? 'Post' : 'Comment'} not found` });
  const status = content.rows[0].moderation_status;
  if (!['held', 'blocked'].includes(status)) {
    return res.status(400).json({ message: 'Only held or blocked content can be appealed.' });
  }

  const latest = await pool.query(
    `SELECT stage, categories FROM moderation_decisions WHERE ${idColumn} = $1 ORDER BY created_at DESC LIMIT 1`,
    [contentId]
  );
  if (latest.rows[0]?.stage === 'appeal_requested') {
    return res.status(409).json({ message: 'You have already asked for a review of this.' });
  }

  await pool.query(
    `INSERT INTO moderation_decisions (${idColumn}, stage, verdict, categories, reason, policy_version)
     VALUES ($1, 'appeal_requested', $2, $3, $4, 'v1')`,
    [contentId, status, latest.rows[0]?.categories?.length ? latest.rows[0].categories : ['appeal'], `Author asked for a human review: ${body.note}`]
  );

  return res.status(201).json({ success: true });
}

// POST /api/v1/community/posts/:id/appeal
communityRouter.post('/posts/:id/appeal', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    return await handleAppeal(req, res, 'post');
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ message: 'Validation error', errors: err.errors });
    console.error(err);
    return res.status(500).json({ message: 'Internal server error' });
  }
});

// POST /api/v1/community/posts/:postId/comments/:id/appeal
communityRouter.post('/posts/:postId/comments/:id/appeal', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    return await handleAppeal(req, res, 'comment');
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ message: 'Validation error', errors: err.errors });
    console.error(err);
    return res.status(500).json({ message: 'Internal server error' });
  }
});

// ─── PHOTO UPLOAD ─────────────────────────────────────────────────────────────

// POST /api/v1/community/upload
// Accepts base64 encoded image, re-encodes it (which drops all metadata, notably
// the GPS position a phone writes into every photo), saves to disk, returns URL
communityRouter.post('/upload', authenticate, uploadRateLimit, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { data, mimeType } = req.body;
    if (!data || !mimeType) return res.status(400).json({ message: 'data and mimeType required' });

    // HEIC is not accepted: the image library cannot decode it, and storing the
    // original bytes untouched would keep the photo's location data.
    const validTypes: Record<string, string> = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
    };

    if (!validTypes[mimeType]) return res.status(400).json({ message: 'Invalid image type (use JPEG, PNG or WebP)' });

    if (typeof data !== 'string') return res.status(400).json({ message: 'data must be a base64 string' });

    // Decode base64
    const buffer = Buffer.from(data, 'base64');

    // Limit 10MB
    if (buffer.length > 10 * 1024 * 1024) {
      return res.status(400).json({ message: 'Image too large (max 10MB)' });
    }

    // The bytes must really be the image type claimed (a text or HTML file
    // renamed to .png must not be stored and served from our own domain).
    if (!looksLikeImage(buffer, mimeType)) {
      return res.status(400).json({ message: 'That file is not a valid image' });
    }

    // Decode and re-encode: applies the phone's rotation, then writes a fresh file
    // with no EXIF/XMP/ICC or text chunks. Never store the client's bytes as sent.
    let clean: Buffer;
    try {
      const img = sharp(buffer, { limitInputPixels: 50_000_000, failOn: 'error' }).rotate();
      clean = mimeType === 'image/jpeg' ? await img.jpeg({ quality: 88 }).toBuffer()
        : mimeType === 'image/png' ? await img.png().toBuffer()
        : await img.webp({ quality: 88 }).toBuffer();
    } catch {
      return res.status(400).json({ message: 'That file is not a valid image' });
    }

    const filename = `${crypto.randomUUID()}.${validTypes[mimeType]}`;

    try {
      await saveMedia(filename, clean);
    } catch (err) {
      if (err instanceof MediaUnavailableError) return res.status(503).json({ message: MEDIA_UNAVAILABLE_MESSAGE });
      throw err;
    }

    const url = `/uploads/${filename}`;
    return res.status(201).json({ url });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Internal server error' });
  }
});

// POST /api/v1/community/upload-image
// The image file itself is the request body (Content-Type image/jpeg, image/png or image/webp), so it
// travels about a third smaller than the base64 route above (LM-2 task 2.1). Two files are saved: a web
// size (longest side 2048 px) and a thumbnail (400 px). All metadata is dropped on the way. The old
// base64 route stays until LM-2 is signed off, as the rollback.
communityRouter.post('/upload-image', authenticate, uploadRateLimit, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const mimeType = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (!isAllowedMime(mimeType)) return res.status(400).json({ message: 'Invalid image type (use JPEG, PNG or WebP)' });

    const buffer: unknown = req.body;
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) return res.status(400).json({ message: 'Send the image file as the request body' });
    if (buffer.length > MAX_UPLOAD_BYTES) return res.status(400).json({ message: 'Image too large (max 10MB)' });

    // The bytes must really be the image type claimed.
    if (!looksLikeImage(buffer, mimeType)) return res.status(400).json({ message: 'That file is not a valid image' });

    let made;
    try {
      made = await makeWebAndThumb(buffer, mimeType);
    } catch (err) {
      if (err instanceof InvalidImageError) return res.status(400).json({ message: 'That file is not a valid image' });
      throw err;
    }

    const id = crypto.randomUUID();
    const ext = ALLOWED_TYPES[mimeType];
    const webName = `${id}.${ext}`;
    const thumbName = `${id}.thumb.${ext}`;
    try {
      await saveMedia(webName, made.web);
      try {
        await saveMedia(thumbName, made.thumb);
      } catch (err) {
        await removeMedia(webName);
        throw err;
      }
    } catch (err) {
      if (err instanceof MediaUnavailableError) return res.status(503).json({ message: MEDIA_UNAVAILABLE_MESSAGE });
      throw err;
    }

    return res.status(201).json({ url: `/uploads/${webName}`, thumbUrl: `/uploads/${thumbName}` });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Internal server error' });
  }
});

// GET /api/v1/community/posts — member's own posts
communityRouter.get('/posts', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { memberId } = req.query;
    if (memberId !== undefined && !isUuid(memberId)) return res.status(400).json({ message: 'Invalid memberId' });
    const targetId = memberId ?? req.user!.id;

    const result = await pool.query(
      `SELECT
         cp.id, cp.body, ${maskedRegion('cp', '$2::uuid', 'cp.region', 'region')}, cp.reaction_count,
         cp.comment_count, cp.created_at, cp.moderation_status,
         COALESCE(
           json_agg(pm.url ORDER BY pm.sort_order) FILTER (WHERE pm.id IS NOT NULL),
           '[]'
         ) AS media,
         (SELECT row_to_json(d) FROM (
            SELECT stage, verdict, categories, quoted_span, reason, reviewer_question
            FROM moderation_decisions WHERE post_id = cp.id ORDER BY created_at DESC LIMIT 1
          ) d) AS latest_moderation_decision
       FROM community_posts cp
       LEFT JOIN post_media pm ON pm.post_id = cp.id
       WHERE cp.author_id = $1 AND cp.is_deleted = FALSE
         AND (cp.visibility = 'public' OR cp.author_id = $2)
         AND ${notBlockedWith('cp.author_id', '$2::uuid')}
         AND (cp.moderation_status = 'allowed' OR cp.author_id = $2)
       GROUP BY cp.id
       ORDER BY cp.created_at DESC
       LIMIT 50`,
      [targetId, req.user!.id]
    );

    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Internal server error' });
  }
});
