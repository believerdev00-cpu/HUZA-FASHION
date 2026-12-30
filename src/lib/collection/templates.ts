import { z } from "zod";
import { db, type Tx } from "@/lib/db";

// Measurement templates define which measurements an outfit type uses.
// Once any outfit uses a template, its field list is LOCKED (enforced by a
// database trigger, see prisma/migrations/*_db_rules). Changing the fields
// creates a new version, so existing measurement sets and fit matching keep
// working against the version they were entered with.

export const templateFieldsSchema = z
  .array(
    z.object({
      key: z.string().regex(/^[a-z][a-zA-Z0-9]*$/, "Use a short key like 'bust' or 'sleeveLength'"),
      label: z.string().trim().min(1).max(40),
    }),
  )
  // Empty only for the built-in "Sizes only" template (outfits sold by size
  // name, no measurements). Admin-made templates need at least one field
  // (fieldsFromRows).
  .max(20)
  .refine((fields) => new Set(fields.map((f) => f.key)).size === fields.length, "Keys must be unique");

export type TemplateFields = z.infer<typeof templateFieldsSchema>;

/**
 * Built-in template of outfits added with the simple form: sizes are only
 * names (S, M, L…) with pieces ready, so they have no measurements, no
 * Find-my-fit and no sewing in the client's measurements. Kept retired and
 * out of the Templates page, so it is never chosen or edited by hand.
 */
export const SIZES_ONLY_TEMPLATE = "Sizes only";

/** Measurements in cm for every field of the template, and nothing else. */
export function measurementsSchema(fields: TemplateFields) {
  return z.strictObject(
    Object.fromEntries(fields.map((f) => [f.key, z.number().min(1).max(300)])),
  );
}

export function parseTemplateFields(value: unknown): TemplateFields {
  return templateFieldsSchema.parse(value);
}

/**
 * Changes a template's fields. If no outfit uses it yet, it is edited in
 * place. Otherwise a new version is created (same name, version + 1), older
 * versions are marked retired, and existing outfits keep their version.
 */
export async function changeTemplateFields(
  templateId: string,
  fields: TemplateFields,
  /** Runs in the same transaction, e.g. to write the audit row. */
  then?: (tx: Tx, result: { id: string; version: number }) => Promise<void>,
) {
  const parsed = templateFieldsSchema.parse(fields);
  return db().$transaction(async (tx) => {
    const template = await tx.measurementTemplate.findUniqueOrThrow({
      where: { id: templateId },
      include: { _count: { select: { outfits: true } } },
    });

    if (template._count.outfits === 0) {
      const updated = await tx.measurementTemplate.update({ where: { id: templateId }, data: { fields: parsed } });
      await then?.(tx, updated);
      return updated;
    }

    const latest = await tx.measurementTemplate.aggregate({
      where: { name: template.name },
      _max: { version: true },
    });
    const created = await tx.measurementTemplate.create({
      data: { name: template.name, version: (latest._max.version ?? 0) + 1, fields: parsed },
    });
    await tx.measurementTemplate.updateMany({
      where: { name: template.name, id: { not: created.id } },
      data: { retired: true },
    });
    await then?.(tx, created);
    return created;
  });
}

// ─── Admin (Step 5) ─────────────────────────────────────────────────────

export class CollectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CollectionError";
  }
}

/** "Sleeve length" → "sleeveLength". Keys are internal; the admin only types labels. */
export function labelToKey(label: string): string {
  const words = label
    .normalize("NFKD")
    .replace(/[^\x20-\x7e]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const key = words.map((w, i) => (i === 0 ? w : w[0]!.toUpperCase() + w.slice(1))).join("");
  return /^[a-z]/.test(key) ? key : `m${key[0]?.toUpperCase() ?? ""}${key.slice(1)}`;
}

/**
 * Builds the field list from the admin's form rows. A row that already had
 * a key keeps it (renaming "Length" to "Full length" must not break fit
 * matching against older versions); new rows get a key from their label.
 */
export function fieldsFromRows(rows: { key?: string; label: string }[]): TemplateFields {
  const fields: TemplateFields = [];
  const used = new Set<string>();
  for (const row of rows) {
    const label = row.label.trim();
    if (!label) continue;
    let key = row.key && /^[a-z][a-zA-Z0-9]*$/.test(row.key) ? row.key : labelToKey(label);
    if (!key || key === "m") throw new CollectionError(`Use letters in the measurement name "${label}".`);
    if (used.has(key)) {
      if (row.key) throw new CollectionError("The same measurement is listed twice.");
      let n = 2;
      while (used.has(`${key}${n}`)) n++;
      key = `${key}${n}`;
    }
    used.add(key);
    fields.push({ key, label });
  }
  if (fields.length === 0) throw new CollectionError("Add at least one measurement.");
  const parsed = templateFieldsSchema.safeParse(fields);
  if (!parsed.success) {
    if (fields.length === 0) throw new CollectionError("Add at least one measurement.");
    if (fields.length > 20) throw new CollectionError("At most 20 measurements.");
    throw new CollectionError("Keep each measurement name under 40 characters.");
  }
  return parsed.data;
}

const templateNameSchema = z.string().trim().min(1, "Enter a name, e.g. Dress").max(40, "Keep the name under 40 characters");

export async function createTemplate(name: string, fields: TemplateFields, admin: { id: string }) {
  const parsedName = templateNameSchema.safeParse(name);
  if (!parsedName.success) throw new CollectionError(parsedName.error.issues[0]!.message);
  if (parsedName.data.toLowerCase() === SIZES_ONLY_TEMPLATE.toLowerCase()) throw new CollectionError("This name is used by the shop itself. Choose another name.");
  const parsed = templateFieldsSchema.parse(fields);
  if (parsed.length === 0) throw new CollectionError("Add at least one measurement.");
  return db().$transaction(async (tx) => {
    const exists = await tx.measurementTemplate.findFirst({
      where: { name: { equals: parsedName.data, mode: "insensitive" } },
      select: { id: true },
    });
    if (exists) throw new CollectionError("A template with this name already exists. Edit it instead.");
    const t = await tx.measurementTemplate.create({ data: { name: parsedName.data, fields: parsed }, select: { id: true } });
    await tx.auditEvent.create({
      data: { action: "TEMPLATE_CHANGED", staffId: admin.id, targetId: t.id, detail: `Template "${parsedName.data}" added (${parsed.length} measurements)` },
    });
    return t;
  });
}

/** Admin wrapper around changeTemplateFields: audited, and says what happened. */
export async function editTemplateFields(templateId: string, fields: TemplateFields, admin: { id: string }) {
  const before = await db().measurementTemplate.findUnique({ where: { id: templateId }, select: { name: true, version: true, retired: true } });
  if (!before) throw new CollectionError("Template not found.");
  if (before.retired) throw new CollectionError("This is an old version. Edit the newest version instead.");
  const result = await changeTemplateFields(templateId, fields, async (tx, r) => {
    const newVersion = r.id !== templateId;
    await tx.auditEvent.create({
      data: {
        action: "TEMPLATE_CHANGED",
        staffId: admin.id,
        targetId: r.id,
        detail: newVersion
          ? `Template "${before.name}" version ${r.version} created (outfits already using version ${before.version} keep it)`
          : `Template "${before.name}" measurements changed`,
      },
    });
  });
  return { newVersion: result.id !== templateId, version: result.version };
}

/** Only a template no outfit uses can be deleted. */
export async function deleteTemplate(templateId: string, admin: { id: string }) {
  await db().$transaction(async (tx) => {
    const t = await tx.measurementTemplate.findUnique({
      where: { id: templateId },
      select: { name: true, version: true, _count: { select: { outfits: true } } },
    });
    if (!t) throw new CollectionError("Template not found.");
    if (t._count.outfits > 0) throw new CollectionError("Outfits use this template, so it can't be deleted.");
    await tx.measurementTemplate.delete({ where: { id: templateId } });
    // If this was the newest version, the previous one becomes current again.
    const latest = await tx.measurementTemplate.findFirst({ where: { name: t.name }, orderBy: { version: "desc" }, select: { id: true } });
    if (latest) await tx.measurementTemplate.update({ where: { id: latest.id }, data: { retired: false } });
    await tx.auditEvent.create({
      data: { action: "TEMPLATE_CHANGED", staffId: admin.id, targetId: templateId, detail: `Template "${t.name}" version ${t.version} deleted (unused)` },
    });
  });
}

export async function listTemplates() {
  const rows = await db().measurementTemplate.findMany({
    where: { name: { not: SIZES_ONLY_TEMPLATE } },
    orderBy: [{ name: "asc" }, { version: "desc" }],
    include: { _count: { select: { outfits: true } } },
  });
  return rows.map((t) => ({ ...t, fields: parseTemplateFields(t.fields) }));
}
