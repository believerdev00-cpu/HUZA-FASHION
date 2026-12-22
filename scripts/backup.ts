// Free backup for Supabase Free (which keeps no backups you can restore).
//
//   npm run backup            → backups/<date>/data.json + backups/<date>/outfits/*.webp
//
// It saves the SHOP's data: settings, delivery zones, employees, measurement
// templates, outfits with their photos and sizes, orders (without client
// details), payments and the audit log. It deliberately leaves out clients'
// personal data (names, phones, addresses, measurements, design photos,
// contact messages): those are deleted after the privacy period anyway, and a
// copy on a computer would break that promise. Admin login secrets are left
// out too. Keep the backups folder private; it is ignored by git.
import "dotenv/config";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { db } from "@/lib/db";

const SAFE_TABLES = [
  "settings",
  "deliveryZone",
  "employee",
  "occasion",
  "measurementTemplate",
  "outfit",
  "outfitPhoto",
  "measurementSet",
  "requestedMeasurementGroup",
  "requestedMeasurementMonth",
  "order",
  "orderItem",
  "stockReservation",
  "payment",
  "auditEvent",
] as const;

async function main() {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  const dir = join("backups", stamp);
  await mkdir(join(dir, "outfits"), { recursive: true });

  const data: Record<string, unknown[]> = {};
  for (const table of SAFE_TABLES) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    data[table] = await (db() as any)[table].findMany();
    console.log(`${table}: ${data[table]!.length}`);
  }
  // The admin account without its password hash, 2FA secret or recovery codes.
  data.adminUser = await db().adminUser.findMany({ select: { id: true, email: true, name: true, active: true, createdAt: true } });

  await writeFile(join(dir, "data.json"), JSON.stringify({ createdAt: new Date().toISOString(), tables: data }, null, 1));

  const base = process.env.SUPABASE_URL?.replace(/\/+$/, "");
  const photos = data.outfitPhoto as { storagePath: string }[];
  let saved = 0;
  for (const p of photos) {
    const res = await fetch(`${base}/storage/v1/object/public/outfits/${p.storagePath}`);
    if (!res.ok) {
      console.warn(`photo not saved (${res.status}): ${p.storagePath}`);
      continue;
    }
    await mkdir(join(dir, "outfits", p.storagePath, ".."), { recursive: true });
    await writeFile(join(dir, "outfits", p.storagePath), Buffer.from(await res.arrayBuffer()));
    saved++;
  }
  console.log(`\nBackup written to ${dir} (${saved}/${photos.length} outfit photos). No client personal data included.`);
  await db().$disconnect();
}

main().catch((error) => {
  console.error("Backup failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
