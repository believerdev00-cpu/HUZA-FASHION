import { messageFor, type MessageContext, type NotifyEvent } from "@/lib/notify/events";
import type { OrderStatus } from "@/generated/prisma/enums";

// Free replacement for automatic WhatsApp messages (Meta charges for
// business-initiated messages): the admin taps a button that opens THEIR OWN
// WhatsApp with the same update text the automatic message would have used.
// Nothing is sent by the server and no WhatsApp account is needed.

const EVENT_FOR_STATUS: Record<OrderStatus, NotifyEvent> = {
  RECEIVED: "order_received",
  PRICE_SENT: "price_ready",
  BEING_SEWN: "sewing",
  READY: "ready",
  ON_THE_WAY: "on_the_way",
  DELIVERED: "delivered",
  CANCELLED: "cancelled",
};

export function clientUpdateText(status: OrderStatus, ctx: MessageContext): string {
  return `Hello, this is ${ctx.business}. ${messageFor(EVENT_FOR_STATUS[status], ctx).text}`;
}

/** wa.me link that opens WhatsApp to the client with the update ready to send. */
export function clientUpdateLink(phone: string, text: string): string {
  return `https://wa.me/${phone.replace(/\D/g, "")}?text=${encodeURIComponent(text)}`;
}
