import { db } from "@/lib/db";
import { releaseExpiredHolds, cancelOrder } from "@/lib/orders/stock";
import { purgePersonalData } from "@/lib/privacy/purge";
import { deleteOldRateLimitBuckets } from "@/lib/rate-limit";
import { getSettings } from "@/lib/settings";
import { deliverPending } from "@/lib/notify";
import { deleteOldContactMessages } from "@/lib/contact/messages";
import { deleteAbandonedUploads } from "@/lib/storage/custom-design-photos";
import { CancelReason, OrderStatus, OrderType } from "@/generated/prisma/enums";

/** Custom-design quotes not accepted within Settings.quoteExpiryDays are cancelled. */
export async function expireUnacceptedQuotes(now = new Date()): Promise<number> {
  const { quoteExpiryDays } = await getSettings();
  const cutoff = new Date(now.getTime() - quoteExpiryDays * 24 * 60 * 60 * 1000);
  const stale = await db().order.findMany({
    where: {
      type: OrderType.CUSTOM_DESIGN,
      status: OrderStatus.PRICE_SENT,
      priceSentAt: { lt: cutoff },
      // Not once the client has submitted or paid the deposit.
      payments: { none: { status: { in: ["PENDING", "SUCCEEDED"] } } },
    },
    select: { id: true },
    take: 500,
  });
  let count = 0;
  for (const { id } of stale) {
    if ((await cancelOrder(id, CancelReason.QUOTE_EXPIRED, { now })).cancelled) count++;
  }
  return count;
}

/** Finished message rows (no personal data in them) are kept 90 days for checking, then deleted. */
export async function deleteOldNotifications(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
  const { count } = await db().notification.deleteMany({ where: { status: { not: "PENDING" }, createdAt: { lt: cutoff } } });
  return count;
}

async function step<T>(name: string, run: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await run();
  } catch (error) {
    console.error(`daily job: ${name} failed`, error);
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Everything that runs once a day. Each step runs even if an earlier one
 * fails. Cancellations come first, so their stock is back on sale at once;
 * their personal data is deleted later, after the retention delay.
 */
export async function runDailyJobs(now = new Date()) {
  return {
    expiredHolds: await step("release expired holds", () => releaseExpiredHolds({ now })),
    expiredQuotes: await step("expire unaccepted quotes", () => expireUnacceptedQuotes(now)),
    // Before the purge: messages about these orders go out while the details still exist.
    notifications: await step("send waiting messages", () => deliverPending(500)),
    oldNotifications: await step("delete old message rows", () => deleteOldNotifications(now)),
    personalData: await step("purge personal data", () => purgePersonalData(now)),
    contactMessages: await step("delete old contact messages", () => deleteOldContactMessages(now)),
    abandonedUploads: await step("delete abandoned uploads", () => deleteAbandonedUploads(now)),
    rateLimitBuckets: await step("delete old rate-limit rows", () => deleteOldRateLimitBuckets(now)),
  };
}
