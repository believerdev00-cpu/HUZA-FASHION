"use client";

import { useActionState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import type { ActionResult } from "@/lib/admin/admin-action";

// Small shared pieces for admin forms (client components).

export const inputClass =
  "w-full rounded-md border border-border bg-surface px-3 py-3 text-base outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";

export type Action = (prev: ActionResult, fd: FormData) => Promise<ActionResult>;

export function Submit({
  children,
  tone = "brand",
  pendingText = "Saving…",
  small = false,
}: {
  children: ReactNode;
  tone?: "brand" | "plain" | "danger";
  pendingText?: string;
  small?: boolean;
}) {
  const { pending } = useFormStatus();
  const look =
    tone === "brand"
      ? "bg-brand text-brand-foreground"
      : tone === "danger"
        ? "border border-red-300 bg-red-50 text-red-800"
        : "border border-border bg-surface";
  return (
    <button type="submit" disabled={pending} className={`rounded-md font-semibold disabled:opacity-60 ${small ? "px-3 py-2 text-sm" : "px-5 py-3"} ${look}`}>
      {pending ? pendingText : children}
    </button>
  );
}

export function Result({ state }: { state: ActionResult }) {
  if (state.error) return <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-red-800">{state.error}</p>;
  if (state.ok) return <p role="status" className="rounded-md border border-green-300 bg-green-50 p-3 text-green-900">✓ {state.ok}</p>;
  return null;
}

/** One button that posts a few hidden values, with its own message line. */
export function ButtonForm({
  action,
  fields,
  children,
  tone = "plain",
  pendingText,
  showOk = false,
}: {
  action: Action;
  fields: Record<string, string>;
  children: ReactNode;
  tone?: "brand" | "plain" | "danger";
  pendingText?: string;
  showOk?: boolean;
}) {
  const [state, formAction] = useActionState<ActionResult, FormData>(action, {});
  return (
    <form action={formAction} className="grid justify-items-start gap-1">
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <Submit tone={tone} small pendingText={pendingText ?? "…"}>
        {children}
      </Submit>
      {state.error && (
        <p role="alert" className="text-sm text-red-800">
          {state.error}
        </p>
      )}
      {showOk && state.ok && (
        <p role="status" className="text-sm text-green-800">
          ✓ {state.ok}
        </p>
      )}
    </form>
  );
}
