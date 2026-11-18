import { z } from "zod";
import { db } from "@/lib/db";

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
  .min(1)
  .max(20)
  .refine((fields) => new Set(fields.map((f) => f.key)).size === fields.length, "Keys must be unique");

export type TemplateFields = z.infer<typeof templateFieldsSchema>;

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
export async function changeTemplateFields(templateId: string, fields: TemplateFields) {
  const parsed = templateFieldsSchema.parse(fields);
  return db().$transaction(async (tx) => {
    const template = await tx.measurementTemplate.findUniqueOrThrow({
      where: { id: templateId },
      include: { _count: { select: { outfits: true } } },
    });

    if (template._count.outfits === 0) {
      return tx.measurementTemplate.update({ where: { id: templateId }, data: { fields: parsed } });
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
    return created;
  });
}
