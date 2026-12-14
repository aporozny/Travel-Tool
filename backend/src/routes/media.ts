import { Router, Request, Response } from 'express';
import { readMedia, MEDIA_MIME, MediaNotFoundError, MediaUnavailableError, MEDIA_UNAVAILABLE_MESSAGE } from '../services/mediaStorage';

/**
 * GET /uploads/:filename serves member photos from the media folder (LM-2).
 *
 * Nginx used to read the folder directly. The folder is now on the NAS and is readable only by the
 * app's own user, so nginx hands these requests to the backend instead. File names are random UUIDs,
 * so a photo is safe to cache for a year. The headers match what nginx used to send: the file can only
 * ever be shown as an image, never run as a page or a script.
 */
export const mediaRouter = Router();

mediaRouter.get('/:filename', async (req: Request, res: Response) => {
  const filename = req.params.filename;
  try {
    const data = await readMedia(filename);
    const ext = filename.split('.').pop() ?? '';
    res.setHeader('Content-Type', MEDIA_MIME[ext]);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; sandbox");
    // Helmet's default would block a page on another origin (local development) from showing the photo.
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    return res.status(200).send(data);
  } catch (err) {
    // Errors are never cached, so a photo comes back as soon as the storage does.
    res.setHeader('Cache-Control', 'no-store');
    if (err instanceof MediaNotFoundError) return res.status(404).json({ message: 'Not found' });
    if (err instanceof MediaUnavailableError) {
      res.setHeader('Retry-After', '30');
      return res.status(503).json({ message: MEDIA_UNAVAILABLE_MESSAGE });
    }
    console.error(err);
    return res.status(500).json({ message: 'Internal server error' });
  }
});
