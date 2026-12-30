import type { Metadata } from "next";
import { pageShare } from "@/lib/share";
import { Suspense } from "react";
import { getOrderOptions } from "@/lib/collection/catalog";
import { OrdersClosed } from "../order/form-parts";
import { CustomOrderForm } from "./custom-order-form";

export const metadata: Metadata = {
  title: "Custom design",
  description:
    "Send a photo of the outfit you want. Huza replies with a price before anything is sewn.",
  ...pageShare(
    "Custom design",
    "Send a photo of the outfit you want. Huza replies with a price before anything is sewn.",
  ),
};

export default function CustomOrderPage() {
  return (
    <main className="mx-auto w-full max-w-xl px-4 py-10 sm:px-6 sm:py-14">
      <h1 className="text-4xl sm:text-5xl">Custom design</h1>
      <p className="mt-2 text-muted">
        Have a design in mind? Send us photos and a description. We reply with a
        price before anything is sewn.
      </p>
      <Suspense
        fallback={
          <div
            className="mt-10 h-96 animate-pulse rounded-lg bg-border/60"
            aria-hidden="true"
          />
        }
      >
        <CustomOrderContent />
      </Suspense>
    </main>
  );
}

async function CustomOrderContent() {
  const options = await getOrderOptions();
  if (!options.ordersOpen || options.zones.length === 0)
    return <OrdersClosed />;
  return (
    <CustomOrderForm
      zones={options.zones}
      depositPercent={options.depositPercent}
      retentionDays={options.retentionDays}
      maxPhotos={options.maxPhotos}
    />
  );
}
