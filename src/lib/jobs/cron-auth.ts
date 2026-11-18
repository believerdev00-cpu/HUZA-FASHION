import { timingSafeEqual } from "node:crypto";
import { cronEnv } from "@/lib/env";

/**
 * Cron routes are plain URLs, so any scheduler can call them (Vercel Cron,
 * Supabase pg_cron + pg_net, GitHub Actions, cron-job.org...). They must
 * send:  Authorization: Bearer <CRON_SECRET>
 * Vercel Cron sends this header automatically when CRON_SECRET is set.
 */
export function isAuthorizedCron(request: Request): boolean {
  const header = request.headers.get("authorization") ?? "";
  const expected = Buffer.from(`Bearer ${cronEnv().CRON_SECRET}`);
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
