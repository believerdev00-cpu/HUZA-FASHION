import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { checkLocalSignature, isLocalDevStorage, localFilePath } from "@/lib/storage/local-dev";
import { MAX_UPLOAD_BYTES } from "@/lib/storage/custom-design-photos";

// DEVELOPMENT ONLY: upload/view endpoints for the local-disk storage driver
// (src/lib/storage/local-dev.ts). Always 404 unless STORAGE_DRIVER=local-dev
// and NODE_ENV is not "production".

function enabled(): boolean {
  try {
    return process.env.NODE_ENV !== "production" && isLocalDevStorage();
  } catch {
    return false;
  }
}

function params(request: Request) {
  const q = new URL(request.url).searchParams;
  return { bucket: q.get("bucket") ?? "", path: q.get("path") ?? "", exp: q.get("exp") ?? "", sig: q.get("sig") ?? "" };
}

export async function PUT(request: Request, ctx: RouteContext<"/api/dev-storage/[op]">) {
  if (!enabled() || (await ctx.params).op !== "upload") return new Response("Not found", { status: 404 });
  const { bucket, path, exp, sig } = params(request);
  if (!checkLocalSignature("upload", bucket, path, exp, sig)) return new Response("Forbidden", { status: 403 });
  const body = Buffer.from(await request.arrayBuffer());
  if (body.length === 0 || body.length > MAX_UPLOAD_BYTES) return new Response("Bad size", { status: 413 });
  const file = localFilePath(bucket, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, body);
  return Response.json({ Key: `${bucket}/${path}` });
}

export async function GET(request: Request, ctx: RouteContext<"/api/dev-storage/[op]">) {
  if (!enabled() || (await ctx.params).op !== "view") return new Response("Not found", { status: 404 });
  const { bucket, path, exp, sig } = params(request);
  if (!checkLocalSignature("view", bucket, path, exp, sig)) return new Response("Forbidden", { status: 403 });
  try {
    const data = await readFile(localFilePath(bucket, path));
    return new Response(new Uint8Array(data), { headers: { "Content-Type": "image/webp", "Cache-Control": "private, no-store" } });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
