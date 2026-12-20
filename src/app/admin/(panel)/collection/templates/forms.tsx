"use client";

import { useActionState, useState } from "react";
import type { ActionResult } from "@/lib/admin/admin-action";
import { inputClass, Result, Submit } from "../../form-bits";
import { saveOccasionAction, saveTemplateAction } from "./actions";

type Row = { id: string; key: string; label: string };

/** New template (no `template`) or edit one. Existing measurements keep their internal key. */
export function TemplateForm({ template, inUse = 0 }: { template?: { id: string; name: string; fields: { key: string; label: string }[] }; inUse?: number }) {
  const start = (): Row[] =>
    template ? template.fields.map((f) => ({ id: crypto.randomUUID(), ...f })) : [{ id: crypto.randomUUID(), key: "", label: "" }];
  const [rows, setRows] = useState<Row[]>(start);
  const [formKey, setFormKey] = useState(0);
  const [state, action] = useActionState<ActionResult, FormData>(async (prev, fd) => {
    const r = await saveTemplateAction(prev, fd);
    if (r.ok && !template) {
      setRows([{ id: crypto.randomUUID(), key: "", label: "" }]);
      setFormKey((k) => k + 1);
    }
    return r;
  }, {});
  const move = (i: number, d: -1 | 1) =>
    setRows((l) => {
      const n = [...l];
      [n[i], n[i + d]] = [n[i + d]!, n[i]!];
      return n;
    });

  return (
    <form key={formKey} action={action} className="grid gap-3">
      {template ? (
        <input type="hidden" name="id" value={template.id} />
      ) : (
        <label className="grid gap-1">
          <span className="font-medium">Name</span>
          <input name="name" required maxLength={40} className={inputClass} placeholder="Dress, Shirt, Skirt…" />
        </label>
      )}
      <fieldset className="grid gap-2">
        <legend className="mb-1 font-medium">Measurements (cm), in the order clients fill them in</legend>
        {rows.map((r, i) => (
          <div key={r.id} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="fieldKey" value={r.key} />
            <input
              name="fieldLabel"
              aria-label={`Measurement ${i + 1}`}
              value={r.label}
              maxLength={40}
              onChange={(e) => setRows((l) => l.map((x) => (x.id === r.id ? { ...x, label: e.target.value } : x)))}
              className={inputClass + " min-w-40 flex-1 py-2"}
              placeholder="e.g. Bust"
            />
            <button type="button" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up" className="rounded-md border border-border px-3 py-2 disabled:opacity-40">
              ↑
            </button>
            <button type="button" disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label="Move down" className="rounded-md border border-border px-3 py-2 disabled:opacity-40">
              ↓
            </button>
            <button
              type="button"
              disabled={rows.length === 1}
              onClick={() => setRows((l) => l.filter((x) => x.id !== r.id))}
              aria-label={`Remove ${r.label || "measurement"}`}
              className="rounded-md border border-border px-3 py-2 disabled:opacity-40"
            >
              ×
            </button>
          </div>
        ))}
        {rows.length < 20 && (
          <button
            type="button"
            onClick={() => setRows((l) => [...l, { id: crypto.randomUUID(), key: "", label: "" }])}
            className="justify-self-start rounded-md border border-border px-3 py-2 text-sm font-medium"
          >
            + Add a measurement
          </button>
        )}
      </fieldset>
      {template && inUse > 0 && (
        <p className="text-sm text-muted">
          {inUse} {inUse === 1 ? "outfit uses" : "outfits use"} this template, so saving creates a new version for new outfits. Those outfits keep
          this version and their sizes.
        </p>
      )}
      <Result state={state} />
      <div>
        <Submit>{template ? "Save template" : "Add template"}</Submit>
      </div>
    </form>
  );
}

export function OccasionForm({ occasion }: { occasion?: { id: string; name: string } }) {
  const [formKey, setFormKey] = useState(0);
  const [state, action] = useActionState<ActionResult, FormData>(async (prev, fd) => {
    const r = await saveOccasionAction(prev, fd);
    if (r.ok && !occasion) setFormKey((k) => k + 1);
    return r;
  }, {});
  return (
    <form key={formKey} action={action} className="grid gap-1">
      {occasion && <input type="hidden" name="id" value={occasion.id} />}
      <div className="flex gap-2">
        <input
          name="name"
          required
          maxLength={40}
          defaultValue={occasion?.name}
          aria-label={occasion ? `Rename ${occasion.name}` : "New occasion"}
          className={inputClass + " py-2"}
          placeholder="e.g. Graduation"
        />
        <Submit tone={occasion ? "plain" : "brand"} small>
          {occasion ? "Rename" : "Add"}
        </Submit>
      </div>
      {state.error && <p role="alert" className="text-sm text-red-800">{state.error}</p>}
      {state.ok && <p role="status" className="text-sm text-green-800">✓ {state.ok}</p>}
    </form>
  );
}
