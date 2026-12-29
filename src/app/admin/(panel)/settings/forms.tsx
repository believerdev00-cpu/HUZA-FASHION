"use client";

import { useActionState, useState } from "react";
import type { ActionResult } from "@/lib/admin/admin-action";
import { inputClass, Result, Submit } from "../form-bits";
import { exchangeDaysAction, orderRulesAction, passwordAction, paymentsAction, shopDetailsAction, zoneAction, testAlertAction } from "./actions";

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-1">
      <span className="font-medium">{label}</span>
      {hint && <span className="text-sm text-muted">{hint}</span>}
      {children}
    </label>
  );
}

type Shop = {
  businessName: string;
  phone: string | null;
  whatsappNumber: string | null;
  email: string | null;
  address: string | null;
  openingHours: string | null;
  mapUrl: string | null;
  alertEmail: string | null;
};

export function ShopForm({ shop }: { shop: Shop }) {
  const [state, action] = useActionState<ActionResult, FormData>(shopDetailsAction, {});
  return (
    <form action={action} className="grid gap-4">
      <Field label="Business name">
        <input name="businessName" required maxLength={100} defaultValue={shop.businessName} className={inputClass} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Phone">
          <input name="phone" type="tel" inputMode="tel" maxLength={30} defaultValue={shop.phone ?? ""} className={inputClass} placeholder="0788 123 456" />
        </Field>
        <Field label="WhatsApp">
          <input name="whatsappNumber" type="tel" inputMode="tel" maxLength={30} defaultValue={shop.whatsappNumber ?? ""} className={inputClass} placeholder="0788 123 456" />
        </Field>
      </div>
      <Field label="Email (optional)">
        <input name="email" type="email" maxLength={200} defaultValue={shop.email ?? ""} className={inputClass} />
      </Field>
      <Field label="Send admin alerts to (optional)" hint="New orders, payments to check and Contact page messages are emailed here (once email sending is set up). Not shown to clients. Empty: your login email.">
        <input name="alertEmail" type="email" maxLength={200} defaultValue={shop.alertEmail ?? ""} className={inputClass} />
      </Field>
      <Field label="Address (optional)">
        <input name="address" maxLength={300} defaultValue={shop.address ?? ""} className={inputClass} />
      </Field>
      <Field label="Map link (optional)" hint="In Google Maps, open Huza’s place, tap Share, copy the link and paste it here. Clients get a button that opens the exact spot.">
        <input name="mapUrl" type="url" maxLength={2000} defaultValue={shop.mapUrl ?? ""} className={inputClass} placeholder="https://maps.app.goo.gl/…" />
      </Field>
      <Field label="Opening hours (optional)" hint="Separate the days with ; for example: Mon–Fri 8:00–18:00; Sat 9:00–14:00; Sun closed. Written like this, the Contact page shows “Open now” or “Closed now”.">
        <input name="openingHours" maxLength={200} defaultValue={shop.openingHours ?? ""} className={inputClass} placeholder="Mon–Fri 8:00–18:00; Sat 9:00–14:00; Sun closed" />
      </Field>
      <Result state={state} />
      <div>
        <Submit>Save shop details</Submit>
      </div>
    </form>
  );
}

type Rules = {
  depositPercent: number;
  stockHoldHours: number;
  quoteExpiryDays: number;
  personalDataRetentionDays: number;
  fitMarginCm: number;
  requestGroupMarginCm: number;
  requestAlertThreshold: number;
};

export function RulesForm({ rules }: { rules: Rules }) {
  const [state, action] = useActionState<ActionResult, FormData>(orderRulesAction, {});
  const num = (name: keyof Rules, decimal = false) => (
    <input name={name} required inputMode={decimal ? "decimal" : "numeric"} defaultValue={String(rules[name])} className={inputClass} />
  );
  return (
    <form action={action} className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Deposit (%)" hint="Paid before sewing starts, for made-to-measure and custom orders. 10–100.">
          {num("depositPercent")}
        </Field>
        <Field label="Days to accept a price" hint="A custom-design price not accepted in time is cancelled. 1–60.">
          {num("quoteExpiryDays")}
        </Field>
        <Field label="Hold unpaid ready-made pieces (hours)" hint="Then the piece goes back on sale. 1–168.">
          {num("stockHoldHours")}
        </Field>
        <Field label="Keep client details (days after delivery)" hint="Name, phone, address, measurements and photos are then deleted. 1–365.">
          {num("personalDataRetentionDays")}
        </Field>
        <Field label="Fit margin (cm)" hint="How far a client's measurement may be from a size and still fit. 0–10.">
          {num("fitMarginCm", true)}
        </Field>
        <Field label="Grouping margin (cm)" hint="Requested sizes this close count as the same request. 0–10.">
          {num("requestGroupMarginCm", true)}
        </Field>
        <Field label="Popular request at" hint="A requested size asked this many times is marked Popular.">
          {num("requestAlertThreshold")}
        </Field>
      </div>
      <Result state={state} />
      <div>
        <Submit>Save order rules</Submit>
      </div>
    </form>
  );
}

export function ExchangeForm({ days, min, max }: { days: number | null; min: number; max: number }) {
  const [state, action] = useActionState<ActionResult, FormData>(exchangeDaysAction, {});
  return (
    <form action={action} className="grid gap-4">
      <Field
        label="Days to ask for a size exchange"
        hint={`Counted from delivery, for ready-made outfits (unworn, with tags). Whole days, ${min}–${max}. Shown on the Returns page. Orders already delivered keep the number they were delivered with.`}
      >
        <input
          name="exchangeDays"
          type="number"
          required
          min={min}
          max={max}
          step={1}
          inputMode="numeric"
          defaultValue={days ?? ""}
          placeholder="e.g. 7"
          className={`${inputClass} sm:max-w-[12rem]`}
        />
      </Field>
      <Result state={state} />
      <div>
        <Submit>Save exchange period</Submit>
      </div>
    </form>
  );
}

export function PaymentsForm({
  cash,
  momoNumber,
  momoAccountName,
  bank,
}: {
  cash: boolean;
  momoNumber: string | null;
  momoAccountName: string | null;
  bank: { name: string | null; number: string | null; accountName: string | null };
}) {
  const [state, action] = useActionState<ActionResult, FormData>(paymentsAction, {});
  return (
    <form action={action} className="grid gap-4">
      <label className="flex items-center gap-3 rounded-md border border-border px-3 py-3">
        <input type="checkbox" name="cash" defaultChecked={cash} className="size-5" />
        Cash on delivery (ready-made orders)
      </label>
      <fieldset className="grid gap-3 rounded-md border border-border p-3">
        <legend className="px-1 font-medium">MTN Mobile Money</legend>
        <p className="text-sm text-muted">
          Clients send the money to this number, then type the transaction ID and/or upload the receipt; you check it in the MoMo account and
          approve it in the order. Leave both empty to turn MoMo off.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="MoMo number">
            <input name="momoNumber" type="tel" inputMode="tel" maxLength={30} defaultValue={momoNumber ?? ""} className={inputClass} />
          </Field>
          <Field label="Registered name" hint="Shown to clients so they can check before sending.">
            <input name="momoAccountName" maxLength={100} defaultValue={momoAccountName ?? ""} className={inputClass} />
          </Field>
        </div>
      </fieldset>
      <fieldset className="grid gap-3 rounded-md border border-border p-3">
        <legend className="px-1 font-medium">Bank transfer</legend>
        <p className="text-sm text-muted">
          Clients transfer to this account and upload the receipt; you check the bank statement and approve it in the order. Leave all three
          empty to turn bank transfer off.
        </p>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Bank">
            <input name="bankName" maxLength={60} defaultValue={bank.name ?? ""} placeholder="e.g. Equity Bank" className={inputClass} />
          </Field>
          <Field label="Account number">
            <input name="bankAccountNumber" inputMode="numeric" maxLength={30} defaultValue={bank.number ?? ""} className={inputClass} />
          </Field>
          <Field label="Account name">
            <input name="bankAccountName" maxLength={100} defaultValue={bank.accountName ?? ""} className={inputClass} />
          </Field>
        </div>
      </fieldset>
      <Result state={state} />
      <div>
        <Submit>Save payment methods</Submit>
      </div>
    </form>
  );
}

export function ZoneForm({ zone }: { zone?: { id: string; name: string; feeRwf: number } }) {
  const [formKey, setFormKey] = useState(0);
  const [state, action] = useActionState<ActionResult, FormData>(async (prev, fd) => {
    const r = await zoneAction(prev, fd);
    if (r.ok && !zone) setFormKey((k) => k + 1);
    return r;
  }, {});
  return (
    <form key={formKey} action={action} className="grid gap-2">
      {zone && <input type="hidden" name="id" value={zone.id} />}
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid min-w-48 flex-1 gap-1">
          <span className="text-sm font-medium">Zone</span>
          <input name="name" required maxLength={80} defaultValue={zone?.name} className={inputClass + " py-2"} placeholder="e.g. Kigali – Gasabo" />
        </label>
        <label className="grid w-32 gap-1">
          <span className="text-sm font-medium">Fee (RWF)</span>
          <input name="feeRwf" required inputMode="numeric" defaultValue={zone?.feeRwf ?? ""} className={inputClass + " py-2"} />
        </label>
        <Submit tone={zone ? "plain" : "brand"} small>
          {zone ? "Save" : "Add zone"}
        </Submit>
      </div>
      {state.error && <p role="alert" className="text-sm text-red-800">{state.error}</p>}
      {state.ok && <p role="status" className="text-sm text-green-800">✓ {state.ok}</p>}
    </form>
  );
}

export function PasswordForm() {
  const [state, action] = useActionState<ActionResult, FormData>(passwordAction, {});
  return (
    <form action={action} className="grid gap-4">
      <Field label="Current password">
        <input name="current" type="password" required autoComplete="current-password" className={inputClass} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="New password" hint="At least 12 characters.">
          <input name="next" type="password" required minLength={12} maxLength={200} autoComplete="new-password" className={inputClass} />
        </Field>
        <Field label="New password again">
          <input name="confirm" type="password" required minLength={12} maxLength={200} autoComplete="new-password" className={inputClass} />
        </Field>
      </div>
      <p className="text-sm text-muted">After the change, every phone and computer is logged out, this one too. Log in again with the new password.</p>
      <Result state={state} />
      <div>
        <Submit pendingText="Changing…">Change password</Submit>
      </div>
    </form>
  );
}

/** Sends one real test email to the alert address and shows what the provider answered. */
export function TestAlertForm() {
  const [state, action] = useActionState<ActionResult, FormData>(testAlertAction, {});
  return (
    <form action={action} className="mt-2 grid justify-items-start gap-2">
      <Submit tone="plain" small pendingText="Sending…">
        Send a test alert
      </Submit>
      <Result state={state} />
    </form>
  );
}
