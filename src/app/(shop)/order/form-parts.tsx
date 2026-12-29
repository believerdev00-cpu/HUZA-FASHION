"use client";

import Link from "next/link";
import { useFormStatus } from "react-dom";
import { useState, type ReactNode } from "react";
import { formatRwf } from "@/lib/format";
import type { FormState } from "./actions";

// Shared pieces of the client order forms. Inputs are uncontrolled and use
// `defaultValue` from the last FormState, so a failed submit keeps what the
// client typed (React resets uncontrolled forms after an action).

export const inputClass =
  "w-full rounded-md border border-border bg-surface px-3 py-2.5 text-base outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 aria-[invalid=true]:border-red-700";

export function Field({
  name,
  label,
  hint,
  state,
  children,
}: {
  name: string;
  label: string;
  hint?: ReactNode;
  state: FormState;
  children: (props: { id: string; name: string; defaultValue: string; "aria-invalid": boolean; "aria-describedby"?: string }) => ReactNode;
}) {
  const id = `f-${name}`;
  const error = state.fieldErrors?.[name];
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children({ id, name, defaultValue: state.values?.[name] ?? "", "aria-invalid": Boolean(error), "aria-describedby": describedBy })}
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}

export function FormError({ state }: { state: FormState }) {
  if (!state.error) return null;
  return (
    <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
      {state.error}
    </p>
  );
}

export function SubmitButton({ children, pendingText, disabled }: { children: ReactNode; pendingText: string; disabled?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending || disabled}
      className="w-full btn-primary disabled:opacity-60"
    >
      {pending ? pendingText : children}
    </button>
  );
}

export type Zone = { id: string; name: string; feeRwf: number };

/** Name, phone, email, address, zone, notes and the consent box: the same for every order type. */
export function ContactFields({
  state,
  zones,
  retentionDays,
  onZoneChange,
}: {
  state: FormState;
  zones: Zone[];
  retentionDays: number;
  onZoneChange?: (zoneId: string) => void;
}) {
  return (
    <fieldset className="grid gap-4">
      <legend className="mb-2 font-semibold">Your details</legend>
      {/* One token per form: a double tap or a resubmit returns the same order instead of placing two. */}
      <CheckoutToken initial={state.values?.checkoutToken} />
      <Field name="name" label="Full name" state={state}>
        {(p) => <input {...p} type="text" autoComplete="name" required maxLength={80} className={inputClass} />}
      </Field>
      <Field name="phone" label="Phone number" hint="We call or WhatsApp you on this number. You also need it to track your order." state={state}>
        {(p) => <input {...p} type="tel" autoComplete="tel" inputMode="tel" required maxLength={30} placeholder="0788 123 456" className={inputClass} />}
      </Field>
      <Field name="email" label="Email (optional)" state={state}>
        {(p) => <input {...p} type="email" autoComplete="email" maxLength={120} className={inputClass} />}
      </Field>
      <Field name="zoneId" label="Delivery zone" state={state}>
        {(p) => (
          // Remounted with the kept value: React applies a select's defaultValue only on mount.
          <select key={p.defaultValue} {...p} required className={inputClass} onChange={(e) => onZoneChange?.(e.target.value)}>
            <option value="">Choose…</option>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name} · {z.feeRwf === 0 ? "free delivery" : formatRwf(z.feeRwf)}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field name="address" label="Delivery address" hint="Street, house, landmark: anything that helps us find you." state={state}>
        {(p) => <textarea {...p} required rows={2} maxLength={300} autoComplete="street-address" className={inputClass} />}
      </Field>
      <Field name="notes" label="Notes for delivery (optional)" state={state}>
        {(p) => <textarea {...p} rows={2} maxLength={500} className={inputClass} />}
      </Field>
      <div className="grid gap-1">
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            name="consent"
            required
            defaultChecked={state.values?.consent === "on"}
            aria-invalid={Boolean(state.fieldErrors?.consent)}
            className="mt-0.5 size-4 shrink-0"
          />
          <span>
            Huza may use these details only for this order. They are deleted {retentionDays} days after delivery or
            cancellation. No account is created.
          </span>
        </label>
        {state.fieldErrors?.consent && <p className="text-sm text-red-700">{state.fieldErrors.consent}</p>}
      </div>
    </fieldset>
  );
}

function CheckoutToken({ initial }: { initial?: string }) {
  const [token] = useState(() => initial || crypto.randomUUID());
  return <input type="hidden" name="checkoutToken" value={token} />;
}

export function OrdersClosed() {
  return (
    <div className="mt-6 rounded-2xl border border-border bg-surface shadow-[var(--shadow-card)] p-6">
      <p className="font-medium">Online ordering is not open yet.</p>
      <p className="mt-2 text-sm text-muted">
        You can still order by WhatsApp or phone: see the contact details below. <Link href="/collection" className="underline underline-offset-4">Back to the collection</Link>
      </p>
    </div>
  );
}
