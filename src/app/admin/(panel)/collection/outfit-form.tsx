"use client";

import { useActionState, useState } from "react";
import type { ActionResult } from "@/lib/admin/admin-action";
import { slugify } from "@/lib/collection/slug";
import { inputClass, Result, Submit } from "../form-bits";
import { saveOutfitAction } from "./actions";

type Outfit = {
  id: string;
  name: string;
  slug: string;
  description: string;
  fabric: string;
  audience: "WOMEN" | "MEN" | "CHILDREN";
  priceRwf: number;
  templateId: string;
  occasionIds: string[];
  featured: boolean;
  sortOrder: number;
};

type Options = {
  templates: { id: string; name: string; version: number; retired: boolean }[];
  occasions: { id: string; name: string }[];
};

/** Add an outfit (no `outfit`) or edit one. */
export function OutfitForm({ outfit, options, templateLocked = false }: { outfit?: Outfit; options: Options; templateLocked?: boolean }) {
  const [state, action] = useActionState<ActionResult, FormData>(saveOutfitAction, {});
  const [name, setName] = useState(outfit?.name ?? "");
  const [slug, setSlug] = useState(outfit?.slug ?? "");
  const shownSlug = slug || slugify(name);
  const versions = new Map<string, number>();
  for (const t of options.templates) versions.set(t.name, (versions.get(t.name) ?? 0) + 1);

  return (
    <form action={action} className="grid gap-4">
      {outfit && <input type="hidden" name="id" value={outfit.id} />}
      <label className="grid gap-1">
        <span className="font-medium">Name</span>
        <input name="name" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} className={inputClass} placeholder="Kitenge Wrap Dress" />
      </label>
      <label className="grid gap-1">
        <span className="font-medium">Web address</span>
        <span className="text-sm text-muted">
          /collection/<strong>{shownSlug || "…"}</strong>
          {outfit && " · changing it breaks links already shared"}
        </span>
        <input
          name="slug"
          maxLength={80}
          value={slug}
          onChange={(e) => setSlug(e.target.value.toLowerCase())}
          className={inputClass}
          placeholder={outfit ? undefined : "Leave empty: made from the name"}
          pattern="[a-z0-9]+(-[a-z0-9]+)*"
        />
      </label>
      <label className="grid gap-1">
        <span className="font-medium">Description</span>
        <textarea name="description" rows={3} maxLength={2000} defaultValue={outfit?.description} className={inputClass} />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="grid gap-1">
          <span className="font-medium">Fabric</span>
          <input name="fabric" maxLength={120} defaultValue={outfit?.fabric} className={inputClass} placeholder="Cotton kitenge" />
        </label>
        <label className="grid gap-1">
          <span className="font-medium">Price (RWF)</span>
          <input name="priceRwf" required inputMode="numeric" defaultValue={outfit?.priceRwf ?? ""} className={inputClass} placeholder="45000" />
        </label>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="grid gap-1">
          <span className="font-medium">For</span>
          <select name="audience" defaultValue={outfit?.audience ?? "WOMEN"} className={inputClass}>
            <option value="WOMEN">Women</option>
            <option value="MEN">Men</option>
            <option value="CHILDREN">Children</option>
          </select>
        </label>
        <label className="grid gap-1">
          <span className="font-medium">Measurement template</span>
          {templateLocked && outfit ? (
            <>
              <input type="hidden" name="templateId" value={outfit.templateId} />
              <span className="rounded-md border border-border px-3 py-3 text-muted">
                {nameOf(options, outfit.templateId)} · fixed: the outfit has sizes
              </span>
            </>
          ) : (
            <select name="templateId" required defaultValue={outfit?.templateId ?? ""} className={inputClass}>
              <option value="" disabled>
                Choose…
              </option>
              {options.templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                  {versions.get(t.name)! > 1 || t.version > 1 ? ` (version ${t.version}${t.retired ? ", old" : ""})` : ""}
                </option>
              ))}
            </select>
          )}
        </label>
      </div>
      {options.occasions.length > 0 && (
        <fieldset className="grid gap-2">
          <legend className="mb-1 font-medium">Occasions</legend>
          <div className="flex flex-wrap gap-2">
            {options.occasions.map((o) => (
              <label key={o.id} className="flex items-center gap-2 rounded-md border border-border px-3 py-2">
                <input type="checkbox" name="occasionIds" value={o.id} defaultChecked={outfit?.occasionIds.includes(o.id)} className="size-5" />
                {o.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex items-center gap-3 rounded-md border border-border px-3 py-3">
          <input type="checkbox" name="featured" defaultChecked={outfit?.featured} className="size-5" />
          Show on the Home page
        </label>
        <label className="grid gap-1">
          <span className="font-medium">Position</span>
          <span className="text-sm text-muted">Smaller numbers come first in the Collection.</span>
          <input name="sortOrder" inputMode="numeric" defaultValue={outfit?.sortOrder ?? 0} className={inputClass} />
        </label>
      </div>
      <Result state={state} />
      <div>
        <Submit>{outfit ? "Save changes" : "Add outfit"}</Submit>
      </div>
    </form>
  );
}

function nameOf(options: Options, id: string) {
  const t = options.templates.find((x) => x.id === id);
  return t ? `${t.name}${t.version > 1 ? ` (version ${t.version})` : ""}` : "Template";
}
