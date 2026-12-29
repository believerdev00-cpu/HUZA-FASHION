"use client";

import { useActionState, useState } from "react";
import { inputClass, Result, Submit } from "../../form-bits";
import { editSimpleOutfitAction } from "../actions";

/** Edit an outfit added with the simple form: title, short description, price, home page. */
export function SimpleDetailsForm({
  outfit,
  maxDescription,
}: {
  outfit: { id: string; name: string; description: string; priceRwf: number; featured: boolean };
  maxDescription: number;
}) {
  const [state, action] = useActionState(editSimpleOutfitAction, {});
  const [description, setDescription] = useState(outfit.description);
  return (
    <form action={action} className="grid gap-5">
      <input type="hidden" name="id" value={outfit.id} />
      <label className="grid gap-1">
        <span className="font-semibold">Title</span>
        <input name="name" defaultValue={outfit.name} maxLength={120} className={inputClass} />
        <span className="text-xs text-muted">Leave empty to use the first words of the description.</span>
      </label>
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
        />
        <span className="text-xs text-muted">
          {description.length}/{maxDescription}
        </span>
      </label>
      <label className="grid gap-1 sm:max-w-xs">
        <span className="font-semibold">Price (RWF)</span>
        <input name="priceRwf" required inputMode="numeric" defaultValue={String(outfit.priceRwf)} className={inputClass} />
      </label>
      <label className="flex items-start gap-3 rounded-md border border-border p-3">
        <input type="checkbox" name="featured" defaultChecked={outfit.featured} className="mt-1 size-4" />
        <span className="font-medium">Also show it on the home page</span>
      </label>
      <Result state={state} />
      <div>
        <Submit>Save changes</Submit>
      </div>
    </form>
  );
}
