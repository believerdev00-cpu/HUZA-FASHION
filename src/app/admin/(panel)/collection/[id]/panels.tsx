"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import type { ActionResult } from "@/lib/admin/admin-action";
import type { TemplateFields } from "@/lib/collection/templates";
import { ButtonForm, inputClass, Result, Submit } from "../../form-bits";
import {
  addPhotoAction,
  addSetAction,
  addSetFromRequestAction,
  adjustStockAction,
  deleteOutfitAction,
  deletePhotoAction,
  movePhotoAction,
  photoAltAction,
  photoSlotAction,
  updateSetAction,
} from "../actions";

// ─── Photos ─────────────────────────────────────────────────────────────

type Photo = { id: string; alt: string; url: string | null };

export function PhotoList({ photos }: { photos: Photo[] }) {
  if (photos.length === 0) return <p className="mt-3 text-muted">No photos yet.</p>;
  return (
    <ul className="mt-3 grid gap-3 sm:grid-cols-2">
      {photos.map((p, i) => (
        <li key={p.id} className="grid gap-2 rounded-md border border-border p-2">
          <div className="relative aspect-[3/4] overflow-hidden rounded bg-border/60">
            {p.url ? (
              // eslint-disable-next-line @next/next/no-img-element -- admin preview of a Collection photo
              <img src={p.url} alt={p.alt} className="size-full object-cover" />
            ) : (
              <span className="flex size-full items-center justify-center text-sm text-muted">Storage not set up</span>
            )}
            {i === 0 && <span className="absolute top-2 left-2 rounded bg-black/70 px-2 py-0.5 text-xs text-white">Main photo</span>}
          </div>
          <AltForm photo={p} />
          <div className="flex flex-wrap gap-2">
            {i > 0 && (
              <ButtonForm action={movePhotoAction} fields={{ photoId: p.id, direction: "up" }}>
                ← Earlier
              </ButtonForm>
            )}
            {i < photos.length - 1 && (
              <ButtonForm action={movePhotoAction} fields={{ photoId: p.id, direction: "down" }}>
                Later →
              </ButtonForm>
            )}
            <ButtonForm action={deletePhotoAction} fields={{ photoId: p.id }} tone="danger" pendingText="Removing…">
              Remove
            </ButtonForm>
          </div>
        </li>
      ))}
    </ul>
  );
}

function AltForm({ photo }: { photo: Photo }) {
  const [state, action] = useActionState<ActionResult, FormData>(photoAltAction, {});
  return (
    <form action={action} className="grid gap-1">
      <input type="hidden" name="photoId" value={photo.id} />
      <label className="grid gap-1 text-sm">
        <span className="font-medium">Description (read aloud to blind clients)</span>
        <div className="flex gap-2">
          <input name="alt" defaultValue={photo.alt} maxLength={200} required className={inputClass + " py-2"} />
          <Submit tone="plain" small>
            Save
          </Submit>
        </div>
      </label>
      {state.error && <p className="text-sm text-red-800">{state.error}</p>}
      {state.ok && <p className="text-sm text-green-800">✓ {state.ok}</p>}
    </form>
  );
}

type Upload = { key: string; name: string; status: "uploading" | "done" | "error"; message?: string };
const ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif";
const MAX_BYTES = 10 * 1024 * 1024;

export function PhotoUploader({ outfitId, room }: { outfitId: string; room: number }) {
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [alt, setAlt] = useState("");
  const [, startTransition] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);
  const busy = uploads.some((u) => u.status === "uploading");

  async function addFiles(files: FileList | null) {
    if (!files) return;
    for (const file of [...files].slice(0, room)) {
      const key = crypto.randomUUID();
      const set = (patch: Partial<Upload>) => setUploads((l) => l.map((u) => (u.key === key ? { ...u, ...patch } : u)));
      setUploads((l) => [...l, { key, name: file.name, status: "uploading" }]);
      if (file.size > MAX_BYTES) {
        set({ status: "error", message: "Larger than 10 MB" });
        continue;
      }
      try {
        const slot = await photoSlotAction();
        if ("error" in slot) throw new Error(slot.error);
        const put = await fetch(slot.signedUrl, {
          method: "PUT",
          headers: { "content-type": file.type || "application/octet-stream", "x-upsert": "false" },
          body: file,
        });
        if (!put.ok) throw new Error("Upload failed");
        const result = await new Promise<ActionResult>((resolve) =>
          startTransition(async () => resolve(await addPhotoAction(outfitId, slot.path, alt))),
        );
        if (result.error) throw new Error(result.error);
        set({ status: "done" });
      } catch (e) {
        set({ status: "error", message: e instanceof Error && e.message !== "Failed to fetch" ? e.message : "Upload failed. Check the connection." });
      }
    }
    if (fileInput.current) fileInput.current.value = "";
  }

  return (
    <div className="mt-4 grid gap-3 rounded-md border border-dashed border-border p-3">
      <label className="grid gap-1 text-sm">
        <span className="font-medium">Description for the new photos (optional)</span>
        <input value={alt} onChange={(e) => setAlt(e.target.value)} maxLength={200} className={inputClass} placeholder="e.g. Front view, blue kitenge" />
      </label>
      <label className={"cursor-pointer justify-self-start rounded-md bg-brand px-4 py-3 font-semibold text-brand-foreground " + (busy ? "opacity-60" : "")}>
        {busy ? "Uploading…" : "Add photos"}
        <input ref={fileInput} type="file" accept={ACCEPT} multiple disabled={busy} className="sr-only" onChange={(e) => addFiles(e.target.files)} />
      </label>
      <p className="text-xs text-muted">JPEG, PNG, WebP or iPhone photos, up to 10 MB. Location and camera details are removed.</p>
      {uploads.length > 0 && (
        <ul className="grid gap-1 text-sm" aria-live="polite">
          {uploads.map((u) => (
            <li key={u.key} className={u.status === "error" ? "text-red-800" : u.status === "done" ? "text-green-800" : "text-muted"}>
              {u.name}: {u.status === "uploading" ? "uploading…" : u.status === "done" ? "✓ added" : u.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ─── Sizes ──────────────────────────────────────────────────────────────

function MeasurementInputs({ fields, values }: { fields: TemplateFields; values?: Record<string, number> }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {fields.map((f) => (
        <label key={f.key} className="grid gap-1">
          <span className="text-sm font-medium">{f.label} (cm)</span>
          <input name={`m_${f.key}`} required inputMode="decimal" defaultValue={values?.[f.key] ?? ""} className={inputClass} />
        </label>
      ))}
    </div>
  );
}

export function SetForm({ outfitId, fields, suggestedLabel }: { outfitId: string; fields: TemplateFields; suggestedLabel: string }) {
  const [formKey, setFormKey] = useState(0);
  const [state, action] = useActionState<ActionResult, FormData>(async (prev, fd) => {
    const r = await addSetAction(prev, fd);
    if (r.ok) setFormKey((k) => k + 1);
    return r;
  }, {});
  return (
    <form key={formKey} action={action} className="grid gap-3">
      <input type="hidden" name="outfitId" value={outfitId} />
      <div className="grid grid-cols-2 gap-3">
        <label className="grid gap-1">
          <span className="font-medium">Size name</span>
          <input name="label" required maxLength={10} defaultValue={suggestedLabel} className={inputClass} placeholder="A, B, M…" />
        </label>
        <label className="grid gap-1">
          <span className="font-medium">Pieces ready</span>
          <input name="stock" inputMode="numeric" defaultValue="0" className={inputClass} />
        </label>
      </div>
      <MeasurementInputs fields={fields} />
      <Result state={state} />
      <div>
        <Submit>Add size</Submit>
      </div>
    </form>
  );
}

export function EditSet({ set, fields }: { set: { id: string; label: string; measurements: Record<string, number> }; fields: TemplateFields }) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState<ActionResult, FormData>(async (prev, fd) => {
    const r = await updateSetAction(prev, fd);
    if (r.ok) setOpen(false);
    return r;
  }, {});
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-2 text-sm underline underline-offset-4">
        Change measurements
      </button>
    );
  }
  return (
    <form action={action} className="mt-3 grid gap-3">
      <input type="hidden" name="setId" value={set.id} />
      <label className="grid gap-1">
        <span className="font-medium">Size name</span>
        <input name="label" required maxLength={10} defaultValue={set.label} className={inputClass} />
      </label>
      <MeasurementInputs fields={fields} values={set.measurements} />
      <Result state={state} />
      <div className="flex gap-3">
        <Submit>Save size</Submit>
        <button type="button" onClick={() => setOpen(false)} className="text-sm text-muted underline underline-offset-4">
          Cancel
        </button>
      </div>
    </form>
  );
}

export function StockForm({ setId, label }: { setId: string; label: string }) {
  const [formKey, setFormKey] = useState(0);
  const [state, action] = useActionState<ActionResult, FormData>(async (prev, fd) => {
    const r = await adjustStockAction(prev, fd);
    if (r.ok) setFormKey((k) => k + 1);
    return r;
  }, {});
  return (
    <form key={formKey} action={action} className="mt-3 grid gap-2">
      <input type="hidden" name="setId" value={setId} />
      <fieldset className="flex flex-wrap items-end gap-2">
        <legend className="sr-only">Change the pieces of size {label}</legend>
        <label className="grid gap-1">
          <span className="text-sm font-medium">Pieces</span>
          <input name="pieces" required inputMode="numeric" defaultValue="1" className={inputClass + " w-20 py-2"} />
        </label>
        <label className="grid min-w-40 flex-1 gap-1">
          <span className="text-sm font-medium">Why (optional)</span>
          <input name="reason" maxLength={100} className={inputClass + " py-2"} placeholder="Sewn, damaged, sold in the shop…" />
        </label>
        <button name="direction" value="add" className="rounded-md bg-brand px-3 py-2.5 text-sm font-semibold text-brand-foreground">
          + Add
        </button>
        <button name="direction" value="remove" className="rounded-md border border-border px-3 py-2.5 text-sm font-semibold">
          − Remove
        </button>
      </fieldset>
      {state.error && <p role="alert" className="text-sm text-red-800">{state.error}</p>}
      {state.ok && <p role="status" className="text-sm text-green-800">✓ {state.ok}</p>}
    </form>
  );
}

export function AddFromRequest({ groupId, suggestedLabel }: { groupId: string; suggestedLabel: string }) {
  const [state, action] = useActionState<ActionResult, FormData>(addSetFromRequestAction, {});
  return (
    <form action={action} className="mt-2 grid gap-2">
      <input type="hidden" name="groupId" value={groupId} />
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1">
          <span className="text-sm font-medium">New size name</span>
          <input name="label" required maxLength={10} defaultValue={suggestedLabel} className={inputClass + " w-24 py-2"} />
        </label>
        <Submit tone="plain" small>
          Add as a new size
        </Submit>
      </div>
      {state.error && <p role="alert" className="text-sm text-red-800">{state.error}</p>}
    </form>
  );
}

// ─── Delete ─────────────────────────────────────────────────────────────

export function DeleteOutfit({ id, name }: { id: string; name: string }) {
  const [state, action] = useActionState<ActionResult, FormData>(deleteOutfitAction, {});
  return (
    <form action={action} className="mt-2 grid gap-3">
      <input type="hidden" name="id" value={id} />
      <p className="text-muted">Never ordered, so it can be deleted with its photos and sizes. This can&apos;t be undone.</p>
      <label className="flex items-center gap-3">
        <input type="checkbox" name="confirm" value="yes" required className="size-5" />
        Yes, delete “{name}”
      </label>
      {state.error && <p role="alert" className="text-sm text-red-800">{state.error}</p>}
      <div>
        <Submit tone="danger" pendingText="Deleting…">
          Delete outfit
        </Submit>
      </div>
    </form>
  );
}

