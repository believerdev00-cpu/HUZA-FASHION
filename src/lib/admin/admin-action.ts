import { refresh } from "next/cache";
import { requireAdmin, type AdminRef } from "@/lib/auth/admin";
import { orderExists } from "@/lib/orders/admin-queries";
import { PaymentError } from "@/lib/orders/payments";
import { QuoteError } from "@/lib/orders/quote";
import { StatusError } from "@/lib/orders/status";
import { NoteError } from "@/lib/orders/notes";
import { RefundError } from "@/lib/orders/refunds";
import { EmployeeError } from "@/lib/admin/employees";
import { CollectionError } from "@/lib/collection/templates";
import { SettingsError } from "@/lib/admin/settings";

// EVERY admin server action on an order goes through runOrderAction. Server
// actions are public endpoints: anyone can POST to them, so this checks, on
// the server, for every call:
//   1. the admin is logged in and the account is still active (else: login page),
//   2. the order exists.
// The domain functions (payments.ts, quote.ts, status.ts, notes.ts,
// refunds.ts) check the order's state again inside their transaction.

export type ActionResult = { ok?: string; error?: string };

/** Errors whose message is written for the admin and safe to show. */
export function isUserError(error: unknown): error is Error {
  return (
    error instanceof PaymentError ||
    error instanceof QuoteError ||
    error instanceof StatusError ||
    error instanceof NoteError ||
    error instanceof RefundError ||
    error instanceof EmployeeError ||
    error instanceof CollectionError ||
    error instanceof SettingsError
  );
}

export async function runOrderAction(fd: FormData, run: (admin: AdminRef, orderId: string) => Promise<string>): Promise<ActionResult> {
  const admin = await requireAdmin();
  const orderId = fd.get("orderId");
  if (typeof orderId !== "string" || !(await orderExists(orderId))) return { error: "Order not found." };

  try {
    const ok = await run(admin, orderId);
    refresh();
    return { ok };
  } catch (error) {
    if (isUserError(error)) {
      refresh();
      return { error: error.message };
    }
    console.error("admin action failed", error instanceof Error ? error.message : error);
    return { error: "Something went wrong. Nothing was changed. Please try again." };
  }
}

/** Same checks and error handling for admin actions that are not about one order. */
export async function runAdminAction(run: (admin: AdminRef) => Promise<string>): Promise<ActionResult> {
  const admin = await requireAdmin();
  try {
    const ok = await run(admin);
    refresh();
    return { ok };
  } catch (error) {
    if (isUserError(error)) return { error: error.message };
    console.error("admin action failed", error instanceof Error ? error.message : error);
    return { error: "Something went wrong. Nothing was changed. Please try again." };
  }
}
