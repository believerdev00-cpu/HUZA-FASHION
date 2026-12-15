"use client";

import Link from "next/link";
import { useState } from "react";
import type { CatalogSet } from "@/lib/collection/catalog";
import { matchSets, type FitField } from "@/lib/collection/fit";
import { stockLabel } from "@/lib/format";
import { useFitProfile } from "@/components/use-fit-profile";

/**
 * The ready sizes (measurement sets) of one outfit, with the ones that fit
 * the client highlighted. Uses the measurements saved in this browser only.
 */
export function SizePicker({
  slug,
  templateName,
  fields,
  sets,
  fitMarginCm,
  depositPercent,
}: {
  slug: string;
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
                          onChange={() => setChosen(s.label)}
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

      <div className="mt-6 grid gap-3">
        {inStock.length > 0 &&
          (selected ? (
            <Link
              href={`/order/${slug}?size=${encodeURIComponent(selected)}`}
              className="rounded-md bg-brand px-5 py-3 text-center font-medium text-brand-foreground"
            >
              Order size {selected}
            </Link>
          ) : (
            <span className="rounded-md bg-brand px-5 py-3 text-center font-medium text-brand-foreground opacity-50">
              Choose a size
            </span>
          ))}
        <Link
          href={`/order/${slug}?sewn=1`}
          className="rounded-md border border-border bg-surface px-5 py-3 text-center font-medium"
        >
          Sew it in my measurements · {depositPercent}% deposit
        </Link>
      </div>
    </section>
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
  const box = "mt-4 rounded-lg border border-border bg-surface p-3 text-sm";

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
