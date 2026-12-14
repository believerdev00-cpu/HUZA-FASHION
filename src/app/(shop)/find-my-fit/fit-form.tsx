"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { isValidCm, type FitField, type FitProfile } from "@/lib/collection/fit";
import { useFitProfile } from "@/components/use-fit-profile";
import { measureHint } from "@/lib/collection/measure-hints";

type Template = { name: string; fields: FitField[] };

// PRIVACY: this form has no action and never submits to the server. On
// submit it only writes to localStorage (see use-fit-profile.ts).

export function FitForm({ templates, fitMarginCm }: { templates: Template[]; fitMarginCm: number }) {
  const { profile, ready, save, clear, hasAny } = useFitProfile();
  const [resetCount, setResetCount] = useState(0);

  if (!ready) return <p className="mt-8 text-muted">Loading…</p>;
  if (templates.length === 0) return <p className="mt-8 text-muted">New outfits are on their way.</p>;

  return (
    <>
      <div className="mt-6 grid gap-2 text-sm">
        <p>
          <strong>Measure your body, not your clothes.</strong> Use a soft tape measure over light clothing, snug but
          not tight. For lengths, measure to where you want the garment to end.
        </p>
        <p className="text-muted">
          Fill in only the garment types you want. A ready size fits when every measurement is within{" "}
          {formatCm(fitMarginCm)} of yours.
        </p>
      </div>
      <div className="mt-6 grid gap-6">
        {templates.map((t) => (
          // Remounted after "Clear" so the inputs empty too.
          <TemplateForm key={`${t.name}:${resetCount}`} template={t} profile={profile} save={save} />
        ))}
      </div>
      <div className="mt-8 flex flex-wrap items-center gap-4">
        <Link href="/collection" className="rounded-md bg-brand px-5 py-3 font-medium text-brand-foreground">
          See what fits me
        </Link>
        {hasAny && (
          <button
            type="button"
            onClick={() => {
              clear();
              setResetCount((n) => n + 1);
            }}
            className="text-sm text-muted underline underline-offset-4"
          >
            Clear all my measurements
          </button>
        )}
      </div>
    </>
  );
}

function TemplateForm({
  template,
  profile,
  save,
}: {
  template: Template;
  profile: FitProfile;
  save: (next: FitProfile) => boolean;
}) {
  const saved = profile[template.name] ?? {};
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(template.fields.map((f) => [f.key, saved[f.key]?.toString() ?? ""])),
  );
  const [status, setStatus] = useState<"idle" | "saved" | "error">("idle");

  const parsed = Object.fromEntries(
    template.fields.map((f) => [f.key, values[f.key]!.trim() === "" ? undefined : Number(values[f.key]!.replace(",", "."))]),
  );
  const invalid = template.fields.filter((f) => parsed[f.key] !== undefined && !isValidCm(parsed[f.key]));
  const complete = template.fields.every((f) => isValidCm(parsed[f.key]));
  const id = `fit-${template.name.replace(/\W+/g, "-").toLowerCase()}`;

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (invalid.length > 0) return;
    const entries = Object.fromEntries(Object.entries(parsed).filter(([, v]) => isValidCm(v))) as Record<string, number>;
    const next = { ...profile };
    if (Object.keys(entries).length > 0) next[template.name] = entries;
    else delete next[template.name];
    setStatus(save(next) ? "saved" : "error");
  }

  return (
    <form onSubmit={onSubmit} aria-labelledby={`${id}-title`} className="rounded-lg border border-border bg-surface p-4">
      <h2 id={`${id}-title`} className="font-semibold">
        {template.name}
        {complete && <span className="ml-2 text-xs font-normal text-brand">Complete</span>}
      </h2>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        {template.fields.map((f) => {
          const bad = invalid.some((x) => x.key === f.key);
          const hint = measureHint(template.name, f.key);
          return (
            <label key={f.key} className="grid content-start gap-1 text-sm">
              <span className="font-medium">{f.label}</span>
              {hint && <span className="text-xs text-muted">{hint}</span>}
              <span className="flex max-w-40 items-center rounded-md border border-border bg-background focus-within:border-foreground">
                <input
                  inputMode="decimal"
                  autoComplete="off"
                  value={values[f.key]}
                  onChange={(e) => {
                    setValues((v) => ({ ...v, [f.key]: e.target.value }));
                    setStatus("idle");
                  }}
                  aria-invalid={bad}
                  className="w-full min-w-0 bg-transparent px-2 py-2 tabular-nums outline-none"
                />
                <span className="pr-2 text-muted">cm</span>
              </span>
            </label>
          );
        })}
      </div>
      {invalid.length > 0 && (
        <p className="mt-2 text-sm text-red-700" role="alert">
          Enter a number between 1 and 300 cm for {invalid.map((f) => f.label.toLowerCase()).join(", ")}.
        </p>
      )}
      <div className="mt-3 flex items-center gap-3">
        <button type="submit" className="rounded-md border border-border px-4 py-2 text-sm font-medium">
          Save on this device
        </button>
        <span className="text-sm text-muted" aria-live="polite">
          {status === "saved" && "Saved."}
          {status === "error" && "Your browser blocked saving (private mode?)."}
        </span>
      </div>
    </form>
  );
}

function formatCm(cm: number) {
  return `${Number.isInteger(cm) ? cm : cm.toFixed(1)} cm`;
}
