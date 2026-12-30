import { randomUUID } from "node:crypto";
import sharp from "sharp";
import convertHeic from "heic-convert";
import {
  CUSTOM_DESIGN_BUCKET,
  downloadFile,
  removeFiles,
  storage,
  uploadFile,
} from "@/lib/storage";

// Custom-design photo uploads
// ───────────────────────────
// 1. The server hands the client a signed upload URL for a random path under
//    incoming/ in the PRIVATE bucket. The bucket itself limits size and MIME
//    type (see BUCKETS in ./index.ts and scripts/setup-storage.ts).
// 2. The phone uploads straight to Supabase, so large photos never pass
//    through our server's request-size limit.
// 3. When the order is submitted, processIncomingPhoto() downloads the
//    original, checks its real type from its bytes (not the name or the
//    declared MIME type), re-encodes it to WebP and stores the clean copy
//    under orders/<orderId>/. Re-encoding drops ALL metadata: EXIF (GPS
//    location, phone model, date), XMP and IPTC. The original is deleted.
// 4. Originals left in incoming/ (abandoned forms) are deleted by the daily
//    job after STAGING_MAX_AGE_MS.

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_PHOTOS_PER_ORDER = 5;
export const STAGING_PREFIX = "incoming";
export const STAGING_MAX_AGE_MS = 60 * 60 * 1000;
const MAX_DIMENSION = 2000;
const MAX_INPUT_PIXELS = 50_000_000;

export type ImageKind = "jpeg" | "png" | "webp" | "heic";

export class InvalidPhotoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidPhotoError";
  }
}

/** Detects the real file type from its first bytes. */
export function detectImageKind(bytes: Buffer): ImageKind | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "webp";
  if (bytes.toString("ascii", 4, 8) === "ftyp") {
    const brand = bytes.toString("ascii", 8, 12);
    if (["heic", "heix", "heim", "heis", "hevc", "hevx", "mif1", "msf1"].includes(brand)) return "heic";
  }
  return null;
}

/**
 * Validates and re-encodes a photo. The result is a WebP with no metadata,
 * rotated upright, at most 2000 px on its longest side.
 */
export async function sanitizePhoto(input: Buffer): Promise<{ data: Buffer; width: number; height: number }> {
  if (input.length === 0) throw new InvalidPhotoError("The file is empty.");
  if (input.length > MAX_UPLOAD_BYTES) throw new InvalidPhotoError("The photo is larger than 10 MB.");

  const kind = detectImageKind(input);
  if (!kind) throw new InvalidPhotoError("Only JPEG, PNG, WebP or HEIC photos are accepted.");

  // sharp's prebuilt binaries can't decode HEIC (iPhone photos), so convert
  // those to JPEG first. Metadata is dropped in the re-encode below anyway.
  const decodable =
    kind === "heic"
      ? Buffer.from(await convertHeic({ buffer: input, format: "JPEG", quality: 0.92 }))
      : input;

  try {
    const { data, info } = await sharp(decodable, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" })
      .rotate() // apply the EXIF orientation before the EXIF is dropped
      .resize({ width: MAX_DIMENSION, height: MAX_DIMENSION, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      // No .withMetadata()/.keepExif(): sharp writes no EXIF, XMP or IPTC.
      .toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  } catch {
    throw new InvalidPhotoError("The photo could not be read. Please try another one.");
  }
}

/** Step 1: a one-time upload URL for a random staging path. */
export async function createUploadSlot(): Promise<{ path: string; token: string; signedUrl: string }> {
  const path = `${STAGING_PREFIX}/${randomUUID()}`;
  const { data, error } = await storage().from(CUSTOM_DESIGN_BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw new Error(`Could not create upload URL: ${error?.message}`);
  return { path: data.path, token: data.token, signedUrl: data.signedUrl };
}

export function isStagingPath(path: string): boolean {
  return /^incoming\/[0-9a-f-]{36}$/.test(path);
}

/** Step 3: clean copy for the order, original deleted. Returns the stored path. */
export async function processIncomingPhoto(stagingPath: string, orderId: string): Promise<string> {
  const { path } = await moveCleanCopy(stagingPath, CUSTOM_DESIGN_BUCKET, `orders/${orderId}/${randomUUID()}.webp`);
  return path;
}

/**
 * Checks and re-encodes a staged upload, stores the clean WebP at
 * bucket/finalPath and deletes the original. Also used for Collection
 * photos (admin uploads go through the same private staging area).
 */
export async function moveCleanCopy(
  stagingPath: string,
  bucket: string,
  finalPath: string,
): Promise<{ path: string; width: number; height: number }> {
  if (!isStagingPath(stagingPath)) throw new InvalidPhotoError("Unknown upload.");
  const original = await downloadFile(CUSTOM_DESIGN_BUCKET, stagingPath);
  try {
    const clean = await sanitizePhoto(original);
    await uploadFile(bucket, finalPath, clean.data, "image/webp");
    return { path: finalPath, width: clean.width, height: clean.height };
  } finally {
    await removeFiles(CUSTOM_DESIGN_BUCKET, [stagingPath]);
  }
}

/** Deletes staging originals older than STAGING_MAX_AGE_MS. */
export async function deleteAbandonedUploads(now = new Date()): Promise<number> {
  const bucket = storage().from(CUSTOM_DESIGN_BUCKET);
  const { data, error } = await bucket.list(STAGING_PREFIX, {
    limit: 1000,
    sortBy: { column: "created_at", order: "asc" },
  });
  if (error) throw new Error(`Could not list staging uploads: ${error.message}`);

  const cutoff = now.getTime() - STAGING_MAX_AGE_MS;
  const old = (data ?? [])
    .filter((f) => f.id && f.created_at && new Date(f.created_at).getTime() < cutoff)
    .map((f) => `${STAGING_PREFIX}/${f.name}`);
  await removeFiles(CUSTOM_DESIGN_BUCKET, old);
  return old.length;
}
