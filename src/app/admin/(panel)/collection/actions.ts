"use server";

import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { runAdminAction, type ActionResult } from "@/lib/admin/admin-action";
import { requireAdmin, type AdminRef } from "@/lib/auth/admin";
import { COLLECTION_TAG } from "@/lib/collection/catalog";
import {
  addPhoto,
  addSet,
  addSetFromRequest,
  adjustStock,
  CollectionError,
  createOutfit,
  createPhotoSlot,
  createSimpleOutfit,
  updateSimpleOutfit,
  deleteOutfit,
  deletePhoto,
  deleteSet,
  movePhoto,
  setOutfitStatus,
  setSetActive,
  updateOutfit,
  updatePhotoAlt,
  updateSet,
  type OutfitStatusKey,
} from "@/lib/collection/admin";

// Collection management. Server actions are public endpoints, so EVERY one
// checks the admin login on the server (runAdminAction → requireAdmin), then
// clears the cached Collection so clients see the change at once.

const str = (fd: FormData, key: string) => {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim() : "";
};

async function run(fn: (admin: AdminRef) => Promise<string>): Promise<ActionResult> {
  const result = await runAdminAction(fn);
  if (result.ok) updateTag(COLLECTION_TAG);
  return result;
}

function measurementsFrom(fd: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of fd.entries()) if (k.startsWith("m_") && typeof v === "string") out[k.slice(2)] = v;
  return out;
}

function outfitInput(fd: FormData) {
  return {
    name: str(fd, "name"),
    slug: str(fd, "slug"),
    description: str(fd, "description"),
    fabric: str(fd, "fabric"),
    audience: str(fd, "audience") as "WOMEN",
    priceRwf: str(fd, "priceRwf").replace(/[\s,]/g, ""),
    templateId: str(fd, "templateId"),
    occasionIds: fd.getAll("occasionIds").filter((v): v is string => typeof v === "string"),
    featured: fd.get("featured") === "on",
    sortOrder: str(fd, "sortOrder") || "0",
  };
}

export async function saveOutfitAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  const created = { id: "" };
  const result = await run(async (admin) => {
    if (id) {
      await updateOutfit(id, outfitInput(fd), admin);
      return "Saved.";
    }
    created.id = (await createOutfit(outfitInput(fd), admin)).id;
    return "Outfit added as a draft.";
  });
  if (created.id) redirect(`/admin/collection/${created.id}?added=1`);
  return result;
}

/** The simple Add outfit form: photos, name, short description, price, sizes, Home page. Goes live at once. */
export async function addSimpleOutfitAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  // "S, M, L" (commas or spaces); empty = one size.
  const sizes = str(fd, "sizes").split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
  const created = { id: "" };
  const result = await run(async (admin) => {
    const outfit = await createSimpleOutfit(
      {
        description: str(fd, "description"),
        priceRwf: str(fd, "priceRwf").replace(/[\s,]/g, ""),
        featured: fd.get("featured") === "on",
        sizes,
        photoPaths: fd.getAll("photoPath").map(String).slice(0, 10),
      },
      admin,
    );
    created.id = outfit.id;
    return "Outfit added.";
  });
  if (created.id) redirect(`/admin/collection/${created.id}?added=${fd.get("featured") === "on" ? "home" : "live"}`);
  return result;
}

export async function editSimpleOutfitAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (admin) => {
    await updateSimpleOutfit(
      str(fd, "id"),
      {
        name: str(fd, "name"),
        description: str(fd, "description"),
        priceRwf: str(fd, "priceRwf").replace(/[\s,]/g, ""),
        featured: fd.get("featured") === "on",
      },
      admin,
    );
    return "Saved. Clients see the change now.";
  });
}

export async function setOutfitStatusAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (admin) => {
    const status = str(fd, "status") as OutfitStatusKey;
    await setOutfitStatus(str(fd, "id"), status, admin);
    return status === "PUBLISHED" ? "Published: clients can see it now." : status === "HIDDEN" ? "Hidden from clients." : "Back to draft.";
  });
}

export async function deleteOutfitAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const done = { deleted: false };
  const result = await run(async (admin) => {
    if (str(fd, "confirm") !== "yes") throw new CollectionError("Tick the box to confirm.");
    await deleteOutfit(str(fd, "id"), admin);
    done.deleted = true;
    return "Outfit deleted.";
  });
  if (done.deleted) redirect("/admin/collection?deleted=1");
  return result;
}

export async function addSetAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (admin) => {
    const label = str(fd, "label").toUpperCase();
    await addSet(str(fd, "outfitId"), { label, measurements: measurementsFrom(fd), stock: str(fd, "stock") }, admin);
    return `Size ${label} added.`;
  });
}

export async function updateSetAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (admin) => {
    await updateSet(str(fd, "setId"), { label: str(fd, "label"), measurements: measurementsFrom(fd) }, admin);
    return "Size saved.";
  });
}

export async function adjustStockAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (admin) => {
    const pieces = Number(str(fd, "pieces"));
    if (!Number.isInteger(pieces) || pieces < 1) throw new CollectionError("Enter how many pieces, e.g. 2.");
    const direction = str(fd, "direction");
    if (direction !== "add" && direction !== "remove") throw new CollectionError("Choose add or remove.");
    const now = await adjustStock(str(fd, "setId"), direction === "add" ? pieces : -pieces, str(fd, "reason"), admin);
    return `${direction === "add" ? "Added" : "Removed"} ${pieces}. Now ${now} on sale.`;
  });
}

export async function setSetActiveAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (admin) => {
    const to = str(fd, "active");
    if (to !== "yes" && to !== "no") throw new CollectionError("Unknown change.");
    await setSetActive(str(fd, "setId"), to === "yes", admin);
    return to === "yes" ? "Size switched on." : "Size switched off: clients no longer see it.";
  });
}

export async function deleteSetAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (admin) => {
    await deleteSet(str(fd, "setId"), admin);
    return "Size deleted.";
  });
}

export async function addSetFromRequestAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (admin) => {
    const label = str(fd, "label").toUpperCase();
    await addSetFromRequest(str(fd, "groupId"), label, admin);
    return `Size ${label} added with 0 pieces. Add pieces when they are sewn.`;
  });
}

// ─── Photos ─────────────────────────────────────────────────────────────

/** Returns a one-time upload address (private staging area) to the admin's browser. */
export async function photoSlotAction(): Promise<{ path: string; signedUrl: string } | { error: string }> {
  await requireAdmin();
  try {
    const slot = await createPhotoSlot();
    return { path: slot.path, signedUrl: slot.signedUrl };
  } catch (e) {
    console.error("photo upload slot failed", e instanceof Error ? e.message : e);
    return { error: "Photo upload is not available right now." };
  }
}

export async function addPhotoAction(outfitId: string, stagingPath: string, alt: string): Promise<ActionResult> {
  return run(async (admin) => {
    if (typeof outfitId !== "string" || typeof stagingPath !== "string" || typeof alt !== "string") throw new CollectionError("Unknown upload.");
    await addPhoto(outfitId, stagingPath, alt, admin);
    return "Photo added.";
  });
}

export async function photoAltAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (admin) => {
    await updatePhotoAlt(str(fd, "photoId"), str(fd, "alt"), admin);
    return "Saved.";
  });
}

export async function movePhotoAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (admin) => {
    const dir = str(fd, "direction");
    if (dir !== "up" && dir !== "down") throw new CollectionError("Unknown change.");
    await movePhoto(str(fd, "photoId"), dir, admin);
    return "Moved.";
  });
}

export async function deletePhotoAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (admin) => {
    await deletePhoto(str(fd, "photoId"), admin);
    return "Photo removed.";
  });
}
