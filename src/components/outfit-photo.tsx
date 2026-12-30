import Image from "next/image";
import type { CatalogPhoto } from "@/lib/collection/catalog";

/** An outfit photo, or a neutral placeholder until Huza uploads photos. */
export function OutfitPhoto({
  photo,
  name,
  sizes,
  eager = false,
  className = "",
}: {
  photo: CatalogPhoto | undefined;
  name: string;
  sizes: string;
  /** Above the fold: load at once instead of lazily. */
  eager?: boolean;
  className?: string;
}) {
  return (
    <div className={`relative aspect-[3/4] overflow-hidden rounded-2xl bg-[linear-gradient(160deg,#efe6d8,#e2d4c0)] ${className}`}>
      {photo ? (
        <Image
          src={photo.url}
          alt={photo.alt}
          fill
          sizes={sizes}
          loading={eager ? "eager" : "lazy"}
          fetchPriority={eager ? "high" : "auto"}
          className="object-cover"
          // Local development photos (./.dev-storage) skip the image optimizer.
          unoptimized={photo.url.startsWith("/api/dev-storage/")}
        />
      ) : (
        <div className="flex h-full items-center justify-center p-4 text-center text-sm text-muted" aria-label={name}>
          <span aria-hidden="true" className="font-display text-5xl tracking-[0.2em] text-brand/50">
            {initials(name)}
          </span>
        </div>
      )}
    </div>
  );
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter((w) => /^[A-Za-z]/.test(w))
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}
