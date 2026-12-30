import type { Metadata } from "next";
import { Suspense } from "react";
import { getCollection, getOrderOptions } from "@/lib/collection/catalog";
import { CartView, type CartOutfit } from "./cart-view";

export const metadata: Metadata = { title: "Cart", robots: { index: false } };

export default function CartPage() {
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-10 sm:px-6 sm:py-14">
      <h1 className="text-4xl sm:text-5xl">Your cart</h1>
      <Suspense fallback={<div className="mt-8 h-64 animate-pulse rounded-lg bg-border/60" aria-hidden="true" />}>
        <CartContent />
      </Suspense>
    </main>
  );
}

async function CartContent() {
  const [outfits, options] = await Promise.all([getCollection(), getOrderOptions()]);
  // Public outfit data only; the cart itself (which outfit, size, how many) is in the browser.
  const catalog: CartOutfit[] = outfits.map((o) => ({
    slug: o.slug,
    name: o.name,
    priceRwf: o.priceRwf,
    photo: o.photos[0] ?? null,
    sets: o.sets.map((s) => ({ label: s.label, stock: s.stockAvailable })),
  }));
  const canOrder = options.ordersOpen && options.zones.length > 0 && options.readyMadeMethods.length > 0;
  return (
    <CartView
      catalog={catalog}
      canOrder={canOrder}
      zones={options.zones}
      methods={options.readyMadeMethods}
      retentionDays={options.retentionDays}
    />
  );
}
