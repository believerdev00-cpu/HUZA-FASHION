import { randomUUID } from "node:crypto";
import { db, type Tx } from "@/lib/db";
import { audit } from "@/lib/audit";
import { getSettings } from "@/lib/settings";
import { isBankConfigured, isMomoConfigured } from "@/lib/orders/place";
import { nextPaymentDue } from "@/lib/orders/money";
import { Prisma } from "@/generated/prisma/client";
import { CUSTOM_DESIGN_BUCKET, removeFiles } from "@/lib/storage";
import { InvalidPhotoError } from "@/lib/storage/custom-design-photos";
import { storeReceipt as realStoreReceipt, type StoredReceipt } from "@/lib/storage/payment-receipts";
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
// MANUAL MoMo: the client sends the amount to Huza's MoMo number (with the
// tracking code as reference), then on the tracking page enters the MoMo
// transaction ID and/or uploads a photo or PDF of the receipt (at least one). The payment stays PENDING
// until the admin finds that transaction in Huza's MoMo statement and
// VERIFIES it (or rejects it). Only verification adds to amountPaidRwf.
//
// No duplicates, enforced by the database:
//   - a MoMo transaction ID can be used once (unique provider + providerRef);
//   - at most one PENDING or SUCCEEDED payment per order and kind;
//   - amountPaidRwf can never exceed totalRwf (CHECK).
// Every step writes an AuditEvent in the same transaction.

export const MANUAL_PROVIDER = "manual";

export type ManualMethod = typeof PaymentMethod.MTN_MOMO | typeof PaymentMethod.BANK_TRANSFER;

/** "momo:AB123…" / "bank:AB123…": one transaction can never pay twice (unique provider + providerRef). */
function refKey(method: PaymentMethod, ref: string): string {
  return `${method === PaymentMethod.BANK_TRANSFER ? "bank" : "momo"}:${ref}`;
}

/** The transaction ID without its "momo:" / "bank:" prefix. */
export function referenceOf(providerRef: string | null): string | null {
  if (!providerRef) return null;
  const m = /^(momo|bank):(.+)$/.exec(providerRef);
  return m ? m[2]! : null;
}

export type PaymentErrorCode =
  | "not_found"
  | "not_payable"
  | "momo_off"
  | "quote_not_accepted"
  | "invalid_reference"
  | "reference_used"
  | "already_pending"
  | "already_processed"
  | "order_cancelled"
  | "receipt"
  | "amount_short"
  | "reference_needed";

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

/** What the client sees when a payment is not accepted (the admin may add a note). */
export const REJECT_CLIENT_TEXT: Record<RejectReason, string> = {
  not_found: "Huza could not find this payment in its MoMo statement.",
  wrong_amount: "The amount Huza received does not match the amount due.",
  other: "Huza could not accept this payment.",
};

/**
 * Client, from the tracking page (ownership already proven by the track
 * cookie). Needs the MoMo transaction ID, a receipt upload, or both. The
 * payment stays PENDING ("awaiting verification") until an admin checks it.
 */
export async function submitMomoPayment(
  orderId: string,
  reference: string,
  now = new Date(),
  opts: {
    receiptStagingPath?: string | null;
    /** MoMo or bank transfer. Ready-made orders always use the method chosen at checkout. */
    method?: ManualMethod;
    storeReceipt?: (stagingPath: string, orderId: string) => Promise<StoredReceipt>;
  } = {},
) {
  const typed = (reference ?? "").trim();
  const ref = typed ? normalizeMomoReference(typed) : null;
  if (typed && !ref) throw new PaymentError("invalid_reference", "Check the transaction ID from your MoMo confirmation message.");
  const receiptPath = opts.receiptStagingPath?.trim() || null;
  if (!ref && !receiptPath) {
    throw new PaymentError("invalid_reference", "Enter the MoMo transaction ID or add a photo or PDF of your receipt.");
  }
  const settings = await getSettings();
  const pre = await db().order.findUnique({ where: { id: orderId }, select: { type: true, paymentMethod: true } });
  if (!pre) throw new PaymentError("not_found", "Order not found.");
  if (pre.type === OrderType.READY_MADE && pre.paymentMethod === PaymentMethod.CASH_ON_DELIVERY) {
    throw new PaymentError("not_payable", "This order is paid in cash on delivery.");
  }
  const method: ManualMethod =
    pre.type === OrderType.READY_MADE ? (pre.paymentMethod as ManualMethod) : (opts.method ?? PaymentMethod.MTN_MOMO);
  if (method === PaymentMethod.MTN_MOMO && !isMomoConfigured(settings)) throw new PaymentError("momo_off", "MoMo payment is not available yet.");
  if (method === PaymentMethod.BANK_TRANSFER && !isBankConfigured(settings)) throw new PaymentError("momo_off", "Bank transfer is not available yet.");
  if (method !== PaymentMethod.MTN_MOMO && method !== PaymentMethod.BANK_TRANSFER) throw new PaymentError("not_payable", "Choose MoMo or bank transfer.");

  let receipt: StoredReceipt | null = null;
  if (receiptPath) {
    try {
      receipt = await (opts.storeReceipt ?? realStoreReceipt)(receiptPath, orderId);
    } catch (e) {
      if (e instanceof InvalidPhotoError) throw new PaymentError("receipt", e.message);
      console.error("receipt storage failed", e instanceof Error ? e.message : e);
      throw new PaymentError("receipt", "Your receipt could not be saved. Please try again.");
    }
  }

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
      if (order.type === OrderType.READY_MADE && order.paymentMethod !== method) {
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
          method,
          provider: MANUAL_PROVIDER,
          providerRef: ref ? refKey(method, ref) : null,
          amountRwf: due.amountRwf,
          status: PaymentStatus.PENDING,
          createdAt: now,
          receiptPath: receipt?.path ?? null,
          receiptType: receipt?.type ?? null,
        },
        select: { id: true, kind: true, amountRwf: true },
      });
      await audit(tx, {
        action: AuditAction.PAYMENT_SUBMITTED,
        staffId: null,
        orderId: order.id,
        paymentId: payment.id,
        amountRwf: payment.amountRwf,
        detail: `${payment.kind} via ${method === PaymentMethod.BANK_TRANSFER ? "bank transfer" : "MoMo"}${ref ? ", transaction ID given" : ""}${receipt ? `, receipt (${receipt.type === "application/pdf" ? "PDF" : "photo"})` : ""}, awaiting verification`,
      });
      return payment;
    });
  } catch (error) {
    if (receipt) await removeFiles(CUSTOM_DESIGN_BUCKET, [receipt.path]).catch(() => {});
    throw mapUniqueError(error);
  }
}

/**
 * Admin: the payment was found in Huza's MoMo statement. The admin records
 * the amount actually received (at least the amount due; only the amount due
 * is counted) and the MoMo transaction ID (required when the client sent only
 * a receipt). A receipt alone never approves anything.
 */
export async function verifyPayment(
  paymentId: string,
  staff: StaffRef,
  now = new Date(),
  found: { amountReceivedRwf?: number; reference?: string } = {},
) {
  const current = await db().payment.findUnique({ where: { id: paymentId }, select: { amountRwf: true, providerRef: true, method: true } });
  if (!current) throw new PaymentError("not_found", "Payment not found.");
  const received = found.amountReceivedRwf ?? current.amountRwf;
  if (!Number.isInteger(received) || received <= 0) throw new PaymentError("amount_short", "Enter the amount you found in the MoMo statement.");
  if (received < current.amountRwf) {
    throw new PaymentError(
      "amount_short",
      `Less than the ${current.amountRwf.toLocaleString("en-US")} RWF due. Choose "Not received" with "The amount is different" so the client can pay the right amount, or contact the client.`,
    );
  }
  const typed = (found.reference ?? "").trim();
  const ref = typed ? normalizeMomoReference(typed) : null;
  if (typed && !ref) throw new PaymentError("invalid_reference", "Check the MoMo transaction ID (letters and numbers, 6 to 30).");
  if (!ref && !current.providerRef) throw new PaymentError("reference_needed", "Enter the MoMo transaction ID you found in Huza's statement.");

  try {
    return await db().$transaction(async (tx) => {
      const updated = await tx.payment.updateMany({
        where: { id: paymentId, status: PaymentStatus.PENDING, provider: MANUAL_PROVIDER },
        data: {
          status: PaymentStatus.SUCCEEDED,
          paidAt: now,
          recordedById: staff.id,
          amountReceivedRwf: received,
          ...(ref ? { providerRef: refKey(current.method, ref) } : {}),
        },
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
        detail: `${payment.kind} verified: ${received.toLocaleString("en-US")} RWF received${received > payment.amountRwf ? ` (${(received - payment.amountRwf).toLocaleString("en-US")} RWF more than due: settle it with the client)` : ""}${ref ? `, transaction ID ${ref}` : ""}`,
      });
      return payment;
    });
  } catch (error) {
    throw mapUniqueError(error);
  }
}

/**
 * Admin: the payment could not be matched. The client sees the reason (and
 * the admin's note, if any) on the tracking page and can submit again.
 */
export async function rejectPayment(paymentId: string, reason: RejectReason, staff: StaffRef, note = "") {
  if (!(reason in REJECT_REASONS)) throw new PaymentError("not_found", "Choose a reason.");
  const clean = note.trim().replace(/\s+/g, " ").slice(0, 300);
  if (reason === "other" && !clean) throw new PaymentError("not_found", "Write a short message to the client.");
  const rejectNote = clean ? `${REJECT_CLIENT_TEXT[reason]} ${clean}` : REJECT_CLIENT_TEXT[reason];
  return db().$transaction(async (tx) => {
    const updated = await tx.payment.updateMany({
      where: { id: paymentId, status: PaymentStatus.PENDING, provider: MANUAL_PROVIDER },
      data: { status: PaymentStatus.FAILED, recordedById: staff.id, rejectNote },
    });
    if (updated.count === 0) throw new PaymentError("already_processed", "This payment was already verified or rejected.");
    const payment = await tx.payment.findUniqueOrThrow({ where: { id: paymentId }, select: { id: true, orderId: true, amountRwf: true } });
    await audit(tx, {
      action: AuditAction.PAYMENT_REJECTED,
      staffId: staff.id,
      orderId: payment.orderId,
      paymentId: payment.id,
      amountRwf: payment.amountRwf,
      detail: `Rejected: ${REJECT_REASONS[reason]}${clean ? ` (message to the client: ${clean})` : ""}`,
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
      if (target.includes("providerRef")) return new PaymentError("reference_used", "This transaction ID has already been used.");
      return new PaymentError("already_pending", "A payment for this order is already waiting for verification or was already paid.");
    }
  }
  // CHECK "Order_amountPaid_not_above_total": would pay more than the total.
  if (error instanceof Error && error.message.includes("Order_amountPaid_not_above_total")) {
    return new PaymentError("not_payable", "This payment would exceed the order total.");
  }
  return error;
}
