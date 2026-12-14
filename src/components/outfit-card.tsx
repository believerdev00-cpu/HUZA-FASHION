import Link from "next/link";
import type { ReactNode } from "react";
import type { CatalogOutfit } from "@/lib/collection/catalog";
import { AUDIENCE_LABEL, formatRwf } from "@/lib/format";
import { OutfitPhoto } from "@/components/outfit-photo";

/** Works in both server and client components. `badge` is shown over the photo. */
export function OutfitCard({ outfit, badge, eager }: { outfit: CatalogOutfit; badge?: ReactNode; eager?: boolean }) {
  const soldOut = outfit.sets.length > 0 && outfit.sets.every((s) => s.stockAvailable <= 0);
  return (
    <Link href={`/collection/${outfit.slug}`} className="group block">
      <div className="relative">
        <OutfitPhoto
          photo={outfit.photos[0]}
          name={outfit.name}
          sizes="(min-width: 1024px) 300px, (min-width: 640px) 33vw, 50vw"
          eager={eager}
          className="transition group-hover:opacity-90"
        />
        {badge && <div className="absolute left-2 top-2">{badge}</div>}
      </div>
      <h3 className="mt-2 text-sm font-medium leading-snug group-hover:underline">{outfit.name}</h3>
      <p className="text-sm text-muted">
        {formatRwf(outfit.priceRwf)} · {AUDIENCE_LABEL[outfit.audience]}
      </p>
      {soldOut && <p className="text-xs text-muted">Ready-made sold out · made to measure available</p>}
    </Link>
  );
}
