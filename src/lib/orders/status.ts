import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { cancelOrder } from "@/lib/orders/stock";
import { isDepositPaid, isFullyPaid, type OrderMoney } from "@/lib/orders/money";
import { AuditAction, CancelReason, OrderStatus, OrderType } from "@/generated/prisma/enums";

// Order status changes by the admin. Every change is a conditional UPDATE on the
// current status (so two people clicking at once on the shared admin login can't both win) and writes an
// AuditEvent in the same transaction.
//
//   READY_MADE       RECEIVED ──(confirmed)──────────────────────▶ READY
//   MADE_TO_MEASURE  RECEIVED ──(deposit paid)──▶ BEING_SEWN ──▶ READY
//   CUSTOM_DESIGN    RECEIVED ─quote─▶ PRICE_SENT ─(accepted + deposit)─▶ BEING_SEWN ──▶ READY
//   all              READY ──(delivery employee chosen)──▶ ON_THE_WAY ──(fully paid)──▶ DELIVERED
//   all              any except DELIVERED ──▶ CANCELLED (cancelOrder: all stock back)

export type StatusOrder = OrderMoney & {
  status: OrderStatus;
  confirmedAt: Date | null;
  quoteAcceptedAt: Date | null;
  assignedToId: string | null;
};

/** Who makes the change: the admin account (written in the history). */
export type Actor = { id: string };

export class StatusError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StatusError";
  }
}

/** Pure: why `order` may NOT move to `to`, or null when allowed. */
export function transitionProblem(order: StatusOrder, to: OrderStatus): string | null {
  const from = order.status;

  switch (to) {
    case OrderStatus.BEING_SEWN: {
      if (order.type === OrderType.READY_MADE) return "Ready-made outfits are not sewn.";
      const okFrom = order.type === OrderType.CUSTOM_DESIGN ? OrderStatus.PRICE_SENT : OrderStatus.RECEIVED;
      if (from !== okFrom) return `Only possible from ${label(okFrom)}.`;
      if (order.type === OrderType.CUSTOM_DESIGN && !order.quoteAcceptedAt) return "The client has not accepted the price yet.";
      if (!isDepositPaid(order)) return "The deposit has not been paid (or verified) yet.";
      return null;
    }
    case OrderStatus.READY: {
      if (order.type === OrderType.READY_MADE) {
        if (from !== OrderStatus.RECEIVED) return "Only possible from Received.";
        if (!order.confirmedAt) return "Confirm the order (cash on delivery) or verify its payment first.";
        return null;
      }
      if (from !== OrderStatus.BEING_SEWN) return "Only possible from Being sewn.";
      return null;
    }
    case OrderStatus.ON_THE_WAY: {
      if (from !== OrderStatus.READY) return "Only possible from Ready.";
      if (!order.assignedToId) return "Choose who delivers it first.";
      return null;
    }
    case OrderStatus.DELIVERED: {
      if (from !== OrderStatus.ON_THE_WAY) return "Only possible from On the way.";
      if (!isFullyPaid(order)) return "The order is not fully paid. Record the cash payment first.";
      return null;
    }
    default:
      return "Use the dedicated action for this status.";
  }
}

export const STATUS_LABEL: Record<OrderStatus, string> = {
  RECEIVED: "Received",
  PRICE_SENT: "Price sent",
  BEING_SEWN: "Being sewn",
  READY: "Ready",
  ON_THE_WAY: "On the way",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

function label(s: OrderStatus) {
  return STATUS_LABEL[s];
}

const statusSelect = {
  status: true,
  type: true,
  totalRwf: true,
  amountPaidRwf: true,
  depositPercent: true,
  confirmedAt: true,
  quoteAcceptedAt: true,
  assignedToId: true,
} as const;

export async function changeStatus(orderId: string, to: OrderStatus, admin: Actor, now = new Date()) {
  return db().$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId }, select: statusSelect });
    if (!order) throw new StatusError("Order not found.");
    const problem = transitionProblem(order, to);
    if (problem) throw new StatusError(problem);

    // Delivered ready-made orders keep the exchange period in force today
    // (src/lib/orders/exchange.ts), read in the same transaction.
    let exchangeDays: number | null = null;
    if (to === OrderStatus.DELIVERED && order.type === OrderType.READY_MADE) {
      exchangeDays = (await tx.settings.findUnique({ where: { id: 1 }, select: { exchangeDays: true } }))?.exchangeDays ?? null;
    }
    const updated = await tx.order.updateMany({
      where: { id: orderId, status: order.status },
      data: { status: to, ...(to === OrderStatus.DELIVERED ? { deliveredAt: now, exchangeDays } : {}) },
    });
    if (updated.count === 0) throw new StatusError("Someone else changed this order a moment ago. Reload and try again.");
    await audit(tx, { action: AuditAction.STATUS_CHANGED, staffId: admin.id, orderId, fromStatus: order.status, toStatus: to });
  });
}

/** Assigns (or changes) the employee who delivers the order. Any active employee can be chosen. */
export async function assignDelivery(orderId: string, employeeId: string, admin: Actor) {
  return db().$transaction(async (tx) => {
    const person = await tx.employee.findFirst({ where: { id: employeeId, active: true }, select: { id: true, name: true } });
    if (!person) throw new StatusError("Choose an active employee.");
    const updated = await tx.order.updateMany({
      where: { id: orderId, status: { in: [OrderStatus.READY, OrderStatus.ON_THE_WAY, OrderStatus.BEING_SEWN, OrderStatus.RECEIVED, OrderStatus.PRICE_SENT] } },
      data: { assignedToId: person.id },
    });
    if (updated.count === 0) throw new StatusError("This order can no longer be assigned.");
    await audit(tx, { action: AuditAction.DELIVERY_ASSIGNED, staffId: admin.id, orderId, targetId: person.id, detail: `Assigned to ${person.name}` });
  });
}

/** Cancellation by the admin: all reserved stock goes back on sale (cancelOrder). */
export async function cancelByAdmin(orderId: string, admin: Actor) {
  const result = await cancelOrder(orderId, CancelReason.STAFF, { staffId: admin.id });
  if (!result.cancelled) throw new StatusError("This order is already delivered or cancelled.");
  return result;
}
