import { randomUUID } from "node:crypto";
import { CUSTOM_DESIGN_BUCKET, downloadFile, removeFiles, uploadFile } from "@/lib/storage";
import { detectImageKind, InvalidPhotoError, isStagingPath, sanitizePhoto } from "@/lib/storage/custom-design-photos";

// MoMo payment receipts (proof of payment) uploaded by clients.
//
// Same route as custom-design photos: the phone uploads straight to a random
// incoming/ path in the PRIVATE bucket, then the server checks the file's
// REAL type from its bytes:
//   - a photo (JPEG, PNG, WebP, HEIC) is re-encoded to WebP, which drops all
//     metadata (GPS location, phone model);
//   - a PDF is kept as-is (it can't be re-encoded); the admin route sends it
//     as a download, never shown inside the admin pages.
// Anything else, or anything over MAX_RECEIPT_BYTES, is refused. Stored under
// receipts/<orderId>/ and deleted with the client's personal data.
//
// A receipt is only evidence: uploading one never marks anything as paid.

export const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;
export const RECEIPT_ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,application/pdf,.pdf";

export type StoredReceipt = { path: string; type: "image/webp" | "application/pdf" };

export function isPdf(bytes: Buffer): boolean {
  return bytes.length >= 8 && bytes.toString("ascii", 0, 5) === "%PDF-";
}

/** Checks, cleans and stores a staged receipt; the staged original is always deleted. */
export async function storeReceipt(stagingPath: string, orderId: string): Promise<StoredReceipt> {
  if (!isStagingPath(stagingPath)) throw new InvalidPhotoError("Your receipt upload was not found. Please add it again.");
  let original: Buffer;
  try {
    original = await downloadFile(CUSTOM_DESIGN_BUCKET, stagingPath);
  } catch {
    throw new InvalidPhotoError("Your receipt upload was not found. Please add it again.");
  }
  try {
    if (original.length > MAX_RECEIPT_BYTES) throw new InvalidPhotoError("The receipt is larger than 5 MB. Use a smaller photo or PDF.");
    const base = `receipts/${orderId}/${randomUUID()}`;
    if (isPdf(original)) {
      await uploadFile(CUSTOM_DESIGN_BUCKET, `${base}.pdf`, original, "application/pdf");
      return { path: `${base}.pdf`, type: "application/pdf" };
    }
    if (!detectImageKind(original)) throw new InvalidPhotoError("Use a photo (JPEG, PNG, WebP or iPhone photo) or a PDF of your receipt.");
    const clean = await sanitizePhoto(original);
    await uploadFile(CUSTOM_DESIGN_BUCKET, `${base}.webp`, clean.data, "image/webp");
    return { path: `${base}.webp`, type: "image/webp" };
  } finally {
    await removeFiles(CUSTOM_DESIGN_BUCKET, [stagingPath]).catch(() => {});
  }
}
