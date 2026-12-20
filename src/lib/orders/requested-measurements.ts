import type { Tx } from "@/lib/db";
import { matchSets, type FitField } from "@/lib/collection/fit";
import { enqueue } from "@/lib/notify";

// Anonymous demand counter (table RequestedMeasurementGroup). When a
// made-to-measure order's measurements match NO ready size of the outfit,
// the request is counted, grouped with earlier requests within
// Settings.requestGroupMarginCm. Nothing links a group to an order or a
// person, so the deletion job never needs to touch it.

/** First day of the month (UTC), the key of RequestedMeasurementMonth. */
export function monthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Pure: is a request within `marginCm` of a group's reference values on every field? */
export function withinGroup(
  fields: FitField[],
  reference: Record<string, number>,
  values: Record<string, number>,
  marginCm: number,
): boolean {
  return fields.every((f) => {
    const ref = reference[f.key];
    const v = values[f.key];
    return typeof ref === "number" && typeof v === "number" && Math.abs(ref - v) <= marginCm + 1e-9;
  });
}

/**
 * Counts the request if no active set of the outfit fits. Call inside the
 * order transaction. Returns true when it was counted.
 */
export async function countIfNoSetFits(
  tx: Tx,
  input: {
    outfitId: string;
    templateName: string;
    fields: FitField[];
    values: Record<string, number>;
    fitMarginCm: number;
    groupMarginCm: number;
    now?: Date;
  },
): Promise<boolean> {
  const now = input.now ?? new Date();
  const sets = await tx.measurementSet.findMany({
    where: { outfitId: input.outfitId, active: true },
    select: { label: true, measurements: true },
  });
  const fit = matchSets(
    { [input.templateName]: input.values },
    input.templateName,
    input.fields,
    sets.map((s) => ({ label: s.label, measurements: s.measurements as Record<string, number> })),
    input.fitMarginCm,
  );
  if (fit.kind === "fits") return false;

  const groups = await tx.requestedMeasurementGroup.findMany({
    where: { outfitId: input.outfitId, addedAsSetId: null },
    select: { id: true, measurements: true },
    orderBy: { firstRequestedAt: "asc" },
  });
  const existing = groups.find((g) =>
    withinGroup(input.fields, g.measurements as Record<string, number>, input.values, input.groupMarginCm),
  );

  const month = monthStart(now);
  const group = existing
    ? await tx.requestedMeasurementGroup.update({
        where: { id: existing.id },
        data: { requestCount: { increment: 1 }, lastRequestedAt: now },
        select: { id: true, requestCount: true, alertSentAt: true },
      })
    : await tx.requestedMeasurementGroup.create({
        data: { outfitId: input.outfitId, measurements: input.values, requestCount: 1, firstRequestedAt: now, lastRequestedAt: now },
        select: { id: true, requestCount: true, alertSentAt: true },
      });

  // Popular: tell the admin once, when the group reaches the threshold.
  if (!group.alertSentAt) {
    const { requestAlertThreshold } = (await tx.settings.findUnique({ where: { id: 1 }, select: { requestAlertThreshold: true } })) ?? { requestAlertThreshold: 5 };
    if (group.requestCount >= requestAlertThreshold) {
      const marked = await tx.requestedMeasurementGroup.updateMany({ where: { id: group.id, alertSentAt: null }, data: { alertSentAt: now } });
      if (marked.count === 1) await enqueue(tx, "popular_request", { targetId: group.id });
    }
  }

  await tx.requestedMeasurementMonth.upsert({
    where: { groupId_month: { groupId: group.id, month } },
    update: { count: { increment: 1 } },
    create: { groupId: group.id, month, count: 1 },
  });
  return true;
}
