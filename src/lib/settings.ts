import { db } from "@/lib/db";

/** The single Settings row (id = 1), created with defaults if missing. */
export async function getSettings() {
  return db().settings.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
}
