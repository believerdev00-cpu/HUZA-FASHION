import { createHmac } from "node:crypto";
import { db } from "@/lib/db";
import { authEnv } from "@/lib/env";

// Fixed-window rate limiting stored in Postgres (table RateLimitBucket), so it
// works on any host — no Vercel KV or Redis needed.
//
// Privacy: identifiers (IP address, email) are HMAC-hashed before they are
// stored. The raw value never reaches the database. Rows older than a day are
// deleted by the daily job (src/lib/jobs/daily.ts).

export type RateLimitResult = {
  allowed: boolean;
  remaining: number;
  resetAt: Date;
};

export const RATE_LIMITS = {
  /** Order tracking lookup: per IP. */
  trackingLookup: { limit: 10, windowSeconds: 15 * 60 },
  /**
   * Admin login. Per IP; per email FROM ONE IP (so a stranger who knows the
   * email can't lock the owner out from elsewhere); and a wide per-email cap
   * as a brake on guessing from many IPs.
   */
  loginIp: { limit: 30, windowSeconds: 15 * 60 },
  loginEmailIp: { limit: 10, windowSeconds: 15 * 60 },
  loginEmailWide: { limit: 100, windowSeconds: 60 * 60 },
  /** Two-step login codes: per admin account. */
  twoFactor: { limit: 10, windowSeconds: 15 * 60 },
  /** Custom-design photo upload slots: per IP. */
  uploadSlot: { limit: 30, windowSeconds: 60 * 60 },
  /** Placing an order: per IP. */
  placeOrder: { limit: 10, windowSeconds: 60 * 60 },
  /** Submitting a MoMo transaction ID or accepting a quote: per IP. */
  trackAction: { limit: 20, windowSeconds: 60 * 60 },
  /** Contact page messages: per IP. */
  contactMessage: { limit: 5, windowSeconds: 60 * 60 },
} as const;

export type RateLimitScope = keyof typeof RATE_LIMITS;

export function hashIdentifier(value: string): string {
  return createHmac("sha256", authEnv().AUTH_SECRET)
    .update(`rate-limit:${value}`)
    .digest("base64url")
    .slice(0, 32);
}

export async function consumeRateLimit(
  scope: RateLimitScope,
  identifier: string,
): Promise<RateLimitResult> {
  const { limit, windowSeconds } = RATE_LIMITS[scope];
  const windowMs = windowSeconds * 1000;
  const windowStart = new Date(Math.floor(Date.now() / windowMs) * windowMs);
  const key = `${scope}:${hashIdentifier(identifier.trim().toLowerCase())}`;

  // One atomic statement: concurrent requests can't both slip under the limit.
  const rows = await db().$queryRaw<{ count: number }[]>`
    INSERT INTO "RateLimitBucket" ("key", "windowStart", "count")
    VALUES (${key}, ${windowStart}, 1)
    ON CONFLICT ("key", "windowStart")
    DO UPDATE SET "count" = "RateLimitBucket"."count" + 1
    RETURNING "count"`;

  const count = Number(rows[0]?.count ?? limit + 1);
  return {
    allowed: count <= limit,
    remaining: Math.max(0, limit - count),
    resetAt: new Date(windowStart.getTime() + windowMs),
  };
}

export async function deleteOldRateLimitBuckets(now = new Date()): Promise<number> {
  const longestWindowMs = Math.max(...Object.values(RATE_LIMITS).map((r) => r.windowSeconds)) * 1000;
  const cutoff = new Date(now.getTime() - Math.max(longestWindowMs, 24 * 60 * 60 * 1000));
  const { count } = await db().rateLimitBucket.deleteMany({ where: { windowStart: { lt: cutoff } } });
  return count;
}

/**
 * The client's IP address, as reported by the hosting platform's proxy.
 * Only trust these headers when the app runs behind a proxy that sets them
 * (Vercel, Netlify, Cloudflare, nginx...), which is how it is deployed.
 */
export function clientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]!.trim();
  return headers.get("x-real-ip")?.trim() || "unknown";
}
