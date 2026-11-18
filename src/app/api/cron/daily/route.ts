import { runDailyJobs } from "@/lib/jobs/daily";
import { isAuthorizedCron } from "@/lib/jobs/cron-auth";

// Daily maintenance: expired holds, expired quotes, personal-data deletion,
// abandoned uploads, old rate-limit rows. See src/lib/jobs/daily.ts.
export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) return new Response("Unauthorized", { status: 401 });
  const result = await runDailyJobs();
  return Response.json(result);
}
