"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import type { CatalogPhoto } from "@/lib/collection/catalog";
import { formatRwf } from "@/lib/format";
import { OutfitPhoto } from "@/components/outfit-photo";
import { CART_MAX_QTY, useCart, type CartLine } from "@/components/use-cart";
import { ONE_SIZE, sizeText } from "@/lib/collection/one-size";
import { placeOrderAction, type FormState } from "../order/actions";
import { ContactFields, FormError, SubmitButton, type Zone } from "../order/form-parts";

export type CartOutfit = {
  slug: string;
  name: string;
  priceRwf: number;
  photo: CatalogPhoto | null;
  sets: { label: string; stock: number }[];
};

const METHOD_TEXT = {
  CASH_ON_DELIVERY: { label: "Cash on delivery", hint: "Pay the full amount when your order arrives." },
  MTN_MOMO: { label: "MTN Mobile Money", hint: "Next page: Huza's MoMo number, the exact amount and your reference. Then upload your receipt." },
  BANK_TRANSFER: { label: "Bank transfer", hint: "Next page: Huza's bank account, the exact amount and your reference. Then upload your receipt." },
} as const;

type Line = CartLine & { outfit: CartOutfit | null; stock: number; problem: string | null };

export function CartView({
  catalog,
  canOrder,
  zones,
  methods,
  retentionDays,
}: {
  catalog: CartOutfit[];
  canOrder: boolean;
  zones: Zone[];
  methods: ("CASH_ON_DELIVERY" | "MTN_MOMO" | "BANK_TRANSFER")[];
  retentionDays: number;
}) {
  const cart = useCart();

  if (!cart.ready) return <div className="mt-8 h-40 animate-pulse rounded-lg bg-border/60" aria-hidden="true" />;

  const lines: Line[] = cart.lines.map((l) => {
    const outfit = catalog.find((o) => o.slug === l.slug) ?? null;
    const stock = outfit?.sets.find((s) => s.label === l.size)?.stock ?? 0;
    const problem = !outfit
      ? "No longer available"
      : !outfit.sets.some((s) => s.label === l.size)
        ? `This ${l.size === ONE_SIZE ? "item" : sizeText(l.size)} is no longer available`
        : stock <= 0
          ? "Sold out"
          : stock < l.qty
            ? `Only ${stock} left`
            : null;
    return { ...l, outfit, stock, problem };
  });

  if (lines.length === 0) {
    return (
      <div className="mt-8 rounded-2xl border border-border bg-surface p-6 shadow-[var(--shadow-card)]">
        <p className="font-medium">Your cart is empty.</p>
        <Link href="/collection" className="btn-primary mt-4 inline-flex">
          See the collection
        </Link>
      </div>
    );
  }

  const subtotal = lines.reduce((n, l) => n + (l.outfit && !l.problem ? l.outfit.priceRwf * l.qty : 0), 0);
  const hasProblem = lines.some((l) => l.problem);

  return (
    <>
      <ul className="mt-8 grid gap-4">
        {lines.map((l) => (
          <li key={`${l.slug}|${l.size}`} className="flex gap-4 rounded-2xl border border-border bg-surface p-3 shadow-[var(--shadow-card)]">
            <div className="w-20 shrink-0 sm:w-24">
              <OutfitPhoto photo={l.outfit?.photo ?? undefined} name={l.outfit?.name ?? "Outfit"} sizes="96px" />
            </div>
            <div className="grid flex-1 content-start gap-1">
              <p className="font-medium">
                {l.outfit ? (
                  <Link href={`/collection/${l.slug}`} className="hover:text-brand">
                    {l.outfit.name}
                  </Link>
                ) : (
                  "Outfit"
                )}
              </p>
              {l.size !== ONE_SIZE && <p className="text-sm text-muted capitalize">{sizeText(l.size)}</p>}
              {l.outfit && <p className="text-sm tabular-nums">{formatRwf(l.outfit.priceRwf)}</p>}
              {l.problem && <p className="text-sm font-medium text-red-800">{l.problem}</p>}
              <div className="mt-1 flex flex-wrap items-center gap-3">
                {l.outfit && l.stock > 0 && (
                  <label className="flex items-center gap-2 text-sm">
                    <span className="text-muted">Pieces</span>
                    <select
                      value={Math.min(l.qty, Math.max(l.stock, 1))}
                      onChange={(e) => cart.setQty(l.slug, l.size, Number(e.target.value))}
                      className="min-h-11 rounded-lg border border-border bg-surface px-2"
                    >
                      {Array.from({ length: Math.min(CART_MAX_QTY, l.stock) }, (_, i) => i + 1).map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <button type="button" onClick={() => cart.remove(l.slug, l.size)} className="min-h-11 text-sm text-muted underline underline-offset-4 hover:text-foreground">
                  Remove
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>

      <p className="mt-4 flex justify-between text-lg font-semibold">
        <span>Items</span>
        <span className="tabular-nums">{formatRwf(subtotal)}</span>
      </p>
      <Link href="/collection" className="mt-2 inline-block text-sm text-muted underline underline-offset-4">
        Continue shopping
      </Link>

      {!canOrder ? (
        <div className="mt-8 rounded-2xl border border-border bg-surface p-6 shadow-[var(--shadow-card)]">
          <p className="font-medium">Online ordering is not open yet.</p>
          <p className="mt-2 text-sm text-muted">Your cart is kept in this browser. You can also order by WhatsApp or phone: see the contact details below.</p>
        </div>
      ) : hasProblem ? (
        <p className="mt-8 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          Fix the items marked in red (change the number or remove them) to continue.
        </p>
      ) : (
        <Checkout
          lines={lines.map((l) => ({ slug: l.slug, size: l.size, qty: l.qty }))}
          subtotal={subtotal}
          zones={zones}
          methods={methods}
          retentionDays={retentionDays}
        />
      )}
    </>
  );
}

function Checkout({
  lines,
  subtotal,
  zones,
  methods,
  retentionDays,
}: {
  lines: CartLine[];
  subtotal: number;
  zones: Zone[];
  methods: ("CASH_ON_DELIVERY" | "MTN_MOMO" | "BANK_TRANSFER")[];
  retentionDays: number;
}) {
  const [state, action] = useActionState<FormState, FormData>(placeOrderAction, {});
  const [zoneId, setZoneId] = useState(state.values?.zoneId ?? "");
  const fee = zones.find((z) => z.id === zoneId)?.feeRwf ?? null;

  return (
    <form action={action} className="mt-10 grid gap-8" noValidate>
      <h2 className="text-2xl">Checkout</h2>
      <input type="hidden" name="type" value="CART" />
      <input type="hidden" name="cart" value={JSON.stringify(lines)} />

      <ContactFields state={state} zones={zones} retentionDays={retentionDays} onZoneChange={setZoneId} />

      <fieldset className="grid gap-2">
        <legend className="mb-2 font-semibold">Payment</legend>
        {methods.map((m) => (
          <label key={m} className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-surface p-3 transition-colors hover:border-brand/50 has-[:checked]:border-brand">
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

      <section aria-label="Summary" className="grid gap-1 rounded-2xl border border-border bg-surface p-4 text-sm shadow-[var(--shadow-card)]">
        <Row label="Items" value={formatRwf(subtotal)} />
        <Row label="Delivery" value={fee === null ? "Choose a zone" : fee === 0 ? "Free" : formatRwf(fee)} />
        <div className="mt-1 border-t border-border pt-2">
          <Row label="Total" value={fee === null ? "–" : formatRwf(subtotal + fee)} strong />
        </div>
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
