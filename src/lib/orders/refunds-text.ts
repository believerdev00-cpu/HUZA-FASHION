// Refund labels, shared by the server (refunds.ts) and the admin's browser
// (the refund panel). No database code here.

export const REFUND_METHODS = {
  MTN_MOMO: "MTN MoMo",
  AIRTEL_MONEY: "Airtel Money",
  CASH_ON_DELIVERY: "Cash",
  BANK_TRANSFER: "Bank transfer",
} as const;
export type RefundMethod = keyof typeof REFUND_METHODS;

export const CLOSE_REASONS = {
  kept_agreed: "Client agreed Huza keeps the money",
  refunded_elsewhere: "Already refunded another way",
  other: "Other (noted on the order)",
} as const;
export type CloseReason = keyof typeof CLOSE_REASONS;
