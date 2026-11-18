import { releaseExpiredHolds } from "@/lib/orders/stock";
import { isAuthorizedCron } from "@/lib/jobs/cron-auth";

// Returns expired stock holds to sale. Vercel Hobby can only run cron jobs
// once a day; on Pro (or another scheduler), call this every 15–60 minutes.
// Holds are also released on demand for a set before it is shown or sold.
export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) return new Response("Unauthorized", { status: 401 });
  const result = await releaseExpiredHolds();
  return Response.json(result);
}
