import { requireAdmin } from "@/lib/auth/admin";
import { db } from "@/lib/db";
import { CUSTOM_DESIGN_BUCKET, downloadFile } from "@/lib/storage";

// A client's payment receipt (proof of a MoMo or bank payment), for the
// logged-in admin ONLY. Streamed after requireAdmin(): no shareable link, a
// copied URL shows the login page to anyone else, nothing is cached.
// Photos are shown (they were re-encoded to WebP on upload); PDFs are sent
// as a download so they never run inside the admin pages. Receipts are
// deleted with the client's personal data, after which this returns 404.

export async function GET(_request: Request, ctx: RouteContext<"/admin/payment-receipts/[id]">) {
  await requireAdmin();
  const { id } = await ctx.params;
  if (typeof id !== "string" || id.length > 40) return notFound();

  const payment = await db().payment.findUnique({
    where: { id },
    select: { receiptPath: true, receiptType: true, order: { select: { trackingCode: true } } },
  });
  if (!payment?.receiptPath) return notFound();
  const pdf = payment.receiptType === "application/pdf";

  let data: Buffer;
  try {
    data = await downloadFile(CUSTOM_DESIGN_BUCKET, payment.receiptPath);
  } catch {
    return notFound();
  }
  const name = `receipt-${payment.order.trackingCode}.${pdf ? "pdf" : "webp"}`.replace(/[^A-Za-z0-9.-]/g, "");
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": pdf ? "application/pdf" : "image/webp",
      "Content-Disposition": pdf ? `attachment; filename="${name}"` : "inline",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    },
  });
}

function notFound() {
  return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
}
