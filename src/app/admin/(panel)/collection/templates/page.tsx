import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth/admin";
import { listOccasions } from "@/lib/collection/occasions";
import { listTemplates } from "@/lib/collection/templates";
import { ButtonForm } from "../../form-bits";
import { deleteOccasionAction, deleteTemplateAction } from "./actions";
import { OccasionForm, TemplateForm } from "./forms";

export const metadata: Metadata = { title: "Templates & occasions" };

export default function TemplatesPage() {
  return (
    <Suspense fallback={<p className="text-muted">Loading…</p>}>
      <Templates />
    </Suspense>
  );
}

async function Templates() {
  await connection();
  await requireAdmin();
  const [templates, occasions] = await Promise.all([listTemplates(), listOccasions()]);
  const current = templates.filter((t) => !t.retired);
  const old = templates.filter((t) => t.retired);

  return (
    <>
      <Link href="/admin/collection" className="text-sm text-muted">
        ← Collection
      </Link>
      <h1 className="mt-2 font-semibold">Templates &amp; occasions</h1>

      <section aria-labelledby="templates" className="mt-6">
        <h2 id="templates" className="text-lg font-semibold">
          Measurement templates
        </h2>
        <p className="mt-1 text-muted">
          Which measurements an outfit type uses: clients fill them in for made-to-measure orders and Find my fit, and each ready-made size lists
          them.
        </p>
        <ul className="mt-4 grid gap-3">
          {current.map((t) => (
            <li key={t.id} className="rounded-2xl border border-border bg-surface shadow-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-semibold">
                    {t.name}
                    {t.version > 1 && <span className="font-normal text-muted"> · version {t.version}</span>}
                  </p>
                  <p className="text-sm text-muted">{t.fields.map((f) => f.label).join(" · ")}</p>
                  <p className="text-sm text-muted">
                    {t._count.outfits} {t._count.outfits === 1 ? "outfit" : "outfits"}
                  </p>
                </div>
                {t._count.outfits === 0 && (
                  <ButtonForm action={deleteTemplateAction} fields={{ id: t.id }} tone="danger">
                    Delete
                  </ButtonForm>
                )}
              </div>
              <details className="mt-3">
                <summary className="cursor-pointer text-sm font-medium underline underline-offset-4">Change measurements</summary>
                <div className="mt-3">
                  <TemplateForm template={{ id: t.id, name: t.name, fields: t.fields }} inUse={t._count.outfits} />
                </div>
              </details>
            </li>
          ))}
        </ul>
        {old.length > 0 && (
          <details className="mt-3 rounded-2xl border border-border bg-surface shadow-card p-4">
            <summary className="cursor-pointer font-medium">Older versions ({old.length})</summary>
            <ul className="mt-2 grid gap-2 text-sm">
              {old.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {t.name} version {t.version}: {t.fields.map((f) => f.label).join(" · ")} — {t._count.outfits}{" "}
                    {t._count.outfits === 1 ? "outfit" : "outfits"}
                  </span>
                  {t._count.outfits === 0 && (
                    <ButtonForm action={deleteTemplateAction} fields={{ id: t.id }} tone="danger">
                      Delete
                    </ButtonForm>
                  )}
                </li>
              ))}
            </ul>
          </details>
        )}
        <div className="mt-4 rounded-2xl border border-border bg-surface shadow-card p-4">
          <h3 className="mb-3 font-semibold">Add a template</h3>
          <TemplateForm />
        </div>
      </section>

      <section aria-labelledby="occasions" className="mt-10">
        <h2 id="occasions" className="text-lg font-semibold">
          Occasions
        </h2>
        <p className="mt-1 text-muted">Clients can filter the Collection by occasion. Deleting one only removes the tag from its outfits.</p>
        <ul className="mt-4 grid gap-3">
          {occasions.map((o) => (
            <li key={o.id} className="flex flex-wrap items-start justify-between gap-2 rounded-2xl border border-border bg-surface shadow-card p-3">
              <div className="grid gap-1">
                <OccasionForm occasion={{ id: o.id, name: o.name }} />
                <span className="text-sm text-muted">
                  {o._count.outfits} {o._count.outfits === 1 ? "outfit" : "outfits"}
                </span>
              </div>
              <ButtonForm action={deleteOccasionAction} fields={{ id: o.id }} tone="danger">
                Delete
              </ButtonForm>
            </li>
          ))}
        </ul>
        <div className="mt-4 rounded-2xl border border-border bg-surface shadow-card p-4">
          <h3 className="mb-2 font-semibold">Add an occasion</h3>
          <OccasionForm />
        </div>
      </section>
    </>
  );
}
