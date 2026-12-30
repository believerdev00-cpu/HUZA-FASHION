import { requireAdmin } from "@/lib/auth/admin";
import { exportOrders, exportPayments, parseRange } from "@/lib/reports";

// CSV downloads for the Reports page. Admin only; no personal data.
export async function GET(request: Request) {
  await requireAdmin();
  const url = new URL(request.url);
  const kind = url.searchParams.get("kind");
  if (kind !== "orders" && kind !== "payments") return new Response("Unknown export", { status: 400 });
  const range = parseRange(url.searchParams.get("from"), url.searchParams.get("to"));
  const csv = kind === "orders" ? await exportOrders(range) : await exportPayments(range);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="huza-${kind}-${range.fromDay}-to-${range.toDay}.csv"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
