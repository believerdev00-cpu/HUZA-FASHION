"use client";

import { useActionState, useRef, useState } from "react";
import { placeOrderAction, type FormState } from "../order/actions";
import { ContactFields, Field, FormError, inputClass, SubmitButton, type Zone } from "../order/form-parts";

// Photos go straight from the phone to private storage through a one-time
// signed URL (/api/uploads/custom-design). The form then sends only the
// staging paths; the server checks each photo, strips its metadata (GPS,
// phone model...) and re-encodes it when the order is placed.

type Photo = { key: string; name: string; preview: string; path: string | null; error: string | null };

const ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif";
const MAX_BYTES = 10 * 1024 * 1024;

export function CustomOrderForm({
  zones,
  depositPercent,
  retentionDays,
  maxPhotos,
}: {
  zones: Zone[];
  depositPercent: number;
  retentionDays: number;
  maxPhotos: number;
}) {
  const [state, action] = useActionState<FormState, FormData>(placeOrderAction, {});
  const [photos, setPhotos] = useState<Photo[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const uploading = photos.some((p) => !p.path && !p.error);
  const ready = photos.filter((p) => p.path);

  async function addFiles(files: FileList | null) {
    if (!files) return;
    const room = maxPhotos - photos.length;
    for (const file of [...files].slice(0, Math.max(0, room))) {
      const key = crypto.randomUUID();
      const isHeic = /hei[cf]$/i.test(file.name) || /hei[cf]/.test(file.type);
      const photo: Photo = { key, name: file.name, preview: isHeic ? "" : URL.createObjectURL(file), path: null, error: null };
      setPhotos((list) => [...list, photo]);
      const done = (patch: Partial<Photo>) => setPhotos((list) => list.map((p) => (p.key === key ? { ...p, ...patch } : p)));

      if (file.size > MAX_BYTES) {
        done({ error: "Larger than 10 MB" });
        continue;
      }
      try {
        const slotRes = await fetch("/api/uploads/custom-design", { method: "POST" });
        const slot = await slotRes.json();
        if (!slotRes.ok) throw new Error(slot.error ?? "Upload not available");
        const put = await fetch(slot.signedUrl, {
          method: "PUT",
          headers: { "content-type": file.type || "application/octet-stream", "x-upsert": "false" },
          body: file,
        });
        if (!put.ok) throw new Error("Upload failed");
        done({ path: slot.path });
      } catch (e) {
        done({ error: e instanceof Error && e.message !== "Failed to fetch" ? e.message : "Upload failed. Check your connection." });
      }
    }
    if (fileInput.current) fileInput.current.value = "";
  }

  function remove(key: string) {
    setPhotos((list) => {
      const p = list.find((x) => x.key === key);
      if (p?.preview) URL.revokeObjectURL(p.preview);
      return list.filter((x) => x.key !== key);
    });
  }

  return (
    <form action={action} className="mt-6 grid gap-8" noValidate>
      <input type="hidden" name="type" value="CUSTOM_DESIGN" />
      {ready.map((p) => (
        <input key={p.key} type="hidden" name="photoPath" value={p.path!} />
      ))}

      <fieldset className="grid gap-4">
        <legend className="mb-1 font-semibold">Your design</legend>
        <div className="grid gap-2">
          <span className="text-sm font-medium" id="photos-label">
            Photos ({photos.length}/{maxPhotos})
          </span>
          <p className="text-xs text-muted">A drawing, a picture you saw, or the fabric you want. JPEG, PNG, WebP or iPhone photos, up to 10 MB.</p>
          {photos.length > 0 && (
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5" aria-labelledby="photos-label">
              {photos.map((p) => (
                <li key={p.key} className="relative aspect-square overflow-hidden rounded-md border border-border bg-surface text-xs">
                  {p.preview ? (
                    // eslint-disable-next-line @next/next/no-img-element -- local preview of the client's own file
                    <img src={p.preview} alt={p.name} className="size-full object-cover" />
                  ) : (
                    <span className="flex size-full items-center justify-center p-1 text-center break-all text-muted">{p.name}</span>
                  )}
                  <span className="absolute inset-x-0 bottom-0 bg-black/60 px-1 py-0.5 text-white">
                    {p.error ?? (p.path ? "Ready" : "Uploading…")}
                  </span>
                  <button
                    type="button"
                    onClick={() => remove(p.key)}
                    aria-label={`Remove ${p.name}`}
                    className="absolute top-1 right-1 rounded-full bg-black/60 px-2 text-white"
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
          {photos.length < maxPhotos && (
            <label className="btn-outline min-h-11 cursor-pointer justify-self-start border-border bg-surface px-5 py-2 hover:border-brand hover:text-brand">
              Add photos
              <input ref={fileInput} type="file" accept={ACCEPT} multiple className="sr-only" onChange={(e) => addFiles(e.target.files)} />
            </label>
          )}
          {state.fieldErrors?.photos && <p className="text-sm text-red-700">{state.fieldErrors.photos}</p>}
        </div>

        <Field
          name="description"
          label="Describe what you want"
          hint="The occasion, colours, fabric, and your measurements if you know them. Huza will ask for anything missing."
          state={state}
        >
          {(p) => <textarea {...p} required rows={5} minLength={10} maxLength={1000} className={inputClass} />}
        </Field>
      </fieldset>

      <ContactFields state={state} zones={zones} retentionDays={retentionDays} />

      <p className="rounded-2xl border border-border bg-surface shadow-[var(--shadow-card)] p-4 text-sm text-muted">
        Nothing is paid now. Huza looks at your design and sends you a price on your tracking page. If you accept it, sewing
        starts after a {depositPercent}% deposit; you pay the rest on delivery.
      </p>

      <FormError state={state} />
      <SubmitButton pendingText="Sending your design…" disabled={uploading || ready.length === 0}>
        {uploading ? "Waiting for photos…" : ready.length === 0 ? "Add at least one photo" : "Send my design"}
      </SubmitButton>
    </form>
  );
}
