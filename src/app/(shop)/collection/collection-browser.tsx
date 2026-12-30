"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { CatalogOutfit } from "@/lib/collection/catalog";
import { matchSets, type FitResult } from "@/lib/collection/fit";
import { AUDIENCE_LABEL, type AudienceKey } from "@/lib/format";
import { OutfitCard } from "@/components/outfit-card";
import { useFitProfile } from "@/components/use-fit-profile";

const ALL = "all";

export function CollectionBrowser({ outfits, fitMarginCm }: { outfits: CatalogOutfit[]; fitMarginCm: number }) {
  const { profile, ready, hasAny } = useFitProfile();
  const [audience, setAudience] = useState<AudienceKey | typeof ALL>(ALL);
  const [occasion, setOccasion] = useState<string>(ALL);
  const [fitsOnly, setFitsOnly] = useState(false);

  const audiences = useMemo(
    () => (Object.keys(AUDIENCE_LABEL) as AudienceKey[]).filter((a) => outfits.some((o) => !o.sizesOnly && o.audience === a)),
    [outfits],
  );
  const occasions = useMemo(() => {
    const map = new Map<string, string>();
    for (const o of outfits) for (const oc of o.occasions) map.set(oc.slug, oc.name);
    return [...map].sort((a, b) => a[1].localeCompare(b[1]));
  }, [outfits]);

  const fits = useMemo(() => {
    const map = new Map<string, FitResult>();
    if (!ready || !hasAny) return map;
    for (const o of outfits) {
      // Only ready sizes in stock count as "fits me": sold-out sizes can't ship.
      const inStock = o.sets.filter((s) => s.stockAvailable > 0);
      map.set(o.slug, matchSets(profile, o.templateName, o.fields, inStock, fitMarginCm));
    }
    return map;
  }, [outfits, profile, ready, hasAny, fitMarginCm]);

  const showFitFilter = ready && hasAny;
  const shown = outfits.filter(
    (o) =>
      (audience === ALL || o.sizesOnly || o.audience === audience) &&
      (occasion === ALL || o.occasions.some((oc) => oc.slug === occasion)) &&
      (!fitsOnly || !showFitFilter || fits.get(o.slug)?.kind === "fits"),
  );

  if (outfits.length === 0) return <p className="mt-8 text-muted">New outfits are on their way.</p>;

  return (
    <>
      <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3" role="group" aria-label="Filters">
        <Chips
          label="For"
          value={audience}
          onChange={(v) => setAudience(v as AudienceKey | typeof ALL)}
          options={[[ALL, "Everyone"], ...audiences.map((a) => [a, AUDIENCE_LABEL[a]] as [string, string])]}
        />
        {occasions.length > 1 && (
          <label className="flex items-center gap-2 text-sm">
            <span className="text-muted">Occasion</span>
            <select
              value={occasion}
              onChange={(e) => setOccasion(e.target.value)}
              className="rounded-md border border-border bg-surface px-2 py-1.5"
            >
              <option value={ALL}>Any</option>
              {occasions.map(([slug, name]) => (
                <option key={slug} value={slug}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
        {showFitFilter ? (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={fitsOnly} onChange={(e) => setFitsOnly(e.target.checked)} className="size-4" />
            Only ready sizes that fit me
          </label>
        ) : (
          ready && (
            <Link href="/find-my-fit" className="text-sm font-medium text-brand underline underline-offset-4">
              Find my fit
            </Link>
          )
        )}
      </div>

      {shown.length === 0 ? (
        <p className="mt-8 text-muted">
          No outfit matches these filters.
          {fitsOnly && " Every outfit can still be sewn in your measurements."}
        </p>
      ) : (
        <ul className="mt-6 grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-4">
          {shown.map((o, i) => (
            <li key={o.slug}>
              <OutfitCard outfit={o} eager={i < 4} badge={<FitBadge result={fits.get(o.slug)} />} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function FitBadge({ result }: { result: FitResult | undefined }) {
  if (result?.kind !== "fits") return null;
  return (
    <span className="rounded-full bg-brand px-2 py-0.5 text-xs font-medium text-brand-foreground">
      Size {result.labels[0]} fits you
    </span>
  );
}

function Chips({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted">{label}</span>
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={
            "rounded-full border px-3 py-1 " +
            (value === v ? "border-foreground bg-foreground text-background" : "border-border bg-surface")
          }
        >
          {text}
        </button>
      ))}
    </div>
  );
}
