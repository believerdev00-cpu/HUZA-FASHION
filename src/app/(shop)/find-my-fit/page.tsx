import type { Metadata } from "next";
import { Suspense } from "react";
import { getFitTemplates, getShopInfo } from "@/lib/collection/catalog";
import { FitForm } from "./fit-form";

export const metadata: Metadata = {
  title: "Find my fit",
  description: "Enter your measurements once and see which ready sizes fit you. They stay on your phone.",
};

export default function FindMyFitPage() {
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-8">
      <h1 className="text-3xl font-semibold tracking-tight">Find my fit</h1>
      <p className="mt-2 text-muted">
        Enter your measurements once. The Collection then shows which ready sizes fit you.
      </p>
      <p className="mt-4 rounded-lg border border-border bg-surface p-3 text-sm">
        <strong>Your measurements stay on this device.</strong> They are saved in this browser only and are never sent
        to Huza. Clear them at any time below.
      </p>
      <Suspense fallback={<p className="mt-8 text-muted">Loading…</p>}>
        <Form />
      </Suspense>
    </main>
  );
}

async function Form() {
  const [templates, shop] = await Promise.all([getFitTemplates(), getShopInfo()]);
  return <FitForm templates={templates} fitMarginCm={shop.fitMarginCm} />;
}
