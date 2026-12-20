import { db } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";
import { OrderStatus, PaymentKind, PaymentStatus } from "@/generated/prisma/enums";

// REPORTS (admin only; every caller checks requireAdmin()).
//
// Dates are Kigali dates (UTC+2 all year, no summer time). A range is
// [from 00:00, to 24:00) Kigali time. Nothing here returns personal data:
// reports and exports use tracking codes, amounts, outfits, zones and dates.

export const KIGALI_OFFSET_MS = 2 * 60 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
export const MAX_RANGE_DAYS = 3 * 366;

export type Bucket = "day" | "week" | "month";
export type Range = { from: Date; to: Date; fromDay: string; toDay: string; bucket: Bucket; days: number };

/** "2026-12-20" for a moment, in Kigali time. */
export function kigaliDay(d: Date): string {
  return new Date(d.getTime() + KIGALI_OFFSET_MS).toISOString().slice(0, 10);
}

function startOfKigaliDay(day: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const d = new Date(`${day}T00:00:00+02:00`);
  return Number.isNaN(d.getTime()) || kigaliDay(d) !== day ? null : d;
}

/**
 * Reads ?from=YYYY-MM-DD&to=YYYY-MM-DD (both included). Missing or invalid
 * values fall back to the last 30 days; the order of the two is fixed and the
 * length is capped, so a bad link never errors or runs a huge query.
 */
export function parseRange(fromRaw: unknown, toRaw: unknown, now = new Date()): Range {
  const today = kigaliDay(now);
  let to = (typeof toRaw === "string" && startOfKigaliDay(toRaw)) || startOfKigaliDay(today)!;
  let from = (typeof fromRaw === "string" && startOfKigaliDay(fromRaw)) || new Date(to.getTime() - 29 * DAY);
  if (from > to) [from, to] = [to, from];
  if ((to.getTime() - from.getTime()) / DAY + 1 > MAX_RANGE_DAYS) from = new Date(to.getTime() - (MAX_RANGE_DAYS - 1) * DAY);
  const days = Math.round((to.getTime() - from.getTime()) / DAY) + 1;
  return {
    from,
    to: new Date(to.getTime() + DAY),
    fromDay: kigaliDay(from),
    toDay: kigaliDay(to),
    bucket: days <= 45 ? "day" : days <= 200 ? "week" : "month",
    days,
  };
}

/** Quick choices shown above the report. */
export function presets(now = new Date()) {
  const today = kigaliDay(now);
  const back = (n: number) => kigaliDay(new Date(startOfKigaliDay(today)!.getTime() - n * DAY));
  const month = today.slice(0, 7);
  const year = today.slice(0, 4);
  return [
    { label: "Last 7 days", from: back(6), to: today },
    { label: "Last 30 days", from: back(29), to: today },
    { label: "This month", from: `${month}-01`, to: today },
    { label: "Last 12 months", from: back(364), to: today },
    { label: "This year", from: `${year}-01-01`, to: today },
  ];
}

/** Every bucket key in the range, so empty days still show as 0. */
export function bucketKeys(range: Range): string[] {
  const keys: string[] = [];
  let d = startOfKigaliDay(range.fromDay)!;
  const end = range.to.getTime();
  const key = (x: Date) => bucketKey(x, range.bucket);
  while (d.getTime() < end) {
    const k = key(d);
    if (keys[keys.length - 1] !== k) keys.push(k);
    d = new Date(d.getTime() + DAY);
  }
  return keys;
}

/** Day "2026-12-20", week "2026-12-14" (its Monday), month "2026-12". */
export function bucketKey(moment: Date, bucket: Bucket): string {
  const local = new Date(moment.getTime() + KIGALI_OFFSET_MS);
  if (bucket === "month") return local.toISOString().slice(0, 7);
  if (bucket === "week") {
    const dow = (local.getUTCDay() + 6) % 7; // Monday = 0
    return new Date(local.getTime() - dow * DAY).toISOString().slice(0, 10);
  }
  return local.toISOString().slice(0, 10);
}

type SeriesRow = { k: string; type: string; n: bigint | number; amount: bigint | number | null };

export async function getReport(range: Range) {
  const inRange = { gte: range.from, lt: range.to };
  const unit = range.bucket;
  // Kigali local time for grouping: stored timestamps are UTC.
  const local = (col: string) => Prisma.raw(`("${col}" + interval '2 hours')`);
  const keyExpr = (col: string) =>
    unit === "month"
      ? Prisma.sql`to_char(date_trunc('month', ${local(col)}), 'YYYY-MM')`
      : Prisma.sql`to_char(date_trunc(${unit}, ${local(col)}), 'YYYY-MM-DD')`;

  const [placed, delivered, cancelled, received, refunds, top, zones, people, openMoney, refundOwed, orderSeries, moneySeries] = await Promise.all([
    db().order.groupBy({ by: ["type"], where: { createdAt: inRange }, _count: { _all: true } }),
    db().order.aggregate({ where: { status: OrderStatus.DELIVERED, deliveredAt: inRange }, _count: { _all: true }, _sum: { totalRwf: true }, _avg: { totalRwf: true } }),
    db().order.groupBy({ by: ["cancelReason"], where: { status: OrderStatus.CANCELLED, cancelledAt: inRange }, _count: { _all: true } }),
    db().payment.groupBy({
      by: ["method"],
      where: { status: PaymentStatus.SUCCEEDED, kind: { not: PaymentKind.REFUND }, paidAt: inRange },
      _sum: { amountRwf: true },
      _count: { _all: true },
    }),
    db().payment.aggregate({ where: { status: PaymentStatus.SUCCEEDED, kind: PaymentKind.REFUND, paidAt: inRange }, _sum: { amountRwf: true }, _count: { _all: true } }),
    db().orderItem.groupBy({
      by: ["outfitName"],
      where: { order: { createdAt: inRange, status: { not: OrderStatus.CANCELLED } } },
      _sum: { quantity: true },
      orderBy: { _sum: { quantity: "desc" } },
      take: 10,
    }),
    db().order.groupBy({
      by: ["deliveryZoneName"],
      where: { status: OrderStatus.DELIVERED, deliveredAt: inRange },
      _count: { _all: true },
      orderBy: { _count: { deliveryZoneName: "desc" } },
      take: 20,
    }),
    db().order.groupBy({ by: ["assignedToId"], where: { status: OrderStatus.DELIVERED, deliveredAt: inRange }, _count: { _all: true } }),
    // Now, not in the range: what open orders still owe.
    db().$queryRaw<{ owed: bigint | null; n: bigint }[]>`
      SELECT sum("totalRwf" - "amountPaidRwf") AS owed, count(*) AS n FROM "Order"
      WHERE "status" NOT IN ('CANCELLED', 'DELIVERED') AND "totalRwf" IS NOT NULL`,
    db().order.aggregate({ where: { status: OrderStatus.CANCELLED, refundDueRwf: { gt: 0 } }, _sum: { refundDueRwf: true }, _count: { _all: true } }),
    db().$queryRaw<SeriesRow[]>`
      SELECT ${keyExpr("createdAt")} AS k, "type"::text AS type, count(*) AS n, NULL::bigint AS amount
      FROM "Order" WHERE "createdAt" >= ${range.from} AND "createdAt" < ${range.to}
      GROUP BY 1, 2`,
    db().$queryRaw<SeriesRow[]>`
      SELECT ${keyExpr("paidAt")} AS k, "kind"::text AS type, count(*) AS n, sum("amountRwf") AS amount
      FROM "Payment" WHERE "status" = 'SUCCEEDED' AND "paidAt" >= ${range.from} AND "paidAt" < ${range.to}
      GROUP BY 1, 2`,
  ]);

  const names = await db().employee.findMany({
    where: { id: { in: people.map((p) => p.assignedToId).filter((x): x is string => Boolean(x)) } },
    select: { id: true, name: true },
  });

  const keys = bucketKeys(range);
  const ordersByKey = new Map(keys.map((k) => [k, { READY_MADE: 0, MADE_TO_MEASURE: 0, CUSTOM_DESIGN: 0 }]));
  for (const r of orderSeries) {
    const row = ordersByKey.get(r.k);
    if (row && r.type in row) row[r.type as keyof typeof row] += Number(r.n);
  }
  const moneyByKey = new Map(keys.map((k) => [k, { received: 0, refunded: 0 }]));
  for (const r of moneySeries) {
    const row = moneyByKey.get(r.k);
    if (!row) continue;
    if (r.type === "REFUND") row.refunded += Number(r.amount ?? 0);
    else row.received += Number(r.amount ?? 0);
  }

  const receivedTotal = received.reduce((n, r) => n + (r._sum.amountRwf ?? 0), 0);
  const refundedTotal = refunds._sum.amountRwf ?? 0;
  const placedByType = Object.fromEntries(placed.map((p) => [p.type, p._count._all])) as Partial<Record<string, number>>;

  return {
    range,
    orders: {
      placed: placed.reduce((n, p) => n + p._count._all, 0),
      byType: { READY_MADE: placedByType.READY_MADE ?? 0, MADE_TO_MEASURE: placedByType.MADE_TO_MEASURE ?? 0, CUSTOM_DESIGN: placedByType.CUSTOM_DESIGN ?? 0 },
      delivered: delivered._count._all,
      deliveredValueRwf: delivered._sum.totalRwf ?? 0,
      averageDeliveredRwf: delivered._avg.totalRwf === null ? null : Math.round(delivered._avg.totalRwf),
      cancelled: cancelled.reduce((n, c) => n + c._count._all, 0),
      cancelledBy: cancelled.map((c) => ({ reason: c.cancelReason, count: c._count._all })).sort((a, b) => b.count - a.count),
    },
    money: {
      receivedRwf: receivedTotal,
      byMethod: received.map((r) => ({ method: r.method, amountRwf: r._sum.amountRwf ?? 0, count: r._count._all })).sort((a, b) => b.amountRwf - a.amountRwf),
      refundedRwf: refundedTotal,
      refunds: refunds._count._all,
      netRwf: receivedTotal - refundedTotal,
      openOrdersOweRwf: Number(openMoney[0]?.owed ?? 0),
      openOrders: Number(openMoney[0]?.n ?? 0),
      refundsOwedRwf: refundOwed._sum.refundDueRwf ?? 0,
      refundsOwed: refundOwed._count._all,
    },
    topOutfits: top.map((t) => ({ name: t.outfitName, pieces: t._sum.quantity ?? 0 })),
    zones: zones.map((z) => ({ zone: z.deliveryZoneName ?? "No zone", count: z._count._all })),
    deliveryPeople: people
      .map((p) => ({ name: p.assignedToId ? (names.find((n) => n.id === p.assignedToId)?.name ?? "Removed") : "Not assigned", count: p._count._all }))
      .sort((a, b) => b.count - a.count),
    series: {
      orders: keys.map((k) => ({ key: k, ...ordersByKey.get(k)! })),
      money: keys.map((k) => ({ key: k, ...moneyByKey.get(k)! })),
    },
  };
}

export type Report = Awaited<ReturnType<typeof getReport>>;

// ─── CSV export ─────────────────────────────────────────────────────────

export const EXPORT_LIMIT = 20_000;

/**
 * One CSV cell. Quotes when needed, and neutralises spreadsheet formulas
 * (a cell starting with = + - @ or a tab/CR is prefixed with ').
 */
export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = v instanceof Date ? v.toISOString() : String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  // BOM so Excel opens UTF-8 (names with accents) correctly.
  return "﻿" + [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** "2026-12-20 14:05" in Kigali time. */
export function kigaliTime(d: Date | null): string {
  return d ? new Date(d.getTime() + KIGALI_OFFSET_MS).toISOString().slice(0, 16).replace("T", " ") : "";
}

/** Orders placed in the range. No client name, phone, email, address or measurements. */
export async function exportOrders(range: Range): Promise<string> {
  const orders = await db().order.findMany({
    where: { createdAt: { gte: range.from, lt: range.to } },
    orderBy: { createdAt: "asc" },
    take: EXPORT_LIMIT,
    select: {
      trackingCode: true,
      createdAt: true,
      type: true,
      status: true,
      paymentMethod: true,
      deliveryZoneName: true,
      subtotalRwf: true,
      deliveryFeeRwf: true,
      totalRwf: true,
      amountPaidRwf: true,
      refundDueRwf: true,
      deliveredAt: true,
      cancelledAt: true,
      cancelReason: true,
      assignedTo: { select: { name: true } },
      items: { select: { outfitName: true, setLabel: true, quantity: true } },
    },
  });
  return toCsv(
    ["Tracking code", "Placed (Kigali)", "Type", "Status", "Items", "Delivery zone", "Delivered by", "Payment method", "Subtotal RWF", "Delivery fee RWF", "Total RWF", "Paid RWF", "Refund still owed RWF", "Delivered (Kigali)", "Cancelled (Kigali)", "Cancel reason"],
    orders.map((o) => [
      o.trackingCode,
      kigaliTime(o.createdAt),
      o.type,
      o.status,
      o.items.map((i) => `${i.outfitName}${i.setLabel ? ` (${i.setLabel})` : ""}${i.quantity > 1 ? ` x${i.quantity}` : ""}`).join("; "),
      o.deliveryZoneName,
      o.assignedTo?.name,
      o.paymentMethod,
      o.subtotalRwf,
      o.deliveryFeeRwf,
      o.totalRwf,
      o.amountPaidRwf,
      o.refundDueRwf,
      kigaliTime(o.deliveredAt),
      kigaliTime(o.cancelledAt),
      o.cancelReason,
    ]),
  );
}

/** Money received and refunded in the range (by the date it was paid). */
export async function exportPayments(range: Range): Promise<string> {
  const payments = await db().payment.findMany({
    where: { status: PaymentStatus.SUCCEEDED, paidAt: { gte: range.from, lt: range.to } },
    orderBy: { paidAt: "asc" },
    take: EXPORT_LIMIT,
    select: {
      paidAt: true,
      kind: true,
      method: true,
      amountRwf: true,
      providerRef: true,
      order: { select: { trackingCode: true } },
      recordedBy: { select: { name: true } },
    },
  });
  return toCsv(
    ["Paid (Kigali)", "Tracking code", "Kind", "Method", "Amount RWF", "MoMo transaction ID", "Recorded by"],
    payments.map((p) => [
      kigaliTime(p.paidAt),
      p.order.trackingCode,
      p.kind,
      p.method,
      p.kind === "REFUND" ? -p.amountRwf : p.amountRwf,
      p.providerRef?.startsWith("momo:") ? p.providerRef.slice(5) : "",
      p.recordedBy?.name,
    ]),
  );
}
