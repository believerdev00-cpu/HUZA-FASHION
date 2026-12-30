import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/orders/status";
import { AuditAction, CancelReason, OrderStatus, OrderType } from "@/generated/prisma/enums";

// Custom designs: Huza reviews the design and sends a price (quote). The
// client accepts it on the tracking page, then pays the deposit. Huza can
// change the price until the client accepts; after that it is fixed.

export class QuoteError extends Error {
  constructor(
    message: string,
    readonly code?: "changed",
  ) {
    super(message);
    this.name = "QuoteError";
  }
}

const quoteSchema = z.object({
  subtotalRwf: z.number().int("Whole francs only").min(1, "Enter the price").max(50_000_000),
  note: z.string().trim().max(500).optional(),
});

export async function sendQuote(
  orderId: string,
  input: { subtotalRwf: number; note?: string },
  admin: Actor,
  now = new Date(),
) {
  const parsed = quoteSchema.safeParse(input);
  if (!parsed.success) throw new QuoteError(parsed.error.issues[0]?.message ?? "Check the price.");
  const { subtotalRwf, note } = parsed.data;

  return db().$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      select: { type: true, status: true, deliveryFeeRwf: true, quoteAcceptedAt: true },
    });
    if (!order || order.type !== OrderType.CUSTOM_DESIGN) throw new QuoteError("Only custom designs get a quote.");
    const updated = await tx.order.updateMany({
      where: { id: orderId, status: { in: [OrderStatus.RECEIVED, OrderStatus.PRICE_SENT] }, quoteAcceptedAt: null },
      data: {
        subtotalRwf,
        totalRwf: subtotalRwf + order.deliveryFeeRwf,
        quoteNote: note || null,
        priceSentAt: now,
        status: OrderStatus.PRICE_SENT,
      },
    });
    if (updated.count === 0) throw new QuoteError("The client already accepted the price, or the order is closed.");
    await audit(tx, {
      action: AuditAction.QUOTE_SENT,
      staffId: admin.id,
      orderId,
      fromStatus: order.status,
      toStatus: OrderStatus.PRICE_SENT,
      amountRwf: subtotalRwf,
      detail: order.status === OrderStatus.PRICE_SENT ? "Price changed" : "Price sent",
    });
  });
}

/** Client, from the tracking page (ownership proven by the track cookie). */
/**
 * The price the client was looking at when they pressed Accept: the amount,
 * and when Huza last sent or changed it (priceSentAt changes on every send,
 * including a changed note), so it works as the quote's version.
 */
export type ShownQuote = { priceRwf: number; sentAtMs: number };

/** Reads the shown quote from the Accept form; null when it is missing or not a real value. */
export function parseShownQuote(price: unknown, sentAt: unknown): ShownQuote | null {
  if (typeof price !== "string" || typeof sentAt !== "string") return null;
  if (!/^\d{1,9}$/.test(price) || !/^\d{1,15}$/.test(sentAt)) return null;
  const priceRwf = Number(price);
  const sentAtMs = Number(sentAt);
  return priceRwf >= 1 && sentAtMs >= 1 ? { priceRwf, sentAtMs } : null;
}

export const QUOTE_CHANGED_MESSAGE =
  "Huza changed the price since you opened this page. Please read the new price below before you accept.";

/**
 * Client accepts the price. Only the exact price they were shown: if Huza
 * changed it meanwhile, nothing is accepted. One database update does the
 * check and the change together, so two Accept presses at the same moment
 * accept it once.
 */
export async function acceptQuote(orderId: string, shown: ShownQuote, now = new Date()) {
  return db().$transaction(async (tx) => {
    const updated = await tx.order.updateMany({
      where: {
        id: orderId,
        type: OrderType.CUSTOM_DESIGN,
        status: OrderStatus.PRICE_SENT,
        quoteAcceptedAt: null,
        subtotalRwf: shown.priceRwf,
        priceSentAt: new Date(shown.sentAtMs),
      },
      data: { quoteAcceptedAt: now },
    });
    if (updated.count === 0) {
      const order = await tx.order.findUnique({ where: { id: orderId }, select: { status: true, quoteAcceptedAt: true } });
      if (order?.quoteAcceptedAt) throw new QuoteError("You already accepted this price.");
      if (order?.status === OrderStatus.PRICE_SENT) throw new QuoteError(QUOTE_CHANGED_MESSAGE, "changed");
      throw new QuoteError("There is no price waiting for your answer.");
    }
    await audit(tx, { action: AuditAction.QUOTE_ACCEPTED, staffId: null, orderId, amountRwf: shown.priceRwf });
  });
}

export async function declineQuote(orderId: string, now = new Date()) {
  return db().$transaction(async (tx) => {
    const updated = await tx.order.updateMany({
      where: { id: orderId, type: OrderType.CUSTOM_DESIGN, status: OrderStatus.PRICE_SENT, quoteAcceptedAt: null },
      data: { status: OrderStatus.CANCELLED, cancelledAt: now, cancelReason: CancelReason.QUOTE_DECLINED },
    });
    if (updated.count === 0) throw new QuoteError("There is no price waiting for your answer.");
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { subtotalRwf: true } });
    await audit(tx, { action: AuditAction.QUOTE_DECLINED, staffId: null, orderId, amountRwf: order.subtotalRwf ?? undefined });
    await audit(tx, {
      action: AuditAction.ORDER_CANCELLED,
      staffId: null,
      orderId,
      fromStatus: OrderStatus.PRICE_SENT,
      toStatus: OrderStatus.CANCELLED,
      detail: CancelReason.QUOTE_DECLINED,
    });
  });
}
