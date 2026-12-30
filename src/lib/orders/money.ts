import { OrderType, PaymentKind } from "@/generated/prisma/enums";

// What the client owes and which payment is due next. Pure functions, so the
// same rules apply on the tracking page, in the admin and when a payment is
// submitted. Amounts are ALWAYS computed on the server, never sent by the
// client.

export type OrderMoney = {
  type: OrderType;
  totalRwf: number | null;
  amountPaidRwf: number;
  depositPercent: number;
};

/** The deposit for an order total, rounded UP to a whole franc. */
export function depositAmount(totalRwf: number, depositPercent: number): number {
  return Math.ceil((totalRwf * depositPercent) / 100);
}

export function balanceRwf(o: OrderMoney): number {
  return o.totalRwf === null ? 0 : Math.max(0, o.totalRwf - o.amountPaidRwf);
}

export function isDepositPaid(o: OrderMoney): boolean {
  if (o.type === OrderType.READY_MADE || o.totalRwf === null) return false;
  return o.amountPaidRwf >= depositAmount(o.totalRwf, o.depositPercent);
}

export function isFullyPaid(o: OrderMoney): boolean {
  return o.totalRwf !== null && o.amountPaidRwf >= o.totalRwf;
}

/**
 * The next payment the client should make, or null when nothing is due yet
 * (custom design without a price) or everything is paid.
 * - Ready-made: the FULL total.
 * - Made to measure / custom design: the DEPOSIT first, then the BALANCE.
 */
export function nextPaymentDue(o: OrderMoney): { kind: PaymentKind; amountRwf: number } | null {
  if (o.totalRwf === null || isFullyPaid(o)) return null;
  if (o.type === OrderType.READY_MADE) return { kind: PaymentKind.FULL, amountRwf: o.totalRwf - o.amountPaidRwf };
  if (o.amountPaidRwf === 0) {
    const deposit = depositAmount(o.totalRwf, o.depositPercent);
    // A 0% deposit setting means the whole amount is paid as the balance.
    if (deposit > 0) return { kind: PaymentKind.DEPOSIT, amountRwf: deposit };
  }
  return { kind: PaymentKind.BALANCE, amountRwf: o.totalRwf - o.amountPaidRwf };
}
