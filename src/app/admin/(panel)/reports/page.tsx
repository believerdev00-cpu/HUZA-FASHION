import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { requireAdmin } from "@/lib/auth/admin";
import { formatRwf } from "@/lib/format";
import { getReport, parseRange, presets, type Report } from "@/lib/reports";
import { inputClass } from "../form-bits";
import { BarChart } from "./chart";

export const metadata: Metadata = { title: "Reports" };

export default function ReportsPage(props: PageProps<"/admin/reports">) {
  return (
    <Suspense fallback={<p className="text-muted">Loading…</p>}>
      <Reports {...props} />
    </Suspense>
  );
}

const TYPE_LABEL = {
  READY_MADE: "Ready-made",
  MADE_TO_MEASURE: "Made to measure",
  CUSTOM_DESIGN: "Custom design",
} as const;
const METHOD_LABEL: Record<string, string> = {
  MTN_MOMO: "MTN MoMo",
  AIRTEL_MONEY: "Airtel Money",
  CARD: "Card",
  CASH_ON_DELIVERY: "Cash",
  BANK_TRANSFER: "Bank transfer",
};
const REASON_LABEL: Record<string, string> = {
  STAFF: "Cancelled by you",
  REFUSED_AT_DOOR: "Refused at delivery",
  QUOTE_EXPIRED: "Price not accepted in time",
  HOLD_EXPIRED: "Not confirmed in time",
  QUOTE_DECLINED: "Client said no to the price",
};
const BUCKET_LABEL = {
  day: "Day",
  week: "Week (from Monday)",
  month: "Month",
} as const;

async function Reports({ searchParams }: PageProps<"/admin/reports">) {
  await connection();
  await requireAdmin();
  const q = await searchParams;
  const range = parseRange(q.from, q.to);
  const r = await getReport(range);
  const qs = `from=${range.fromDay}&to=${range.toDay}`;

  return (
    <>
      <h1 className="font-semibold">Reports</h1>
      <p className="mt-2 text-muted">
        {range.fromDay} to {range.toDay} ({range.days}{" "}
        {range.days === 1 ? "day" : "days"}, Kigali time)
      </p>

      <div className="mt-5 flex flex-wrap items-end justify-between gap-4 rounded-2xl border border-border bg-surface p-4 shadow-card">
        <nav aria-label="Period" className="flex flex-wrap gap-2">
          {presets().map((p) => {
            const active = p.from === range.fromDay && p.to === range.toDay;
            return (
              <Link
                key={p.label}
                href={`/admin/reports?from=${p.from}&to=${p.to}`}
                aria-current={active ? "true" : undefined}
                className={`rounded-full border px-3.5 py-2 text-sm font-medium transition-colors ${active ? "border-brand bg-brand text-brand-foreground" : "border-border hover:border-brand hover:text-brand"}`}
              >
                {p.label}
              </Link>
            );
          })}
        </nav>
        <form
          className="flex flex-wrap items-end gap-3"
          action="/admin/reports"
        >
          <label className="grid gap-1 text-sm">
            From
            <input
              type="date"
              name="from"
              defaultValue={range.fromDay}
              className={inputClass}
              required
            />
          </label>
          <label className="grid gap-1 text-sm">
            To
            <input
              type="date"
              name="to"
              defaultValue={range.toDay}
              className={inputClass}
              required
            />
          </label>
          <button className="rounded-full bg-ink px-5 py-2.5 font-semibold text-white hover:bg-ink-soft">
            Show
          </button>
        </form>
      </div>

      <Figures r={r} />

      <Box title="Orders placed">
        <BarChart
          title={`Orders placed per ${range.bucket}`}
          bucketLabel={BUCKET_LABEL[range.bucket]}
          rows={r.series.orders}
          series={[
            {
              key: "READY_MADE",
              label: TYPE_LABEL.READY_MADE,
              color: "#a3401c",
            },
            {
              key: "MADE_TO_MEASURE",
              label: TYPE_LABEL.MADE_TO_MEASURE,
              color: "#d1a954",
            },
            {
              key: "CUSTOM_DESIGN",
              label: TYPE_LABEL.CUSTOM_DESIGN,
              color: "#6b6158",
            },
          ]}
        />
      </Box>

      <Box title="Money received">
        <BarChart
          title={`Money received per ${range.bucket}, in RWF`}
          bucketLabel={BUCKET_LABEL[range.bucket]}
          rows={r.series.money}
          series={[
            { key: "received", label: "Received", color: "#a3401c" },
            { key: "refunded", label: "Refunded", color: "#d9cbb8" },
          ]}
          format={(n) =>
            n >= 1_000_000
              ? `${(n / 1_000_000).toLocaleString("en-US", { maximumFractionDigits: 1 })}M`
              : n >= 10_000
                ? `${Math.round(n / 1000)}k`
                : n.toLocaleString("en-US")
          }
        />
        {r.money.byMethod.length > 0 && (
          <Table
            head={["Method", "Payments", "Amount"]}
            rows={r.money.byMethod.map((m) => [
              METHOD_LABEL[m.method] ?? m.method,
              m.count,
              formatRwf(m.amountRwf),
            ])}
          />
        )}
      </Box>

      <div className="grid gap-4 sm:grid-cols-2">
        <Box title="Most ordered outfits">
          {r.topOutfits.length === 0 ? (
            <Empty />
          ) : (
            <Table
              head={["Outfit", "Pieces"]}
              rows={r.topOutfits.map((t) => [t.name, t.pieces])}
            />
          )}
          <p className="mt-2 text-xs text-muted">
            Orders placed in the period, not counting cancelled ones.
          </p>
        </Box>
        <Box title="Cancelled, and why">
          {r.orders.cancelledBy.length === 0 ? (
            <Empty />
          ) : (
            <Table
              head={["Reason", "Orders"]}
              rows={r.orders.cancelledBy.map((c) => [
                c.reason ? (REASON_LABEL[c.reason] ?? c.reason) : "Other",
                c.count,
              ])}
            />
          )}
        </Box>
        <Box title="Deliveries per zone">
          {r.zones.length === 0 ? (
            <Empty />
          ) : (
            <Table
              head={["Zone", "Delivered"]}
              rows={r.zones.map((z) => [z.zone, z.count])}
            />
          )}
        </Box>
        <Box title="Deliveries per person">
          {r.deliveryPeople.length === 0 ? (
            <Empty />
          ) : (
            <Table
              head={["Person", "Delivered"]}
              rows={r.deliveryPeople.map((p) => [p.name, p.count])}
            />
          )}
        </Box>
      </div>

      <Box title="Download (CSV, opens in Excel)">
        <p className="text-sm text-muted">
          For the same period. Client names, phone numbers, addresses and
          measurements are never included.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <a
            href={`/admin/reports/export?kind=orders&${qs}`}
            className="rounded-md bg-brand px-4 py-2.5 font-medium text-brand-foreground"
            download
          >
            Orders
          </a>
          <a
            href={`/admin/reports/export?kind=payments&${qs}`}
            className="rounded-md border border-border px-4 py-2.5 font-medium"
            download
          >
            Payments and refunds
          </a>
        </div>
      </Box>
    </>
  );
}

function Figures({ r }: { r: Report }) {
  const cards: { label: string; value: string; note?: string }[] = [
    {
      label: "Orders placed",
      value: String(r.orders.placed),
      note: `${r.orders.byType.READY_MADE} ready-made · ${r.orders.byType.MADE_TO_MEASURE} made to measure · ${r.orders.byType.CUSTOM_DESIGN} custom`,
    },
    {
      label: "Delivered",
      value: String(r.orders.delivered),
      note:
        r.orders.averageDeliveredRwf !== null
          ? `Average ${formatRwf(r.orders.averageDeliveredRwf)}`
          : undefined,
    },
    { label: "Cancelled", value: String(r.orders.cancelled) },
    {
      label: "Money received",
      value: formatRwf(r.money.receivedRwf),
      note:
        r.money.refundedRwf > 0
          ? `${formatRwf(r.money.refundedRwf)} refunded · ${formatRwf(r.money.netRwf)} kept`
          : undefined,
    },
    {
      label: "Open orders still owe",
      value: formatRwf(r.money.openOrdersOweRwf),
      note: `${r.money.openOrders} open orders with a price · today`,
    },
    {
      label: "Refunds still to make",
      value: formatRwf(r.money.refundsOwedRwf),
      note: `${r.money.refundsOwed} orders · today`,
    },
  ];
  return (
    <ul className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
      {cards.map((c) => (
        <li
          key={c.label}
          className="rounded-2xl border border-border bg-surface p-4 shadow-card sm:p-5"
        >
          <p className="text-sm font-medium text-muted">{c.label}</p>
          <p className="mt-2 text-2xl font-semibold tabular-nums sm:text-3xl">
            {c.value}
          </p>
          {c.note && <p className="mt-1 text-xs text-muted">{c.note}</p>}
        </li>
      ))}
    </ul>
  );
}

function Box({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6 rounded-2xl border border-border bg-surface p-5 shadow-card sm:p-6">
      <h2 className="font-display text-2xl font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Empty() {
  return <p className="mt-2 text-sm text-muted">Nothing in this period.</p>;
}

function Table({
  head,
  rows,
}: {
  head: string[];
  rows: (string | number)[][];
}) {
  return (
    <table className="mt-3 w-full text-left text-sm tabular-nums">
      <thead>
        <tr className="border-b border-border">
          {head.map((h, i) => (
            <th
              key={h}
              className={`py-1.5 font-medium ${i > 0 ? "text-right" : ""}`}
            >
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i} className="border-b border-border last:border-0">
            {row.map((cell, j) => (
              <td key={j} className={`py-1.5 ${j > 0 ? "text-right" : ""}`}>
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
