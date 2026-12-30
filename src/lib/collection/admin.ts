import { randomUUID } from "node:crypto";
import { z } from "zod";
import { db, type Tx } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";
import { CollectionError, measurementsSchema, parseTemplateFields, SIZES_ONLY_TEMPLATE, type TemplateFields } from "@/lib/collection/templates";
import { outfitPhotoUrl } from "@/lib/collection/photo-url";
import { SLUG_PATTERN, slugify } from "@/lib/collection/slug";
import { OUTFIT_BUCKET, removeFiles } from "@/lib/storage";
import { ONE_SIZE } from "@/lib/collection/one-size";
import { createUploadSlot, InvalidPhotoError, isStagingPath, moveCleanCopy } from "@/lib/storage/custom-design-photos";

// COLLECTION MANAGEMENT (admin only; callers check the login with
// requireAdmin). Every change writes an audit row in the same transaction.
//
// Rules that protect orders and reports:
// - An outfit that was ever ordered is never deleted: hide it instead.
// - A size set that was ever ordered keeps its label and measurements (the
//   order shows "Size B"); switch it off and add a new set instead.
// - Stock is changed by adding or removing pieces, never by overwriting the
//   number, so a client's order placed at the same moment is never lost.
// - An outfit's measurement template can't change once it has size sets
//   (also enforced by a database trigger).

export { CollectionError };

type Admin = { id: string };
/** The owner's rule: at most 4 photos per outfit (older outfits with more keep theirs). */
export const MAX_PHOTOS_PER_OUTFIT = 4;
export const MAX_SIZES_PER_OUTFIT = 12;
export const SHORT_DESCRIPTION_MAX = 300;
const MAX_STOCK_CHANGE = 1000;

const AUDIENCES = ["WOMEN", "MEN", "CHILDREN"] as const;
const STATUSES = ["DRAFT", "PUBLISHED", "HIDDEN"] as const;
export type OutfitStatusKey = (typeof STATUSES)[number];

function fail(result: { success: false; error: z.ZodError }): never {
  throw new CollectionError(result.error.issues[0]?.message ?? "Check the details.");
}

async function log(tx: Tx, admin: Admin, outfitId: string, detail: string, extra?: { measurementSetId?: string; action?: "STOCK_CHANGED" | "SET_ACTIVE_CHANGED" }) {
  await tx.auditEvent.create({
    data: { action: extra?.action ?? "OUTFIT_CHANGED", staffId: admin.id, targetId: outfitId, measurementSetId: extra?.measurementSetId, detail },
  });
}

// ─── Outfits ────────────────────────────────────────────────────────────

const outfitSchema = z.object({
  name: z.string().trim().min(1, "Enter the outfit's name").max(120, "Keep the name under 120 characters"),
  slug: z
    .string()
    .trim()
    .max(80, "Keep the web address under 80 characters")
    .refine((s) => s === "" || SLUG_PATTERN.test(s), "Use only small letters, numbers and dashes in the web address, e.g. kitenge-wrap-dress")
    .optional(),
  description: z.string().trim().max(2000, "Keep the description under 2,000 characters"),
  fabric: z.string().trim().max(120, "Keep the fabric under 120 characters"),
  audience: z.enum(AUDIENCES, "Choose who it is for"),
  priceRwf: z.coerce
    .number("Enter the price in RWF")
    .int("Enter the price in whole RWF")
    .min(0, "The price can't be negative")
    .max(10_000_000, "Check the price"),
  templateId: z.string().min(1, "Choose the measurement template"),
  occasionIds: z.array(z.string()).max(20),
  featured: z.boolean(),
  sortOrder: z.coerce.number().int("Use a whole number for the position").min(-100000).max(100000),
});

export type OutfitInput = z.input<typeof outfitSchema>;

async function freeSlug(tx: Tx, wanted: string, exceptId?: string): Promise<boolean> {
  const clash = await tx.outfit.findFirst({ where: { slug: wanted, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
  return !clash;
}

async function checkTemplate(tx: Tx, templateId: string, currentTemplateId?: string) {
  const t = await tx.measurementTemplate.findUnique({ where: { id: templateId }, select: { retired: true } });
  if (!t) throw new CollectionError("Choose the measurement template.");
  if (t.retired && templateId !== currentTemplateId) throw new CollectionError("That template has a newer version. Choose the newest one.");
}

async function checkOccasions(tx: Tx, ids: string[]) {
  const unique = [...new Set(ids)];
  const found = await tx.occasion.count({ where: { id: { in: unique } } });
  if (found !== unique.length) throw new CollectionError("An occasion no longer exists. Reload the page.");
  return unique;
}

/** New outfits start as drafts: clients don't see them until published. */
export async function createOutfit(input: OutfitInput, admin: Admin): Promise<{ id: string }> {
  const parsed = outfitSchema.safeParse(input);
  if (!parsed.success) fail(parsed);
  const { slug: wantedSlug, occasionIds, ...data } = parsed.data;

  return slugRace(() => db().$transaction(async (tx) => {
    await checkTemplate(tx, data.templateId);
    const occasions = await checkOccasions(tx, occasionIds);
    let slug = wantedSlug || slugify(data.name);
    if (!slug) throw new CollectionError("Use letters or numbers in the name.");
    if (!(await freeSlug(tx, slug))) {
      if (wantedSlug) throw new CollectionError("Another outfit already uses this web address.");
      let n = 2;
      while (!(await freeSlug(tx, `${slug.slice(0, 75)}-${n}`))) n++;
      slug = `${slug.slice(0, 75)}-${n}`;
    }
    const outfit = await tx.outfit.create({
      data: { ...data, slug, status: "DRAFT", occasions: { connect: occasions.map((id) => ({ id })) } },
      select: { id: true },
    });
    await log(tx, admin, outfit.id, `Outfit "${data.name}" added as a draft`);
    return outfit;
  }));
}

// ─── Simple "Add outfit" (photos, name, short description, price, sizes) ──

const simpleSchema = z.object({
  description: z
    .string()
    .trim()
    .min(1, "Write a short description")
    .max(SHORT_DESCRIPTION_MAX, `Keep the description under ${SHORT_DESCRIPTION_MAX} characters`),
  priceRwf: z.coerce
    .number("Enter the price in RWF")
    .int("Enter the price in whole RWF")
    .min(1, "Enter the price in RWF")
    .max(10_000_000, "Check the price"),
  featured: z.boolean(),
  /** Optional size names (S, M, L…); none = one size. Stock is not counted. */
  sizes: z.array(labelSchemaFor()).max(MAX_SIZES_PER_OUTFIT, `At most ${MAX_SIZES_PER_OUTFIT} sizes`),
  photoPaths: z
    .array(z.string())
    .min(1, "Add at least one photo")
    .max(MAX_PHOTOS_PER_OUTFIT, `At most ${MAX_PHOTOS_PER_OUTFIT} photos`),
});

export type SimpleOutfitInput = z.input<typeof simpleSchema>;

/**
 * The owner adds outfits without a name: the name (used in the cart, orders
 * and admin lists) is the start of the short description, cut at a word.
 */
export function nameFromDescription(description: string): string {
  const firstLine = description.trim().split(/[\n.!?]/)[0]!.trim() || description.trim();
  const words = firstLine.split(/\s+/);
  let name = "";
  for (const w of words) {
    if ((name + " " + w).trim().length > 40) break;
    name = (name + " " + w).trim();
  }
  name = (name || firstLine.slice(0, 40)).replace(/[,;:\-–]+$/, "").trim();
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function labelSchemaFor() {
  return z.string().trim().toUpperCase().min(1, "Enter each size name, e.g. M").max(10, "Keep each size name under 10 characters");
}

type CleanPhoto = { path: string; width: number; height: number };

/**
 * One step: the outfit goes on the Collection at once (and on the home page
 * if featured). Photos were uploaded to the private staging area first; they
 * are cleaned (metadata removed) before the database is touched, and removed
 * again if saving fails.
 */
export async function createSimpleOutfit(
  input: SimpleOutfitInput,
  admin: Admin,
  deps: { clean?: (stagingPath: string, finalPath: string) => Promise<CleanPhoto> } = {},
): Promise<{ id: string; slug: string }> {
  const parsed = simpleSchema.safeParse(input);
  if (!parsed.success) fail(parsed);
  const d = { ...parsed.data, name: nameFromDescription(parsed.data.description) };

  const labels = d.sizes.length > 0 ? d.sizes : [ONE_SIZE];
  const repeated = labels.find((l, i) => labels.indexOf(l) !== i);
  if (repeated) throw new CollectionError(`Size ${repeated} is listed twice.`);
  const paths = [...new Set(d.photoPaths)];
  if (!paths.every(isStagingPath)) throw new CollectionError("A photo upload was not found. Add the photos again.");

  const outfitId = randomUUID();
  const clean = deps.clean ?? ((p: string, f: string) => moveCleanCopy(p, OUTFIT_BUCKET, f));
  const photos: CleanPhoto[] = [];
  try {
    for (const p of paths) photos.push(await clean(p, `${outfitId}/${randomUUID()}.webp`));
  } catch (e) {
    await removeFilesQuietly(photos.map((p) => p.path));
    if (e instanceof InvalidPhotoError) throw new CollectionError(e.message);
    throw e;
  }

  try {
    return await slugRace(() =>
      db().$transaction(async (tx) => {
        const template = await tx.measurementTemplate.upsert({
          where: { name_version: { name: SIZES_ONLY_TEMPLATE, version: 1 } },
          create: { name: SIZES_ONLY_TEMPLATE, version: 1, fields: [], retired: true },
          update: {},
          select: { id: true },
        });
        const base = slugify(d.name);
        if (!base) throw new CollectionError("Use letters or numbers in the name.");
        let slug = base;
        for (let n = 2; !(await freeSlug(tx, slug)); n++) slug = `${base.slice(0, 75)}-${n}`;

        const outfit = await tx.outfit.create({
          data: {
            id: outfitId,
            slug,
            name: d.name,
            description: d.description,
            fabric: "",
            audience: "WOMEN",
            priceRwf: d.priceRwf,
            featured: d.featured,
            status: "PUBLISHED",
            templateId: template.id,
            photos: {
              create: photos.map((p, i) => ({ storagePath: p.path, alt: d.description.slice(0, 200), width: p.width, height: p.height, sortOrder: i })),
            },
            sets: { create: labels.map((label) => ({ label, measurements: {}, stockAvailable: 0 })) },
          },
          select: { id: true, slug: true },
        });
        const where = d.featured ? "Collection and home page" : "Collection";
        await log(
          tx,
          admin,
          outfit.id,
          `Outfit "${d.name}" added to the ${where}: ${photos.length} photo(s), ${labels[0] === ONE_SIZE ? "one size" : `sizes ${labels.join(", ")}`}`,
        );
        return outfit;
      }),
    );
  } catch (e) {
    await removeFilesQuietly(photos.map((p) => p.path));
    throw e;
  }
}

const simpleEditSchema = z.object({
  name: z.string().trim().max(120, "Keep the title under 120 characters"),
  description: simpleSchema.shape.description,
  priceRwf: simpleSchema.shape.priceRwf,
  featured: z.boolean(),
});

/**
 * Edit an outfit added with the simple form: title, short description, price
 * and "show on the home page". An empty title is made from the description.
 * The web address stays the same, so shared links keep working.
 */
export async function updateSimpleOutfit(id: string, input: z.input<typeof simpleEditSchema>, admin: Admin): Promise<void> {
  const parsed = simpleEditSchema.safeParse(input);
  if (!parsed.success) fail(parsed);
  const d = parsed.data;
  const name = d.name || nameFromDescription(d.description);
  await db().$transaction(async (tx) => {
    const o = await tx.outfit.findUnique({ where: { id }, select: { name: true, description: true, priceRwf: true, featured: true, template: { select: { fields: true } } } });
    if (!o) throw new CollectionError("Outfit not found.");
    if (Array.isArray(o.template.fields) && o.template.fields.length > 0) throw new CollectionError("This outfit has measurements: use the full details form.");
    await tx.outfit.update({ where: { id }, data: { name, description: d.description, priceRwf: d.priceRwf, featured: d.featured } });
    const notes = [];
    if (name !== o.name) notes.push(`title "${o.name}" → "${name}"`);
    if (d.description !== o.description) notes.push("description changed");
    if (d.priceRwf !== o.priceRwf) notes.push(`price ${o.priceRwf} → ${d.priceRwf} RWF`);
    if (d.featured !== o.featured) notes.push(d.featured ? "now on the home page" : "off the home page");
    await log(tx, admin, id, notes.length ? `Outfit details changed (${notes.join("; ")})` : "Outfit saved (no change)");
  });
}

/** Two saves taking the same web address at the same moment: the database refuses the second. */
async function slugRace<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new CollectionError("Another outfit already uses this web address.");
    throw e;
  }
}

export async function updateOutfit(id: string, input: OutfitInput, admin: Admin): Promise<void> {
  const parsed = outfitSchema.safeParse(input);
  if (!parsed.success) fail(parsed);
  const { slug: wantedSlug, occasionIds, ...data } = parsed.data;

  await slugRace(() => db().$transaction(async (tx) => {
    const current = await tx.outfit.findUnique({
      where: { id },
      select: { slug: true, status: true, priceRwf: true, templateId: true, _count: { select: { sets: true } } },
    });
    if (!current) throw new CollectionError("Outfit not found.");
    if (data.templateId !== current.templateId && current._count.sets > 0) {
      throw new CollectionError("This outfit has size sets, so its measurement template can't change. Make a new outfit instead.");
    }
    await checkTemplate(tx, data.templateId, current.templateId);
    const occasions = await checkOccasions(tx, occasionIds);
    const slug = wantedSlug || current.slug;
    if (slug !== current.slug && !(await freeSlug(tx, slug, id))) throw new CollectionError("Another outfit already uses this web address.");
    if (current.status === "PUBLISHED" && data.priceRwf <= 0) throw new CollectionError("A published outfit needs a price. Hide it first to remove the price.");

    await tx.outfit.update({
      where: { id },
      data: { ...data, slug, occasions: { set: occasions.map((oid) => ({ id: oid })) } },
    });
    const notes = [];
    if (data.priceRwf !== current.priceRwf) notes.push(`price ${current.priceRwf} → ${data.priceRwf} RWF`);
    if (slug !== current.slug) notes.push(`web address ${current.slug} → ${slug}`);
    if (data.templateId !== current.templateId) notes.push("measurement template changed");
    await log(tx, admin, id, `Outfit details changed${notes.length ? ` (${notes.join("; ")})` : ""}`);
  }));
}

/**
 * DRAFT: being prepared. PUBLISHED: on the Collection. HIDDEN: taken off the
 * Collection (orders already placed carry on).
 */
export async function setOutfitStatus(id: string, status: OutfitStatusKey, admin: Admin): Promise<void> {
  if (!STATUSES.includes(status)) throw new CollectionError("Unknown status.");
  await db().$transaction(async (tx) => {
    const o = await tx.outfit.findUnique({ where: { id }, select: { status: true, priceRwf: true, description: true, name: true } });
    if (!o) throw new CollectionError("Outfit not found.");
    if (o.status === status) return;
    if (status === "PUBLISHED") {
      if (o.priceRwf <= 0) throw new CollectionError("Set a price before publishing.");
      if (!o.description.trim()) throw new CollectionError("Write a description before publishing.");
    }
    // Conditional: two admins clicking at once change it only once.
    const changed = await tx.outfit.updateMany({ where: { id, status: o.status }, data: { status } });
    if (changed.count === 0) throw new CollectionError("The outfit was just changed. Reload the page.");
    await log(tx, admin, id, `Outfit "${o.name}": ${o.status.toLowerCase()} → ${status.toLowerCase()}`);
  });
}

/** Only an outfit that was never ordered. Its photos are deleted too. */
export async function deleteOutfit(id: string, admin: Admin): Promise<void> {
  const paths = await db().$transaction(async (tx) => {
    const o = await tx.outfit.findUnique({
      where: { id },
      select: { name: true, photos: { select: { storagePath: true } }, _count: { select: { orderItems: true } } },
    });
    if (!o) throw new CollectionError("Outfit not found.");
    if (o._count.orderItems > 0) throw new CollectionError("This outfit has orders, so it can't be deleted. Hide it instead.");
    await tx.outfit.delete({ where: { id } });
    await log(tx, admin, id, `Outfit "${o.name}" deleted (never ordered)`);
    return o.photos.map((p) => p.storagePath);
  });
  await removeFilesQuietly(paths);
}

async function removeFilesQuietly(paths: string[]) {
  // The database is already right; a file left behind is only wasted space.
  try {
    await removeFiles(OUTFIT_BUCKET, paths);
  } catch (e) {
    console.error("could not delete outfit photo files", e instanceof Error ? e.message : e);
  }
}

// ─── Size sets and stock ────────────────────────────────────────────────

const labelSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(1, "Enter the size name, e.g. A or M")
  .max(10, "Keep the size name under 10 characters");

const stockSchema = z.coerce
  .number("Enter the number of pieces")
  .int("Enter a whole number of pieces")
  .min(0, "Pieces can't be negative")
  .max(MAX_STOCK_CHANGE, `At most ${MAX_STOCK_CHANGE} pieces at once`);

/** Reads "92", "92.5" or "92,5" (cm) from the form for every template field. */
export function parseMeasurements(fields: TemplateFields, raw: Record<string, string | undefined>): Record<string, number> {
  const values: Record<string, number> = {};
  for (const f of fields) {
    const text = (raw[f.key] ?? "").trim().replace(",", ".");
    if (!text) throw new CollectionError(`Enter the ${f.label.toLowerCase()} in cm.`);
    const n = Number(text);
    if (!Number.isFinite(n) || n < 1 || n > 300) throw new CollectionError(`Check the ${f.label.toLowerCase()}: between 1 and 300 cm.`);
    values[f.key] = Math.round(n * 10) / 10;
  }
  return measurementsSchema(fields).parse(values);
}

async function outfitFields(tx: Tx, outfitId: string) {
  const o = await tx.outfit.findUnique({ where: { id: outfitId }, select: { name: true, template: { select: { fields: true } } } });
  if (!o) throw new CollectionError("Outfit not found.");
  return { name: o.name, fields: parseTemplateFields(o.template.fields) };
}

function labelTaken(e: unknown) {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

export async function addSet(
  outfitId: string,
  input: { label: string; measurements: Record<string, string | undefined>; stock: string | number },
  admin: Admin,
): Promise<{ id: string }> {
  const label = labelSchema.safeParse(input.label);
  if (!label.success) fail(label);
  const stock = stockSchema.safeParse(input.stock === "" ? 0 : input.stock);
  if (!stock.success) fail(stock);
  try {
    return await db().$transaction(async (tx) => {
      const { fields } = await outfitFields(tx, outfitId);
      const measurements = parseMeasurements(fields, input.measurements);
      const set = await tx.measurementSet.create({
        data: { outfitId, label: label.data, measurements, stockAvailable: stock.data },
        select: { id: true },
      });
      await log(tx, admin, outfitId, `Size ${label.data} added with ${stock.data} pieces`, { measurementSetId: set.id });
      return set;
    });
  } catch (e) {
    if (labelTaken(e)) throw new CollectionError(`This outfit already has a size ${label.data}.`);
    throw e;
  }
}

/** Only for a set that was never ordered (orders show its label). */
export async function updateSet(
  setId: string,
  input: { label: string; measurements: Record<string, string | undefined> },
  admin: Admin,
): Promise<void> {
  const label = labelSchema.safeParse(input.label);
  if (!label.success) fail(label);
  try {
    await db().$transaction(async (tx) => {
      const set = await tx.measurementSet.findUnique({
        where: { id: setId },
        select: { outfitId: true, label: true, _count: { select: { orderItems: true, reservations: true } } },
      });
      if (!set) throw new CollectionError("Size not found.");
      if (set._count.orderItems > 0 || set._count.reservations > 0) {
        throw new CollectionError("This size was already ordered, so it can't be changed. Switch it off and add a new size instead.");
      }
      const { fields } = await outfitFields(tx, set.outfitId);
      const measurements = parseMeasurements(fields, input.measurements);
      await tx.measurementSet.update({ where: { id: setId }, data: { label: label.data, measurements } });
      await log(tx, admin, set.outfitId, `Size ${set.label} changed${set.label !== label.data ? ` (now ${label.data})` : ""}`, { measurementSetId: setId });
    });
  } catch (e) {
    if (labelTaken(e)) throw new CollectionError(`This outfit already has a size ${label.data}.`);
    throw e;
  }
}

/**
 * Adds (received, made) or removes (damaged, sold in the shop) pieces.
 * Removing more than is on sale is refused; pieces held for unpaid orders
 * are not counted as on sale.
 */
export async function adjustStock(setId: string, change: number, reason: string, admin: Admin): Promise<number> {
  if (!Number.isInteger(change) || change === 0) throw new CollectionError("Enter how many pieces to add or remove.");
  if (Math.abs(change) > MAX_STOCK_CHANGE) throw new CollectionError(`At most ${MAX_STOCK_CHANGE} pieces at once.`);
  const why = reason.trim().slice(0, 100);
  return db().$transaction(async (tx) => {
    const updated = await tx.measurementSet.updateMany({
      where: { id: setId, ...(change < 0 ? { stockAvailable: { gte: -change } } : {}) },
      data: { stockAvailable: { increment: change } },
    });
    const set = await tx.measurementSet.findUnique({ where: { id: setId }, select: { outfitId: true, label: true, stockAvailable: true } });
    if (!set) throw new CollectionError("Size not found.");
    if (updated.count === 0) throw new CollectionError(`Only ${set.stockAvailable} pieces of size ${set.label} are on sale, so ${-change} can't be removed.`);
    await log(tx, admin, set.outfitId, `Size ${set.label}: ${change > 0 ? "+" : ""}${change} pieces, now ${set.stockAvailable}${why ? ` (${why})` : ""}`, {
      measurementSetId: setId,
      action: "STOCK_CHANGED",
    });
    return set.stockAvailable;
  });
}

/** A switched-off size is not shown or sold; orders already placed carry on. */
export async function setSetActive(setId: string, active: boolean, admin: Admin): Promise<void> {
  await db().$transaction(async (tx) => {
    const set = await tx.measurementSet.findUnique({ where: { id: setId }, select: { outfitId: true, label: true, active: true } });
    if (!set) throw new CollectionError("Size not found.");
    if (set.active === active) return;
    await tx.measurementSet.update({ where: { id: setId }, data: { active } });
    await log(tx, admin, set.outfitId, `Size ${set.label} switched ${active ? "on" : "off"}`, { measurementSetId: setId, action: "SET_ACTIVE_CHANGED" });
  });
}

/** Only a size that was never ordered. */
export async function deleteSet(setId: string, admin: Admin): Promise<void> {
  await db().$transaction(async (tx) => {
    const set = await tx.measurementSet.findUnique({
      where: { id: setId },
      select: { outfitId: true, label: true, _count: { select: { orderItems: true, reservations: true } } },
    });
    if (!set) throw new CollectionError("Size not found.");
    if (set._count.orderItems > 0 || set._count.reservations > 0) {
      throw new CollectionError("This size was already ordered, so it can't be deleted. Switch it off instead.");
    }
    await tx.measurementSet.delete({ where: { id: setId } });
    await log(tx, admin, set.outfitId, `Size ${set.label} deleted (never ordered)`, { measurementSetId: setId });
  });
}

/**
 * "Add as new size": turns a group of requested measurements (clients whose
 * measurements fit no size) into a size set, with 0 pieces until sewn.
 */
export async function addSetFromRequest(groupId: string, labelInput: string, admin: Admin): Promise<{ id: string }> {
  const label = labelSchema.safeParse(labelInput);
  if (!label.success) fail(label);
  try {
    return await db().$transaction(async (tx) => {
      const group = await tx.requestedMeasurementGroup.findUnique({
        where: { id: groupId },
        select: { outfitId: true, measurements: true, addedAsSetId: true, requestCount: true },
      });
      if (!group) throw new CollectionError("Request not found.");
      if (group.addedAsSetId) throw new CollectionError("These measurements were already added as a size.");
      const { fields } = await outfitFields(tx, group.outfitId);
      const values = group.measurements as Record<string, unknown>;
      const raw = Object.fromEntries(fields.map((f) => [f.key, typeof values[f.key] === "number" ? String(values[f.key]) : undefined]));
      let measurements: Record<string, number>;
      try {
        measurements = parseMeasurements(fields, raw);
      } catch {
        throw new CollectionError("These requests used an older measurement list, so they can't become a size. Add the size by hand.");
      }
      const set = await tx.measurementSet.create({
        data: { outfitId: group.outfitId, label: label.data, measurements, stockAvailable: 0 },
        select: { id: true },
      });
      const linked = await tx.requestedMeasurementGroup.updateMany({ where: { id: groupId, addedAsSetId: null }, data: { addedAsSetId: set.id } });
      if (linked.count === 0) throw new CollectionError("These measurements were already added as a size.");
      await log(tx, admin, group.outfitId, `Size ${label.data} added from ${group.requestCount} client requests (0 pieces)`, { measurementSetId: set.id });
      return set;
    });
  } catch (e) {
    if (labelTaken(e)) throw new CollectionError(`This outfit already has a size ${label.data}.`);
    throw e;
  }
}

// ─── Photos ─────────────────────────────────────────────────────────────

/** Step 1: a one-time upload address in the PRIVATE staging area. */
export async function createPhotoSlot() {
  return createUploadSlot();
}

/** Step 2: check, clean (metadata removed) and publish the uploaded photo. */
export async function addPhoto(outfitId: string, stagingPath: string, altInput: string, admin: Admin): Promise<void> {
  const alt = altInput.trim().slice(0, 200);
  const outfit = await db().outfit.findUnique({ where: { id: outfitId }, select: { name: true, _count: { select: { photos: true } } } });
  if (!outfit) throw new CollectionError("Outfit not found.");
  if (outfit._count.photos >= MAX_PHOTOS_PER_OUTFIT) throw new CollectionError(`At most ${MAX_PHOTOS_PER_OUTFIT} photos per outfit.`);

  let photo;
  try {
    photo = await moveCleanCopy(stagingPath, OUTFIT_BUCKET, `${outfitId}/${randomUUID()}.webp`);
  } catch (e) {
    if (e instanceof InvalidPhotoError) throw new CollectionError(e.message);
    throw e;
  }
  try {
    await db().$transaction(async (tx) => {
      const count = await tx.outfitPhoto.count({ where: { outfitId } });
      if (count >= MAX_PHOTOS_PER_OUTFIT) throw new CollectionError(`At most ${MAX_PHOTOS_PER_OUTFIT} photos per outfit.`);
      const last = await tx.outfitPhoto.aggregate({ where: { outfitId }, _max: { sortOrder: true } });
      await tx.outfitPhoto.create({
        data: {
          outfitId,
          storagePath: photo.path,
          alt: alt || outfit.name,
          width: photo.width,
          height: photo.height,
          sortOrder: (last._max.sortOrder ?? -1) + 1,
        },
      });
      await log(tx, admin, outfitId, "Photo added");
    });
  } catch (e) {
    await removeFilesQuietly([photo.path]);
    throw e;
  }
}

export async function updatePhotoAlt(photoId: string, altInput: string, admin: Admin): Promise<void> {
  const alt = altInput.trim();
  if (!alt) throw new CollectionError("Describe the photo in a few words, e.g. Front view, blue kitenge.");
  if (alt.length > 200) throw new CollectionError("Keep the description under 200 characters.");
  await db().$transaction(async (tx) => {
    const p = await tx.outfitPhoto.findUnique({ where: { id: photoId }, select: { outfitId: true } });
    if (!p) throw new CollectionError("Photo not found.");
    await tx.outfitPhoto.update({ where: { id: photoId }, data: { alt } });
    await log(tx, admin, p.outfitId, "Photo description changed");
  });
}

/** Moves a photo one place earlier or later. The first photo is the one on the Collection. */
export async function movePhoto(photoId: string, direction: "up" | "down", admin: Admin): Promise<void> {
  await db().$transaction(async (tx) => {
    const p = await tx.outfitPhoto.findUnique({ where: { id: photoId }, select: { outfitId: true } });
    if (!p) throw new CollectionError("Photo not found.");
    const photos = await tx.outfitPhoto.findMany({ where: { outfitId: p.outfitId }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }], select: { id: true } });
    const i = photos.findIndex((x) => x.id === photoId);
    const j = direction === "up" ? i - 1 : i + 1;
    if (j < 0 || j >= photos.length) return;
    [photos[i], photos[j]] = [photos[j]!, photos[i]!];
    for (const [index, photo] of photos.entries()) await tx.outfitPhoto.update({ where: { id: photo.id }, data: { sortOrder: index } });
    await log(tx, admin, p.outfitId, "Photo order changed");
  });
}

export async function deletePhoto(photoId: string, admin: Admin): Promise<void> {
  const path = await db().$transaction(async (tx) => {
    const p = await tx.outfitPhoto.findUnique({ where: { id: photoId }, select: { outfitId: true, storagePath: true } });
    if (!p) throw new CollectionError("Photo not found.");
    await tx.outfitPhoto.delete({ where: { id: photoId } });
    await log(tx, admin, p.outfitId, "Photo removed");
    return p.storagePath;
  });
  await removeFilesQuietly([path]);
}

// ─── Admin queries ──────────────────────────────────────────────────────

export async function listAdminOutfits(status?: OutfitStatusKey) {
  const outfits = await db().outfit.findMany({
    where: status ? { status } : {},
    orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
    select: {
      id: true,
      name: true,
      slug: true,
      status: true,
      featured: true,
      priceRwf: true,
      audience: true,
      photos: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }], take: 1, select: { storagePath: true, alt: true } },
      sets: { select: { active: true, stockAvailable: true } },
      requestedGroups: { where: { addedAsSetId: null }, select: { requestCount: true } },
    },
  });
  return outfits.map(({ photos, sets, requestedGroups, ...o }) => ({
    ...o,
    photo: photos[0] ? { url: outfitPhotoUrl(photos[0].storagePath), alt: photos[0].alt } : null,
    activeSets: sets.filter((s) => s.active).length,
    piecesOnSale: sets.filter((s) => s.active).reduce((n, s) => n + s.stockAvailable, 0),
    requests: requestedGroups.reduce((n, g) => n + g.requestCount, 0),
  }));
}

export async function countOutfitsByStatus(): Promise<Record<OutfitStatusKey, number>> {
  const rows = await db().outfit.groupBy({ by: ["status"], _count: { _all: true } });
  const counts = { DRAFT: 0, PUBLISHED: 0, HIDDEN: 0 };
  for (const r of rows) counts[r.status] = r._count._all;
  return counts;
}

export async function getAdminOutfit(id: string) {
  const o = await db().outfit.findUnique({
    where: { id },
    include: {
      template: { select: { id: true, name: true, version: true, fields: true } },
      occasions: { select: { id: true } },
      photos: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }] },
      sets: {
        orderBy: { label: "asc" },
        include: {
          _count: { select: { orderItems: true } },
          reservations: { where: { status: "HELD" }, select: { quantity: true } },
        },
      },
      requestedGroups: {
        where: { addedAsSetId: null },
        orderBy: [{ requestCount: "desc" }, { lastRequestedAt: "desc" }],
        take: 30,
        select: { id: true, measurements: true, requestCount: true, lastRequestedAt: true },
      },
      _count: { select: { orderItems: true } },
    },
  });
  if (!o) return null;
  const fields = parseTemplateFields(o.template.fields);
  return {
    ...o,
    fields,
    occasionIds: o.occasions.map((x) => x.id),
    photos: o.photos.map((p) => ({ id: p.id, alt: p.alt, width: p.width, height: p.height, url: outfitPhotoUrl(p.storagePath) })),
    sets: o.sets.map(({ reservations, _count, ...s }) => ({
      ...s,
      measurements: s.measurements as Record<string, number>,
      held: reservations.reduce((n, r) => n + r.quantity, 0),
      ordered: _count.orderItems > 0,
    })),
    requests: o.requestedGroups.map((g) => ({ ...g, measurements: g.measurements as Record<string, number> })),
    everOrdered: o._count.orderItems > 0,
  };
}

/** For the outfit form: current templates (newest versions) and all occasions. */
export async function outfitFormOptions(currentTemplateId?: string) {
  const [templates, occasions] = await Promise.all([
    db().measurementTemplate.findMany({
      where: currentTemplateId ? { OR: [{ retired: false }, { id: currentTemplateId }] } : { retired: false },
      orderBy: [{ name: "asc" }, { version: "desc" }],
      select: { id: true, name: true, version: true, retired: true },
    }),
    db().occasion.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  return { templates, occasions };
}
