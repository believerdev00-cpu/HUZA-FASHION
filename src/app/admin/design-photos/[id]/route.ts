import { requireAdmin } from "@/lib/auth/admin";
import { db } from "@/lib/db";
import { CUSTOM_DESIGN_BUCKET, downloadFile } from "@/lib/storage";

// A client's custom-design photo, for the logged-in admin ONLY.
//
// The photo bytes are streamed through this route after requireAdmin(), so
// there is no shareable link: a copied URL shows the login page to anyone
// else. Nothing is cached by the browser or any proxy. The files are deleted
// with the client's other personal data (src/lib/privacy/purge.ts), after
// which this returns 404.

export async function GET(_request: Request, ctx: RouteContext<"/admin/design-photos/[id]">) {
  await requireAdmin();
  const { id } = await ctx.params;
  if (typeof id !== "string" || id.length > 40) return notFound();

  const photo = await db().customDesignPhoto.findUnique({ where: { id }, select: { storagePath: true } });
  if (!photo) return notFound();

  let data: Buffer;
  try {
    data = await downloadFile(CUSTOM_DESIGN_BUCKET, photo.storagePath);
  } catch {
    return notFound();
  }
  return new Response(new Uint8Array(data), {
    headers: {
      // Every stored photo was re-encoded to WebP on upload (custom-design-photos.ts).
      "Content-Type": "image/webp",
      "Content-Disposition": "inline",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}

function notFound() {
  return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
}
