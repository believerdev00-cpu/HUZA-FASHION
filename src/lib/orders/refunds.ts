import { randomUUID } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/orders/status";
import { MANUAL_PROVIDER } from "@/lib/orders/payments";
import { CLOSE_REASONS, REFUND_METHODS, type CloseReason, type RefundMethod } from "@/lib/orders/refunds-text";

export { CLOSE_REASONS, REFUND_METHODS };
import { AuditAction, OrderStatus, PaymentKind, PaymentMethod, PaymentStatus } from "@/generated/prisma/enums";

// REFUNDS. The money is sent back OUTSIDE the system (MoMo, Airtel Money or
// cash); the app keeps the record of it.
//
// When an order is cancelled, everything the client paid becomes
// Order.refundDueRwf (stock.ts cancelOrder). A MoMo payment that arrives
// after the cancellation is added to it (payments.ts markReceivedAfterCancel).
// While it is above 0 the order shows under "Refund to make", and the
// client's contact details are NOT deleted, so Huza can still reach them.
//
// The admin then either:
//   - records a refund (a Payment of kind REFUND, SUCCEEDED): refundDueRwf
//     goes down by the amount; several partial refunds are allowed;
//   - or settles it without refund (e.g. the client agreed Huza keeps the
//     deposit for fabric already bought): refundDueRwf goes to 0.
// Both write the audit history. Order.amountPaidRwf is never changed: it
// stays "money received for this order"; reports subtract refunds.

export class RefundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RefundError";
  }
}

const refundSchema = z.object({
  amountRwf: z.number().int("Whole francs only").min(1, "Enter the amount sent back").max(50_000_000),
  method: z.enum(Object.keys(REFUND_METHODS) as [RefundMethod, ...RefundMethod[]], { message: "Choose how the money was sent back" }),
  // A transaction ID or receipt number, written in the history.
  reference: z
    .string()
    .trim()
    .max(40)
    .regex(/^[A-Za-z0-9 -]*$/, "Use only letters and numbers for the reference")
    .optional(),
});

export async function recordRefund(
  orderId: string,
  input: { amountRwf: number; method: string; reference?: string },
  admin: Actor,
  now = new Date(),
) {
  const parsed = refundSchema.safeParse(input);
  if (!parsed.success) throw new RefundError(parsed.error.issues[0]?.message ?? "Check the refund.");
  const { amountRwf, method, reference } = parsed.data;

  return db().$transaction(async (tx) => {
    // One conditional update does the check and the change together: two
    // refunds recorded at the same moment can never exceed what is owed.
    const updated = await tx.order.updateMany({
      where: { id: orderId, status: OrderStatus.CANCELLED, refundDueRwf: { gte: amountRwf } },
      data: { refundDueRwf: { decrement: amountRwf } },
    });
    if (updated.count === 0) {
      const order = await tx.order.findUnique({ where: { id: orderId }, select: { status: true, refundDueRwf: true } });
      if (!order) throw new RefundError("Order not found.");
      if (order.status !== OrderStatus.CANCELLED) throw new RefundError("Refunds are recorded on cancelled orders only.");
      if (order.refundDueRwf === 0) throw new RefundError("Nothing is left to refund on this order.");
      throw new RefundError(`At most ${order.refundDueRwf.toLocaleString("en-US")} RWF is left to refund.`);
    }
    const payment = await tx.payment.create({
      data: {
        orderId,
        kind: PaymentKind.REFUND,
        method: method as PaymentMethod,
        provider: MANUAL_PROVIDER,
        providerRef: `refund:${randomUUID()}`,
        amountRwf,
        status: PaymentStatus.SUCCEEDED,
        paidAt: now,
        recordedById: admin.id,
      },
      select: { id: true, amountRwf: true },
    });
    const ref = reference?.replace(/\s+/g, " ").toUpperCase();
    await audit(tx, {
      action: AuditAction.REFUND_RECORDED,
      staffId: admin.id,
      orderId,
      paymentId: payment.id,
      amountRwf,
      detail: `Refund sent by ${REFUND_METHODS[method]}${ref ? `, reference ${ref}` : ""}`,
    });
    return payment;
  });
}

/** Nothing more will be refunded on this cancelled order. */
export async function closeRefund(orderId: string, reason: string, admin: Actor) {
  if (!(reason in CLOSE_REASONS)) throw new RefundError("Choose why nothing more is refunded.");
  return db().$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId }, select: { status: true, refundDueRwf: true } });
    if (!order || order.status !== OrderStatus.CANCELLED || order.refundDueRwf === 0) {
      throw new RefundError("There is no refund waiting on this order.");
    }
    const updated = await tx.order.updateMany({
      where: { id: orderId, refundDueRwf: order.refundDueRwf },
      data: { refundDueRwf: 0 },
    });
    if (updated.count === 0) throw new RefundError("The refund changed a moment ago. Reload and try again.");
    await audit(tx, {
      action: AuditAction.REFUND_CLOSED,
      staffId: admin.id,
      orderId,
      amountRwf: order.refundDueRwf,
      detail: `Not refunded: ${CLOSE_REASONS[reason as CloseReason]}`,
    });
  });
}
