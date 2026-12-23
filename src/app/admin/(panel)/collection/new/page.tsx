import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth/admin";
import { outfitFormOptions } from "@/lib/collection/admin";
import { OutfitForm } from "../outfit-form";

export const metadata: Metadata = { title: "Add outfit" };

export default function NewOutfitPage() {
  return (
    <Suspense fallback={<p className="text-muted">Loading…</p>}>
      <NewOutfit />
    </Suspense>
  );
}

async function NewOutfit() {
  await connection();
  await requireAdmin();
  const options = await outfitFormOptions();
  return (
    <>
      <Link href="/admin/collection" className="text-sm text-muted">
        ← Collection
      </Link>
      <h1 className="mt-2 font-semibold">Add outfit</h1>
      <p className="mt-1 text-muted">It starts as a draft: clients see it only after you add photos and sizes and publish it.</p>
      {options.templates.length === 0 ? (
        <p className="mt-6 rounded-2xl border border-border bg-surface shadow-card p-6">
          First add a measurement template (e.g. Dress) in{" "}
          <Link href="/admin/collection/templates" className="underline underline-offset-4">
            Templates &amp; occasions
          </Link>
          .
        </p>
      ) : (
        <div className="mt-6 rounded-2xl border border-border bg-surface shadow-card p-4">
          <OutfitForm options={options} />
        </div>
      )}
    </>
  );
}
