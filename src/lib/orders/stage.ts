import { isDepositPaid, isFullyPaid, type OrderMoney } from "@/lib/orders/money";
import { OrderStatus, OrderType, PaymentMethod } from "@/generated/prisma/enums";

// The STAGE of an order: one plain-language step that tells the admin what is
// happening and what to do next. It is worked out from the stored status,
// payments and quote, so it can never disagree with them; nothing extra is
// stored. Pure function: the same rules on the dashboard, the order list and
// the order page.

export type StageInput = OrderMoney & {
  status: OrderStatus;
  paymentMethod: PaymentMethod | null;
  confirmedAt: Date | null;
  quoteAcceptedAt: Date | null;
  /** A MoMo payment is waiting for the admin to check it. */
  hasPendingPayment: boolean;
};

export const STAGES = [
  "new",
  "needs_price",
  "waiting_client",
  "waiting_payment",
  "check_payment",
  "to_prepare",
  "to_sew",
  "sewing",
  "ready",
  "on_the_way",
  "done",
  "cancelled",
  // Not a status of its own: a CANCELLED order with money still to give back
  // (orderStage never returns it; the lists use Order.refundDueRwf).
  "refund_due",
] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_TEXT: Record<Stage, { label: string; hint: string }> = {
  new: { label: "New order", hint: "Call the client to confirm the order." },
  needs_price: { label: "Waiting for a price", hint: "Look at the design and send the client a price." },
  waiting_client: { label: "Waiting for the client", hint: "The client has not accepted the price yet." },
  waiting_payment: { label: "Waiting for payment", hint: "The client has not paid yet." },
  check_payment: { label: "Payment to check", hint: "Find the MoMo transaction in Huza's MoMo statement." },
  to_prepare: { label: "Confirmed: prepare it", hint: "Get the outfit ready, then mark it ready." },
  to_sew: { label: "Ready to sew", hint: "The deposit is paid. Start sewing." },
  sewing: { label: "Being sewn", hint: "Mark it ready when it is finished." },
  ready: { label: "Ready to deliver", hint: "Choose who delivers it." },
  on_the_way: { label: "On the way", hint: "Mark it delivered when the client has it." },
  done: { label: "Delivered", hint: "Nothing left to do." },
  cancelled: { label: "Cancelled", hint: "Nothing left to do." },
  refund_due: { label: "Refund to make", hint: "The order is cancelled but the client paid. Send the money back, then record the refund here." },
};

export function orderStage(o: StageInput): Stage {
  switch (o.status) {
    case OrderStatus.CANCELLED:
      return "cancelled";
    case OrderStatus.DELIVERED:
      return "done";
    case OrderStatus.ON_THE_WAY:
      return "on_the_way";
    case OrderStatus.READY:
      return "ready";
    case OrderStatus.BEING_SEWN:
      return "sewing";
  }

  // RECEIVED or PRICE_SENT: nothing has been made yet.
  if (o.hasPendingPayment) return "check_payment";

  if (o.type === OrderType.READY_MADE) {
    if (o.confirmedAt) return "to_prepare";
    return o.paymentMethod === PaymentMethod.CASH_ON_DELIVERY ? "new" : "waiting_payment";
  }
  if (o.type === OrderType.CUSTOM_DESIGN) {
    if (o.status === OrderStatus.RECEIVED || o.totalRwf === null) return "needs_price";
    if (!o.quoteAcceptedAt) return "waiting_client";
  }
  // Made to measure, or a custom design with an accepted price.
  return isDepositPaid(o) || isFullyPaid(o) || o.depositPercent === 0 ? "to_sew" : "waiting_payment";
}

/** Stages where the order is still open (shown on the dashboard). */
export function isOpenStage(stage: Stage): boolean {
  return stage !== "done" && stage !== "cancelled" && stage !== "refund_due";
}
