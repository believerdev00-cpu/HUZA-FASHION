import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth/admin";
import { listZones, readiness } from "@/lib/admin/settings";
import { getSettings } from "@/lib/settings";
import { isBankConfigured, isMomoConfigured } from "@/lib/orders/place";
import { formatRwf } from "@/lib/format";
import { channelsOn, emailStatus } from "@/lib/notify";
import { ButtonForm } from "../form-bits";
import { deleteZoneAction, ordersOpenAction, zoneActiveAction } from "./actions";
import { EXCHANGE_DAYS_MAX, EXCHANGE_DAYS_MIN, daysLabel } from "@/lib/orders/exchange";
import { ExchangeForm, PasswordForm, PaymentsForm, RulesForm, ShopForm, TestAlertForm, ZoneForm } from "./forms";

export const metadata: Metadata = { title: "Settings" };

export default function SettingsPage() {
  return (
    <Suspense fallback={<p className="text-muted">Loading…</p>}>
      <Settings />
    </Suspense>
  );
}

const box = "mt-6 rounded-2xl border border-border bg-surface shadow-card p-4";

async function Settings() {
  await connection();
  const admin = await requireAdmin();
  const [s, zones, missing] = await Promise.all([getSettings(), listZones(), readiness()]);

  return (
    <>
      <h1 className="font-semibold">Settings</h1>

      {/* ── Online orders ── */}
      <section aria-labelledby="orders" className={box + (s.ordersOpen ? " border-green-300" : "")}>
        <h2 id="orders" className="text-lg font-semibold">
          Online orders: {s.ordersOpen ? "open" : "closed"}
        </h2>
        <p className="mt-1 text-muted">
          {s.ordersOpen
            ? "Clients can order on the website."
            : "Clients can browse the Collection but can't order yet. Orders already placed carry on."}
        </p>
        {!s.ordersOpen && missing.length > 0 && (
          <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900">
            <p className="font-medium">Before opening:</p>
            <ul className="mt-1 list-disc pl-5 text-sm">
              {missing.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </div>
        )}
        <div className="mt-3">
          {s.ordersOpen ? (
            <ButtonForm action={ordersOpenAction} fields={{ open: "no" }} showOk>
              Close online orders
            </ButtonForm>
          ) : (
            <ButtonForm action={ordersOpenAction} fields={{ open: "yes" }} tone="brand" showOk>
              Open online orders
            </ButtonForm>
          )}
        </div>
      </section>

      {/* ── Delivery ── */}
      <section aria-labelledby="zones" className={box}>
        <h2 id="zones" className="text-lg font-semibold">
          Delivery zones and fees
        </h2>
        <p className="mt-1 text-sm text-muted">Clients choose their zone when ordering; its fee is added to the order and kept even if you change it later.</p>
        {zones.length === 0 ? (
          <p className="mt-3 text-muted">No zones yet.</p>
        ) : (
          <ul className="mt-3 grid gap-3">
            {zones.map((z) => (
              <li key={z.id} className={"grid gap-2 rounded-md border border-border p-3 " + (z.active ? "" : "opacity-70")}>
                <p className="text-sm text-muted">
                  {formatRwf(z.feeRwf)} · {z._count.orders} {z._count.orders === 1 ? "order" : "orders"}
                  {!z.active && <span className="ml-2 rounded-full border border-border px-2 py-0.5 text-xs">Switched off</span>}
                </p>
                <ZoneForm zone={{ id: z.id, name: z.name, feeRwf: z.feeRwf }} />
                <div className="flex flex-wrap gap-2">
                  <ButtonForm action={zoneActiveAction} fields={{ id: z.id, active: z.active ? "no" : "yes" }}>
                    {z.active ? "Switch off" : "Switch on"}
                  </ButtonForm>
                  {z._count.orders === 0 && (
                    <ButtonForm action={deleteZoneAction} fields={{ id: z.id }} tone="danger">
                      Delete
                    </ButtonForm>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 rounded-md border border-dashed border-border p-3">
          <h3 className="mb-2 font-semibold">Add a zone</h3>
          <ZoneForm />
        </div>
      </section>

      {/* ── Payments ── */}
      <section aria-labelledby="payments" className={box}>
        <h2 id="payments" className="text-lg font-semibold">
          Payment methods
        </h2>
        <p className="mt-1 text-sm text-muted">
          Now offered: {[s.enabledPaymentMethods.includes("CASH_ON_DELIVERY") && "cash on delivery", isMomoConfigured(s) && "MTN MoMo", isBankConfigured(s) && "bank transfer"].filter(Boolean).join(", ") || "none"}.
        </p>
        <div className="mt-3">
          <PaymentsForm cash={s.enabledPaymentMethods.includes("CASH_ON_DELIVERY")} momoNumber={s.momoNumber} momoAccountName={s.momoAccountName} bank={{ name: s.bankName, number: s.bankAccountNumber, accountName: s.bankAccountName }} />
        </div>
      </section>

      {/* ── Shop details ── */}
      <section aria-labelledby="shop" className={box}>
        <h2 id="shop" className="mb-3 text-lg font-semibold">
          Shop details shown to clients
        </h2>
        <ShopForm shop={s} />
      </section>

      {/* ── Order rules ── */}
      <section aria-labelledby="rules" className={box}>
        <h2 id="rules" className="mb-3 text-lg font-semibold">
          Order rules and privacy
        </h2>
        <RulesForm rules={s} />
      </section>

      {/* ── Exchanges ── */}
      <section aria-labelledby="exchanges" className={box}>
        <h2 id="exchanges" className="text-lg font-semibold">
          Size exchanges
        </h2>
        <p className="mt-1 mb-3 text-sm text-muted">
          Now: {s.exchangeDays == null ? <strong>not set</strong> : <strong>{daysLabel(s.exchangeDays)} after delivery</strong>}
          {s.exchangeDays == null && " (the Returns page says “within a few days of delivery” until you set a number)"}.
        </p>
        <ExchangeForm days={s.exchangeDays} min={EXCHANGE_DAYS_MIN} max={EXCHANGE_DAYS_MAX} />
      </section>

      {/* ── Messages ── */}
      <section aria-labelledby="messages" className={box}>
        <h2 id="messages" className="text-lg font-semibold">
          Messages to clients
        </h2>
        <MessagesStatus alertTo={s.alertEmail ?? admin.email} />
      </section>

      {/* ── Password ── */}
      <section aria-labelledby="password" className={box}>
        <h2 id="password" className="text-lg font-semibold">
          Admin password
        </h2>
        <p className="mb-3 text-sm text-muted">Logged in as {admin.email}.</p>
        <PasswordForm />
      </section>
    </>
  );
}

function MessagesStatus({ alertTo }: { alertTo: string }) {
  const on = channelsOn();
  const mail = emailStatus();
  return (
    <div className="mt-1 grid gap-2 text-sm">
      <p>
        Email: <strong>{on.email ? "on" : "off"}</strong> · WhatsApp: <strong>{on.whatsapp ? "on" : "off"}</strong>
      </p>
      {on.email && !mail.clients && (
        <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-900">
          Email uses Resend&apos;s test sender: only your alerts are emailed (to {alertTo}). Clients will get emails once Huza has its own email domain.
        </p>
      )}
      <p className="text-muted">
        Clients get a message when their order is received, priced, paid, sewn, ready, on its way, delivered, cancelled or refunded; you get an
        email for new orders, payments to check, accepted prices, Contact page messages and popular sizes, at {alertTo}. Messages are switched on
        in the website&apos;s technical settings (email: Resend; WhatsApp: Meta Cloud API with an approved template). Without them, clients follow
        their order on the tracking page.
      </p>
      <TestAlertForm />
    </div>
  );
}
