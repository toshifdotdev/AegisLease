import express, { type RequestHandler, type Response } from "express";
import sharp, { type Metadata } from "sharp";
import { createRedisRateLimiter, rateLimitProfiles } from "../../middlewares/rate-limiter";
import { HttpError } from "../../utils/http-error";

/**
 * Every uploaded image is decoded and re-encoded on the server before it is
 * stored, so what we keep and serve is always a small, metadata-free WebP
 * produced by libvips, never the uploader's original bytes.
 *
 * Defences, in the order a request meets them:
 *  1. A per-IP upload rate limit (rateLimitProfiles.mediaUpload).
 *  2. A 2 MB cap on the request body, enforced while it streams in.
 *  3. Only PNG, JPEG and WebP, and the bytes must match the declared type.
 *     SVG is refused (it can carry script); the console rasterises SVG first.
 *  4. Decompression bombs: the pixel count is read from the header and
 *     anything over 4096 × 4096 is rejected before any pixel is decoded, and
 *     libvips stops on a truncated or corrupt file.
 *  5. Animated images are refused, so a 1000-frame file can't multiply the work.
 *  6. At most two images are processed at once; the rest wait briefly or get 503.
 *  7. Decoding is cut off after a few seconds.
 *  8. The output is resized to at most 512 × 512 and written without EXIF,
 *     GPS, XMP, ICC or comments, so nothing hidden in the original survives.
 *  9. It is served with a fixed image type, nosniff, and a sandboxing CSP.
 */

export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const MAX_INPUT_PIXELS = 4096 * 4096;
const MAX_OUTPUT_SIDE = 512;
const MAX_CONCURRENT = 2;
const MAX_WAITING = 8;
const OUTPUT_TYPE = "image/webp";

// Untrusted input: don't keep decoded images in libvips' cache.
sharp.cache(false);

const SIGNATURES: Array<{ type: string; test: (b: Buffer) => boolean }> = [
  { type: "image/png", test: (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { type: "image/jpeg", test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { type: "image/webp", test: (b) => b.length > 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP" },
];
export const ACCEPTED_IMAGE_TYPES = SIGNATURES.map((s) => s.type);

let active = 0;
const waiting: Array<() => void> = [];

async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= MAX_CONCURRENT) {
    if (waiting.length >= MAX_WAITING) {
      throw new HttpError(503, "The server is busy processing images. Try again in a moment.", "MEDIA_BUSY");
    }
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  active++;
  try {
    return await fn();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

const unsupported = (message: string) => new HttpError(415, message, "UNSUPPORTED_IMAGE");

/** Checks, decodes and re-encodes an uploaded image. Throws 415 for anything it won't accept. */
export async function sanitizeImage(body: unknown, declaredType: string | undefined): Promise<{ bytes: Buffer; contentType: string; width: number; height: number }> {
  const type = ((declaredType ?? "").split(";")[0] ?? "").trim().toLowerCase();
  const signature = SIGNATURES.find((s) => s.type === type);
  if (!signature || !Buffer.isBuffer(body) || body.length === 0) {
    throw unsupported("Upload a PNG, JPEG or WebP image.");
  }
  if (body.length > MAX_UPLOAD_BYTES) {
    throw new HttpError(413, `The image must be ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB or smaller.`, "IMAGE_TOO_LARGE");
  }
  if (!signature.test(body)) {
    throw unsupported(`The file isn't a valid ${type.replace("image/", "").toUpperCase()} image.`);
  }

  return withSlot(async () => {
    const options = { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" as const, animated: false, sequentialRead: true };
    let meta: Metadata;
    try {
      meta = await sharp(body, options).metadata();
    } catch (err) {
      if (err instanceof Error && /pixel limit/i.test(err.message)) {
        throw unsupported("The image has too many pixels. Use one under 4096 × 4096.");
      }
      throw unsupported("The image couldn't be read. It may be damaged.");
    }
    if (!meta.width || !meta.height) throw unsupported("The image has no size.");
    if (meta.width * meta.height > MAX_INPUT_PIXELS) {
      throw unsupported(`The image is too large (${meta.width} × ${meta.height}). Use one under 4096 × 4096 pixels.`);
    }
    if ((meta.pages ?? 1) > 1) throw unsupported("Animated images aren't supported. Use a still image.");
    const declaredFormat = type === "image/jpeg" ? "jpeg" : type.replace("image/", "");
    if (meta.format !== declaredFormat) throw unsupported("The file's contents don't match its type.");

    try {
      const { data, info } = await sharp(body, options)
        .timeout({ seconds: 5 })
        .rotate() // apply the camera orientation before EXIF is dropped
        .resize(MAX_OUTPUT_SIDE, MAX_OUTPUT_SIDE, { fit: "inside", withoutEnlargement: true })
        .webp({ quality: 90, alphaQuality: 100, effort: 4 })
        .toBuffer({ resolveWithObject: true });
      return { bytes: data, contentType: OUTPUT_TYPE, width: info.width, height: info.height };
    } catch (err) {
      if (err instanceof Error && /timeout/i.test(err.message)) throw unsupported("The image took too long to process.");
      throw unsupported("The image couldn't be processed. It may be damaged.");
    }
  });
}

const uploadLimiter = createRedisRateLimiter(rateLimitProfiles.mediaUpload);
const rawImage = express.raw({ type: ACCEPTED_IMAGE_TYPES, limit: MAX_UPLOAD_BYTES });

/** Rate limit, then read the raw image body with a clear error when it's too big. */
export const imageUploadBody: RequestHandler[] = [
  uploadLimiter,
  (req, res, next) =>
    rawImage(req, res, (err?: unknown) => {
      if ((err as { type?: string } | undefined)?.type === "entity.too.large") {
        next(new HttpError(413, `The image must be ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB or smaller.`, "IMAGE_TOO_LARGE"));
        return;
      }
      next(err as Error | undefined);
    }),
];

/**
 * Sends a stored image. A request for the current version (`?v=`) may be
 * cached for good; anything else revalidates.
 */
export function sendStoredImage(res: Response, image: { bytes: Buffer; contentType: string; version: string | null }, requestedVersion: unknown) {
  const pinned = typeof requestedVersion === "string" && requestedVersion === image.version;
  res.setHeader("Content-Type", image.contentType);
  res.setHeader("Content-Length", String(image.bytes.length));
  res.setHeader("Cache-Control", pinned ? "private, max-age=31536000, immutable" : "private, no-cache");
  res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
  res.setHeader("Content-Disposition", "inline");
  res.send(image.bytes);
}
