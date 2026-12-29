import type { Metadata } from "next";
import { OG_BASE, SITE_NAME } from "@/lib/share";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getOutfit, getShopInfo } from "@/lib/collection/catalog";
import { AUDIENCE_LABEL, formatRwf } from "@/lib/format";
import { OutfitPhoto } from "@/components/outfit-photo";
import { SizePicker } from "./size-picker";

type Params = PageProps<"/collection/[slug]">["params"];

export async function generateMetadata({ params }: PageProps<"/collection/[slug]">): Promise<Metadata> {
  const outfit = await getOutfit((await params).slug);
  if (!outfit) return { title: "Outfit not found" };
  return {
    title: outfit.name,
    description: outfit.description,
    // The outfit's own photo when shared; without one, the Collection's branded card.
    openGraph: {
      ...OG_BASE,
      title: `${outfit.name} · ${SITE_NAME}`,
      description: outfit.description,
      ...(outfit.photos[0] ? { images: [{ url: outfit.photos[0].url, alt: outfit.photos[0].alt }] } : {}),
    },
  };
}

// No generateStaticParams: each outfit page is rendered on its first visit and
// then cached (ISR with Cache Components). The slug is awaited inside
// <Suspense> so the shared page shell can be served instantly.
export default function OutfitPage({ params }: PageProps<"/collection/[slug]">) {
  return (
    <main className="container-page py-10 sm:py-14">
      <Link href="/collection" className="text-sm text-muted hover:text-foreground">
        ← Collection
      </Link>
      <Suspense fallback={<OutfitSkeleton />}>
        <OutfitDetails params={params} />
      </Suspense>
    </main>
  );
}

async function OutfitDetails({ params }: { params: Params }) {
  const { slug } = await params;
  const [outfit, shop] = await Promise.all([getOutfit(slug), getShopInfo()]);
  if (!outfit) notFound();

  const [first, ...rest] = outfit.photos;
  return (
    <article className="mt-4 grid gap-8 md:grid-cols-2">
      <div className="grid gap-3">
        <OutfitPhoto photo={first} name={outfit.name} sizes="(min-width: 768px) 480px, 100vw" eager />
        {rest.length > 0 && (
          <div className="grid grid-cols-3 gap-3">
            {rest.map((p) => (
              <OutfitPhoto key={p.url} photo={p} name={outfit.name} sizes="(min-width: 768px) 160px, 33vw" />
            ))}
          </div>
        )}
      </div>

      <div>
        <h1 className="text-4xl sm:text-5xl">{outfit.name}</h1>
        <p className="mt-2 text-xl">{formatRwf(outfit.priceRwf)}</p>
        <p className="mt-4 text-muted">{outfit.description}</p>
        {!outfit.sizesOnly && (
        <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          {outfit.fabric && (
            <>
              <dt className="text-muted">Fabric</dt>
              <dd>{outfit.fabric}</dd>
            </>
          )}
          <dt className="text-muted">For</dt>
          <dd>{AUDIENCE_LABEL[outfit.audience]}</dd>
          {outfit.occasions.length > 0 && (
            <>
              <dt className="text-muted">Occasions</dt>
              <dd>{outfit.occasions.map((o) => o.name).join(", ")}</dd>
            </>
          )}
        </dl>
        )}

        <SizePicker
          slug={outfit.slug}
          name={outfit.name}
          sizesOnly={outfit.sizesOnly}
          templateName={outfit.templateName}
          fields={outfit.fields}
          sets={outfit.sets}
          fitMarginCm={shop.fitMarginCm}
          depositPercent={shop.depositPercent}
        />
      </div>
    </article>
  );
}

function OutfitSkeleton() {
  return (
    <div className="mt-4 grid gap-8 md:grid-cols-2" aria-hidden="true">
      <div className="aspect-[3/4] animate-pulse rounded-lg bg-border/60" />
      <div className="grid content-start gap-3">
        <div className="h-8 w-2/3 animate-pulse rounded bg-border/60" />
        <div className="h-6 w-1/3 animate-pulse rounded bg-border/60" />
        <div className="h-24 animate-pulse rounded bg-border/60" />
      </div>
    </div>
  );
}
