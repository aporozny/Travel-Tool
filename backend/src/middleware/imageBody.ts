import express, { Request, Response, NextFunction } from 'express';

/**
 * Reads a raw image file sent as the request body (LM-2 task 2.1). The limit is a little over the 10 MB
 * the route allows, so the route can give the proper message for a file that is only slightly too big.
 * A file far over the limit is refused here, before it is read into memory.
 */
export const imageBody = [
  express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '11mb' }),
  (err: { type?: string } | undefined, _req: Request, res: Response, next: NextFunction) => {
    if (err?.type === 'entity.too.large') return res.status(413).json({ message: 'Image too large (max 10MB)' });
    return next(err);
  },
];
