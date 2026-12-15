import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { storageEnv } from "@/lib/env";
import { isLocalDevStorage, localDevStorage } from "./local-dev";

// Thin wrapper around Supabase Storage. All storage access goes through this
// folder, so moving to another provider (S3, R2...) means changing only here.
// The service-role key is SERVER-ONLY: never expose it with NEXT_PUBLIC_.

/** Public: Collection photos. */
export const OUTFIT_BUCKET = "outfits";
/** Private: clients' custom-design photos. Shown to staff only via short-lived signed URLs. */
export const CUSTOM_DESIGN_BUCKET = "custom-designs";

export const BUCKETS = {
  [OUTFIT_BUCKET]: {
    public: true,
    fileSizeLimit: 5 * 1024 * 1024,
    allowedMimeTypes: ["image/webp", "image/jpeg", "image/png"],
  },
  [CUSTOM_DESIGN_BUCKET]: {
    public: false,
    fileSizeLimit: 10 * 1024 * 1024, // must match MAX_UPLOAD_BYTES in custom-design-photos.ts
    allowedMimeTypes: ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"],
  },
} as const;

let client: SupabaseClient | undefined;

export function storage(): SupabaseClient["storage"] {
  // Development only (refuses to run in production): files on local disk.
  if (isLocalDevStorage()) return localDevStorage as unknown as SupabaseClient["storage"];
  if (!client) {
    const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = storageEnv();
    client = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return client.storage;
}

export async function removeFiles(bucket: string, paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  const { error } = await storage().from(bucket).remove(paths);
  if (error) throw new Error(`Could not delete files from ${bucket}: ${error.message}`);
}

export async function uploadFile(bucket: string, path: string, body: Buffer, contentType: string) {
  const { error } = await storage().from(bucket).upload(path, body, { contentType, upsert: false });
  if (error) throw new Error(`Could not upload ${path} to ${bucket}: ${error.message}`);
}

export async function downloadFile(bucket: string, path: string): Promise<Buffer> {
  const { data, error } = await storage().from(bucket).download(path);
  if (error || !data) throw new Error(`Could not download ${path} from ${bucket}: ${error?.message}`);
  return Buffer.from(await data.arrayBuffer());
}

/** A link that works for a few minutes, for staff to view a private photo. */
export async function signedViewUrl(bucket: string, path: string, expiresInSeconds = 300) {
  const { data, error } = await storage().from(bucket).createSignedUrl(path, expiresInSeconds);
  if (error || !data) throw new Error(`Could not sign ${path}: ${error?.message}`);
  return data.signedUrl;
}
