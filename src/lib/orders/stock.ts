import { db, type Tx } from "@/lib/db";
import { audit } from "@/lib/audit";
import {
  AuditAction,
  CancelReason,
  OrderStatus,
  ReservationStatus,
} from "@/generated/prisma/enums";

// Stock rules
// ───────────
// - Placing a ready-made order RESERVES stock: the measurement set's
//   stockAvailable goes down at once and a HELD reservation records it, with
//   an expiry (Settings.stockHoldHours, default 48 h).
// - Payment, or staff confirming a cash-on-delivery order, makes the hold
//   CONFIRMED: it no longer expires.
// - ANY cancellation (staff, refused at the door, quote expiry, hold expiry)
//   returns the stock of EVERY reservation on the order, HELD or CONFIRMED,
//   in one transaction.
//
// Race safety: the stock decrement is a single conditional UPDATE
// ("... WHERE stockAvailable >= quantity"). Postgres locks the row while it
// runs, so two clients can never both take the last piece. Order state
// changes are also conditional UPDATEs on the order row, so a cancel and a
// confirm (or two cancels) running at the same moment can't both win.

export class OutOfStockError extends Error {
  constructor(public readonly measurementSetId: string) {
    super("This measurement set is sold out or not available.");
    this.name = "OutOfStockError";
  }
}

/** Call inside the transaction that creates the order. */
export async function reserveStock(
  tx: Tx,
  input: { orderId: string; measurementSetId: string; quantity: number; holdHours: number; now?: Date },
): Promise<void> {
  if (!Number.isInteger(input.quantity) || input.quantity < 1) {
    throw new Error("Quantity must be a positive whole number.");
  }
  const now = input.now ?? new Date();

  const taken = await tx.measurementSet.updateMany({
    where: {
      id: input.measurementSetId,
      active: true,
      stockAvailable: { gte: input.quantity },
      outfit: { status: "PUBLISHED" },
    },
    data: { stockAvailable: { decrement: input.quantity } },
  });
  if (taken.count === 0) throw new OutOfStockError(input.measurementSetId);

  await tx.stockReservation.create({
    data: {
      orderId: input.orderId,
      measurementSetId: input.measurementSetId,
      quantity: input.quantity,
      expiresAt: new Date(now.getTime() + input.holdHours * 60 * 60 * 1000),
    },
  });
}

/**
 * Online payment succeeded, or staff confirmed a cash-on-delivery order.
 * Returns false if the order was already cancelled (its stock is back on sale).
 */
export async function confirmOrder(orderId: string, now = new Date()): Promise<boolean> {
  return db().$transaction(async (tx) => {
    const updated = await tx.order.updateMany({
      where: { id: orderId, confirmedAt: null, status: { not: OrderStatus.CANCELLED } },
      data: { confirmedAt: now },
    });
    if (updated.count === 0) {
      const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { status: true } });
      return order.status !== OrderStatus.CANCELLED; // already confirmed → fine
    }
    await tx.stockReservation.updateMany({
      where: { orderId, status: ReservationStatus.HELD },
      data: { status: ReservationStatus.CONFIRMED, resolvedAt: now },
    });
    return true;
  });
}

export type CancelResult = {
  cancelled: boolean;
  released: { measurementSetId: string; quantity: number }[];
};

/**
 * Cancels an order and returns ALL its reserved stock (HELD and CONFIRMED)
 * in one transaction. Delivered orders can't be cancelled (a return after
 * delivery is a separate flow). Safe to call twice: the second call does
 * nothing.
 *
 * `onlyIfUnconfirmed` is used by the hold-expiry job so it never cancels an
 * order that was confirmed a moment earlier.
 */
export async function cancelOrder(
  orderId: string,
  reason: CancelReason,
  opts: { onlyIfUnconfirmed?: boolean; now?: Date; staffId?: string | null } = {},
): Promise<CancelResult> {
  const now = opts.now ?? new Date();
  return db().$transaction(async (tx) => {
    const before = await tx.order.findUnique({ where: { id: orderId }, select: { status: true } });
    const updated = await tx.order.updateMany({
      where: {
        id: orderId,
        status: { notIn: [OrderStatus.CANCELLED, OrderStatus.DELIVERED] },
        ...(opts.onlyIfUnconfirmed ? { confirmedAt: null } : {}),
      },
      data: { status: OrderStatus.CANCELLED, cancelledAt: now, cancelReason: reason },
    });
    if (updated.count === 0) return { cancelled: false, released: [] };

    // Money the client already paid now has to go back (or be settled by the
    // admin): see src/lib/orders/refunds.ts. One statement, on the row this
    // transaction just locked, so it can't miss a payment checked meanwhile.
    await tx.$executeRaw`UPDATE "Order" SET "refundDueRwf" = "amountPaidRwf" WHERE "id" = ${orderId}`;

    const released = await tx.stockReservation.updateManyAndReturn({
      where: {
        orderId,
        status: { in: [ReservationStatus.HELD, ReservationStatus.CONFIRMED] },
      },
      data: { status: ReservationStatus.RELEASED, resolvedAt: now },
      select: { measurementSetId: true, quantity: true },
    });
    for (const r of released) {
      await tx.measurementSet.update({
        where: { id: r.measurementSetId },
        data: { stockAvailable: { increment: r.quantity } },
      });
    }
    // Audited in the same transaction (staffId null = a scheduled job).
    await audit(tx, {
      action: AuditAction.ORDER_CANCELLED,
      staffId: opts.staffId ?? null,
      orderId,
      fromStatus: before?.status,
      toStatus: OrderStatus.CANCELLED,
      detail: `${reason}${released.length ? `, ${released.reduce((n, r) => n + r.quantity, 0)} piece(s) back in stock` : ""}`,
    });
    return { cancelled: true, released };
  });
}

/**
 * Cancels unconfirmed orders whose stock hold has run out, which puts the
 * stock back on sale. Runs from the cron job, and on demand for one
 * measurement set (before showing or selling it) so stock is never stuck
 * waiting for the next cron run.
 */
export async function releaseExpiredHolds(
  opts: { measurementSetId?: string; now?: Date; limit?: number } = {},
): Promise<{ ordersCancelled: number }> {
  const now = opts.now ?? new Date();
  const expired = await db().stockReservation.findMany({
    where: {
      status: ReservationStatus.HELD,
      expiresAt: { lt: now },
      ...(opts.measurementSetId ? { measurementSetId: opts.measurementSetId } : {}),
      // A client who submitted a MoMo transaction ID is not cancelled while
      // staff are still verifying it. If staff reject it, the hold expires
      // on the next run.
      order: { payments: { none: { status: "PENDING" } } },
    },
    select: { orderId: true },
    distinct: ["orderId"],
    take: opts.limit ?? 500,
  });

  let ordersCancelled = 0;
  for (const { orderId } of expired) {
    const result = await cancelOrder(orderId, CancelReason.HOLD_EXPIRED, { onlyIfUnconfirmed: true, now });
    if (result.cancelled) ordersCancelled++;
  }
  return { ordersCancelled };
}
