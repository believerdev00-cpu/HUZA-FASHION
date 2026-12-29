import { cookies } from "next/headers";
import { clientIp, consumeRateLimit } from "@/lib/rate-limit";
import { createUploadSlot } from "@/lib/storage/custom-design-photos";
import { MAX_RECEIPT_BYTES } from "@/lib/storage/payment-receipts";
import { readTrackToken, TRACK_COOKIE } from "@/lib/orders/track-cookie";

// Gives the tracking page a one-time signed URL to upload ONE payment
// receipt (photo or PDF) straight to the PRIVATE bucket. Only for a client who
// has opened their order (signed track cookie). The file is checked by its
// bytes, cleaned and moved when the payment is submitted (storeReceipt).
export async function POST(request: Request) {
  const limit = await consumeRateLimit("uploadSlot", clientIp(request.headers));
  if (!limit.allowed) {
    return Response.json(
      { error: "Too many uploads. Please try again later." },
      { status: 429, headers: { "Retry-After": String(Math.ceil((limit.resetAt.getTime() - Date.now()) / 1000)) } },
    );
  }
  const orderId = readTrackToken((await cookies()).get(TRACK_COOKIE)?.value);
  if (!orderId) return Response.json({ error: "Your session ended. Please look up your order again." }, { status: 401 });

  const slot = await createUploadSlot();
  return Response.json({ path: slot.path, signedUrl: slot.signedUrl, maxBytes: MAX_RECEIPT_BYTES });
}
