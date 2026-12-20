import { z } from "zod";
import { db } from "@/lib/db";
import { CollectionError } from "@/lib/collection/templates";
import { slugify } from "@/lib/collection/slug";

// Occasions ("Wedding", "Office"...) tag outfits so clients can filter the
// Collection. Deleting one only removes the tag from its outfits.

const nameSchema = z.string().trim().min(1, "Enter a name, e.g. Wedding").max(40, "Keep the name under 40 characters");

function parseName(name: string) {
  const parsed = nameSchema.safeParse(name);
  if (!parsed.success) throw new CollectionError(parsed.error.issues[0]!.message);
  const slug = slugify(parsed.data, 40);
  if (!slug) throw new CollectionError("Use letters or numbers in the name.");
  return { name: parsed.data, slug };
}

async function ensureFree(slug: string, name: string, exceptId?: string) {
  const clash = await db().occasion.findFirst({
    where: { OR: [{ slug }, { name: { equals: name, mode: "insensitive" } }], ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
  if (clash) throw new CollectionError("An occasion with this name already exists.");
}

export async function listOccasions() {
  return db().occasion.findMany({ orderBy: { name: "asc" }, include: { _count: { select: { outfits: true } } } });
}

export async function createOccasion(name: string, admin: { id: string }) {
  const data = parseName(name);
  await ensureFree(data.slug, data.name);
  return db().$transaction(async (tx) => {
    const o = await tx.occasion.create({ data, select: { id: true } });
    await tx.auditEvent.create({ data: { action: "OCCASION_CHANGED", staffId: admin.id, targetId: o.id, detail: `Occasion "${data.name}" added` } });
    return o;
  });
}

/** Outfits keep the tag; the Collection filter shows the new name. */
export async function renameOccasion(id: string, name: string, admin: { id: string }) {
  const data = parseName(name);
  await ensureFree(data.slug, data.name, id);
  await db().$transaction(async (tx) => {
    const updated = await tx.occasion.updateMany({ where: { id }, data });
    if (updated.count === 0) throw new CollectionError("Occasion not found.");
    await tx.auditEvent.create({ data: { action: "OCCASION_CHANGED", staffId: admin.id, targetId: id, detail: `Occasion renamed to "${data.name}"` } });
  });
}

export async function deleteOccasion(id: string, admin: { id: string }) {
  await db().$transaction(async (tx) => {
    const o = await tx.occasion.findUnique({ where: { id }, select: { name: true } });
    if (!o) throw new CollectionError("Occasion not found.");
    await tx.occasion.delete({ where: { id } });
    await tx.auditEvent.create({ data: { action: "OCCASION_CHANGED", staffId: admin.id, targetId: id, detail: `Occasion "${o.name}" deleted` } });
  });
}
