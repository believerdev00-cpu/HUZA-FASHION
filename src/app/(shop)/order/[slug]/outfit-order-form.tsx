"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import type { CatalogSet } from "@/lib/collection/catalog";
import type { FitField } from "@/lib/collection/fit";
import { measureHint } from "@/lib/collection/measure-hints";
import { formatRwf, stockLabel } from "@/lib/format";
import { useFitProfile } from "@/components/use-fit-profile";
import { placeOrderAction, type FormState } from "../actions";
import { ContactFields, Field, FormError, inputClass, SubmitButton, type Zone } from "../form-parts";

type Props = {
  mode: "ready" | "measure";
  outfit: { slug: string; name: string; priceRwf: number; templateName: string; fields: FitField[]; sets: CatalogSet[] };
  initialSize: string | null;
  zones: Zone[];
  methods: ("CASH_ON_DELIVERY" | "MTN_MOMO" | "BANK_TRANSFER")[];
  depositPercent: number;
  retentionDays: number;
};

const METHOD_TEXT = {
  CASH_ON_DELIVERY: { label: "Cash on delivery", hint: "Pay the full amount when the outfit arrives." },
  MTN_MOMO: { label: "MTN Mobile Money", hint: "Next page: Huza's MoMo number, the exact amount and your reference. Then upload your receipt." },
  BANK_TRANSFER: { label: "Bank transfer", hint: "Next page: Huza's bank account, the exact amount and your reference. Then upload your receipt." },
} as const;

export function OutfitOrderForm({ mode, outfit, initialSize, zones, methods, depositPercent, retentionDays }: Props) {
  const [state, action] = useActionState<FormState, FormData>(placeOrderAction, {});
  const [zoneId, setZoneId] = useState(state.values?.zoneId ?? "");
  const fee = zones.find((z) => z.id === zoneId)?.feeRwf ?? null;
  const total = fee === null ? null : outfit.priceRwf + fee;
  const inStock = outfit.sets.filter((s) => s.stockAvailable > 0);

  return (
    <form action={action} className="mt-6 grid gap-8" noValidate>
      <input type="hidden" name="type" value={mode === "ready" ? "READY_MADE" : "MADE_TO_MEASURE"} />
      <input type="hidden" name="outfitSlug" value={outfit.slug} />

      {mode === "ready" ? (
        <fieldset className="grid gap-2">
          <legend className="mb-2 font-semibold">Size</legend>
          {inStock.length === 0 ? (
            <p className="text-sm text-muted">
              Every ready size is sold out.{" "}
              <Link href={`/order/${outfit.slug}?sewn=1`} className="font-medium text-brand underline underline-offset-4">
                Order it sewn in your measurements
              </Link>
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {inStock.map((s) => (
                <label key={s.label} className="flex cursor-pointer items-center gap-2 rounded-xl border border-border bg-surface transition-colors hover:border-brand/50 px-3 py-2 has-[:checked]:border-brand has-[:checked]:bg-brand/10">
                  <input
                    type="radio"
                    name="setLabel"
                    value={s.label}
                    required
                    defaultChecked={(state.values?.setLabel ?? initialSize) === s.label}
                    className="size-4"
                  />
                  <span className="font-medium">{s.label}</span>
                  <span className="text-xs text-muted">{stockLabel(s.stockAvailable)}</span>
                </label>
              ))}
            </div>
          )}
          <p className="text-xs text-muted">
            The size is held for you while Huza confirms your order.{" "}
            <Link href={`/collection/${outfit.slug}`} className="underline underline-offset-2">
              See the measurements of each size
            </Link>
          </p>
        </fieldset>
      ) : (
        <MeasurementFields templateName={outfit.templateName} fields={outfit.fields} state={state} />
      )}

      <ContactFields state={state} zones={zones} retentionDays={retentionDays} onZoneChange={setZoneId} />

      {mode === "ready" && (
        <fieldset className="grid gap-2">
          <legend className="mb-2 font-semibold">Payment</legend>
          {methods.map((m) => (
            <label key={m} className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-surface transition-colors hover:border-brand/50 p-3 has-[:checked]:border-brand">
              <input
                type="radio"
                name="paymentMethod"
                value={m}
                required
                defaultChecked={state.values?.paymentMethod ? state.values.paymentMethod === m : methods.length === 1}
                className="mt-1 size-4"
              />
              <span>
                <span className="font-medium">{METHOD_TEXT[m].label}</span>
                <span className="block text-sm text-muted">{METHOD_TEXT[m].hint}</span>
              </span>
            </label>
          ))}
          {state.fieldErrors?.paymentMethod && <p className="text-sm text-red-700">{state.fieldErrors.paymentMethod}</p>}
        </fieldset>
      )}

      <section aria-label="Summary" className="grid gap-1 rounded-2xl border border-border bg-surface shadow-[var(--shadow-card)] p-4 text-sm">
        <Row label={outfit.name} value={formatRwf(outfit.priceRwf)} />
        <Row label="Delivery" value={fee === null ? "Choose a zone" : fee === 0 ? "Free" : formatRwf(fee)} />
        <div className="mt-1 border-t border-border pt-2">
          <Row label="Total" value={total === null ? "–" : formatRwf(total)} strong />
        </div>
        {mode === "measure" && total !== null && depositPercent > 0 && (
          <p className="mt-2 text-muted">
            Sewing starts after a {depositPercent}% deposit ({formatRwf(Math.ceil((total * depositPercent) / 100))}). You pay the rest
            on delivery. Payment details are on the next page.
          </p>
        )}
      </section>

      <FormError state={state} />
      <SubmitButton pendingText="Placing your order…">Place order</SubmitButton>
    </form>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={"flex justify-between gap-4 " + (strong ? "font-semibold" : "")}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

/**
 * Measurement inputs for made-to-measure. Measurements saved by Find my fit
 * (in this browser only) are NOT filled in automatically: the client chooses
 * to copy them into the form, sees them, and sends them with the order.
 */
function MeasurementFields({ templateName, fields, state }: { templateName: string; fields: FitField[]; state: FormState }) {
  const { profile, ready } = useFitProfile();
  const saved = profile[templateName];
  const hasSaved = ready && saved && fields.some((f) => saved[f.key] !== undefined);
  const [filled, setFilled] = useState<Record<string, string> | null>(null);
  const [version, setVersion] = useState(0);

  return (
    <fieldset className="grid gap-4">
      <legend className="mb-1 font-semibold">Your measurements (cm)</legend>
      <p className="text-sm text-muted">
        <strong className="text-foreground">Measure your body, not your clothes.</strong> For lengths, measure to where you want
        the garment to end.
      </p>
      {hasSaved && (
        <button
          type="button"
          onClick={() => {
            setFilled(Object.fromEntries(fields.map((f) => [f.key, saved[f.key]?.toString() ?? ""])));
            setVersion((v) => v + 1);
          }}
          className="btn-outline min-h-11 justify-self-start border-border bg-surface px-5 py-2 hover:border-brand hover:text-brand"
        >
          Use my measurements from Find my fit
        </button>
      )}
      <div className="grid gap-4 sm:grid-cols-2" key={version}>
        {fields.map((f) => (
          <Field
            key={f.key}
            name={`m_${f.key}`}
            label={f.label}
            hint={measureHint(templateName, f.key)}
            state={filled ? { ...state, values: { ...state.values, [`m_${f.key}`]: filled[f.key] ?? "" } } : state}
          >
            {(p) => <input {...p} type="text" inputMode="decimal" required className={inputClass} />}
          </Field>
        ))}
      </div>
    </fieldset>
  );
}
