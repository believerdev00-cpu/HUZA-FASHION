import type { Metadata } from "next";
import { formatRwf } from "@/lib/format";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth/admin";
import {
  getAdminOutfit,
  MAX_PHOTOS_PER_OUTFIT,
  SHORT_DESCRIPTION_MAX,
  outfitFormOptions,
} from "@/lib/collection/admin";
import { db } from "@/lib/db";
import { ButtonForm } from "../../form-bits";
import {
  deleteSetAction,
  setOutfitStatusAction,
  setSetActiveAction,
} from "../actions";
import { StatusBadge, Thumb } from "../bits";
import { OutfitForm } from "../outfit-form";
import { SimpleDetailsForm } from "./simple-details";
import {
  AddFromRequest,
  DeleteOutfit,
  EditSet,
  PhotoList,
  PhotoUploader,
  SetForm,
  StockForm,
} from "./panels";

export const metadata: Metadata = { title: "Outfit" };

export default function OutfitAdminPage(
  props: PageProps<"/admin/collection/[id]">,
) {
  return (
    <Suspense fallback={<p className="text-muted">Loading…</p>}>
      <OutfitAdmin {...props} />
    </Suspense>
  );
}

const cm = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)}`;

async function OutfitAdmin({
  params,
  searchParams,
}: PageProps<"/admin/collection/[id]">) {
  await connection();
  const [, { id }, q] = await Promise.all([
    requireAdmin(),
    params,
    searchParams,
  ]);
  const outfit = await getAdminOutfit(id);
  if (!outfit) notFound();
  const [options, settings] = await Promise.all([
    outfitFormOptions(outfit.templateId),
    db().settings.findUnique({
      where: { id: 1 },
      select: { requestAlertThreshold: true },
    }),
  ]);
  const threshold = settings?.requestAlertThreshold ?? 5;
  const usedLabels = outfit.sets.map((s) => s.label);
  const nextLabel = suggestLabel(usedLabels);

  return (
    <>
      <Link href="/admin/collection" className="text-sm text-muted">
        ← Collection
      </Link>
      <OutfitSummary outfit={outfit} />
      {(q.added === "live" || q.added === "home") && (
        <p role="status" className="mt-3 rounded-md border border-green-300 bg-green-50 p-3 text-green-900">
          ✓ Outfit added. Clients see it in the Collection{q.added === "home" ? " and on the home page" : ""} now.
        </p>
      )}
      {q.added === "1" && (
        <p
          role="status"
          className="mt-3 rounded-md border border-green-300 bg-green-50 p-3 text-green-900"
        >
          ✓ Outfit added as a draft. Next: add photos and sizes, then publish
          it.
        </p>
      )}

      {/* ── Status ── */}
      <section
        id="sec-status"
        aria-labelledby="status"
        className="mt-6 scroll-mt-24 rounded-2xl border border-border bg-surface p-5 shadow-card sm:p-6"
      >
        <h2 id="status" className="font-display text-2xl font-semibold">
          Who can see it
        </h2>
        <p className="mt-1 text-muted">
          {outfit.status === "PUBLISHED" &&
            "Published: clients see it in the Collection and can order it."}
          {outfit.status === "DRAFT" &&
            "Draft: only you see it. Publish it when photos, price and sizes are ready."}
          {outfit.status === "HIDDEN" &&
            "Hidden: clients don't see it. Orders already placed carry on as normal."}
        </p>
        {outfit.status !== "PUBLISHED" && outfit.photos.length === 0 && (
          <p className="mt-2 text-sm text-amber-800">
            No photo yet: clients would see only its initials.
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {outfit.status !== "PUBLISHED" && (
            <ButtonForm
              action={setOutfitStatusAction}
              fields={{ id: outfit.id, status: "PUBLISHED" }}
              tone="brand"
              showOk
            >
              Publish
            </ButtonForm>
          )}
          {outfit.status === "PUBLISHED" && (
            <ButtonForm
              action={setOutfitStatusAction}
              fields={{ id: outfit.id, status: "HIDDEN" }}
              showOk
            >
              Hide from clients
            </ButtonForm>
          )}
          {outfit.status === "HIDDEN" && (
            <ButtonForm
              action={setOutfitStatusAction}
              fields={{ id: outfit.id, status: "DRAFT" }}
              showOk
            >
              Back to draft
            </ButtonForm>
          )}
          {outfit.status === "PUBLISHED" && (
            <Link
              href={`/collection/${outfit.slug}`}
              target="_blank"
              className="rounded-md border border-border px-3 py-2 text-sm font-semibold"
            >
              View as a client ↗
            </Link>
          )}
        </div>
      </section>

      {/* ── Photos ── */}
      <section
        id="sec-photos"
        aria-labelledby="photos"
        className="mt-6 scroll-mt-24 rounded-2xl border border-border bg-surface p-5 shadow-card sm:p-6"
      >
        <h2 id="photos" className="font-display text-2xl font-semibold">
          Photos ({outfit.photos.length}/{MAX_PHOTOS_PER_OUTFIT})
        </h2>
        <p className="mt-1 text-sm text-muted">
          The first photo is shown in the Collection. Photos are public once the
          outfit is published.
        </p>
        <PhotoList photos={outfit.photos} />
        {outfit.photos.length < MAX_PHOTOS_PER_OUTFIT && (
          <PhotoUploader
            outfitId={outfit.id}
            room={MAX_PHOTOS_PER_OUTFIT - outfit.photos.length}
          />
        )}
      </section>

      {/* ── Sizes ── */}
      <section
        id="sec-sizes"
        aria-labelledby="sizes"
        className="mt-6 scroll-mt-24 rounded-2xl border border-border bg-surface p-5 shadow-card sm:p-6"
      >
        <h2 id="sizes" className="font-display text-2xl font-semibold">
          Ready-made sizes
        </h2>
        <p className="mt-1 text-sm text-muted">
          Each size has its measurements ({outfit.template.name}, in cm) and the
          pieces ready to sell. With no sizes, the outfit is made to measure
          only.
        </p>
        {outfit.sets.length > 0 && (
          <ul className="mt-4 grid gap-3">
            {outfit.sets.map((s) => (
              <li
                key={s.id}
                className={
                  "rounded-md border border-border p-3 " +
                  (s.active ? "" : "opacity-70")
                }
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold">
                      Size {s.label}
                      {!s.active && (
                        <span className="ml-2 rounded-full border border-border px-2 py-0.5 text-xs font-normal">
                          Switched off
                        </span>
                      )}
                    </p>
                    <p className="text-sm text-muted">
                      {outfit.fields
                        .map(
                          (f) => `${f.label} ${cm(s.measurements[f.key] ?? 0)}`,
                        )
                        .join(" · ")}
                    </p>
                    {outfit.fields.length === 0 ? (
                      <p className="mt-1 text-sm text-muted">Always available (stock not counted)</p>
                    ) : (
                    <p className="mt-1">
                      <strong>{s.stockAvailable}</strong> on sale
                      {s.held > 0 && (
                        <span className="text-muted">
                          {" "}
                          · {s.held} held for unpaid orders
                        </span>
                      )}
                    </p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <ButtonForm
                      action={setSetActiveAction}
                      fields={{ setId: s.id, active: s.active ? "no" : "yes" }}
                    >
                      {s.active ? "Switch off" : "Switch on"}
                    </ButtonForm>
                    {!s.ordered && (
                      <ButtonForm
                        action={deleteSetAction}
                        fields={{ setId: s.id }}
                        tone="danger"
                      >
                        Delete
                      </ButtonForm>
                    )}
                  </div>
                </div>
                {outfit.fields.length > 0 && <StockForm setId={s.id} label={s.label} />}
                {!s.ordered && (
                  <EditSet
                    set={{
                      id: s.id,
                      label: s.label,
                      measurements: s.measurements,
                    }}
                    fields={outfit.fields}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        <details
          className="mt-4 rounded-md border border-border p-3"
          open={outfit.sets.length === 0}
        >
          <summary className="cursor-pointer font-semibold">Add a size</summary>
          <div className="mt-3">
            <SetForm
              outfitId={outfit.id}
              fields={outfit.fields}
              suggestedLabel={nextLabel}
            />
          </div>
        </details>
      </section>

      {/* ── Requested sizes ── */}
      <section
        id="sec-requests"
        aria-labelledby="requests"
        className="mt-6 scroll-mt-24 rounded-2xl border border-border bg-surface p-5 shadow-card sm:p-6"
      >
        <h2 id="requests" className="font-display text-2xl font-semibold">
          Sizes clients asked for
        </h2>
        <p className="mt-1 text-sm text-muted">
          Made-to-measure orders whose measurements fit none of the sizes,
          grouped when close. No client details are kept here.
        </p>
        {outfit.requests.length === 0 ? (
          <p className="mt-3 text-muted">None yet.</p>
        ) : (
          <ul className="mt-3 grid gap-3">
            {outfit.requests.map((r) => (
              <li key={r.id} className="rounded-md border border-border p-3">
                <p className="font-semibold">
                  Asked {r.requestCount}{" "}
                  {r.requestCount === 1 ? "time" : "times"}
                  {r.requestCount >= threshold && (
                    <span className="ml-2 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs text-amber-900">
                      Popular
                    </span>
                  )}
                </p>
                <p className="text-sm text-muted">
                  {outfit.fields
                    .filter((f) => typeof r.measurements[f.key] === "number")
                    .map((f) => `${f.label} ${cm(r.measurements[f.key]!)}`)
                    .join(" · ")}
                </p>
                <p className="text-xs text-muted">
                  Last asked {r.lastRequestedAt.toISOString().slice(0, 10)}
                </p>
                <AddFromRequest groupId={r.id} suggestedLabel={nextLabel} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ── Details ── */}
      <section
        id="sec-details"
        aria-labelledby="details"
        className="mt-6 scroll-mt-24 rounded-2xl border border-border bg-surface p-5 shadow-card sm:p-6"
      >
        <h2 id="details" className="mb-3 font-display text-2xl font-semibold">
          Details
        </h2>
        {outfit.fields.length === 0 ? (
          <SimpleDetailsForm
            maxDescription={SHORT_DESCRIPTION_MAX}
            outfit={{ id: outfit.id, name: outfit.name, description: outfit.description, priceRwf: outfit.priceRwf, featured: outfit.featured }}
          />
        ) : (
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
        )}
      </section>

      {/* ── Delete ── */}
      <section
        id="sec-delete"
        aria-labelledby="delete"
        className="mt-6 scroll-mt-24 rounded-2xl border border-red-200 bg-red-50/40 p-5 sm:p-6"
      >
        <h2 id="delete" className="font-display text-2xl font-semibold">
          Delete
        </h2>
        {outfit.everOrdered ? (
          <p className="mt-1 text-muted">
            This outfit has orders, so it is kept for their history and the
            reports. Hide it instead.
          </p>
        ) : (
          <DeleteOutfit id={outfit.id} name={outfit.name} />
        )}
      </section>
    </>
  );
}

/** A, B, C… after the last single-letter size; otherwise empty. */
type Outfit = NonNullable<Awaited<ReturnType<typeof getAdminOutfit>>>;

const JUMPS = [
  ["status", "Visibility"],
  ["photos", "Photos"],
  ["sizes", "Sizes & stock"],
  ["requests", "Asked sizes"],
  ["details", "Details"],
] as const;

/** The editor's header: photo, name, status, price and stock at a glance, and links to each section. */
function OutfitSummary({ outfit }: { outfit: Outfit }) {
  const active = outfit.sets.filter((x) => x.active);
  const onSale = active.reduce((n, x) => n + x.stockAvailable, 0);
  const held = active.reduce((n, x) => n + x.held, 0);
  const facts = [
    {
      label: "Price",
      value: outfit.priceRwf > 0 ? formatRwf(outfit.priceRwf) : "Not set",
    },
    {
      label: "Sizes",
      value:
        active.length === 0 ? "Made to measure" : `${active.length} active`,
    },
    ...(outfit.fields.length === 0
      ? [{ label: "Stock", value: "Always available" }]
      : [
          {
            label: "On sale",
            value:
              active.length === 0 ? "–" : `${onSale} piece${onSale === 1 ? "" : "s"}`,
          },
          { label: "Held", value: held > 0 ? `${held} for unpaid orders` : "None" },
        ]),
  ];
  return (
    <div className="mt-3 overflow-hidden rounded-3xl bg-ink text-sand shadow-card">
      <div className="flex flex-col gap-5 p-5 sm:flex-row sm:items-center sm:p-6">
        <Thumb
          photo={outfit.photos[0] ?? null}
          name={outfit.name}
          size="size-24 sm:size-28 rounded-2xl"
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={outfit.status} />
            {outfit.featured && (
              <span className="rounded-full bg-gold/20 px-2 py-0.5 text-xs font-medium text-gold">
                On the Home page
              </span>
            )}
          </div>
          <h1 className="mt-2 text-white">{outfit.name}</h1>
          <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {facts.map((x) => (
              <div key={x.label} className="rounded-xl bg-white/5 px-3 py-2">
                <dt className="text-xs text-sand/60">{x.label}</dt>
                <dd className="font-semibold text-white tabular-nums">
                  {x.value}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
      <nav
        aria-label="Sections"
        className="flex gap-1 overflow-x-auto border-t border-white/10 px-3 py-2 text-sm"
      >
        {JUMPS.map(([id, label]) => (
          <a
            key={id}
            href={`#sec-${id}`}
            className="shrink-0 rounded-full px-3 py-1.5 text-sand/80 hover:bg-white/10 hover:text-white"
          >
            {label}
          </a>
        ))}
      </nav>
    </div>
  );
}

function suggestLabel(used: string[]): string {
  for (let c = 65; c <= 90; c++) {
    const l = String.fromCharCode(c);
    if (!used.includes(l)) return l;
  }
  return "";
}
