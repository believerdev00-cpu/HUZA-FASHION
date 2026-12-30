import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth/admin";
import { inStage, listOrders, listPaymentsRecordedToday, needsWork } from "@/lib/orders/admin-queries";
import { STAGE_TEXT, type Stage } from "@/lib/orders/stage";
import { countNewContactMessages } from "@/lib/contact/messages";
import { readiness } from "@/lib/admin/settings";
import { formatRwf } from "@/lib/format";
import { getSettings } from "@/lib/settings";
import { ACTION_STAGES, Icon, OrderCardLink, STAGE_ICON } from "./ui";

export const metadata: Metadata = { title: "Home" };

export default function StaffHome() {
  return (
    <Suspense fallback={<DashboardSkeleton />}>
      <Dashboard />
    </Suspense>
  );
}

/** The stages, grouped by who has the next move, in the order work happens. */
const GROUPS: { title: string; hint: string; tone: "act" | "wait" | "work" | "out"; stages: Stage[] }[] = [
  { title: "New & payments", hint: "Confirm orders, send prices, check money", tone: "act", stages: ["new", "needs_price", "check_payment", "refund_due"] },
  { title: "Waiting on clients", hint: "Nothing to do until they reply or pay", tone: "wait", stages: ["waiting_client", "waiting_payment"] },
  { title: "Workshop", hint: "Preparing and sewing", tone: "work", stages: ["to_prepare", "to_sew", "sewing"] },
  { title: "Delivery", hint: "Ready, on the road, done", tone: "out", stages: ["ready", "on_the_way", "done"] },
];

const TONE = {
  act: "bg-brand text-white",
  wait: "bg-gold/25 text-ink",
  work: "bg-ink text-gold",
  out: "bg-emerald-700 text-white",
};

function greeting(now: Date) {
  const h = (now.getUTCHours() + 2) % 24; // Kigali time
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

async function Dashboard() {
  await connection();
  const admin = await requireAdmin();
  const [orders, recorded, settings, messages] = await Promise.all([
    listOrders(),
    listPaymentsRecordedToday(),
    getSettings(),
    countNewContactMessages(),
  ]);
  const missing = settings.ordersOpen ? [] : await readiness();
  const count = (s: Stage) => orders.filter((o) => inStage(o, s)).length;
  const now = new Date();

  const toDo = orders.filter(needsWork);
  const active = orders.filter((o) => o.stage !== "done" && o.stage !== "cancelled");
  const pipelineValue = active.reduce((sum, o) => sum + (o.totalRwf ?? 0), 0);
  const receivedToday = recorded.reduce((sum, p) => sum + p.amountRwf, 0);
  const recent = [...orders].sort((a, b) => +b.createdAt - +a.createdAt).slice(0, 5);
  const date = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Kigali" }).format(now);

  return (
    <div className="grid gap-8">
      {/* Welcome band */}
      <section className="rise relative overflow-hidden rounded-3xl bg-ink px-6 py-7 text-white shadow-card sm:px-8 sm:py-9">
        <div aria-hidden="true" className="pointer-events-none absolute -top-24 -right-20 size-[26rem] rounded-full bg-[radial-gradient(closest-side,rgb(163_64_28/0.55),transparent)]" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-28 left-1/3 size-96 rounded-full bg-[radial-gradient(closest-side,rgb(209_169_84/0.22),transparent)]" />
        <div className="relative flex flex-wrap items-end justify-between gap-6">
          <div>
            <p className="text-xs font-semibold tracking-[0.25em] text-gold uppercase">{date}</p>
            <h1 className="mt-2 font-display text-4xl font-semibold sm:text-5xl">
              {greeting(now)}, {admin.name.split(" ")[0]}
            </h1>
            <p className="mt-2 max-w-md text-sand/80">
              {toDo.length === 0
                ? "Nothing waiting on you right now. The workshop is calm."
                : `${toDo.length} order${toDo.length === 1 ? "" : "s"} need${toDo.length === 1 ? "s" : ""} your attention today.`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <span
              className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold ${
                settings.ordersOpen ? "bg-emerald-500/15 text-emerald-300" : "bg-white/10 text-sand"
              }`}
            >
              <span className={`size-2 rounded-full ${settings.ordersOpen ? "animate-pulse bg-emerald-400" : "bg-sand/60"}`} />
              {settings.ordersOpen ? "Shop open for orders" : "Orders closed"}
            </span>
            <Link
              href="/admin/orders"
              className="inline-flex items-center gap-2 rounded-full bg-gold px-4 py-2 text-sm font-semibold text-ink transition-transform hover:-translate-y-0.5"
            >
              <Icon name="list" className="size-4" />
              All orders
            </Link>
          </div>
        </div>
      </section>

      {/* Setup checklist while orders are closed */}
      {!settings.ordersOpen && (
        <section aria-labelledby="setup" className="rounded-2xl border border-gold/50 bg-surface p-5 shadow-card sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 id="setup" className="flex items-center gap-2 text-lg font-semibold">
                <Icon name="spark" className="size-5 text-gold" />
                {missing.length === 0 ? "Ready to open" : "Before you open the shop"}
              </h2>
              <p className="text-sm text-muted">
                {missing.length === 0
                  ? "Everything needed is in place. Open online orders in Settings when you are ready."
                  : "Clients can browse but not order until these are done."}
              </p>
            </div>
            <Link href="/admin/settings" className="rounded-full bg-brand px-4 py-2 text-sm font-semibold text-white">
              Open Settings
            </Link>
          </div>
          {missing.length > 0 && (
            <ul className="mt-4 grid gap-2 sm:grid-cols-2">
              {missing.map((m) => (
                <li key={m} className="flex items-start gap-3 rounded-xl bg-background p-3 text-sm">
                  <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border-2 border-gold" aria-hidden="true" />
                  {m}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Headline figures */}
      <section aria-label="Today at a glance" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat href="/admin/orders" icon="inbox" label="Need your action" value={String(toDo.length)} accent={toDo.length > 0} />
        <Stat href="/admin/orders" icon="scissors" label="Open orders" value={String(active.length)} sub={pipelineValue > 0 ? `${formatRwf(pipelineValue)} in progress` : undefined} />
        <Stat href="#payments" icon="wallet" label="Received today" value={formatRwf(receivedToday)} sub={`${recorded.length} payment${recorded.length === 1 ? "" : "s"}`} />
        <Stat href="/admin/messages" icon="inbox" label="New messages" value={String(messages)} accent={messages > 0} />
      </section>

      {/* The order pipeline */}
      <section aria-labelledby="pipeline">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h2 id="pipeline" className="font-display text-2xl font-semibold">Order pipeline</h2>
            <p className="flex items-center gap-2 text-sm text-muted">Tap a step to see its orders.<span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-brand" />needs you</span></p>
          </div>
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          {GROUPS.map((g) => {
            const total = g.stages.reduce((n, s) => n + (s === "done" ? 0 : count(s)), 0);
            return (
              <div key={g.title} className="rounded-2xl border border-border bg-surface p-4 shadow-card">
                <div className="flex items-center justify-between gap-2 px-1">
                  <div>
                    <h3 className="font-semibold">{g.title}</h3>
                    <p className="text-xs text-muted">{g.hint}</p>
                  </div>
                  <span className={`min-w-9 rounded-full px-2.5 py-1 text-center text-sm font-bold tabular-nums ${total > 0 ? TONE[g.tone] : "bg-border/60 text-muted"}`}>
                    {total}
                  </span>
                </div>
                <ul className="mt-3 grid gap-1">
                  {g.stages.map((stage) => {
                    const n = count(stage);
                    const live = n > 0 && stage !== "done";
                    return (
                      <li key={stage}>
                        <Link
                          href={`/admin/orders?stage=${stage}`}
                          className={`group flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-background ${live ? "" : "text-muted"}`}
                        >
                          <span
                            className={`grid size-9 shrink-0 place-items-center rounded-lg transition-colors ${
                              live ? (ACTION_STAGES.includes(stage) ? "bg-brand text-white" : "bg-gold/20 text-ink") : "bg-background"
                            }`}
                          >
                            <Icon name={STAGE_ICON[stage]} className="size-4" />
                          </span>
                          <span className={`flex-1 text-sm font-medium ${live ? "text-foreground" : ""}`}>
                            {stage === "done" ? "Delivered (30 days)" : STAGE_TEXT[stage].label}
                          </span>
                          <span className={`text-lg font-semibold tabular-nums ${live ? "text-foreground" : ""}`}>{n}</span>
                          <span aria-hidden="true" className="text-muted transition-transform group-hover:translate-x-0.5">›</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      </section>

      <div className="grid gap-8 lg:grid-cols-[1.4fr_1fr]">
        {/* Latest orders */}
        <section aria-labelledby="latest">
          <div className="flex items-end justify-between">
            <h2 id="latest" className="font-display text-2xl font-semibold">Latest orders</h2>
            <Link href="/admin/orders" className="text-sm font-semibold text-brand">See all →</Link>
          </div>
          {recent.length === 0 ? (
            <Empty icon="list" text="No orders yet. They will appear here as soon as clients order." />
          ) : (
            <ul className="mt-4 grid gap-3">
              {recent.map((o) => (
                <OrderCardLink key={o.id} order={o} now={now.getTime()} />
              ))}
            </ul>
          )}
        </section>

        {/* Payments recorded today */}
        <section aria-labelledby="payments" id="payments" className="scroll-mt-24">
          <h2 className="font-display text-2xl font-semibold">Payments today</h2>
          <p className="text-sm text-muted">Check these against the MoMo statement and the cash box.</p>
          {recorded.length === 0 ? (
            <Empty icon="wallet" text="None recorded yet today." />
          ) : (
            <ul className="mt-4 grid gap-2">
              {recorded.map((p) => (
                <li key={p.id}>
                  <Link
                    href={`/admin/orders/${p.orderId}`}
                    className="flex items-center gap-3 rounded-xl border border-border bg-surface p-3 shadow-card transition-colors hover:border-gold"
                  >
                    <span className={`grid size-10 shrink-0 place-items-center rounded-full text-xs font-bold ${p.method === "CASH_ON_DELIVERY" ? "bg-emerald-100 text-emerald-800" : "bg-gold/30 text-ink"}`}>
                      {p.method === "MTN_MOMO" ? "MoMo" : p.method === "BANK_TRANSFER" ? "Bank" : "Cash"}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold tabular-nums">{formatRwf(p.amountRwf)}</span>
                      <span className="block truncate font-mono text-xs text-muted">
                        {p.trackingCode}
                        {p.method !== "CASH_ON_DELIVERY" && p.momoId ? ` · ${p.momoId}` : ""}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function Stat({ href, icon, label, value, sub, accent = false }: { href: string; icon: Parameters<typeof Icon>[0]["name"]; label: string; value: string; sub?: string; accent?: boolean }) {
  return (
    <Link
      href={href}
      className={`group relative overflow-hidden rounded-2xl border p-4 shadow-card transition-transform hover:-translate-y-0.5 sm:p-5 ${
        accent ? "border-brand/30 bg-brand text-white" : "border-border bg-surface"
      }`}
    >
      <span className={`grid size-9 place-items-center rounded-lg ${accent ? "bg-white/15" : "bg-background text-brand"}`}>
        <Icon name={icon} className="size-4" />
      </span>
      <span className="mt-4 block text-2xl font-semibold tabular-nums sm:text-3xl">{value}</span>
      <span className={`mt-1 block text-sm font-medium ${accent ? "text-white/85" : "text-muted"}`}>{label}</span>
      {sub && <span className={`mt-0.5 block truncate text-xs ${accent ? "text-white/70" : "text-muted"}`}>{sub}</span>}
    </Link>
  );
}

function Empty({ icon, text }: { icon: Parameters<typeof Icon>[0]["name"]; text: string }) {
  return (
    <div className="mt-4 flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border bg-surface/60 px-4 py-10 text-center text-sm text-muted">
      <span className="grid size-11 place-items-center rounded-full bg-background">
        <Icon name={icon} className="size-5" />
      </span>
      {text}
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="grid animate-pulse gap-8" aria-label="Loading">
      <div className="h-40 rounded-3xl bg-ink/90" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-32 rounded-2xl bg-border/60" />
        ))}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-56 rounded-2xl bg-border/50" />
        ))}
      </div>
    </div>
  );
}
