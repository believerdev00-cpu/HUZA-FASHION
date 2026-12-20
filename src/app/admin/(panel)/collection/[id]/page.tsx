import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth/admin";
import { getAdminOutfit, MAX_PHOTOS_PER_OUTFIT, outfitFormOptions } from "@/lib/collection/admin";
import { db } from "@/lib/db";
import { ButtonForm } from "../../form-bits";
import { deleteSetAction, setOutfitStatusAction, setSetActiveAction } from "../actions";
import { StatusBadge } from "../bits";
import { OutfitForm } from "../outfit-form";
import { AddFromRequest, DeleteOutfit, EditSet, PhotoList, PhotoUploader, SetForm, StockForm } from "./panels";

export const metadata: Metadata = { title: "Outfit" };

export default function OutfitAdminPage(props: PageProps<"/admin/collection/[id]">) {
  return (
    <Suspense fallback={<p className="text-muted">Loading…</p>}>
      <OutfitAdmin {...props} />
    </Suspense>
  );
}

const cm = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)}`;

async function OutfitAdmin({ params, searchParams }: PageProps<"/admin/collection/[id]">) {
  await connection();
  const [, { id }, q] = await Promise.all([requireAdmin(), params, searchParams]);
  const outfit = await getAdminOutfit(id);
  if (!outfit) notFound();
  const [options, settings] = await Promise.all([
    outfitFormOptions(outfit.templateId),
    db().settings.findUnique({ where: { id: 1 }, select: { requestAlertThreshold: true } }),
  ]);
  const threshold = settings?.requestAlertThreshold ?? 5;
  const usedLabels = outfit.sets.map((s) => s.label);
  const nextLabel = suggestLabel(usedLabels);

  return (
    <>
      <Link href="/admin/collection" className="text-sm text-muted">
        ← Collection
      </Link>
      <h1 className="mt-2 text-2xl font-semibold">
        {outfit.name} <StatusBadge status={outfit.status} />
      </h1>
      {q.added === "1" && (
        <p role="status" className="mt-3 rounded-md border border-green-300 bg-green-50 p-3 text-green-900">
          ✓ Outfit added as a draft. Next: add photos and sizes, then publish it.
        </p>
      )}

      {/* ── Status ── */}
      <section aria-labelledby="status" className="mt-6 rounded-lg border border-border bg-surface p-4">
        <h2 id="status" className="text-lg font-semibold">
          Who can see it
        </h2>
        <p className="mt-1 text-muted">
          {outfit.status === "PUBLISHED" && "Published: clients see it in the Collection and can order it."}
          {outfit.status === "DRAFT" && "Draft: only you see it. Publish it when photos, price and sizes are ready."}
          {outfit.status === "HIDDEN" && "Hidden: clients don't see it. Orders already placed carry on as normal."}
        </p>
        {outfit.status !== "PUBLISHED" && outfit.photos.length === 0 && (
          <p className="mt-2 text-sm text-amber-800">No photo yet: clients would see only its initials.</p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {outfit.status !== "PUBLISHED" && (
            <ButtonForm action={setOutfitStatusAction} fields={{ id: outfit.id, status: "PUBLISHED" }} tone="brand" showOk>
              Publish
            </ButtonForm>
          )}
          {outfit.status === "PUBLISHED" && (
            <ButtonForm action={setOutfitStatusAction} fields={{ id: outfit.id, status: "HIDDEN" }} showOk>
              Hide from clients
            </ButtonForm>
          )}
          {outfit.status === "HIDDEN" && (
            <ButtonForm action={setOutfitStatusAction} fields={{ id: outfit.id, status: "DRAFT" }} showOk>
              Back to draft
            </ButtonForm>
          )}
          {outfit.status === "PUBLISHED" && (
            <Link href={`/collection/${outfit.slug}`} target="_blank" className="rounded-md border border-border px-3 py-2 text-sm font-semibold">
              View as a client ↗
            </Link>
          )}
        </div>
      </section>

      {/* ── Photos ── */}
      <section aria-labelledby="photos" className="mt-6 rounded-lg border border-border bg-surface p-4">
        <h2 id="photos" className="text-lg font-semibold">
          Photos ({outfit.photos.length}/{MAX_PHOTOS_PER_OUTFIT})
        </h2>
        <p className="mt-1 text-sm text-muted">The first photo is shown in the Collection. Photos are public once the outfit is published.</p>
        <PhotoList photos={outfit.photos} />
        {outfit.photos.length < MAX_PHOTOS_PER_OUTFIT && <PhotoUploader outfitId={outfit.id} room={MAX_PHOTOS_PER_OUTFIT - outfit.photos.length} />}
      </section>

      {/* ── Sizes ── */}
      <section aria-labelledby="sizes" className="mt-6 rounded-lg border border-border bg-surface p-4">
        <h2 id="sizes" className="text-lg font-semibold">
          Ready-made sizes
        </h2>
        <p className="mt-1 text-sm text-muted">
          Each size has its measurements ({outfit.template.name}, in cm) and the pieces ready to sell. With no sizes, the outfit is made to measure
          only.
        </p>
        {outfit.sets.length > 0 && (
          <ul className="mt-4 grid gap-3">
            {outfit.sets.map((s) => (
              <li key={s.id} className={"rounded-md border border-border p-3 " + (s.active ? "" : "opacity-70")}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold">
                      Size {s.label}
                      {!s.active && <span className="ml-2 rounded-full border border-border px-2 py-0.5 text-xs font-normal">Switched off</span>}
                    </p>
                    <p className="text-sm text-muted">{outfit.fields.map((f) => `${f.label} ${cm(s.measurements[f.key] ?? 0)}`).join(" · ")}</p>
                    <p className="mt-1">
                      <strong>{s.stockAvailable}</strong> on sale
                      {s.held > 0 && <span className="text-muted"> · {s.held} held for unpaid orders</span>}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <ButtonForm action={setSetActiveAction} fields={{ setId: s.id, active: s.active ? "no" : "yes" }}>
                      {s.active ? "Switch off" : "Switch on"}
                    </ButtonForm>
                    {!s.ordered && (
                      <ButtonForm action={deleteSetAction} fields={{ setId: s.id }} tone="danger">
                        Delete
                      </ButtonForm>
                    )}
                  </div>
                </div>
                <StockForm setId={s.id} label={s.label} />
                {!s.ordered && <EditSet set={{ id: s.id, label: s.label, measurements: s.measurements }} fields={outfit.fields} />}
              </li>
            ))}
          </ul>
        )}
        <details className="mt-4 rounded-md border border-border p-3" open={outfit.sets.length === 0}>
          <summary className="cursor-pointer font-semibold">Add a size</summary>
          <div className="mt-3">
            <SetForm outfitId={outfit.id} fields={outfit.fields} suggestedLabel={nextLabel} />
          </div>
        </details>
      </section>

      {/* ── Requested sizes ── */}
      <section aria-labelledby="requests" className="mt-6 rounded-lg border border-border bg-surface p-4">
        <h2 id="requests" className="text-lg font-semibold">
          Sizes clients asked for
        </h2>
        <p className="mt-1 text-sm text-muted">
          Made-to-measure orders whose measurements fit none of the sizes, grouped when close. No client details are kept here.
        </p>
        {outfit.requests.length === 0 ? (
          <p className="mt-3 text-muted">None yet.</p>
        ) : (
          <ul className="mt-3 grid gap-3">
            {outfit.requests.map((r) => (
              <li key={r.id} className="rounded-md border border-border p-3">
                <p className="font-semibold">
                  Asked {r.requestCount} {r.requestCount === 1 ? "time" : "times"}
                  {r.requestCount >= threshold && <span className="ml-2 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs text-amber-900">Popular</span>}
                </p>
                <p className="text-sm text-muted">
                  {outfit.fields
                    .filter((f) => typeof r.measurements[f.key] === "number")
                    .map((f) => `${f.label} ${cm(r.measurements[f.key]!)}`)
                    .join(" · ")}
                </p>
                <p className="text-xs text-muted">Last asked {r.lastRequestedAt.toISOString().slice(0, 10)}</p>
                <AddFromRequest groupId={r.id} suggestedLabel={nextLabel} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ── Details ── */}
      <section aria-labelledby="details" className="mt-6 rounded-lg border border-border bg-surface p-4">
        <h2 id="details" className="mb-3 text-lg font-semibold">
          Details
        </h2>
        <OutfitForm
          options={options}
          templateLocked={outfit.sets.length > 0}
          outfit={{
            id: outfit.id,
            name: outfit.name,
            slug: outfit.slug,
            description: outfit.description,
            fabric: outfit.fabric,
            audience: outfit.audience,
            priceRwf: outfit.priceRwf,
            templateId: outfit.templateId,
            occasionIds: outfit.occasionIds,
            featured: outfit.featured,
            sortOrder: outfit.sortOrder,
          }}
        />
      </section>

      {/* ── Delete ── */}
      <section aria-labelledby="delete" className="mt-6 rounded-lg border border-border bg-surface p-4">
        <h2 id="delete" className="text-lg font-semibold">
          Delete
        </h2>
        {outfit.everOrdered ? (
          <p className="mt-1 text-muted">This outfit has orders, so it is kept for their history and the reports. Hide it instead.</p>
        ) : (
          <DeleteOutfit id={outfit.id} name={outfit.name} />
        )}
      </section>
    </>
  );
}

/** A, B, C… after the last single-letter size; otherwise empty. */
function suggestLabel(used: string[]): string {
  for (let c = 65; c <= 90; c++) {
    const l = String.fromCharCode(c);
    if (!used.includes(l)) return l;
  }
  return "";
}
