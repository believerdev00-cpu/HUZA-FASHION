import { db } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { CUSTOM_DESIGN_BUCKET, removeFiles } from "@/lib/storage";
import { OrderStatus } from "@/generated/prisma/enums";

// ═══════════════════════════════════════════════════════════════════════
// PERSONAL DATA DELETION
//
// After delivery or cancellation, plus Settings.personalDataRetentionDays,
// (and, for a cancelled order, once no refund is owed) this job deletes the client's personal details:
//   - OrderPersonalData     name, phone, email, address, notes
//   - OrderItemMeasurement  the client's own measurements
//   - CustomDesignPhoto     the rows AND the files in the private bucket
//   - Payment receipts      the files (they show the payer's name and phone)
//                           and Payment.receiptPath/receiptType/rejectNote
//   - StaffNote             internal order notes (may mention the client)
//   - Order.quoteNote       Huza's note sent with a custom-design price
//
// Contact page messages are deleted on the same delay by
// deleteOldContactMessages (src/lib/contact/messages.ts), also in the daily job.
//
// It KEEPS the order record (Order, OrderItem, Payment, StockReservation):
// outfit, measurement set, order type, prices, amounts paid, payment method,
// dates, status and delivery zone, so sales and income reports keep working.
//
// ┌───────────────────────────────────────────────────────────────────┐
// │ RULE: any future table that holds contact details or other        │
// │ personal data (notification logs, webhook logs, message queues,   │
// │ payment provider payloads, ...) MUST be added to this job.        │
// │ Prefer storing only the orderId in such tables and deleting rows  │
// │ by orderId here.                                                  │
// └───────────────────────────────────────────────────────────────────┘
// ═══════════════════════════════════════════════════════════════════════

const BATCH_SIZE = 200;

export type PurgeResult = { ordersPurged: number; ordersFailed: number };

export async function purgePersonalData(now = new Date()): Promise<PurgeResult> {
  const settings = await getSettings();
  const cutoff = new Date(now.getTime() - settings.personalDataRetentionDays * 24 * 60 * 60 * 1000);

  const orders = await db().order.findMany({
    where: {
      personalDataDeletedAt: null,
      OR: [
        { status: OrderStatus.DELIVERED, deliveredAt: { lt: cutoff } },
        // Not while money is still owed to the client: Huza needs their phone
        // to refund them (src/lib/orders/refunds.ts). Deleted once it is settled.
        { status: OrderStatus.CANCELLED, cancelledAt: { lt: cutoff }, refundDueRwf: 0 },
      ],
    },
    select: {
      id: true,
      designPhotos: { select: { storagePath: true } },
      payments: { where: { receiptPath: { not: null } }, select: { receiptPath: true } },
    },
    take: BATCH_SIZE,
    orderBy: { createdAt: "asc" },
  });

  let ordersPurged = 0;
  let ordersFailed = 0;

  for (const order of orders) {
    try {
      // Files first: if storage fails, the rows stay and the next run retries,
      // so we never lose track of a file that still exists.
      const paths = [...order.designPhotos.map((p) => p.storagePath), ...order.payments.map((p) => p.receiptPath!)];
      if (paths.length > 0) await removeFiles(CUSTOM_DESIGN_BUCKET, paths);

      await db().$transaction([
        db().orderPersonalData.deleteMany({ where: { orderId: order.id } }),
        db().orderItemMeasurement.deleteMany({ where: { item: { orderId: order.id } } }),
        db().customDesignPhoto.deleteMany({ where: { orderId: order.id } }),
        db().staffNote.deleteMany({ where: { orderId: order.id } }),
        // The payment itself (amount, method, date) stays for the reports.
        db().payment.updateMany({ where: { orderId: order.id }, data: { receiptPath: null, receiptType: null, rejectNote: null } }),
        // ↑ Add new personal-data tables here (see RULE above).
        db().order.update({ where: { id: order.id }, data: { personalDataDeletedAt: now, quoteNote: null } }),
      ]);
      ordersPurged++;
    } catch (error) {
      ordersFailed++;
      console.error(`purgePersonalData: order ${order.id} failed, will retry next run`, error);
    }
  }

  return { ordersPurged, ordersFailed };
}
