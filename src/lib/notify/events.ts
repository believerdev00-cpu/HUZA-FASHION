import type { AuditInput } from "@/lib/audit";
import { formatRwf } from "@/lib/format";

// WHICH order changes send a message, and WHAT it says. Kept short and
// plain: it is read on a phone. Messages to the client never contain their
// measurements, address or design details — only the tracking code, amounts
// and the order's progress.

export type NotifyEvent =
  // to the client
  | "order_received"
  | "price_ready"
  | "payment_received"
  | "payment_problem"
  | "sewing"
  | "ready"
  | "on_the_way"
  | "delivered"
  | "cancelled"
  | "refund_sent"
  // to the admin
  | "new_order"
  | "payment_to_check"
  | "quote_accepted"
  | "popular_request"
  | "new_message";

export const CLIENT_EVENTS: ReadonlySet<NotifyEvent> = new Set([
  "order_received",
  "price_ready",
  "payment_received",
  "payment_problem",
  "sewing",
  "ready",
  "on_the_way",
  "delivered",
  "cancelled",
  "refund_sent",
]);

/** The messages an audit row (an order change) causes. */
export function eventsForAudit(input: AuditInput): NotifyEvent[] {
  switch (input.action) {
    case "ORDER_PLACED":
      return ["order_received", "new_order"];
    case "QUOTE_SENT":
      return ["price_ready"];
    case "QUOTE_ACCEPTED":
      return ["quote_accepted"];
    case "PAYMENT_SUBMITTED":
      return ["payment_to_check"];
    case "PAYMENT_VERIFIED":
    case "CASH_RECORDED":
      return ["payment_received"];
    case "PAYMENT_REJECTED":
      return ["payment_problem"];
    case "STATUS_CHANGED":
      switch (input.toStatus) {
        case "BEING_SEWN":
          return ["sewing"];
        case "READY":
          return ["ready"];
        case "ON_THE_WAY":
          return ["on_the_way"];
        case "DELIVERED":
          return ["delivered"];
        default:
          return [];
      }
    case "ORDER_CANCELLED":
      return ["cancelled"];
    case "REFUND_RECORDED":
      return ["refund_sent"];
    default:
      return [];
  }
}

export type MessageContext = {
  business: string;
  appUrl: string | null;
  trackingCode?: string;
  orderType?: "READY_MADE" | "MADE_TO_MEASURE" | "CUSTOM_DESIGN";
  orderId?: string;
  amountRwf?: number | null;
  priceRwf?: number | null;
  refundDueRwf?: number;
  outfitName?: string;
  requestCount?: number;
};

const TYPE = { READY_MADE: "ready-made", MADE_TO_MEASURE: "made-to-measure", CUSTOM_DESIGN: "custom design" } as const;

/** One line of text (WhatsApp template parameter and email body), and an email subject. */
export function messageFor(event: NotifyEvent, c: MessageContext): { subject: string; text: string } {
  const code = c.trackingCode ?? "";
  const track = c.appUrl ? ` Follow it at ${c.appUrl}/track with your code and phone number.` : " Follow it on our website with your code and phone number.";
  const money = (n: number | null | undefined) => (typeof n === "number" ? formatRwf(n) : "");
  const admin = c.appUrl && c.orderId ? ` ${c.appUrl}/admin/orders/${c.orderId}` : "";
  switch (event) {
    case "order_received":
      return { subject: `We received your order ${code}`, text: `Thank you! We received your order. Your tracking code is ${code}.${track}` };
    case "price_ready":
      return {
        subject: `Your price is ready (${code})`,
        text: `The price for your custom design is ready: ${money(c.priceRwf)}. Please look at it and accept it to start sewing.${track}`,
      };
    case "payment_received":
      return { subject: `Payment received (${code})`, text: `We received your payment of ${money(c.amountRwf)} for order ${code}. Thank you!` };
    case "payment_problem":
      return {
        subject: `We could not confirm your payment (${code})`,
        text: `We could not confirm your Mobile Money payment for order ${code}. Please check the transaction ID, or contact us.${track}`,
      };
    case "sewing":
      return { subject: `Sewing has started (${code})`, text: `Good news: your order ${code} is being sewn.` };
    case "ready":
      return { subject: `Your order is ready (${code})`, text: `Your order ${code} is ready. We will deliver it soon.` };
    case "on_the_way":
      return { subject: `Your order is on the way (${code})`, text: `Your order ${code} is on its way to you.` };
    case "delivered":
      return { subject: `Delivered (${code})`, text: `Your order ${code} was delivered. Thank you for choosing ${c.business}!` };
    case "cancelled":
      return {
        subject: `Order cancelled (${code})`,
        text:
          `Your order ${code} was cancelled.` +
          (c.refundDueRwf && c.refundDueRwf > 0 ? ` We will contact you to refund ${money(c.refundDueRwf)}.` : " Contact us if you have a question."),
      };
    case "refund_sent":
      return { subject: `Refund sent (${code})`, text: `We sent you a refund of ${money(c.amountRwf)} for order ${code}.` };
    case "new_order":
      return { subject: `New ${c.orderType ? TYPE[c.orderType] : ""} order ${code}`, text: `A new ${c.orderType ? TYPE[c.orderType] : ""} order arrived: ${code}.${admin}` };
    case "payment_to_check":
      return { subject: `Payment to check (${code})`, text: `A client sent a Mobile Money transaction ID for order ${code}. Please check it on the phone.${admin}` };
    case "quote_accepted":
      return { subject: `Price accepted (${code})`, text: `The client accepted the price for order ${code}.${admin}` };
    case "new_message":
      return {
        subject: `New message from the Contact page`,
        text: `A visitor sent a message from the Contact page. Read it and reply from the admin.${c.appUrl ? ` ${c.appUrl}/admin/messages` : ""}`,
      };
    case "popular_request":
      return {
        subject: `A size is in demand: ${c.outfitName ?? "an outfit"}`,
        text: `Clients asked ${c.requestCount ?? "many"} times for a size of ${c.outfitName ?? "an outfit"} that you don't have. See "Sizes clients asked for" in the Collection.`,
      };
  }
}
