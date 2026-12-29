import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth/admin";
import { MAX_PHOTOS_PER_OUTFIT, MAX_SIZES_PER_OUTFIT, SHORT_DESCRIPTION_MAX } from "@/lib/collection/admin";
import { SimpleOutfitForm } from "./simple-outfit-form";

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
  return (
    <>
      <Link href="/admin/collection" className="text-sm text-muted">
        ← Collection
      </Link>
      <h1 className="mt-2 font-semibold">Add outfit</h1>
      <p className="mt-1 text-muted">Clients see it as soon as you add it. You can change or hide it later.</p>
      <div className="mt-6 rounded-2xl border border-border bg-surface p-4 shadow-card sm:p-6">
        <SimpleOutfitForm maxPhotos={MAX_PHOTOS_PER_OUTFIT} maxSizes={MAX_SIZES_PER_OUTFIT} maxDescription={SHORT_DESCRIPTION_MAX} />
      </div>
    </>
  );
}
