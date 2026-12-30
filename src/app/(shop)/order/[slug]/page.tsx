import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getOrderOptions, getOutfit } from "@/lib/collection/catalog";
import { formatRwf } from "@/lib/format";
import { OrdersClosed } from "../form-parts";
import { OutfitOrderForm } from "./outfit-order-form";

export const metadata: Metadata = { title: "Order", robots: { index: false } };

// /order/<outfit>?size=M   → ready-made, size M preselected
// /order/<outfit>?sewn=1   → made to measure
export default function OrderPage(props: PageProps<"/order/[slug]">) {
  return (
    <main className="mx-auto w-full max-w-xl px-4 py-10 sm:px-6 sm:py-14">
      <Suspense fallback={<div className="mt-10 h-96 animate-pulse rounded-lg bg-border/60" aria-hidden="true" />}>
        <OrderContent {...props} />
      </Suspense>
    </main>
  );
}

async function OrderContent({ params, searchParams }: PageProps<"/order/[slug]">) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const [outfit, options] = await Promise.all([getOutfit(slug), getOrderOptions()]);
  if (!outfit) notFound();

  const size = typeof query.size === "string" ? query.size : null;
  const mode = query.sewn === "1" ? "measure" : "ready";

  return (
    <>
      <Link href={`/collection/${outfit.slug}`} className="text-sm text-muted hover:text-foreground">
        ← {outfit.name}
      </Link>
      <h1 className="mt-4 text-4xl sm:text-5xl">
        {mode === "ready" ? `Order ${outfit.name}` : `${outfit.name}, sewn in your measurements`}
      </h1>
      <p className="mt-1 text-muted">
        {formatRwf(outfit.priceRwf)} ·{" "}
        {mode === "ready" ? (
          <Link href={`/order/${outfit.slug}?sewn=1`} className="underline underline-offset-4">
            No size fits? Have it sewn for you
          </Link>
        ) : (
          <Link href={`/order/${outfit.slug}`} className="underline underline-offset-4">
            Order a ready size instead
          </Link>
        )}
      </p>

      {!options.ordersOpen || options.zones.length === 0 ? (
        <OrdersClosed />
      ) : mode === "ready" && options.readyMadeMethods.length === 0 ? (
        <OrdersClosed />
      ) : (
        <OutfitOrderForm
          // A new form when switching between the two modes.
          key={mode}
          mode={mode}
          outfit={{
            slug: outfit.slug,
            name: outfit.name,
            priceRwf: outfit.priceRwf,
            templateName: outfit.templateName,
            fields: outfit.fields,
            sets: outfit.sets,
          }}
          initialSize={size}
          zones={options.zones}
          methods={options.readyMadeMethods}
          depositPercent={options.depositPercent}
          retentionDays={options.retentionDays}
        />
      )}
    </>
  );
}
