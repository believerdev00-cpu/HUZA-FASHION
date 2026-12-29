"use client";

import Link from "next/link";
import { useState } from "react";
import type { CatalogSet } from "@/lib/collection/catalog";
import { matchSets, type FitField } from "@/lib/collection/fit";
import { stockLabel } from "@/lib/format";
import { useFitProfile } from "@/components/use-fit-profile";
import { useCart } from "@/components/use-cart";
import { ONE_SIZE, sizeText } from "@/lib/collection/one-size";

/**
 * The ready sizes of one outfit and the Add to cart button. Sizes with
 * measurements show them, with the ones that fit the client highlighted
 * (measurements saved in this browser only); "sizes only" outfits show just
 * the size names.
 */
export function SizePicker({
  slug,
  name,
  sizesOnly,
  templateName,
  fields,
  sets,
  fitMarginCm,
  depositPercent,
}: {
  slug: string;
  name: string;
  sizesOnly: boolean;
  templateName: string;
  fields: FitField[];
  sets: CatalogSet[];
  fitMarginCm: number;
  depositPercent: number;
}) {
  const { profile, ready, hasAny } = useFitProfile();
  const [chosen, setChosen] = useState<string | null>(null);

  const inStock = sets.filter((s) => s.stockAvailable > 0);
  const result = ready ? matchSets(profile, templateName, fields, inStock, fitMarginCm) : null;
  const fitting = result?.kind === "fits" ? result.labels : [];
  const selected = chosen ?? fitting[0] ?? null;
  const cart = useCart();
  const [added, setAdded] = useState<"added" | "full" | "failed" | null>(null);

  if (sizesOnly) {
    // Always available (stock not counted). One size: nothing to choose.
    const oneSize = sets.length === 1 && sets[0]!.label === ONE_SIZE;
    const pick = oneSize || sets.length === 1 ? sets[0]!.label : selected;
    return (
      <section aria-labelledby="sizes" className="mt-8">
        {!oneSize && (
          <h2 id="sizes" className="font-semibold">
            Size
          </h2>
        )}
        {sets.length === 0 ? (
          <p className="mt-3 text-sm text-muted">No sizes available right now.</p>
        ) : oneSize ? (
          <p id="sizes" className="text-sm text-muted">
            One size
          </p>
        ) : (
          <div className="mt-3 flex flex-wrap gap-2" role="radiogroup" aria-label="Size">
            {sets.map((s) => {
              const available = s.stockAvailable > 0;
              return (
                <label
                  key={s.label}
                  className={
                    "flex min-h-11 items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2 transition-colors has-[:checked]:border-brand has-[:checked]:bg-brand/10 " +
                    (available ? "cursor-pointer hover:border-brand/50" : "opacity-50")
                  }
                >
                  <input
                    type="radio"
                    name="size"
                    value={s.label}
                    disabled={!available}
                    checked={pick === s.label}
                    onChange={() => {
                      setChosen(s.label);
                      setAdded(null);
                    }}
                    className="size-4"
                  />
                  <span className="font-medium">{s.label}</span>
                </label>
              );
            })}
          </div>
        )}
        <AddToCart
          slug={slug}
          name={name}
          size={pick}
          canBuy={sets.length > 0}
          added={added}
          onAdd={(size) => setAdded(cart.add(slug, size))}
        />
      </section>
    );
  }

  return (
    <section aria-labelledby="sizes" className="mt-8">
      <h2 id="sizes" className="font-semibold">
        Ready sizes
      </h2>
      <p className="mt-1 text-sm text-muted">Body measurements each size is made for, in cm.</p>

      {sets.length === 0 ? (
        <p className="mt-3 text-sm text-muted">No ready sizes yet: this outfit is sewn in your measurements.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-max border-collapse text-sm">
            <thead>
              <tr className="border-b border-border text-left text-muted">
                <th scope="col" className="py-2 pr-3 font-normal">
                  Size
                </th>
                {fields.map((f) => (
                  <th key={f.key} scope="col" className="py-2 pr-3 font-normal">
                    {f.label}
                  </th>
                ))}
                <th scope="col" className="py-2 font-normal">
                  <span className="sr-only">Availability</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {sets.map((s) => {
                const available = s.stockAvailable > 0;
                const fits = fitting.includes(s.label);
                const isSelected = selected === s.label;
                return (
                  <tr
                    key={s.label}
                    className={"border-b border-border " + (isSelected ? "bg-brand/10" : "")}
                  >
                    <th scope="row" className="py-2 pr-3 text-left">
                      <label className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="size"
                          value={s.label}
                          disabled={!available}
                          checked={isSelected}
                          onChange={() => {
                            setChosen(s.label);
                            setAdded(null);
                          }}
                          className="size-4"
                        />
                        {s.label}
                      </label>
                    </th>
                    {fields.map((f) => (
                      <td key={f.key} className="py-2 pr-3 tabular-nums">
                        {s.measurements[f.key] ?? "–"}
                      </td>
                    ))}
                    <td className="py-2 text-xs">
                      {fits && <span className="mr-2 font-medium text-brand">Fits you</span>}
                      <span className={available ? "" : "text-muted"}>{stockLabel(s.stockAvailable)}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <FitMessage ready={ready} hasAny={hasAny} result={result} templateName={templateName} />

      <AddToCart
        slug={slug}
        name={name}
        size={selected}
        canBuy={inStock.length > 0}
        added={added}
        onAdd={(size) => setAdded(cart.add(slug, size))}
      />
      <div className="mt-3 grid gap-3">
        <Link
          href={`/order/${slug}?sewn=1`}
          className="btn-outline border-border bg-surface hover:border-brand hover:text-brand"
        >
          Sew it in my measurements · {depositPercent}% deposit
        </Link>
      </div>
    </section>
  );
}

function AddToCart({
  name,
  size,
  canBuy,
  added,
  onAdd,
}: {
  slug: string;
  name: string;
  size: string | null;
  canBuy: boolean;
  added: "added" | "full" | "failed" | null;
  onAdd: (size: string) => void;
}) {
  if (!canBuy) return <p className="mt-6 text-sm text-muted">Sold out for now.</p>;
  return (
    <div className="mt-6 grid gap-2">
      <button type="button" disabled={!size} onClick={() => size && onAdd(size)} className={"btn-primary " + (size ? "" : "opacity-50")}>
        {size ? (size === ONE_SIZE ? "Add to cart" : `Add to cart · ${sizeText(size)}`) : "Choose a size"}
      </button>
      <p aria-live="polite" className="min-h-6 text-sm">
        {added === "added" && (
          <>
            <span className="text-green-800">✓ {name}{size && size !== ONE_SIZE ? `, ${sizeText(size)},` : ""} is in your cart.</span>{" "}
            <Link href="/cart" className="font-medium text-brand underline underline-offset-4">
              View cart
            </Link>
          </>
        )}
        {added === "full" && <span className="text-red-800">Your cart is full (10 different items). Remove one first.</span>}
        {added === "failed" && <span className="text-red-800">This browser blocked the cart. Turn off private mode and try again.</span>}
      </p>
    </div>
  );
}

function FitMessage({
  ready,
  hasAny,
  result,
  templateName,
}: {
  ready: boolean;
  hasAny: boolean;
  result: ReturnType<typeof matchSets> | null;
  templateName: string;
}) {
  if (!ready || !result) return null;
  const box = "mt-4 rounded-2xl border border-border bg-surface shadow-[var(--shadow-card)] p-3 text-sm";

  if (!hasAny || result.kind === "incomplete") {
    const missing = result.kind === "incomplete" && hasAny ? result.missing.map((f) => f.label.toLowerCase()) : null;
    return (
      <p className={box}>
        {missing
          ? `Add your ${missing.join(", ")} for ${templateName.toLowerCase()}s to see which size fits you. `
          : "Not sure of your size? "}
        <Link href="/find-my-fit" className="font-medium text-brand underline underline-offset-4">
          Find my fit
        </Link>
      </p>
    );
  }
  if (result.kind === "none") {
    return (
      <p className={box}>
        No ready size in stock matches your measurements. We can sew this outfit in your measurements instead.
      </p>
    );
  }
  return (
    <p className={box}>
      Size <strong>{result.labels.join(", ")}</strong> {result.labels.length > 1 ? "fit" : "fits"} your measurements.
    </p>
  );
}
