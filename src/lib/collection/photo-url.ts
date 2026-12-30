import { isLocalDevStorage } from "@/lib/storage/local-dev";
import { OUTFIT_BUCKET } from "@/lib/storage";

/**
 * Public address of a Collection photo. Collection photos are public by
 * design (the bucket is public); only clients' custom-design photos are
 * private. Returns null when no storage is configured.
 */
export function outfitPhotoUrl(storagePath: string): string | null {
  const encoded = storagePath.split("/").map(encodeURIComponent).join("/");
  // Development without Supabase: served from ./.dev-storage (never in production).
  if (isLocalDevStorage()) return `/api/dev-storage/public/${OUTFIT_BUCKET}/${encoded}`;
  const url = process.env.SUPABASE_URL?.replace(/\/+$/, "");
  return url ? `${url}/storage/v1/object/public/${OUTFIT_BUCKET}/${encoded}` : null;
}
