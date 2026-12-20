import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth/admin";
import { inStage, listOrders, listPaymentsRecordedToday } from "@/lib/orders/admin-queries";
import { STAGE_TEXT, type Stage } from "@/lib/orders/stage";
import { formatRwf } from "@/lib/format";
import { getSettings } from "@/lib/settings";
import { Icon, STAGE_ICON } from "./ui";

export const metadata: Metadata = { title: "Home" };

export default function StaffHome() {
  return (
    <Suspense fallback={<p className="text-muted">Loading…</p>}>
      <Dashboard />
    </Suspense>
  );
}

/** The cards, in the order work happens. */
const CARDS: Stage[] = [
  "new",
  "needs_price",
  "waiting_client",
  "waiting_payment",
  "check_payment",
  "to_prepare",
  "to_sew",
  "sewing",
  "ready",
  "on_the_way",
  "refund_due",
  "done",
];

async function Dashboard() {
  await connection();
  const admin = await requireAdmin();
  const [orders, recorded, settings] = await Promise.all([listOrders(), listPaymentsRecordedToday(), getSettings()]);
  const count = (s: Stage) => orders.filter((o) => inStage(o, s)).length;

  return (
    <>
      <h1 className="text-2xl font-semibold">Hello, {admin.name.split(" ")[0]}</h1>
      <p className="mt-1 text-muted">What needs doing today.</p>
      {!settings.ordersOpen && (
        <p className="mt-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900">
          Online orders are closed: clients can browse but not order.{" "}
          <Link href="/admin/settings" className="font-medium underline underline-offset-4">
            Open them in Settings
          </Link>
        </p>
      )}

      <ul className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {CARDS.map((stage) => {
          const n = count(stage);
          return (
            <li key={stage}>
              <Link
                href={`/admin/orders?stage=${stage}`}
                className={
                  "flex min-h-28 flex-col justify-between rounded-lg border p-4 " +
                  (n > 0 && stage !== "done" ? "border-brand bg-surface" : "border-border bg-surface text-muted")
                }
              >
                <span className="flex items-center justify-between">
                  <Icon name={STAGE_ICON[stage]} className="size-6" />
                  <span className="text-3xl font-semibold tabular-nums text-foreground">{n}</span>
                </span>
                <span className="mt-2 font-medium text-foreground">{stage === "done" ? "Delivered (30 days)" : STAGE_TEXT[stage].label}</span>
              </Link>
            </li>
          );
        })}
      </ul>

      <Link href="/admin/orders" className="mt-6 flex items-center justify-center gap-2 rounded-md border border-border bg-surface px-5 py-4 font-medium">
        <Icon name="list" />
        See all orders
      </Link>

      {(
        <section aria-labelledby="today" className="mt-10">
          <h2 id="today" className="text-lg font-semibold">
            Payments marked as received today
          </h2>
          <p className="text-sm text-muted">Check these against the MoMo statement and the cash box.</p>
          {recorded.length === 0 ? (
            <p className="mt-3 text-sm text-muted">None yet today.</p>
          ) : (
            <ul className="mt-3 grid gap-2">
              {recorded.map((p) => (
                <li key={p.id}>
                  <Link href={`/admin/orders/${p.orderId}`} className="flex flex-wrap justify-between gap-2 rounded-lg border border-border bg-surface p-3 text-sm">
                    <span>
                      <strong>{formatRwf(p.amountRwf)}</strong> · {p.method === "MTN_MOMO" ? `MoMo ${p.momoId ?? ""}` : "Cash"}
                    </span>
                    <span className="font-mono text-muted">{p.trackingCode}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}
