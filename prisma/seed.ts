// Database seed, in two parts.
//
//   npm run db:seed          BASE data, safe for production: settings,
//                            measurement templates, occasions and the first
//                            director account.
//   npm run db:seed:sample   BASE + SAMPLE data for development: placeholder
//                            delivery zones and outfits with sizes and stock.
//                            Refused unless the database is on this computer,
//                            so fake outfits can never go live.
//
// Both only ADD missing rows: existing rows are never changed or deleted
// (upserts with an empty update). Note that rows the admin deleted (an occasion,
// a sample outfit or size) come back on the next run.
import "dotenv/config";
import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { refuseNonLocalUrl, refuseNonLoopbackServer } from "@/lib/local-db-guard";
import { measurementsSchema, parseTemplateFields, type TemplateFields } from "@/lib/collection/templates";
import { Audience, OutfitStatus } from "@/generated/prisma/enums";

const TEMPLATES: Record<string, TemplateFields> = {
  Dress: [
    { key: "bust", label: "Bust" },
    { key: "waist", label: "Waist" },
    { key: "hips", label: "Hips" },
    { key: "length", label: "Length" },
  ],
  Shirt: [
    { key: "chest", label: "Chest" },
    { key: "shoulder", label: "Shoulder" },
    { key: "sleeve", label: "Sleeve" },
    { key: "length", label: "Length" },
  ],
  Trousers: [
    { key: "waist", label: "Waist" },
    { key: "hips", label: "Hips" },
    { key: "inseam", label: "Inseam" },
    { key: "length", label: "Length" },
  ],
  Suit: [
    { key: "chest", label: "Chest" },
    { key: "waist", label: "Waist" },
    { key: "shoulder", label: "Shoulder" },
    { key: "sleeve", label: "Sleeve" },
    { key: "jacketLength", label: "Jacket length" },
    { key: "inseam", label: "Inseam" },
  ],
};

const OCCASIONS = [
  { name: "Wedding", slug: "wedding" },
  { name: "Ceremony", slug: "ceremony" },
  { name: "Office", slug: "office" },
  { name: "Everyday", slug: "everyday" },
];

// Placeholder zones and fees (open decision in the brief).
const ZONES = [
  { name: "Kigali – Nyarugenge", feeRwf: 2000 },
  { name: "Kigali – Gasabo", feeRwf: 2500 },
  { name: "Kigali – Kicukiro", feeRwf: 2500 },
  { name: "Outside Kigali", feeRwf: 5000 },
];

type SeedOutfit = {
  slug: string;
  name: string;
  description: string;
  fabric: string;
  audience: Audience;
  priceRwf: number;
  template: keyof typeof TEMPLATES;
  occasions: string[];
  featured?: boolean;
  status?: OutfitStatus;
  sets: { label: string; measurements: Record<string, number>; stock: number }[];
};

const OUTFITS: SeedOutfit[] = [
  {
    slug: "kitenge-wrap-dress",
    name: "Kitenge Wrap Dress",
    description: "A wrap dress in bold kitenge print, tied at the waist.",
    fabric: "Cotton kitenge",
    audience: Audience.WOMEN,
    priceRwf: 45000,
    template: "Dress",
    occasions: ["ceremony", "everyday"],
    featured: true,
    sets: [
      { label: "A", measurements: { bust: 86, waist: 68, hips: 94, length: 110 }, stock: 3 },
      { label: "B", measurements: { bust: 92, waist: 74, hips: 100, length: 112 }, stock: 1 },
      { label: "C", measurements: { bust: 98, waist: 80, hips: 106, length: 114 }, stock: 0 },
    ],
  },
  {
    slug: "umushanana-ceremony-set",
    name: "Umushanana Ceremony Set",
    description: "Traditional draped umushanana with a matching sash.",
    fabric: "Silk blend",
    audience: Audience.WOMEN,
    priceRwf: 120000,
    template: "Dress",
    occasions: ["wedding", "ceremony"],
    featured: true,
    sets: [
      { label: "A", measurements: { bust: 88, waist: 70, hips: 96, length: 150 }, stock: 2 },
      { label: "B", measurements: { bust: 96, waist: 78, hips: 104, length: 152 }, stock: 2 },
    ],
  },
  {
    slug: "imigongo-print-shirt",
    name: "Imigongo Print Shirt",
    description: "Short-sleeve shirt with a geometric imigongo-inspired print.",
    fabric: "Cotton",
    audience: Audience.MEN,
    priceRwf: 28000,
    template: "Shirt",
    occasions: ["office", "everyday"],
    featured: true,
    sets: [
      { label: "A", measurements: { chest: 96, shoulder: 44, sleeve: 24, length: 74 }, stock: 4 },
      { label: "B", measurements: { chest: 104, shoulder: 47, sleeve: 25, length: 76 }, stock: 2 },
      { label: "C", measurements: { chest: 112, shoulder: 50, sleeve: 26, length: 78 }, stock: 1 },
    ],
  },
  {
    slug: "classic-kitenge-suit",
    name: "Classic Kitenge Suit",
    description: "Two-piece suit with kitenge lapels and pocket square.",
    fabric: "Wool blend with kitenge trim",
    audience: Audience.MEN,
    priceRwf: 150000,
    template: "Suit",
    occasions: ["wedding"],
    sets: [
      { label: "A", measurements: { chest: 100, waist: 86, shoulder: 45, sleeve: 62, jacketLength: 74, inseam: 80 }, stock: 1 },
      { label: "B", measurements: { chest: 108, waist: 94, shoulder: 48, sleeve: 64, jacketLength: 76, inseam: 82 }, stock: 0 },
    ],
  },
  {
    slug: "childrens-party-dress",
    name: "Children's Party Dress",
    description: "Flared party dress for girls, with a soft lining.",
    fabric: "Cotton with satin lining",
    audience: Audience.CHILDREN,
    priceRwf: 22000,
    template: "Dress",
    occasions: ["ceremony", "wedding"],
    sets: [
      { label: "A", measurements: { bust: 56, waist: 52, hips: 60, length: 60 }, stock: 3 },
      { label: "B", measurements: { bust: 62, waist: 56, hips: 66, length: 70 }, stock: 2 },
    ],
  },
  {
    slug: "tailored-trousers",
    name: "Tailored Trousers",
    description: "Straight-leg trousers with a pressed crease.",
    fabric: "Polyester-viscose",
    audience: Audience.MEN,
    priceRwf: 25000,
    template: "Trousers",
    occasions: ["office"],
    status: OutfitStatus.DRAFT,
    sets: [{ label: "A", measurements: { waist: 82, hips: 98, inseam: 80, length: 104 }, stock: 5 }],
  },
];

async function main() {
  const sample = process.argv.includes("--sample");
  const prisma = db();
  if (sample) {
    // Same two locks as the database tests: the URL, then the real server.
    let refused = refuseNonLocalUrl(process.env.DATABASE_URL ?? "", "DATABASE_URL");
    if (!refused) {
      const [row] = await prisma.$queryRaw<{ addr: string | null }[]>`SELECT inet_server_addr()::text AS addr`;
      refused = refuseNonLoopbackServer(row?.addr ?? null);
    }
    if (refused) {
      throw new Error(
        `Refusing to add SAMPLE outfits and zones: ${refused}. Sample data is for a local database only. ` +
          "For production, run `npm run db:seed` (base data only).",
      );
    }
  }

  await prisma.settings.upsert({
    where: { id: 1 },
    update: {},
    create: { id: 1, businessName: "Huza Fashion" },
  });

  const templateIds: Record<string, string> = {};
  for (const [name, fields] of Object.entries(TEMPLATES)) {
    const t = await prisma.measurementTemplate.upsert({
      where: { name_version: { name, version: 1 } },
      update: {},
      create: { name, version: 1, fields: parseTemplateFields(fields) },
    });
    templateIds[name] = t.id;
  }

  for (const o of OCCASIONS) {
    await prisma.occasion.upsert({ where: { slug: o.slug }, update: {}, create: o });
  }

  if (sample) await seedSample(templateIds);

  // THE admin account: the only login. Created once; if an active admin
  // already exists, nothing is created or changed (there is one admin).
  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  const existing = await prisma.adminUser.findFirst({ where: { active: true }, select: { email: true } });
  if (existing) {
    console.log(`Admin account already exists (${existing.email}): not changed.`);
  } else if (email && password) {
    if (password.length < 12) throw new Error("SEED_ADMIN_PASSWORD must be at least 12 characters.");
    const admin = await prisma.adminUser.create({
      data: { email, name: process.env.SEED_ADMIN_NAME?.trim() || "Admin", passwordHash: await bcrypt.hash(password, 12) },
    });
    // Linking the authenticator app needs this one-time code (shown once).
    const { issueSetupCode } = await import("@/lib/auth/two-factor");
    console.log(`Admin account ready: ${email}`);
    console.log(`Two-step login setup code: ${await issueSetupCode(admin.id)}   (works for 24 hours)`);
  } else {
    console.log("SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD not set: no admin account created.");
  }

  console.log(
    sample
      ? `Seeded base data + SAMPLE data: ${OUTFITS.length} outfits, ${ZONES.length} zones.`
      : `Seeded base data: settings, ${Object.keys(TEMPLATES).length} templates, ${OCCASIONS.length} occasions. No sample outfits or zones.`,
  );
}

/** Placeholder zones and outfits. Only for a local development database. */
async function seedSample(templateIds: Record<string, string>) {
  const prisma = db();
  for (const z of ZONES) {
    await prisma.deliveryZone.upsert({ where: { name: z.name }, update: {}, create: z });
  }

  for (const [index, o] of OUTFITS.entries()) {
    const check = measurementsSchema(TEMPLATES[o.template]!);
    const outfit = await prisma.outfit.upsert({
      where: { slug: o.slug },
      update: {},
      create: {
        slug: o.slug,
        name: o.name,
        description: o.description,
        fabric: o.fabric,
        audience: o.audience,
        priceRwf: o.priceRwf,
        status: o.status ?? OutfitStatus.PUBLISHED,
        featured: o.featured ?? false,
        sortOrder: index,
        templateId: templateIds[o.template]!,
        occasions: { connect: o.occasions.map((slug) => ({ slug })) },
      },
    });
    for (const s of o.sets) {
      await prisma.measurementSet.upsert({
        where: { outfitId_label: { outfitId: outfit.id, label: s.label } },
        update: {},
        create: {
          outfitId: outfit.id,
          label: s.label,
          measurements: check.parse(s.measurements),
          stockAvailable: s.stock,
        },
      });
    }
  }
}

main()
  .then(() => db().$disconnect())
  .catch(async (error) => {
    console.error(error);
    await db().$disconnect();
    process.exit(1);
  });
