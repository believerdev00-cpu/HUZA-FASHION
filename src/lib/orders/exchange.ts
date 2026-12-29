import { OrderStatus, OrderType } from "@/generated/prisma/enums";

// EXCHANGE PERIOD for ready-made outfits (owner's policy on /returns: a size
// exchange, unworn and with tags, no money back). This file is the ONE place
// that decides whether an order can still be exchanged; the admin order page
// and the client's tracking page both use exchangeWindow().
//
// The number of days is set by the admin (Settings.exchangeDays) and COPIED
// onto the order when it is delivered (Order.exchangeDays, see status.ts). A
// later change of the setting therefore never takes an exchange away from a
// client who was promised more days, and never extends old orders silently.

export const EXCHANGE_DAYS_MIN = 1;
export const EXCHANGE_DAYS_MAX = 60;

const DAY_MS = 24 * 60 * 60 * 1000;

export type ExchangeWindow =
  /** Ready-made and delivered with a known number of days. */
  | { kind: "known"; days: number; until: Date; open: boolean }
  /** Ready-made and delivered before any number was set: the admin decides. */
  | { kind: "not_set"; deliveredAt: Date };

type OrderForExchange = {
  type: OrderType;
  status: OrderStatus;
  deliveredAt: Date | null;
  exchangeDays: number | null;
};

/**
 * The exchange window of an order, or null when exchanges don't apply
 * (made-to-measure, custom designs, or not delivered yet). The window ends
 * at the same time of day, `days` days after delivery.
 */
export function exchangeWindow(order: OrderForExchange, now = new Date()): ExchangeWindow | null {
  if (order.type !== OrderType.READY_MADE || order.status !== OrderStatus.DELIVERED || !order.deliveredAt) return null;
  if (order.exchangeDays == null) return { kind: "not_set", deliveredAt: order.deliveredAt };
  const until = new Date(order.deliveredAt.getTime() + order.exchangeDays * DAY_MS);
  return { kind: "known", days: order.exchangeDays, until, open: now.getTime() < until.getTime() };
}

/** "7 days", "1 day". */
export const daysLabel = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
