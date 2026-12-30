"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { inputClass, Result, Submit } from "../../form-bits";
import { addSimpleOutfitAction, photoSlotAction } from "../actions";

// Add outfit in one step: photos (at most 4), short description,
// price, optional size names and "Show on the home page". No stock count.
// Photos upload as soon as they are chosen (to a private staging area); the
// server cleans them and puts the outfit live when the form is saved.

const ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif";
const MAX_BYTES = 10 * 1024 * 1024;

type Pic = { key: string; preview: string; status: "uploading" | "done" | "error"; path?: string; message?: string };

export function SimpleOutfitForm({ maxPhotos, maxDescription }: { maxPhotos: number; maxDescription: number }) {
  const [state, action] = useActionState(addSimpleOutfitAction, {});
  const [pics, setPics] = useState<Pic[]>([]);
  const [description, setDescription] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const previews = useRef<string[]>([]);
  const uploading = pics.some((p) => p.status === "uploading");
  const room = maxPhotos - pics.length;

  useEffect(() => () => previews.current.forEach((u) => URL.revokeObjectURL(u)), []);

  async function addFiles(files: FileList | null) {
    if (!files) return;
    for (const file of [...files].slice(0, Math.max(room, 0))) {
      const key = crypto.randomUUID();
      const preview = URL.createObjectURL(file);
      previews.current.push(preview);
      const set = (patch: Partial<Pic>) => setPics((l) => l.map((p) => (p.key === key ? { ...p, ...patch } : p)));
      setPics((l) => [...l, { key, preview, status: "uploading" }]);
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
        set({ status: "done", path: slot.path });
      } catch (e) {
        set({ status: "error", message: e instanceof Error && e.message !== "Failed to fetch" ? e.message : "Upload failed. Check the connection." });
      }
    }
    if (fileInput.current) fileInput.current.value = "";
  }


  return (
    <form action={action} className="grid gap-6">
      {/* ── Photos ── */}
      <fieldset className="grid gap-3">
        <legend className="mb-1 font-semibold">
          Photos <span className="font-normal text-muted">({pics.length}/{maxPhotos})</span>
        </legend>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {pics.map((p, i) => (
            <div key={p.key} className="grid gap-1">
              <div className="relative aspect-[3/4] overflow-hidden rounded-md border border-border bg-border/40">
                {/* eslint-disable-next-line @next/next/no-img-element -- a local preview (blob: URL), not a served image */}
                <img src={p.preview} alt="" className="size-full object-cover" />
                {i === 0 && <span className="absolute top-2 left-2 rounded bg-black/70 px-2 py-0.5 text-xs text-white">Main photo</span>}
                {p.status !== "done" && (
                  <span className={"absolute inset-x-0 bottom-0 px-2 py-1 text-xs " + (p.status === "error" ? "bg-red-700 text-white" : "bg-black/60 text-white")}>
                    {p.status === "uploading" ? "Uploading…" : p.message}
                  </span>
                )}
              </div>
              {p.path && <input type="hidden" name="photoPath" value={p.path} />}
              <button
                type="button"
                onClick={() => setPics((l) => l.filter((x) => x.key !== p.key))}
                disabled={p.status === "uploading"}
                className="justify-self-start text-sm text-muted underline underline-offset-4 disabled:opacity-50"
              >
                Remove
              </button>
            </div>
          ))}
          {room > 0 && (
            <label className={"flex aspect-[3/4] cursor-pointer flex-col items-center justify-center gap-1 rounded-md border-2 border-dashed border-border text-center text-sm hover:border-brand " + (uploading ? "opacity-60" : "")}>
              <span className="text-3xl leading-none text-muted" aria-hidden="true">
                +
              </span>
              <span className="font-medium">Add photo</span>
              <input ref={fileInput} type="file" accept={ACCEPT} multiple className="sr-only" onChange={(e) => addFiles(e.target.files)} />
            </label>
          )}
        </div>
        <p className="text-xs text-muted">Up to {maxPhotos} photos. The first is the main photo. JPEG, PNG, WebP or iPhone photos, up to 10 MB; location and camera details are removed.</p>
      </fieldset>

      {/* ── Description, price ── */}

      <label className="grid gap-1">
        <span className="font-semibold">Short description</span>
        <textarea
          name="description"
          required
          rows={3}
          maxLength={maxDescription}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className={inputClass}
          placeholder="e.g. Blue and gold kitenge, knee length, short sleeves."
        />
        <span className="text-xs text-muted">
          {description.length}/{maxDescription} · the first words become the outfit&apos;s title in the shop and the cart. Also read aloud to blind clients, so say what it looks like.
        </span>
      </label>

      <label className="grid gap-1 sm:max-w-xs">
        <span className="font-semibold">Price (RWF)</span>
        <input name="priceRwf" required inputMode="numeric" className={inputClass} placeholder="e.g. 25000" />
      </label>

      {/* ── Sizes (optional) ── */}
      <label className="grid gap-1 sm:max-w-md">
        <span className="font-semibold">
          Sizes <span className="font-normal text-muted">(optional)</span>
        </span>
        <input name="sizes" maxLength={120} className={inputClass} placeholder="e.g. S, M, L, XL" />
        <span className="text-xs text-muted">Separate sizes with commas. Leave empty if the outfit has one size. It never shows as sold out.</span>
      </label>

      {/* ── Where it shows ── */}
      <fieldset className="grid gap-2">
        <legend className="mb-1 font-semibold">Where it shows</legend>
        <p className="text-sm text-muted">It always appears in the Collection.</p>
        <label className="flex items-start gap-3 rounded-md border border-border p-3">
          <input type="checkbox" name="featured" className="mt-1 size-4" />
          <span>
            <span className="font-medium">Also show it on the home page</span>
          </span>
        </label>
      </fieldset>

      <Result state={state} />
      {uploading ? (
        <p className="text-sm text-muted">Wait for the photos to finish uploading…</p>
      ) : (
        <div>
          <Submit pendingText="Adding…">Add to collection</Submit>
        </div>
      )}
    </form>
  );
}
