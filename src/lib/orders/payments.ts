import { randomUUID } from "node:crypto";
import { db, type Tx } from "@/lib/db";
import { audit } from "@/lib/audit";
import { getSettings } from "@/lib/settings";
import { isMomoConfigured } from "@/lib/orders/place";
import { nextPaymentDue } from "@/lib/orders/money";
import { Prisma } from "@/generated/prisma/client";
import {
  AuditAction,
  OrderStatus,
  OrderType,
  PaymentKind,
  PaymentMethod,
  PaymentStatus,
  ReservationStatus,
} from "@/generated/prisma/enums";

// Manual payments.
//
// MANUAL MoMo: the client sends the amount to Huza's MoMo number, then enters
// the MoMo transaction ID on the tracking page. The payment stays PENDING
// until the admin finds that transaction in Huza's MoMo statement and
// VERIFIES it (or rejects it). Only verification adds to amountPaidRwf.
//
// No duplicates, enforced by the database:
//   - a MoMo transaction ID can be used once (unique provider + providerRef);
//   - at most one PENDING or SUCCEEDED payment per order and kind;
//   - amountPaidRwf can never exceed totalRwf (CHECK).
// Every step writes an AuditEvent in the same transaction.

export const MANUAL_PROVIDER = "manual";

export type PaymentErrorCode =
  | "not_found"
  | "not_payable"
  | "momo_off"
  | "quote_not_accepted"
  | "invalid_reference"
  | "reference_used"
  | "already_pending"
  | "already_processed"
  | "order_cancelled";

export class PaymentError extends Error {
  constructor(public readonly code: PaymentErrorCode, message: string) {
    super(message);
    this.name = "PaymentError";
  }
}

/** The admin account doing it (written in the history and on the payment). */
export type StaffRef = { id: string };

export const REJECT_REASONS = {
  not_found: "Transaction not found in Huza's MoMo statement",
  wrong_amount: "Amount received does not match",
  other: "Other (client contacted)",
} as const;
export type RejectReason = keyof typeof REJECT_REASONS;

/** "  ab 12345 " → "AB12345"; null when it can't be a transaction ID. */
export function normalizeMomoReference(input: string): string | null {
  const ref = input.toUpperCase().replace(/[\s-]/g, "");
  return /^[A-Z0-9]{6,30}$/.test(ref) ? ref : null;
}

/** Client, from the tracking page (ownership already proven by the track cookie). */
export async function submitMomoPayment(orderId: string, reference: string, now = new Date()) {
  const ref = normalizeMomoReference(reference);
  if (!ref) throw new PaymentError("invalid_reference", "Enter the transaction ID from your MoMo confirmation message.");
  const settings = await getSettings();
  if (!isMomoConfigured(settings)) throw new PaymentError("momo_off", "MoMo payment is not available yet.");

  try {
    return await db().$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: orderId },
        select: { id: true, type: true, status: true, paymentMethod: true, totalRwf: true, amountPaidRwf: true, depositPercent: true, quoteAcceptedAt: true },
      });
      if (!order) throw new PaymentError("not_found", "Order not found.");
      if (order.status === OrderStatus.CANCELLED || order.status === OrderStatus.DELIVERED) {
        throw new PaymentError("not_payable", "This order can no longer be paid online.");
      }
      if (order.type === OrderType.READY_MADE && order.paymentMethod !== PaymentMethod.MTN_MOMO) {
        throw new PaymentError("not_payable", "This order is paid in cash on delivery.");
      }
      if (order.type === OrderType.CUSTOM_DESIGN && !order.quoteAcceptedAt) {
        throw new PaymentError("quote_not_accepted", "Please accept the price first.");
      }
      const due = nextPaymentDue(order);
      if (!due) throw new PaymentError("not_payable", "Nothing is due on this order right now.");

      const payment = await tx.payment.create({
        data: {
          orderId: order.id,
          kind: due.kind,
          method: PaymentMethod.MTN_MOMO,
          provider: MANUAL_PROVIDER,
          providerRef: `momo:${ref}`,
          amountRwf: due.amountRwf,
          status: PaymentStatus.PENDING,
          createdAt: now,
        },
        select: { id: true, kind: true, amountRwf: true },
      });
      await audit(tx, {
        action: AuditAction.PAYMENT_SUBMITTED,
        staffId: null,
        orderId: order.id,
        paymentId: payment.id,
        amountRwf: payment.amountRwf,
        detail: `${payment.kind} via MoMo, awaiting verification`,
      });
      return payment;
    });
  } catch (error) {
    throw mapUniqueError(error);
  }
}

/** Admin: the transaction was found in Huza's MoMo statement. */
export async function verifyPayment(paymentId: string, staff: StaffRef, now = new Date()) {
  try {
    return await db().$transaction(async (tx) => {
      const updated = await tx.payment.updateMany({
        where: { id: paymentId, status: PaymentStatus.PENDING, provider: MANUAL_PROVIDER },
        data: { status: PaymentStatus.SUCCEEDED, paidAt: now, recordedById: staff.id },
      });
      if (updated.count === 0) throw new PaymentError("already_processed", "This payment was already verified or rejected.");
      const payment = await tx.payment.findUniqueOrThrow({
        where: { id: paymentId },
        select: { id: true, orderId: true, kind: true, amountRwf: true, order: { select: { status: true } } },
      });
      if (payment.order.status === OrderStatus.CANCELLED) {
        throw new PaymentError("order_cancelled", "This order is cancelled. Reload the page: record the payment as arrived after the cancellation, or mark it as not received.");
      }
      await tx.order.update({ where: { id: payment.orderId }, data: { amountPaidRwf: { increment: payment.amountRwf } } });
      if (payment.kind === PaymentKind.FULL || payment.kind === PaymentKind.DEPOSIT) {
        await confirmInTx(tx, payment.orderId, staff.id, now);
      }
      await audit(tx, {
        action: AuditAction.PAYMENT_VERIFIED,
        staffId: staff.id,
        orderId: payment.orderId,
        paymentId: payment.id,
        amountRwf: payment.amountRwf,
        detail: `${payment.kind} verified`,
      });
      return payment;
    });
  } catch (error) {
    throw mapUniqueError(error);
  }
}

/** Admin: the transaction could not be matched. The client can submit again. */
export async function rejectPayment(paymentId: string, reason: RejectReason, staff: StaffRef) {
  if (!(reason in REJECT_REASONS)) throw new PaymentError("not_found", "Choose a reason.");
  return db().$transaction(async (tx) => {
    const updated = await tx.payment.updateMany({
      where: { id: paymentId, status: PaymentStatus.PENDING, provider: MANUAL_PROVIDER },
      data: { status: PaymentStatus.FAILED, recordedById: staff.id },
    });
    if (updated.count === 0) throw new PaymentError("already_processed", "This payment was already verified or rejected.");
    const payment = await tx.payment.findUniqueOrThrow({ where: { id: paymentId }, select: { id: true, orderId: true, amountRwf: true } });
    await audit(tx, {
      action: AuditAction.PAYMENT_REJECTED,
      staffId: staff.id,
      orderId: payment.orderId,
      paymentId: payment.id,
      amountRwf: payment.amountRwf,
      detail: `Rejected: ${REJECT_REASONS[reason]}`,
    });
    return payment;
  });
}

/** Audit detail for a MoMo payment that arrived after its order was cancelled. */
export const RECEIVED_AFTER_CANCEL_DETAIL = "Money arrived after the order was cancelled: not counted, added to the refund to make";

/**
 * Admin, on a CANCELLED order: the client's MoMo payment is in Huza's
 * statement. The payment is closed as CANCELLED, meaning "the money arrived,
 * but the order is cancelled": it is NOT counted toward the order and the
 * order stays cancelled. Its amount is added to Order.refundDueRwf, so the
 * order shows under "Refund to make" until the refund is recorded
 * (src/lib/orders/refunds.ts). The money itself is sent back outside the
 * system. Only a person can do this, from the order page.
 */
export async function markReceivedAfterCancel(paymentId: string, staff: StaffRef) {
  return db().$transaction(async (tx) => {
    const updated = await tx.payment.updateMany({
      where: { id: paymentId, status: PaymentStatus.PENDING, provider: MANUAL_PROVIDER, order: { status: OrderStatus.CANCELLED } },
      data: { status: PaymentStatus.CANCELLED, recordedById: staff.id },
    });
    if (updated.count === 0) {
      throw new PaymentError("already_processed", "This payment was already checked, or the order is not cancelled.");
    }
    const payment = await tx.payment.findUniqueOrThrow({ where: { id: paymentId }, select: { id: true, orderId: true, amountRwf: true } });
    await tx.order.update({ where: { id: payment.orderId }, data: { refundDueRwf: { increment: payment.amountRwf } } });
    await audit(tx, {
      action: AuditAction.PAYMENT_RECEIVED_AFTER_CANCEL,
      staffId: staff.id,
      orderId: payment.orderId,
      paymentId: payment.id,
      amountRwf: payment.amountRwf,
      detail: RECEIVED_AFTER_CANCEL_DETAIL,
    });
    return payment;
  });
}

/**
 * Admin: cash received (on delivery, or a deposit paid in person). The amount
 * is what is due next, computed here.
 */
export async function recordCashPayment(orderId: string, staff: StaffRef, now = new Date()) {
  try {
    return await db().$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: orderId },
        select: { id: true, type: true, status: true, totalRwf: true, amountPaidRwf: true, depositPercent: true, quoteAcceptedAt: true },
      });
      if (!order) throw new PaymentError("not_found", "Order not found.");
      if (order.status === OrderStatus.CANCELLED || order.status === OrderStatus.DELIVERED) {
        throw new PaymentError("not_payable", "This order can no longer take payments.");
      }
      if (order.type === OrderType.CUSTOM_DESIGN && !order.quoteAcceptedAt) {
        throw new PaymentError("quote_not_accepted", "The client has not accepted the price yet.");
      }
      const due = nextPaymentDue(order);
      if (!due) throw new PaymentError("not_payable", "Nothing is due on this order.");

      const payment = await tx.payment.create({
        data: {
          orderId: order.id,
          kind: due.kind,
          method: PaymentMethod.CASH_ON_DELIVERY,
          provider: MANUAL_PROVIDER,
          providerRef: `cash:${randomUUID()}`,
          amountRwf: due.amountRwf,
          status: PaymentStatus.SUCCEEDED,
          paidAt: now,
          recordedById: staff.id,
        },
        select: { id: true, kind: true, amountRwf: true },
      });
      await tx.order.update({ where: { id: order.id }, data: { amountPaidRwf: { increment: due.amountRwf } } });
      if (due.kind === PaymentKind.FULL || due.kind === PaymentKind.DEPOSIT) await confirmInTx(tx, order.id, staff.id, now);
      await audit(tx, {
        action: AuditAction.CASH_RECORDED,
        staffId: staff.id,
        orderId: order.id,
        paymentId: payment.id,
        amountRwf: due.amountRwf,
        detail: `${due.kind} received in cash`,
      });
      return payment;
    });
  } catch (error) {
    throw mapUniqueError(error);
  }
}

/** Admin confirmed a cash-on-delivery ready-made order with the client: its stock hold stops expiring. */
export async function confirmCashOrder(orderId: string, staff: StaffRef, now = new Date()) {
  return db().$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId }, select: { type: true, paymentMethod: true, status: true } });
    if (!order) throw new PaymentError("not_found", "Order not found.");
    if (order.type !== OrderType.READY_MADE || order.paymentMethod !== PaymentMethod.CASH_ON_DELIVERY) {
      throw new PaymentError("not_payable", "Only cash-on-delivery ready-made orders are confirmed this way.");
    }
    if (order.status === OrderStatus.CANCELLED) throw new PaymentError("order_cancelled", "This order is cancelled.");
    return confirmInTx(tx, orderId, staff.id, now);
  });
}

/**
 * Marks the order confirmed and its HELD stock reservations CONFIRMED (they
 * stop expiring). Same rules as confirmOrder() in stock.ts, inside an existing
 * transaction. Returns false when it was already confirmed.
 */
async function confirmInTx(tx: Tx, orderId: string, staffId: string | null, now: Date): Promise<boolean> {
  const updated = await tx.order.updateMany({
    where: { id: orderId, confirmedAt: null, status: { not: OrderStatus.CANCELLED } },
    data: { confirmedAt: now },
  });
  if (updated.count === 0) return false;
  await tx.stockReservation.updateMany({
    where: { orderId, status: ReservationStatus.HELD },
    data: { status: ReservationStatus.CONFIRMED, resolvedAt: now },
  });
  await audit(tx, { action: AuditAction.ORDER_CONFIRMED, staffId, orderId });
  return true;
}

function mapUniqueError(error: unknown): unknown {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") {
      const target = JSON.stringify(error.meta ?? {});
      if (target.includes("providerRef")) return new PaymentError("reference_used", "This MoMo transaction ID has already been used.");
      return new PaymentError("already_pending", "A payment for this order is already waiting for verification or was already paid.");
    }
  }
  // CHECK "Order_amountPaid_not_above_total": would pay more than the total.
  if (error instanceof Error && error.message.includes("Order_amountPaid_not_above_total")) {
    return new PaymentError("not_payable", "This payment would exceed the order total.");
  }
  return error;
}
