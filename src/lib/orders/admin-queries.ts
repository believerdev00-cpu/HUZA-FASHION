import { db } from "@/lib/db";
import { balanceRwf, depositAmount, nextPaymentDue } from "@/lib/orders/money";
import { orderStage, type Stage, isOpenStage } from "@/lib/orders/stage";
import { exchangeWindow } from "@/lib/orders/exchange";
import { referenceOf } from "@/lib/orders/payments";
import { OrderStatus, OrderType, PaymentMethod, PaymentStatus, type AuditAction, type CancelReason } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

// What the admin sees of orders. There is one role with full access, so
// every order and every field is visible here. Callers must have passed
// requireAdmin() first (pages and runOrderAction do).

/** Orders closed longer ago than this drop off the lists (reports keep them all). */
const RECENT_DAYS = 30;
const LIST_LIMIT = 500;

const stageSelect = {
  id: true,
  type: true,
  status: true,
  totalRwf: true,
  amountPaidRwf: true,
  depositPercent: true,
  paymentMethod: true,
  confirmedAt: true,
  quoteAcceptedAt: true,
  assignedToId: true,
  refundDueRwf: true,
  payments: { where: { status: PaymentStatus.PENDING }, select: { id: true } },
} as const satisfies Prisma.OrderSelect;

type StageRow = Prisma.OrderGetPayload<{ select: typeof stageSelect }>;

function stageOf(o: StageRow): Stage {
  return orderStage({ ...o, hasPendingPayment: o.payments.length > 0 });
}

/** Where the money stands, for the payment filter on the Orders list. */
export type PaymentState = "pending" | "approved" | "rejected" | "unpaid" | "cod" | "no_price";
export const PAYMENT_STATES: PaymentState[] = ["pending", "approved", "rejected", "unpaid", "cod"];

export type OrderCard = {
  payment: PaymentState;
  id: string;
  trackingCode: string;
  type: OrderType;
  stage: Stage;
  title: string;
  size: string | null;
  deliveryZone: string | null;
  createdAt: Date;
  totalRwf: number | null;
  /** A MoMo payment waits to be checked, also on a cancelled order. */
  paymentToCheck: boolean;
  /** Cancelled order: money still to give back to the client. */
  refundDueRwf: number;
};

/**
 * Is the order in this stage? Two "extra" stages also catch cancelled orders:
 * a payment still to check, and a refund still to make.
 */
export function inStage(o: OrderCard, stage: Stage): boolean {
  if (stage === "check_payment" && o.paymentToCheck) return true;
  if (stage === "refund_due") return o.refundDueRwf > 0;
  return o.stage === stage;
}

/** Open orders, plus cancelled ones with a payment to check or a refund to make. */
export function needsWork(o: OrderCard): boolean {
  return isOpenStage(o.stage) || o.paymentToCheck || o.refundDueRwf > 0;
}

/** Orders for the dashboard and lists: open ones, plus those closed in the last 30 days. No personal data. */
export async function listOrders(now = new Date()): Promise<OrderCard[]> {
  const since = new Date(now.getTime() - RECENT_DAYS * 24 * 60 * 60 * 1000);
  const rows = await db().order.findMany({
    where: {
      OR: [
        { status: { notIn: [OrderStatus.DELIVERED, OrderStatus.CANCELLED] } },
        { deliveredAt: { gte: since } },
        { cancelledAt: { gte: since } },
        // Work left on a cancelled order never drops off the list, however old.
        { status: OrderStatus.CANCELLED, payments: { some: { status: PaymentStatus.PENDING } } },
        { status: OrderStatus.CANCELLED, refundDueRwf: { gt: 0 } },
      ],
    },
    select: {
      ...stageSelect,
      trackingCode: true,
      createdAt: true,
      deliveryZoneName: true,
      items: { select: { outfitName: true, setLabel: true }, orderBy: { id: "asc" }, take: 1 },
      _count: { select: { items: true, payments: { where: { status: PaymentStatus.FAILED } } } },
    },
    orderBy: { createdAt: "asc" },
    take: LIST_LIMIT,
  });

  return rows.map((o) => ({
    id: o.id,
    trackingCode: o.trackingCode,
    type: o.type,
    stage: stageOf(o),
    title: (o.items[0]?.outfitName ?? "Order") + (o._count.items > 1 ? ` + ${o._count.items - 1} more` : ""),
    size: o.items[0]?.setLabel ?? null,
    deliveryZone: o.deliveryZoneName,
    createdAt: o.createdAt,
    totalRwf: o.totalRwf,
    paymentToCheck: o.payments.length > 0,
    payment: paymentState(o, o._count.payments),
    refundDueRwf: o.status === OrderStatus.CANCELLED ? o.refundDueRwf : 0,
  }));
}

function paymentState(o: StageRow, rejected: number): PaymentState {
  if (o.payments.length > 0) return "pending";
  if (o.totalRwf !== null && o.amountPaidRwf >= o.totalRwf && o.amountPaidRwf > 0) return "approved";
  if (o.type === OrderType.READY_MADE && o.paymentMethod === PaymentMethod.CASH_ON_DELIVERY) return "cod";
  if (o.amountPaidRwf > 0) return "approved";
  if (rejected > 0) return "rejected";
  if (o.totalRwf === null) return "no_price";
  return "unpaid";
}

export async function orderExists(orderId: string): Promise<boolean> {
  if (typeof orderId !== "string" || orderId.length === 0 || orderId.length > 40) return false;
  return (await db().order.count({ where: { id: orderId } })) > 0;
}

export type AdminOrderDetail = NonNullable<Awaited<ReturnType<typeof getOrder>>>;

/** One order with everything the admin needs. null when it doesn't exist. */
export async function getOrder(orderId: string) {
  if (!(await orderExists(orderId))) return null;
  const order = await db().order.findUniqueOrThrow({
    where: { id: orderId },
    select: {
      ...stageSelect,
      trackingCode: true,
      createdAt: true,
      subtotalRwf: true,
      deliveryFeeRwf: true,
      deliveryZoneName: true,
      priceSentAt: true,
      quoteNote: true,
      cancelReason: true,
      personalDataDeletedAt: true,
      deliveredAt: true,
      exchangeDays: true,
      assignedTo: { select: { id: true, name: true, phone: true } },
      items: { select: { outfitName: true, setLabel: true, fabric: true, quantity: true, measurements: { select: { values: true } } }, orderBy: { id: "asc" } },
    },
  });

  const [personal, photos, payments, notes, history, messages] = await Promise.all([
    db().orderPersonalData.findUnique({ where: { orderId }, select: { name: true, phone: true, email: true, address: true, notes: true } }),
    order.type === OrderType.CUSTOM_DESIGN
      ? db().customDesignPhoto.findMany({ where: { orderId }, select: { id: true }, orderBy: { createdAt: "asc" } })
      : [],
    db().payment.findMany({
      where: { orderId },
      select: {
        id: true, kind: true, method: true, providerRef: true, amountRwf: true, status: true, createdAt: true, paidAt: true,
        receiptType: true, amountReceivedRwf: true, rejectNote: true, recordedBy: { select: { name: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
    db().staffNote.findMany({ where: { orderId }, select: { id: true, text: true, createdAt: true, staff: { select: { name: true } } }, orderBy: { createdAt: "asc" } }),
    db().auditEvent.findMany({
      where: { orderId },
      select: { id: true, action: true, toStatus: true, amountRwf: true, detail: true, createdAt: true, staff: { select: { name: true } } },
      orderBy: { createdAt: "asc" },
    }),
    db().notification.findMany({
      where: { orderId },
      select: { id: true, event: true, toClient: true, channel: true, status: true, lastError: true, createdAt: true },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  const stage = stageOf(order);
  const money = { type: order.type, totalRwf: order.totalRwf, amountPaidRwf: order.amountPaidRwf, depositPercent: order.depositPercent };
  const pending = payments.find((p) => p.status === PaymentStatus.PENDING) ?? null;
  const refunds = payments.filter((p) => p.kind === "REFUND" && p.status === PaymentStatus.SUCCEEDED);

  return {
    id: order.id,
    trackingCode: order.trackingCode,
    type: order.type,
    status: order.status,
    stage,
    createdAt: order.createdAt,
    items: order.items.map((i) => ({
      name: i.outfitName,
      size: i.setLabel,
      quantity: i.quantity,
      fabric: i.fabric,
      measurements: (i.measurements?.values as Record<string, number> | undefined) ?? null,
    })),
    deliveryZone: order.deliveryZoneName,
    assignedTo: order.assignedTo,
    client: personal,
    personalDeleted: Boolean(order.personalDataDeletedAt),
    // Served only through /admin/design-photos/[id], which checks the admin login.
    photos: photos.map((p) => ({ id: p.id, url: `/admin/design-photos/${p.id}` })),
    money: {
      subtotalRwf: order.subtotalRwf,
      deliveryFeeRwf: order.deliveryFeeRwf,
      totalRwf: order.totalRwf,
      paidRwf: order.amountPaidRwf,
      depositPercent: order.depositPercent,
      depositRwf: order.type === OrderType.READY_MADE || order.totalRwf === null ? null : depositAmount(order.totalRwf, order.depositPercent),
      balanceRwf: balanceRwf(money),
      paymentMethod: order.paymentMethod,
      nextDue: order.status === OrderStatus.CANCELLED || order.status === OrderStatus.DELIVERED ? null : nextPaymentDue(money),
      refundedRwf: refunds.reduce((n, p) => n + p.amountRwf, 0),
      refundDueRwf: order.status === OrderStatus.CANCELLED ? order.refundDueRwf : 0,
    },
    quote:
      order.type === OrderType.CUSTOM_DESIGN
        ? { priceRwf: order.subtotalRwf, note: order.quoteNote, sentAt: order.priceSentAt, acceptedAt: order.quoteAcceptedAt }
        : null,
    payments: payments.map((p) => ({
      id: p.id,
      kind: p.kind,
      method: p.method,
      // "momo:ABC123" → "ABC123"; cash and refunds have no MoMo ID to show.
      momoId: referenceOf(p.providerRef),
      /** "image/webp" or "application/pdf"; opened only through /admin/payment-receipts/<id>. */
      receiptType: p.receiptType,
      amountReceivedRwf: p.amountReceivedRwf,
      rejectNote: p.rejectNote,
      amountRwf: p.amountRwf,
      status: p.status,
      submittedAt: p.createdAt,
      paidAt: p.paidAt,
      recordedBy: p.recordedBy?.name ?? null,
    })),
    pendingPaymentId: pending?.id ?? null,
    notes,
    messages,
    history: history.map((h) => ({
      id: h.id,
      action: h.action as AuditAction,
      toStatus: h.toStatus,
      amountRwf: h.amountRwf,
      detail: h.detail,
      at: h.createdAt,
      by: h.staff?.name ?? null,
    })),
    cancelReason: order.cancelReason as CancelReason | null,
    deliveredAt: order.deliveredAt,
    /** Ready-made size exchange: still possible, ended, or not fixed at delivery. */
    exchange: exchangeWindow(order),
  };
}

/** Active employees who can be given a delivery (names only). */
export async function listDeliveryPeople() {
  return db().employee.findMany({
    where: { active: true },
    select: { id: true, name: true, jobTitle: true },
    orderBy: { name: "asc" },
  });
}

/**
 * MoMo payments verified and cash recorded today, so a payment marked as paid
 * by mistake is noticed quickly (checked against the MoMo statement and the
 * cash box).
 */
export async function listPaymentsRecordedToday(now = new Date()) {
  // Start of today in Kigali (UTC+2, no daylight saving).
  const kigali = new Date(now.getTime() + 2 * 60 * 60 * 1000);
  const start = new Date(Date.UTC(kigali.getUTCFullYear(), kigali.getUTCMonth(), kigali.getUTCDate()) - 2 * 60 * 60 * 1000);
  const rows = await db().payment.findMany({
    where: { status: PaymentStatus.SUCCEEDED, paidAt: { gte: start }, recordedById: { not: null } },
    select: {
      id: true,
      method: true,
      kind: true,
      amountRwf: true,
      providerRef: true,
      paidAt: true,
      order: { select: { id: true, trackingCode: true } },
    },
    orderBy: { paidAt: "desc" },
    take: 100,
  });
  return rows.map((p) => ({
    id: p.id,
    method: p.method,
    kind: p.kind,
    amountRwf: p.amountRwf,
    momoId: referenceOf(p.providerRef),
    at: p.paidAt!,
    orderId: p.order.id,
    trackingCode: p.order.trackingCode,
  }));
}
