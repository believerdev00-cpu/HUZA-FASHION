import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth/admin";
import { countOutfitsByStatus, listAdminOutfits, type OutfitStatusKey } from "@/lib/collection/admin";
import { formatRwf } from "@/lib/format";
import { Icon } from "../ui";
import { StatusBadge, Thumb } from "./bits";

export const metadata: Metadata = { title: "Collection" };

export default function CollectionPage(props: PageProps<"/admin/collection">) {
  return (
    <Suspense fallback={<p className="text-muted">Loading…</p>}>
      <Collection {...props} />
    </Suspense>
  );
}

const FILTERS: { key: OutfitStatusKey | null; label: string }[] = [
  { key: null, label: "All" },
  { key: "PUBLISHED", label: "Published" },
  { key: "DRAFT", label: "Drafts" },
  { key: "HIDDEN", label: "Hidden" },
];

async function Collection({ searchParams }: PageProps<"/admin/collection">) {
  await connection();
  const [, q] = await Promise.all([requireAdmin(), searchParams]);
  const status = (["PUBLISHED", "DRAFT", "HIDDEN"] as const).find((s) => s === q.status) ?? null;
  const [outfits, counts] = await Promise.all([listAdminOutfits(status ?? undefined), countOutfitsByStatus()]);
  const total = counts.DRAFT + counts.PUBLISHED + counts.HIDDEN;
  const chip = (active: boolean) =>
    "rounded-full border px-4 py-2 text-sm font-medium " + (active ? "border-brand bg-brand text-brand-foreground" : "border-border bg-surface");

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-semibold">Collection</h1>
        <div className="flex flex-wrap gap-2">
          <Link href="/admin/collection/templates" className="rounded-md border border-border px-4 py-3 text-sm font-medium">
            Templates &amp; occasions
          </Link>
          <Link href="/admin/collection/new" className="flex items-center gap-2 rounded-md bg-brand px-4 py-3 text-sm font-semibold text-brand-foreground">
            <Icon name="plus" />
            Add outfit
          </Link>
        </div>
      </div>
      {q.deleted === "1" && (
        <p role="status" className="mt-4 rounded-md border border-green-300 bg-green-50 p-3 text-green-900">
          ✓ Outfit deleted.
        </p>
      )}

      <nav aria-label="Filter by status" className="mt-4 flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link key={f.label} href={f.key ? `/admin/collection?status=${f.key}` : "/admin/collection"} className={chip(status === f.key)}>
            {f.label} ({f.key ? counts[f.key] : total})
          </Link>
        ))}
      </nav>

      {outfits.length === 0 ? (
        <p className="mt-6 rounded-2xl border border-border bg-surface shadow-card p-6 text-center text-muted">
          {total === 0 ? "No outfits yet. Add the first one." : "No outfits here."}
        </p>
      ) : (
        <ul className="mt-6 grid gap-3">
          {outfits.map((o) => (
            <li key={o.id}>
              <Link href={`/admin/collection/${o.id}`} className="flex gap-3 rounded-2xl border border-border bg-surface shadow-card p-3 hover:border-brand">
                <Thumb photo={o.photo} name={o.name} />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">
                    {o.name} <StatusBadge status={o.status} />
                    {o.featured && <span className="ml-1 rounded-full border border-border px-2 py-0.5 text-xs">Home page</span>}
                  </p>
                  <p className="text-sm text-muted">{formatRwf(o.priceRwf)}</p>
                  <p className="text-sm text-muted">
                    {o.activeSets === 0 ? "No ready sizes (made to measure only)" : `${o.activeSets} sizes · ${o.piecesOnSale} pieces on sale`}
                  </p>
                  {o.requests > 0 && <p className="text-sm font-medium">{o.requests} requests for a size not available</p>}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
