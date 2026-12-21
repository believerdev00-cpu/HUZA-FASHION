import { clientIp, consumeRateLimit } from "@/lib/rate-limit";
import { getSettings } from "@/lib/settings";
import { createUploadSlot, MAX_UPLOAD_BYTES } from "@/lib/storage/custom-design-photos";

// Gives the Custom Order form a one-time signed URL to upload one photo
// straight to the private bucket. The photo is checked, stripped of metadata
// and re-encoded when the order is submitted (processIncomingPhoto).
export async function POST(request: Request) {
  const limit = await consumeRateLimit("uploadSlot", clientIp(request.headers));
  if (!limit.allowed) {
    return Response.json(
      { error: "Too many uploads. Please try again later." },
      { status: 429, headers: { "Retry-After": String(Math.ceil((limit.resetAt.getTime() - Date.now()) / 1000)) } },
    );
  }

  // The form is hidden while orders are closed; this endpoint must refuse too.
  if (!(await getSettings()).ordersOpen) {
    return Response.json({ error: "Online ordering is not open yet." }, { status: 403 });
  }

  const slot = await createUploadSlot();
  return Response.json({
    path: slot.path,
    token: slot.token,
    signedUrl: slot.signedUrl,
    maxBytes: MAX_UPLOAD_BYTES,
    accept: ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"],
  });
}
