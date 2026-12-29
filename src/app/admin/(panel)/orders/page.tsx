import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth/admin";
import { inStage, listOrders, needsWork, PAYMENT_STATES, type PaymentState } from "@/lib/orders/admin-queries";
import { STAGES, STAGE_TEXT, type Stage } from "@/lib/orders/stage";
import { nowMs, OrderCardLink, TYPE_LABEL } from "../ui";

export const metadata: Metadata = { title: "Orders" };

export default function OrdersPage(props: PageProps<"/admin/orders">) {
  return (
    <Suspense fallback={<p className="text-muted">Loading…</p>}>
      <Orders {...props} />
    </Suspense>
  );
}

const TYPES = ["READY_MADE", "MADE_TO_MEASURE", "CUSTOM_DESIGN"] as const;
const PAYMENT_LABEL: Record<PaymentState, string> = {
  pending: "Pending verification",
  approved: "Paid",
  rejected: "Rejected",
  unpaid: "Unpaid",
  cod: "Cash on delivery",
  no_price: "No price yet",
};
type TypeKey = (typeof TYPES)[number];

async function Orders({ searchParams }: PageProps<"/admin/orders">) {
  await connection();
  const [, q] = await Promise.all([requireAdmin(), searchParams]);
  const stage = STAGES.includes(q.stage as Stage) ? (q.stage as Stage) : null;
  const type = TYPES.includes(q.type as TypeKey) ? (q.type as TypeKey) : null;
  const showClosed = q.closed === "1";
  const pay = PAYMENT_STATES.includes(q.pay as PaymentState) ? (q.pay as PaymentState) : null;

  const all = await listOrders();
  const orders = all
    .filter((o) => (stage ? inStage(o, stage) : showClosed || pay !== null || needsWork(o)))
    .filter((o) => !type || o.type === type)
    .filter((o) => !pay || o.payment === pay);
  const now = nowMs();

  const href = (next: { stage?: Stage | null; type?: TypeKey | null; closed?: boolean; pay?: PaymentState | null }) => {
    const p = new URLSearchParams();
    const s = next.stage === undefined ? stage : next.stage;
    const t = next.type === undefined ? type : next.type;
    const py = next.pay === undefined ? pay : next.pay;
    if (s) p.set("stage", s);
    if (t) p.set("type", t);
    if (py) p.set("pay", py);
    if (next.closed ?? showClosed) p.set("closed", "1");
    const qs = p.toString();
    return `/admin/orders${qs ? `?${qs}` : ""}`;
  };
  const chip = (active: boolean) =>
    "rounded-full border px-4 py-2 text-sm font-medium " + (active ? "border-brand bg-brand text-brand-foreground" : "border-border bg-surface");

  return (
    <>
      <h1 className="font-semibold">{stage ? STAGE_TEXT[stage].label : "Orders"}</h1>
      {stage && <p className="mt-1 text-muted">{STAGE_TEXT[stage].hint}</p>}

      <nav aria-label="Filter by order type" className="mt-4 flex flex-wrap gap-2">
        <Link href={href({ type: null })} className={chip(!type)}>
          All types
        </Link>
        {TYPES.map((t) => (
          <Link key={t} href={href({ type: t })} className={chip(type === t)}>
            {TYPE_LABEL[t]}
          </Link>
        ))}
      </nav>
      <nav aria-label="Filter by payment" className="mt-2 flex flex-wrap gap-2">
        <Link href={href({ pay: null })} className={chip(!pay)}>
          All payments
        </Link>
        {PAYMENT_STATES.map((p) => (
          <Link key={p} href={href({ pay: p })} className={chip(pay === p)}>
            {PAYMENT_LABEL[p]}
          </Link>
        ))}
      </nav>
      <nav aria-label="Filter by stage" className="mt-2 flex flex-wrap gap-2">
        {stage ? (
          <Link href={href({ stage: null })} className={chip(false)}>
            ← All open orders
          </Link>
        ) : (
          <Link href={href({ closed: !showClosed })} className={chip(showClosed)}>
            {showClosed ? "Including delivered and cancelled" : "Show delivered and cancelled too"}
          </Link>
        )}
      </nav>

      {orders.length === 0 ? (
        <p className="mt-8 rounded-2xl border border-border bg-surface shadow-card p-6 text-center text-muted">No orders here.</p>
      ) : (
        <ul className="mt-6 grid gap-3">
          {orders.map((o) => (
            <OrderCardLink key={o.id} order={o} now={now} />
          ))}
        </ul>
      )}
    </>
  );
}
