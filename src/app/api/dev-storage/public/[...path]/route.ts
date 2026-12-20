import { readFile } from "node:fs/promises";
import { isLocalDevStorage, localFilePath } from "@/lib/storage/local-dev";
import { OUTFIT_BUCKET } from "@/lib/storage";

// DEVELOPMENT ONLY: serves Collection photos from ./.dev-storage, standing in
// for Supabase's public "outfits" bucket. Only that public bucket: private
// custom-design photos are never served here. 404 unless
// STORAGE_DRIVER=local-dev and NODE_ENV is not "production".

export async function GET(_request: Request, ctx: RouteContext<"/api/dev-storage/public/[...path]">) {
  let enabled = false;
  try {
    enabled = process.env.NODE_ENV !== "production" && isLocalDevStorage();
  } catch {}
  const [bucket, ...rest] = (await ctx.params).path;
  if (!enabled || bucket !== OUTFIT_BUCKET || rest.length === 0) return new Response("Not found", { status: 404 });
  try {
    const data = await readFile(localFilePath(OUTFIT_BUCKET, rest.join("/")));
    return new Response(new Uint8Array(data), {
      headers: { "Content-Type": "image/webp", "Cache-Control": "public, max-age=60", "X-Content-Type-Options": "nosniff" },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
