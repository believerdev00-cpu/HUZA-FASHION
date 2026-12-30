import Link from "next/link";
import type { ReactNode } from "react";
import type { CatalogOutfit } from "@/lib/collection/catalog";
import { AUDIENCE_LABEL, formatRwf } from "@/lib/format";
import { OutfitPhoto } from "@/components/outfit-photo";
import { CardCartButton } from "@/components/card-cart-button";

/** Works in both server and client components. `badge` is shown over the photo. */
export function OutfitCard({ outfit, badge, eager }: { outfit: CatalogOutfit; badge?: ReactNode; eager?: boolean }) {
  const soldOut = outfit.sets.length > 0 && outfit.sets.every((s) => s.stockAvailable <= 0);
  return (
    <div className="reveal grid content-start gap-3">
    <Link href={`/collection/${outfit.slug}`} className="group block rounded-2xl">
      <div className="relative overflow-hidden rounded-2xl shadow-[var(--shadow-card)] transition-shadow duration-300 group-hover:shadow-xl">
        <div className="transition-transform duration-700 ease-out motion-safe:group-hover:scale-[1.04]">
          <OutfitPhoto
            photo={outfit.photos[0]}
            name={outfit.name}
            sizes="(min-width: 1024px) 280px, (min-width: 640px) 45vw, 50vw"
            eager={eager}
            className="rounded-none!"
          />
        </div>
        {badge && <div className="absolute left-3 top-3">{badge}</div>}
        <span
          aria-hidden="true"
          className="absolute bottom-3 right-3 flex size-9 items-center justify-center rounded-full bg-surface/90 text-brand opacity-0 shadow transition duration-300 group-hover:opacity-100 motion-safe:translate-y-1 motion-safe:group-hover:translate-y-0"
        >
          →
        </span>
      </div>
      <div className="mt-3 px-0.5">
        <h3 className="font-display text-xl font-semibold leading-tight transition-colors group-hover:text-brand">{outfit.name}</h3>
        <p className="mt-0.5 text-sm text-muted">
          <span className="font-semibold text-foreground">{formatRwf(outfit.priceRwf)}</span>
          {!outfit.sizesOnly && <> · {AUDIENCE_LABEL[outfit.audience]}</>}
        </p>
        {soldOut && (
          <p className="mt-1 text-xs text-muted">{outfit.sizesOnly ? "Sold out" : "Ready-made sold out · made to measure available"}</p>
        )}
      </div>
    </Link>
    {outfit.sizesOnly && outfit.sets.length > 0 && (
      <CardCartButton slug={outfit.slug} name={outfit.name} sizes={outfit.sets.map((x) => x.label)} />
    )}
    </div>
  );
}
