import { cacheLife, cacheTag } from "next/cache";
import { connection } from "next/server";
import { db } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { parseTemplateFields, type TemplateFields } from "@/lib/collection/templates";
import type { AudienceKey } from "@/lib/format";
import { outfitPhotoUrl } from "@/lib/collection/photo-url";
import { ALWAYS_AVAILABLE } from "@/lib/collection/one-size";

// Read-only Collection data for the client pages. Results are cached for a
// few minutes and tagged, so admin edits and orders (which change stock) can
// refresh them at once with updateTag(COLLECTION_TAG) / updateTag(SHOP_TAG).
//
// Everything returned here is PUBLIC: no order or personal data.

export const COLLECTION_TAG = "collection";
export const SHOP_TAG = "shop-settings";

export type CatalogSet = {
  label: string;
  measurements: Record<string, number>;
  stockAvailable: number;
};

export type CatalogPhoto = { url: string; alt: string; width: number; height: number };

export type CatalogOutfit = {
  slug: string;
  name: string;
  description: string;
  fabric: string;
  audience: AudienceKey;
  priceRwf: number;
  featured: boolean;
  occasions: { slug: string; name: string }[];
  photos: CatalogPhoto[];
  templateName: string;
  fields: TemplateFields;
  /** Added with the simple form: sizes are names only (no measurements, fabric or audience). */
  sizesOnly: boolean;
  sets: CatalogSet[];
};

export type ShopInfo = {
  businessName: string;
  whatsappNumber: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  openingHours: string | null;
  mapUrl: string | null;
  fitMarginCm: number;
  depositPercent: number;
  retentionDays: number;
  /** Days after delivery for a ready-made size exchange; null = not set yet. */
  exchangeDays: number | null;
};

// Without a database (e.g. `next build` on a machine with no .env), wait for
// a real request instead of failing the build; the page then shows the error
// at request time with a clear message from src/lib/env.ts.
async function whenDatabaseConfigured() {
  if (!process.env.DATABASE_URL) await connection();
}

export async function getCollection(): Promise<CatalogOutfit[]> {
  await whenDatabaseConfigured();
  return loadCollection();
}

export async function getOutfit(slug: string): Promise<CatalogOutfit | null> {
  await whenDatabaseConfigured();
  return (await loadCollection()).find((o) => o.slug === slug) ?? null;
}

export async function getShopInfo(): Promise<ShopInfo> {
  await whenDatabaseConfigured();
  return loadShopInfo();
}

/** Templates in use by published outfits, for the Find-my-fit form. */
export async function getFitTemplates(): Promise<{ name: string; fields: TemplateFields }[]> {
  const outfits = await getCollection();
  const byName = new Map<string, Map<string, string>>();
  for (const o of outfits) {
    if (o.fields.length === 0) continue; // sold by size name only
    // An outfit may use an older version of a template; the form asks for
    // every key any version uses, so all of them can be matched.
    const fields = byName.get(o.templateName) ?? new Map<string, string>();
    for (const f of o.fields) if (!fields.has(f.key)) fields.set(f.key, f.label);
    byName.set(o.templateName, fields);
  }
  return [...byName]
    .map(([name, fields]) => ({ name, fields: [...fields].map(([key, label]) => ({ key, label })) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function loadCollection(): Promise<CatalogOutfit[]> {
  "use cache";
  cacheLife("minutes");
  cacheTag(COLLECTION_TAG);

  const outfits = await db().outfit.findMany({
    where: { status: "PUBLISHED" },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
    include: {
      template: { select: { name: true, fields: true } },
      occasions: { select: { slug: true, name: true }, orderBy: { name: "asc" } },
      photos: { orderBy: { sortOrder: "asc" } },
      sets: { where: { active: true }, orderBy: { label: "asc" } },
    },
  });

  return outfits.map((o) => {
    const sizesOnly = parseTemplateFields(o.template.fields).length === 0;
    return {
    slug: o.slug,
    name: o.name,
    description: o.description,
    fabric: o.fabric,
    audience: o.audience,
    priceRwf: o.priceRwf,
    featured: o.featured,
    occasions: o.occasions,
    photos: o.photos.flatMap((p) => {
      const url = outfitPhotoUrl(p.storagePath);
      return url ? [{ url, alt: p.alt, width: p.width, height: p.height }] : [];
    }),
    templateName: o.template.name,
    fields: parseTemplateFields(o.template.fields),
    sizesOnly,
    sets: o.sets.map((s) => ({
      label: s.label,
      measurements: s.measurements as Record<string, number>,
      // Simple-form outfits don't count stock: always available.
      stockAvailable: sizesOnly ? ALWAYS_AVAILABLE : s.stockAvailable,
    })),
    };
  });
}

async function loadShopInfo(): Promise<ShopInfo> {
  "use cache";
  cacheLife("hours");
  cacheTag(SHOP_TAG);

  const s = await getSettings();
  return {
    businessName: s.businessName,
    whatsappNumber: s.whatsappNumber,
    phone: s.phone,
    email: s.email,
    address: s.address,
    openingHours: s.openingHours,
    mapUrl: s.mapUrl,
    fitMarginCm: s.fitMarginCm,
    depositPercent: s.depositPercent,
    retentionDays: s.personalDataRetentionDays,
    exchangeDays: s.exchangeDays,
  };
}


// ─── Order options (Step 3) ─────────────────────────────────────────────
// What the order forms need. Cached with SHOP_TAG: the admin refreshes it
// (updateTag) whenever settings or delivery zones change. The server action
// that places an order re-checks everything against the database.

export type OrderOptions = {
  ordersOpen: boolean;
  zones: { id: string; name: string; feeRwf: number }[];
  readyMadeMethods: ("CASH_ON_DELIVERY" | "MTN_MOMO" | "BANK_TRANSFER")[];
  momoConfigured: boolean;
  depositPercent: number;
  retentionDays: number;
  maxPhotos: number;
};

export async function getOrderOptions(): Promise<OrderOptions> {
  await whenDatabaseConfigured();
  return loadOrderOptions();
}

async function loadOrderOptions(): Promise<OrderOptions> {
  "use cache";
  cacheLife("hours");
  cacheTag(SHOP_TAG);

  const { readyMadeMethods, isMomoConfigured } = await import("@/lib/orders/place");
  const { MAX_PHOTOS_PER_ORDER } = await import("@/lib/storage/custom-design-photos");
  const [s, zones] = await Promise.all([
    getSettings(),
    db().deliveryZone.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true, feeRwf: true } }),
  ]);
  return {
    ordersOpen: s.ordersOpen,
    zones,
    readyMadeMethods: readyMadeMethods(s) as OrderOptions["readyMadeMethods"],
    momoConfigured: isMomoConfigured(s),
    depositPercent: s.depositPercent,
    retentionDays: s.personalDataRetentionDays,
    maxPhotos: MAX_PHOTOS_PER_ORDER,
  };
}
