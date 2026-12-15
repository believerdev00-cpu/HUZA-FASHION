import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { can } from "@/lib/auth/permissions";
import { cancelOrder } from "@/lib/orders/stock";
import { isDepositPaid, isFullyPaid, type OrderMoney } from "@/lib/orders/money";
import { AuditAction, CancelReason, OrderStatus, OrderType, StaffRole } from "@/generated/prisma/enums";

// Order status changes by staff. Every change is a conditional UPDATE on the
// current status (so two staff clicking at once can't both win) and writes an
// AuditEvent in the same transaction.
//
//   READY_MADE       RECEIVED ──(confirmed)──────────────────────▶ READY
//   MADE_TO_MEASURE  RECEIVED ──(deposit paid)──▶ BEING_SEWN ──▶ READY
//   CUSTOM_DESIGN    RECEIVED ─quote─▶ PRICE_SENT ─(accepted + deposit)─▶ BEING_SEWN ──▶ READY
//   all              READY ──(delivery staff assigned)──▶ ON_THE_WAY ──(fully paid)──▶ DELIVERED
//   all              any except DELIVERED ──▶ CANCELLED (cancelOrder: all stock back)

export type StatusOrder = OrderMoney & {
  status: OrderStatus;
  confirmedAt: Date | null;
  quoteAcceptedAt: Date | null;
  assignedToId: string | null;
};

export type StaffActor = { id: string; role: StaffRole };

export class StatusError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StatusError";
  }
}

/** Pure: why `staff` may NOT move `order` to `to`, or null when allowed. */
export function transitionProblem(order: StatusOrder, to: OrderStatus, staff: StaffActor): string | null {
  const from = order.status;
  const isDelivery = staff.role === StaffRole.DELIVERY;
  const assignedToMe = order.assignedToId === staff.id;

  switch (to) {
    case OrderStatus.BEING_SEWN: {
      if (order.type === OrderType.READY_MADE) return "Ready-made outfits are not sewn.";
      const okFrom = order.type === OrderType.CUSTOM_DESIGN ? OrderStatus.PRICE_SENT : OrderStatus.RECEIVED;
      if (from !== okFrom) return `Only possible from ${label(okFrom)}.`;
      if (order.type === OrderType.CUSTOM_DESIGN && !order.quoteAcceptedAt) return "The client has not accepted the price yet.";
      if (!isDepositPaid(order)) return "The deposit has not been paid (or verified) yet.";
      return can(staff.role, "changeOrderStatus") ? null : "Your role cannot start sewing orders.";
    }
    case OrderStatus.READY: {
      if (order.type === OrderType.READY_MADE) {
        if (from !== OrderStatus.RECEIVED) return "Only possible from Received.";
        if (!order.confirmedAt) return "Confirm the order (cash on delivery) or verify its payment first.";
        return can(staff.role, "changeOrderStatus") ? null : "Your role cannot do this.";
      }
      if (from !== OrderStatus.BEING_SEWN) return "Only possible from Being sewn.";
      return can(staff.role, "markReady") ? null : "Your role cannot mark orders ready.";
    }
    case OrderStatus.ON_THE_WAY: {
      if (from !== OrderStatus.READY) return "Only possible from Ready.";
      if (!order.assignedToId) return "Assign a delivery person first.";
      if (isDelivery) return assignedToMe ? null : "This delivery is not assigned to you.";
      return can(staff.role, "changeOrderStatus") ? null : "Your role cannot do this.";
    }
    case OrderStatus.DELIVERED: {
      if (from !== OrderStatus.ON_THE_WAY) return "Only possible from On the way.";
      if (!isFullyPaid(order)) return "The order is not fully paid. Record the cash payment first.";
      if (isDelivery && !assignedToMe) return "This delivery is not assigned to you.";
      return can(staff.role, "markDelivered") ? null : "Your role cannot mark orders delivered.";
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

export async function changeStatus(orderId: string, to: OrderStatus, staff: StaffActor, now = new Date()) {
  return db().$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId }, select: statusSelect });
    if (!order) throw new StatusError("Order not found.");
    const problem = transitionProblem(order, to, staff);
    if (problem) throw new StatusError(problem);

    const updated = await tx.order.updateMany({
      where: { id: orderId, status: order.status },
      data: { status: to, ...(to === OrderStatus.DELIVERED ? { deliveredAt: now } : {}) },
    });
    if (updated.count === 0) throw new StatusError("Someone else changed this order a moment ago. Reload and try again.");
    await audit(tx, { action: AuditAction.STATUS_CHANGED, staffId: staff.id, orderId, fromStatus: order.status, toStatus: to });
  });
}

/** Assigns (or changes) the delivery person. Only staff with the DELIVERY role (or the director) can be assigned. */
export async function assignDelivery(orderId: string, deliveryStaffId: string, staff: StaffActor) {
  if (!can(staff.role, "changeOrderStatus")) throw new StatusError("Your role cannot assign deliveries.");
  return db().$transaction(async (tx) => {
    const person = await tx.staffUser.findFirst({
      where: { id: deliveryStaffId, active: true, role: { in: [StaffRole.DELIVERY, StaffRole.DIRECTOR] } },
      select: { id: true, name: true },
    });
    if (!person) throw new StatusError("Choose an active delivery person.");
    const updated = await tx.order.updateMany({
      where: { id: orderId, status: { in: [OrderStatus.READY, OrderStatus.ON_THE_WAY, OrderStatus.BEING_SEWN, OrderStatus.RECEIVED, OrderStatus.PRICE_SENT] } },
      data: { assignedToId: person.id },
    });
    if (updated.count === 0) throw new StatusError("This order can no longer be assigned.");
    await audit(tx, { action: AuditAction.DELIVERY_ASSIGNED, staffId: staff.id, orderId, targetId: person.id, detail: `Assigned to ${person.name}` });
  });
}

/** Staff cancellation: all reserved stock goes back on sale (cancelOrder). */
export async function cancelByStaff(orderId: string, staff: StaffActor) {
  if (!can(staff.role, "cancelOrder")) throw new StatusError("Your role cannot cancel orders.");
  const result = await cancelOrder(orderId, CancelReason.STAFF, { staffId: staff.id });
  if (!result.cancelled) throw new StatusError("This order is already delivered or cancelled.");
  return result;
}
