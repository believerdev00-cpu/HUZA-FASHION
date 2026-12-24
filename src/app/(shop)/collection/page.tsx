import type { Metadata } from "next";
import { pageShare } from "@/lib/share";
import { Suspense } from "react";
import { getCollection, getShopInfo } from "@/lib/collection/catalog";
import { CollectionBrowser } from "./collection-browser";

export const metadata: Metadata = {
  title: "Collection",
  description:
    "Outfits from the Huza Collection, in a ready size or sewn in your measurements.",
  ...pageShare(
    "Collection",
    "Outfits from the Huza Collection, in a ready size or sewn in your measurements.",
  ),
};

export default function CollectionPage() {
  return (
    <main className="container-page py-10 sm:py-14">
      <h1 className="text-4xl sm:text-5xl">The Collection</h1>
      <p className="mt-2 max-w-xl text-muted">
        Every outfit comes in ready sizes, or sewn in your own measurements.
      </p>
      <Suspense fallback={<p className="mt-8 text-muted">Loading outfits…</p>}>
        <Browser />
      </Suspense>
    </main>
  );
}

async function Browser() {
  const [outfits, shop] = await Promise.all([getCollection(), getShopInfo()]);
  // Filters run in the browser: the whole Collection is small, and the
  // "fits me" filter needs measurements that never leave the browser.
  return <CollectionBrowser outfits={outfits} fitMarginCm={shop.fitMarginCm} />;
}
