"use server";

import { updateTag } from "next/cache";
import { db } from "@/lib/db";
import { COLLECTION_TAG } from "@/lib/collection/catalog";
import { runOrderAction, type ActionResult } from "@/lib/admin/admin-action";
import { sendQuote } from "@/lib/orders/quote";
import {
  confirmCashOrder,
  PaymentError,
  recordCashPayment,
  rejectPayment,
  markReceivedAfterCancel,
  REJECT_REASONS,
  verifyPayment,
  type RejectReason,
} from "@/lib/orders/payments";
import { assignDelivery, cancelByAdmin, changeStatus, STATUS_LABEL } from "@/lib/orders/status";
import { addNote } from "@/lib/orders/notes";
import { closeRefund, recordRefund, RefundError } from "@/lib/orders/refunds";
import { formatRwf } from "@/lib/format";
import { OrderStatus } from "@/generated/prisma/enums";

// Admin actions on one order. Each one goes through runOrderAction (admin
// login and the order checked on the server), and the domain function it
// calls checks the order's state again and writes the history in the same
// transaction as the change.

const str = (fd: FormData, key: string) => {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim() : "";
};

/** "65,000" / "65 000" / "65000" → 65000; NaN when it isn't a whole amount. */
const amount = (raw: string) => {
  const digits = raw.replace(/[\s,.]/g, "");
  return /^\d{1,9}$/.test(digits) ? Number(digits) : NaN;
};

/** A payment id from the form must belong to the order the action is about. */
async function paymentOfOrder(fd: FormData, orderId: string): Promise<string> {
  const paymentId = str(fd, "paymentId");
  const p = paymentId ? await db().payment.findUnique({ where: { id: paymentId }, select: { orderId: true } }) : null;
  if (!p || p.orderId !== orderId) throw new PaymentError("not_found", "Payment not found.");
  return paymentId;
}

export async function sendQuoteAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return runOrderAction(fd, async (admin, orderId) => {
    const price = amount(str(fd, "price"));
    await sendQuote(orderId, { subtotalRwf: price, note: str(fd, "note") || undefined }, admin);
    return `Price sent: ${formatRwf(price)}. The client sees it on their tracking page.`;
  });
}

export async function verifyPaymentAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return runOrderAction(fd, async (admin, orderId) => {
    if (fd.get("found") !== "yes") throw new PaymentError("not_found", "Tick the box once you have found the payment in Huza's account.");
    const received = amount(str(fd, "amountReceived"));
    if (Number.isNaN(received)) throw new PaymentError("amount_short", "Enter the amount you found, in RWF.");
    const p = await verifyPayment(await paymentOfOrder(fd, orderId), admin, new Date(), { amountReceivedRwf: received, reference: str(fd, "reference") });
    return `Payment of ${formatRwf(p.amountRwf)} approved. The client sees it as paid.`;
  });
}

/** Cancelled order: the client's MoMo money arrived. Recorded, not counted, added to the refund to make. */
export async function receivedAfterCancelAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return runOrderAction(fd, async (admin, orderId) => {
    if (fd.get("found") !== "yes") throw new PaymentError("not_found", "Tick the box to confirm you found the money.");
    const p = await markReceivedAfterCancel(await paymentOfOrder(fd, orderId), admin);
    return `Saved: ${formatRwf(p.amountRwf)} arrived after the order was cancelled. It is now under "Refund to make".`;
  });
}

export async function rejectPaymentAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return runOrderAction(fd, async (admin, orderId) => {
    const reason = str(fd, "reason");
    if (!(reason in REJECT_REASONS)) throw new PaymentError("not_found", "Choose why the payment is not right.");
    await rejectPayment(await paymentOfOrder(fd, orderId), reason as RejectReason, admin, str(fd, "note"));
    return "Payment rejected. The client sees your reason on their tracking page and can pay again.";
  });
}

export async function confirmCashOrderAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return runOrderAction(fd, async (admin, orderId) => {
    const changed = await confirmCashOrder(orderId, admin);
    return changed ? "Order confirmed. The size stays reserved for this client." : "This order was already confirmed.";
  });
}

export async function recordCashAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return runOrderAction(fd, async (admin, orderId) => {
    if (fd.get("received") !== "yes") throw new PaymentError("not_found", "Tick the box once you have the cash in hand.");
    const p = await recordCashPayment(orderId, admin);
    return `Cash payment of ${formatRwf(p.amountRwf)} recorded.`;
  });
}

const MOVABLE = [OrderStatus.BEING_SEWN, OrderStatus.READY, OrderStatus.ON_THE_WAY, OrderStatus.DELIVERED] as const;

export async function changeStatusAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return runOrderAction(fd, async (admin, orderId) => {
    const to = str(fd, "to") as (typeof MOVABLE)[number];
    if (!MOVABLE.includes(to)) throw new PaymentError("not_found", "Unknown step.");
    await changeStatus(orderId, to, admin);
    return `Order is now: ${STATUS_LABEL[to]}.`;
  });
}

export async function assignDeliveryAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return runOrderAction(fd, async (admin, orderId) => {
    await assignDelivery(orderId, str(fd, "employeeId"), admin);
    return "Delivery person chosen.";
  });
}

export async function cancelOrderAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return runOrderAction(fd, async (admin, orderId) => {
    if (fd.get("confirm") !== "yes") throw new PaymentError("not_found", "Please confirm.");
    const result = await cancelByAdmin(orderId, admin);
    // Stock went back on sale: refresh the Collection pages at once.
    if (result.released.length > 0) updateTag(COLLECTION_TAG);
    return "Order cancelled.";
  });
}

export async function addNoteAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return runOrderAction(fd, async (admin, orderId) => {
    await addNote(orderId, str(fd, "text"), admin);
    return "Note added.";
  });
}

export async function recordRefundAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return runOrderAction(fd, async (admin, orderId) => {
    if (fd.get("sent") !== "yes") throw new RefundError("Tick the box once the money has been sent back.");
    const p = await recordRefund(orderId, { amountRwf: amount(str(fd, "amount")), method: str(fd, "method"), reference: str(fd, "reference") || undefined }, admin);
    return `Refund of ${formatRwf(p.amountRwf)} recorded.`;
  });
}

export async function closeRefundAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return runOrderAction(fd, async (admin, orderId) => {
    await closeRefund(orderId, str(fd, "reason"), admin);
    return "Saved: nothing more will be refunded on this order.";
  });
}
