"use server";

import { updateTag } from "next/cache";
import { runAdminAction, type ActionResult } from "@/lib/admin/admin-action";
import type { AdminRef } from "@/lib/auth/admin";
import { COLLECTION_TAG } from "@/lib/collection/catalog";
import { createOccasion, deleteOccasion, renameOccasion } from "@/lib/collection/occasions";
import { CollectionError, createTemplate, deleteTemplate, editTemplateFields, fieldsFromRows } from "@/lib/collection/templates";

// Measurement templates and occasions. Every action checks the admin login
// on the server (runAdminAction → requireAdmin).

const str = (fd: FormData, key: string) => {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim() : "";
};

async function run(fn: (admin: AdminRef) => Promise<string>): Promise<ActionResult> {
  const result = await runAdminAction(fn);
  if (result.ok) updateTag(COLLECTION_TAG);
  return result;
}

function rows(fd: FormData) {
  const keys = fd.getAll("fieldKey");
  const labels = fd.getAll("fieldLabel");
  if (keys.length !== labels.length) throw new CollectionError("Reload the page and try again.");
  return labels.map((label, i) => ({ key: typeof keys[i] === "string" ? (keys[i] as string) : "", label: typeof label === "string" ? label : "" }));
}

export async function saveTemplateAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (admin) => {
    const fields = fieldsFromRows(rows(fd));
    const id = str(fd, "id");
    if (!id) {
      await createTemplate(str(fd, "name"), fields, admin);
      return "Template added.";
    }
    const r = await editTemplateFields(id, fields, admin);
    return r.newVersion
      ? `Saved as version ${r.version}. New outfits use it; outfits already using the old version keep it.`
      : "Saved.";
  });
}

export async function deleteTemplateAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (admin) => {
    await deleteTemplate(str(fd, "id"), admin);
    return "Template deleted.";
  });
}

export async function saveOccasionAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (admin) => {
    const id = str(fd, "id");
    if (id) {
      await renameOccasion(id, str(fd, "name"), admin);
      return "Renamed.";
    }
    await createOccasion(str(fd, "name"), admin);
    return "Occasion added.";
  });
}

export async function deleteOccasionAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (admin) => {
    await deleteOccasion(str(fd, "id"), admin);
    return "Occasion deleted. Its outfits are untouched.";
  });
}
