import { releaseExpiredHolds } from "@/lib/orders/stock";
import { isAuthorizedCron } from "@/lib/jobs/cron-auth";
import { deliverPending } from "@/lib/notify";

// Returns expired stock holds to sale. Vercel Hobby can only run cron jobs
// once a day; on Pro (or another scheduler), call this every 15–60 minutes.
// Holds are also released on demand for a set before it is shown or sold.
export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) return new Response("Unauthorized", { status: 401 });
  const result = await releaseExpiredHolds();
  // Also a retry point for messages that failed to send.
  const notifications = await deliverPending(200).catch(() => ({ error: "delivery failed" }));
  return Response.json({ ...result, notifications });
}
