import { randomUUID } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { getSettings } from "@/lib/settings";
import { normalizePhone } from "@/lib/phone";
import { measurementsSchema, parseTemplateFields } from "@/lib/collection/templates";
import { generateTrackingCode } from "@/lib/orders/tracking-code";
import { OutOfStockError, releaseExpiredHolds, reserveStock } from "@/lib/orders/stock";
import { countIfNoSetFits } from "@/lib/orders/requested-measurements";
import { CUSTOM_DESIGN_BUCKET, removeFiles } from "@/lib/storage";
import { isStagingPath, MAX_PHOTOS_PER_ORDER, processIncomingPhoto } from "@/lib/storage/custom-design-photos";
import { AuditAction, OrderType, PaymentMethod } from "@/generated/prisma/enums";
import { Prisma } from "@/generated/prisma/client";

// Placing an order (no account). Everything the client sends is checked
// here, on the server: the price, delivery fee and deposit come from the
// database, never from the form.
//
// PRIVACY: name, phone, email, address and notes go ONLY to
// OrderPersonalData; measurements ONLY to OrderItemMeasurement; photos ONLY
// to CustomDesignPhoto (private bucket). The deletion job removes all three.

export type OrderErrorCode =
  | "closed"
  | "invalid"
  | "no_zone"
  | "not_found"
  | "out_of_stock"
  | "payment_method"
  | "photos";

export class OrderError extends Error {
  constructor(
    public readonly code: OrderErrorCode,
    message: string,
    public readonly fieldErrors: Record<string, string> = {},
  ) {
    super(message);
    this.name = "OrderError";
  }
}

const contactSchema = z.object({
  name: z.string().trim().min(2, "Enter your name").max(80),
  phone: z.string().trim().min(6, "Enter your phone number").max(30),
  email: z
    .string()
    .trim()
    .max(120)
    .optional()
    .transform((v) => (v ? v.toLowerCase() : undefined))
    .pipe(z.email("Enter a valid email or leave it empty").optional()),
  address: z.string().trim().min(5, "Enter your delivery address").max(300),
  zoneId: z.string().min(1, "Choose a delivery zone"),
  notes: z.string().trim().max(500).optional(),
  consent: z.literal(true, { error: "Please agree so we can use your details for this order" }),
});

export type ContactInput = z.input<typeof contactSchema>;

export type PlaceOrderInput = ContactInput &
  (
    | { type: "READY_MADE"; outfitSlug: string; setLabel: string; paymentMethod: PaymentMethod }
    | { type: "MADE_TO_MEASURE"; outfitSlug: string; measurements: Record<string, unknown> }
    | { type: "CUSTOM_DESIGN"; description: string; photoPaths: string[] }
  );

export type PlacedOrder = { orderId: string; trackingCode: string };

type Deps = {
  now?: Date;
  /** Replaced in tests; defaults to the real photo pipeline (check, strip metadata, re-encode). */
  processPhoto?: (stagingPath: string, orderId: string) => Promise<string>;
};

/** Which payment methods a ready-made order can use right now. */
export function readyMadeMethods(settings: {
  enabledPaymentMethods: PaymentMethod[];
  momoNumber: string | null;
  momoAccountName: string | null;
}): PaymentMethod[] {
  const methods: PaymentMethod[] = [];
  if (settings.enabledPaymentMethods.includes(PaymentMethod.CASH_ON_DELIVERY)) methods.push(PaymentMethod.CASH_ON_DELIVERY);
  if (isMomoConfigured(settings)) methods.push(PaymentMethod.MTN_MOMO);
  return methods;
}

export function isMomoConfigured(s: { momoNumber: string | null; momoAccountName: string | null }): boolean {
  return Boolean(s.momoNumber?.trim() && s.momoAccountName?.trim());
}

export async function placeOrder(input: PlaceOrderInput, deps: Deps = {}): Promise<PlacedOrder> {
  const now = deps.now ?? new Date();
  const settings = await getSettings();
  if (!settings.ordersOpen) throw new OrderError("closed", "Online ordering is not open yet.");

  const contact = contactSchema.safeParse(input);
  const fieldErrors: Record<string, string> = {};
  if (!contact.success) {
    for (const issue of contact.error.issues) fieldErrors[String(issue.path[0])] ??= issue.message;
  }
  const phone = normalizePhone(String(input.phone ?? ""));
  if (!phone) fieldErrors.phone ??= "Enter a valid phone number, e.g. 0788 123 456";
  if (!contact.success || !phone) throw new OrderError("invalid", "Please check the highlighted fields.", fieldErrors);
  const c = contact.data;

  const zone = await db().deliveryZone.findFirst({ where: { id: c.zoneId, active: true } });
  if (!zone) throw new OrderError("no_zone", "Choose a delivery zone.", { zoneId: "Choose a delivery zone" });

  const personal = { name: c.name, phone, email: c.email ?? null, address: c.address };
  const base = {
    trackingCode: generateTrackingCode(),
    depositPercent: settings.depositPercent,
    deliveryZoneId: zone.id,
    deliveryZoneName: zone.name,
    deliveryFeeRwf: zone.feeRwf,
  };

  if (input.type === "CUSTOM_DESIGN") return placeCustom(input, base, personal, c.notes, deps);

  const outfit = await db().outfit.findFirst({
    where: { slug: input.outfitSlug, status: "PUBLISHED" },
    include: { template: { select: { name: true, fields: true } } },
  });
  if (!outfit) throw new OrderError("not_found", "This outfit is no longer available.");
  const item = { outfitId: outfit.id, outfitName: outfit.name, fabric: outfit.fabric, quantity: 1, unitPriceRwf: outfit.priceRwf };
  const totals = { subtotalRwf: outfit.priceRwf, totalRwf: outfit.priceRwf + zone.feeRwf };

  if (input.type === "READY_MADE") {
    if (!readyMadeMethods(settings).includes(input.paymentMethod)) {
      throw new OrderError("payment_method", "Choose an available payment method.", { paymentMethod: "Choose how you will pay" });
    }
    const set = await db().measurementSet.findFirst({
      where: { outfitId: outfit.id, label: input.setLabel, active: true },
      select: { id: true, label: true },
    });
    if (!set) throw new OrderError("not_found", "This size is no longer available.");
    // Free stock whose hold ran out, so it can be sold now rather than at the next cron run.
    await releaseExpiredHolds({ measurementSetId: set.id, now });

    try {
      return await withUniqueCode(base, (code) =>
        db().$transaction(async (tx) => {
          const order = await tx.order.create({
            data: {
              ...base,
              trackingCode: code,
              type: OrderType.READY_MADE,
              paymentMethod: input.paymentMethod,
              ...totals,
              items: { create: { ...item, measurementSetId: set.id, setLabel: set.label } },
              personal: { create: { ...personal, notes: c.notes ?? null } },
            },
            select: { id: true, trackingCode: true },
          });
          await reserveStock(tx, { orderId: order.id, measurementSetId: set.id, quantity: 1, holdHours: settings.stockHoldHours, now });
          await audit(tx, { action: AuditAction.ORDER_PLACED, staffId: null, orderId: order.id, detail: `READY_MADE size ${set.label}` });
          return { orderId: order.id, trackingCode: order.trackingCode };
        }),
      );
    } catch (error) {
      if (error instanceof OutOfStockError) {
        throw new OrderError("out_of_stock", `Size ${set.label} has just sold out. You can still order it sewn in your measurements.`);
      }
      throw error;
    }
  }

  // MADE_TO_MEASURE
  const fields = parseTemplateFields(outfit.template.fields);
  const parsed = measurementsSchema(fields).safeParse(
    Object.fromEntries(fields.map((f) => [f.key, toNumber(input.measurements?.[f.key])])),
  );
  if (!parsed.success) {
    const errs: Record<string, string> = {};
    for (const issue of parsed.error.issues) errs[`m_${String(issue.path[0])}`] = "Enter a number between 1 and 300 cm";
    throw new OrderError("invalid", "Please check your measurements.", errs);
  }
  const values = parsed.data as Record<string, number>;

  return withUniqueCode(base, (code) =>
    db().$transaction(async (tx) => {
      const order = await tx.order.create({
        data: {
          ...base,
          trackingCode: code,
          type: OrderType.MADE_TO_MEASURE,
          ...totals,
          items: { create: { ...item, measurements: { create: { values } } } },
          personal: { create: { ...personal, notes: c.notes ?? null } },
        },
        select: { id: true, trackingCode: true },
      });
      const counted = await countIfNoSetFits(tx, {
        outfitId: outfit.id,
        templateName: outfit.template.name,
        fields,
        values,
        fitMarginCm: settings.fitMarginCm,
        groupMarginCm: settings.requestGroupMarginCm,
        now,
      });
      await audit(tx, {
        action: AuditAction.ORDER_PLACED,
        staffId: null,
        orderId: order.id,
        detail: counted ? "MADE_TO_MEASURE (no ready size fits: counted as requested measurements)" : "MADE_TO_MEASURE",
      });
      return { orderId: order.id, trackingCode: order.trackingCode };
    }),
  );
}

async function placeCustom(
  input: Extract<PlaceOrderInput, { type: "CUSTOM_DESIGN" }>,
  base: { trackingCode: string; depositPercent: number; deliveryZoneId: string; deliveryZoneName: string; deliveryFeeRwf: number },
  personal: { name: string; phone: string; email: string | null; address: string },
  deliveryNotes: string | undefined,
  deps: Deps,
): Promise<PlacedOrder> {
  const description = String(input.description ?? "").trim();
  if (description.length < 10 || description.length > 1000) {
    throw new OrderError("invalid", "Please describe your design.", { description: "Describe your design in 10 to 1000 characters" });
  }
  const paths = [...new Set(input.photoPaths ?? [])];
  if (paths.length < 1 || paths.length > MAX_PHOTOS_PER_ORDER || !paths.every(isStagingPath)) {
    throw new OrderError("photos", `Add 1 to ${MAX_PHOTOS_PER_ORDER} photos of your design.`, {
      photos: `Add 1 to ${MAX_PHOTOS_PER_ORDER} photos`,
    });
  }

  // Photos are processed BEFORE the database transaction (storage calls are
  // slow), into a folder named after the order id chosen here.
  const orderId = randomUUID();
  const process = deps.processPhoto ?? processIncomingPhoto;
  const stored: string[] = [];
  try {
    for (const p of paths) stored.push(await process(p, orderId));
  } catch (error) {
    await removeFiles(CUSTOM_DESIGN_BUCKET, stored).catch(() => {});
    console.error("custom order: photo processing failed", error instanceof Error ? error.message : error);
    throw new OrderError("photos", "One of your photos could not be read. Please use a JPEG, PNG, WebP or HEIC photo.", {
      photos: "A photo could not be read",
    });
  }

  const notes = [`Design: ${description}`, deliveryNotes ? `Delivery: ${deliveryNotes}` : null].filter(Boolean).join("\n\n");
  try {
    return await withUniqueCode(base, (code) =>
      db().$transaction(async (tx) => {
        const order = await tx.order.create({
          data: {
            ...base,
            id: orderId,
            trackingCode: code,
            type: OrderType.CUSTOM_DESIGN,
            // Price unknown until Huza sends a quote.
            subtotalRwf: null,
            totalRwf: null,
            items: { create: { outfitName: "Custom design", quantity: 1 } },
            personal: { create: { ...personal, notes } },
            designPhotos: { create: stored.map((storagePath) => ({ storagePath })) },
          },
          select: { id: true, trackingCode: true },
        });
        await audit(tx, { action: AuditAction.ORDER_PLACED, staffId: null, orderId: order.id, detail: `CUSTOM_DESIGN, ${stored.length} photo(s)` });
        return { orderId: order.id, trackingCode: order.trackingCode };
      }),
    );
  } catch (error) {
    await removeFiles(CUSTOM_DESIGN_BUCKET, stored).catch(() => {});
    throw error;
  }
}

/** Retries once with a new code in the (astronomically unlikely) case of a collision. */
async function withUniqueCode<T>(base: { trackingCode: string }, run: (code: string) => Promise<T>): Promise<T> {
  try {
    return await run(base.trackingCode);
  } catch (error) {
    const target = error instanceof Prisma.PrismaClientKnownRequestError ? String(error.meta?.target ?? "") : "";
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002" && target.includes("trackingCode")) {
      return run(generateTrackingCode());
    }
    throw error;
  }
}

function toNumber(value: unknown): number | undefined {
  if (typeof value === "number") return value;
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const n = Number(value.trim().replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}
