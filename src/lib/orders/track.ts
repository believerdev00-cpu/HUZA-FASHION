import { timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { normalizePhone } from "@/lib/phone";
import { normalizeTrackingCode } from "@/lib/orders/tracking-code";
import { isBankConfigured, isMomoConfigured } from "@/lib/orders/place";
import { depositAmount, nextPaymentDue } from "@/lib/orders/money";
import { exchangeWindow, type ExchangeWindow } from "@/lib/orders/exchange";
import {
  AuditAction,
  CancelReason,
  OrderStatus,
  OrderType,
  PaymentKind,
  PaymentMethod,
  PaymentStatus,
} from "@/generated/prisma/enums";

// Public order tracking (no account): tracking code + the phone number used
// on the order. The lookup is rate limited by the caller.
//
// PRIVACY: the view below is built field by field. It NEVER includes the
// client's name, phone, email, address, notes, measurements or photos, and
// never the names of staff. Once personal data is deleted (30 days after
// delivery or cancellation), the phone can't be checked, so tracking stops.

/** The order id when code and phone match, otherwise null (same answer for a wrong code or a wrong phone). */
export async function findOrderForTracking(codeInput: string, phoneInput: string): Promise<string | null> {
  const code = normalizeTrackingCode(codeInput);
  const phone = normalizePhone(phoneInput);
  if (!code || !phone) return null;
  const order = await db().order.findUnique({
    where: { trackingCode: code },
    select: { id: true, personal: { select: { phone: true } } },
  });
  const stored = order?.personal?.phone;
  if (!order || !stored) return null;
  const a = Buffer.from(stored);
  const b = Buffer.from(phone);
  return a.length === b.length && timingSafeEqual(a, b) ? order.id : null;
}

export type TrackingView = {
  trackingCode: string;
  type: OrderType;
  status: OrderStatus;
  placedAt: Date;
  items: { name: string; size: string | null; quantity: number; lineRwf: number | null }[];
  deliveryZone: string | null;
  money: {
    subtotalRwf: number | null;
    deliveryFeeRwf: number;
    totalRwf: number | null;
    paidRwf: number;
    depositPercent: number;
    depositRwf: number | null;
    paymentMethod: PaymentMethod | null;
  };
  nextDue: { kind: PaymentKind; amountRwf: number } | null;
  pendingPayment: { kind: PaymentKind; amountRwf: number; submittedAt: Date; method: PaymentMethod; withReceipt: boolean } | null;
  /** The last payment Huza did not accept, with the message for the client. */
  lastRejected: { kind: PaymentKind; at: Date; note: string | null } | null;
  /** Payments Huza has confirmed (counted in money.paidRwf). */
  approvedCount: number;
  quote: { priceRwf: number | null; note: string | null; sentAt: Date | null; acceptedAt: Date | null } | null;
  momo: { number: string; accountName: string } | null;
  bank: { bankName: string; accountNumber: string; accountName: string } | null;
  cancelled: { at: Date | null; reason: "by_huza" | "not_confirmed" | "quote_expired" | "declined" | "refused" } | null;
  timeline: { status: OrderStatus; at: Date }[];
  /** Ready-made after delivery: the size-exchange window (src/lib/orders/exchange.ts). */
  exchange: ExchangeWindow | null;
};

export async function getTrackingView(orderId: string): Promise<TrackingView | null> {
  const [order, settings] = await Promise.all([
    db().order.findUnique({
      where: { id: orderId },
      select: {
        trackingCode: true,
        type: true,
        status: true,
        createdAt: true,
        deliveryZoneName: true,
        subtotalRwf: true,
        deliveryFeeRwf: true,
        totalRwf: true,
        amountPaidRwf: true,
        depositPercent: true,
        paymentMethod: true,
        quoteNote: true,
        priceSentAt: true,
        quoteAcceptedAt: true,
        cancelledAt: true,
        cancelReason: true,
        deliveredAt: true,
        exchangeDays: true,
        items: { select: { outfitName: true, setLabel: true, quantity: true, unitPriceRwf: true }, orderBy: { id: "asc" } },
        payments: {
          where: { kind: { not: PaymentKind.REFUND } },
          select: { kind: true, amountRwf: true, status: true, createdAt: true, method: true, receiptPath: true, rejectNote: true },
          orderBy: { createdAt: "desc" },
        },
        auditEvents: {
          where: { action: { in: [AuditAction.ORDER_PLACED, AuditAction.STATUS_CHANGED, AuditAction.QUOTE_SENT, AuditAction.ORDER_CANCELLED] } },
          select: { action: true, toStatus: true, createdAt: true },
          orderBy: { createdAt: "asc" },
        },
      },
    }),
    getSettings(),
  ]);
  if (!order) return null;

  const pending = order.payments.find((p) => p.status === PaymentStatus.PENDING) ?? null;
  const rejected = order.payments.find((p) => p.status === PaymentStatus.FAILED) ?? null;
  const approvedCount = order.payments.filter((p) => p.status === PaymentStatus.SUCCEEDED).length;
  const money = { type: order.type, totalRwf: order.totalRwf, amountPaidRwf: order.amountPaidRwf, depositPercent: order.depositPercent };

  // Status history for the client: when each status started (no staff names).
  const timeline: { status: OrderStatus; at: Date }[] = [];
  for (const e of order.auditEvents) {
    const status = e.action === AuditAction.ORDER_PLACED ? OrderStatus.RECEIVED : e.toStatus;
    if (status && timeline.at(-1)?.status !== status) timeline.push({ status, at: e.createdAt });
  }

  const closed = order.status === OrderStatus.CANCELLED || order.status === OrderStatus.DELIVERED;
  return {
    trackingCode: order.trackingCode,
    type: order.type,
    status: order.status,
    placedAt: order.createdAt,
    items: order.items.map((i) => ({
      name: i.outfitName,
      size: i.setLabel,
      quantity: i.quantity,
      lineRwf: i.unitPriceRwf === null ? null : i.unitPriceRwf * i.quantity,
    })),
    deliveryZone: order.deliveryZoneName,
    money: {
      subtotalRwf: order.subtotalRwf,
      deliveryFeeRwf: order.deliveryFeeRwf,
      totalRwf: order.totalRwf,
      paidRwf: order.amountPaidRwf,
      depositPercent: order.depositPercent,
      depositRwf:
        order.type === OrderType.READY_MADE || order.totalRwf === null ? null : depositAmount(order.totalRwf, order.depositPercent),
      paymentMethod: order.paymentMethod,
    },
    nextDue: closed ? null : nextPaymentDue(money),
    pendingPayment: pending
      ? { kind: pending.kind, amountRwf: pending.amountRwf, submittedAt: pending.createdAt, method: pending.method, withReceipt: Boolean(pending.receiptPath) }
      : null,
    // Only when it is the latest attempt (a later approved payment replaces it).
    lastRejected: rejected && !pending && order.payments[0] === rejected ? { kind: rejected.kind, at: rejected.createdAt, note: rejected.rejectNote } : null,
    approvedCount,
    quote:
      order.type === OrderType.CUSTOM_DESIGN
        ? { priceRwf: order.subtotalRwf, note: order.quoteNote, sentAt: order.priceSentAt, acceptedAt: order.quoteAcceptedAt }
        : null,
    momo: isMomoConfigured(settings) ? { number: settings.momoNumber!.trim(), accountName: settings.momoAccountName!.trim() } : null,
    bank: isBankConfigured(settings)
      ? { bankName: settings.bankName!.trim(), accountNumber: settings.bankAccountNumber!.trim(), accountName: settings.bankAccountName!.trim() }
      : null,
    cancelled:
      order.status === OrderStatus.CANCELLED
        ? {
            at: order.cancelledAt,
            reason:
              order.cancelReason === CancelReason.HOLD_EXPIRED
                ? "not_confirmed"
                : order.cancelReason === CancelReason.QUOTE_EXPIRED
                  ? "quote_expired"
                  : order.cancelReason === CancelReason.QUOTE_DECLINED
                    ? "declined"
                  : order.cancelReason === CancelReason.REFUSED_AT_DOOR
                    ? "refused"
                    : "by_huza",
          }
        : null,
    timeline,
    exchange: exchangeWindow(order),
  };
}
