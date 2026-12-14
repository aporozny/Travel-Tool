/**
 * Turns an uploaded photo into the two files Drift stores (LM-2 task 2.1): a web size and a thumbnail.
 *
 * Every output is decoded and written fresh, so all metadata is dropped, notably the GPS position a
 * phone writes into each photo. The phone's rotation is applied first. The client's bytes are never
 * stored as sent. Photos are never enlarged.
 */
import sharp, { Sharp } from 'sharp';

export const WEB_MAX_PX = 2048;
export const THUMB_MAX_PX = 400;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export type AllowedMime = 'image/jpeg' | 'image/png' | 'image/webp';

export const ALLOWED_TYPES: Record<AllowedMime, 'jpg' | 'png' | 'webp'> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export const isAllowedMime = (m: unknown): m is AllowedMime =>
  typeof m === 'string' && Object.prototype.hasOwnProperty.call(ALLOWED_TYPES, m);

/** Do the file's own first bytes match the type the client claims? */
export function looksLikeImage(buf: Buffer, mimeType: string): boolean {
  switch (mimeType) {
    case 'image/jpeg': return buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    case 'image/png': return buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case 'image/webp': return buf.length > 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP';
    default: return false;
  }
}

export class InvalidImageError extends Error {
  constructor() {
    super('That file is not a valid image');
    this.name = 'InvalidImageError';
  }
}

function encode(img: Sharp, mimeType: AllowedMime, quality: number): Promise<Buffer> {
  return mimeType === 'image/jpeg' ? img.jpeg({ quality }).toBuffer()
    : mimeType === 'image/png' ? img.png({ compressionLevel: 9 }).toBuffer()
    : img.webp({ quality }).toBuffer();
}

/** Returns the web size and the thumbnail, both in the same format as the upload. Throws InvalidImageError. */
export async function makeWebAndThumb(input: Buffer, mimeType: AllowedMime): Promise<{ web: Buffer; thumb: Buffer }> {
  try {
    const base = () => sharp(input, { limitInputPixels: 50_000_000, failOn: 'error' }).rotate();
    const fit = (px: number) => ({ width: px, height: px, fit: 'inside' as const, withoutEnlargement: true });
    const [web, thumb] = await Promise.all([
      encode(base().resize(fit(WEB_MAX_PX)), mimeType, 82),
      encode(base().resize(fit(THUMB_MAX_PX)), mimeType, 78),
    ]);
    return { web, thumb };
  } catch {
    throw new InvalidImageError();
  }
}
