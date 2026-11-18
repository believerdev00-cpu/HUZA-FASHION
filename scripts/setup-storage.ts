// Creates (or updates) the two Supabase Storage buckets with their size and
// file-type limits. Run once per Supabase project, and again if BUCKETS change:
//
//   npm run setup:storage
import "dotenv/config";
import { BUCKETS, storage } from "@/lib/storage";

async function main() {
  const { data: existing, error } = await storage().listBuckets();
  if (error) throw error;

  for (const [id, options] of Object.entries(BUCKETS)) {
    const settings = {
      public: options.public,
      fileSizeLimit: options.fileSizeLimit,
      allowedMimeTypes: [...options.allowedMimeTypes],
    };
    const exists = existing?.some((b) => b.id === id);
    const result = exists
      ? await storage().updateBucket(id, settings)
      : await storage().createBucket(id, settings);
    if (result.error) throw result.error;
    console.log(`${exists ? "Updated" : "Created"} bucket "${id}" (${options.public ? "public" : "private"})`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
