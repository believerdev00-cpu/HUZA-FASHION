import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { can } from "@/lib/auth/permissions";
import type { StaffActor } from "@/lib/orders/status";
import { AuditAction, OrderStatus, OrderType } from "@/generated/prisma/enums";

// Custom designs: Huza reviews the design and sends a price (quote). The
// client accepts it on the tracking page, then pays the deposit. Huza can
// change the price until the client accepts; after that it is fixed.

export class QuoteError extends Error {
  constructor(message: string) {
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
  staff: StaffActor,
  now = new Date(),
) {
  if (!can(staff.role, "priceCustomDesigns")) throw new QuoteError("Your role cannot price custom designs.");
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
      staffId: staff.id,
      orderId,
      fromStatus: order.status,
      toStatus: OrderStatus.PRICE_SENT,
      amountRwf: subtotalRwf,
      detail: order.status === OrderStatus.PRICE_SENT ? "Price changed" : "Price sent",
    });
  });
}

/** Client, from the tracking page (ownership proven by the track cookie). */
export async function acceptQuote(orderId: string, now = new Date()) {
  return db().$transaction(async (tx) => {
    const updated = await tx.order.updateMany({
      where: { id: orderId, type: OrderType.CUSTOM_DESIGN, status: OrderStatus.PRICE_SENT, quoteAcceptedAt: null },
      data: { quoteAcceptedAt: now },
    });
    if (updated.count === 0) throw new QuoteError("There is no price waiting for your answer.");
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { subtotalRwf: true } });
    await audit(tx, { action: AuditAction.QUOTE_ACCEPTED, staffId: null, orderId, amountRwf: order.subtotalRwf ?? undefined });
  });
}
