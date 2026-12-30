import type { Tx } from "@/lib/db";
import type { AuditAction, OrderStatus } from "@/generated/prisma/enums";
import { enqueueForAudit } from "@/lib/notify";

// Append-only audit log (table AuditEvent; a database trigger blocks UPDATE
// and DELETE). Always write it in the SAME transaction as the change it
// records, so a change can never happen without its audit row.
//
// PRIVACY: `detail` must never contain client personal data (name, phone,
// address, measurements, photo paths). Use codes, labels and amounts.

export type AuditInput = {
  action: AuditAction;
  /** null = the client (tracking page) or the system (scheduled jobs). */
  staffId: string | null;
  orderId?: string;
  paymentId?: string;
  measurementSetId?: string;
  targetId?: string;
  fromStatus?: OrderStatus;
  toStatus?: OrderStatus;
  amountRwf?: number;
  detail?: string;
};

export async function audit(tx: Tx, input: AuditInput): Promise<void> {
  await tx.auditEvent.create({
    data: {
      action: input.action,
      staffId: input.staffId,
      orderId: input.orderId,
      paymentId: input.paymentId,
      measurementSetId: input.measurementSetId,
      targetId: input.targetId,
      fromStatus: input.fromStatus,
      toStatus: input.toStatus,
      amountRwf: input.amountRwf,
      detail: input.detail?.slice(0, 200),
    },
  });
  // Messages to the client / admin about this change (only if a channel is set up).
  await enqueueForAudit(tx, input);
}
