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

export type ContactInput = z.input<typeof contactSchema> & {
  /** One-time token from the checkout form (double-submit guard). */
  checkoutToken?: string;
};

const TOKEN_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type PlaceOrderInput = ContactInput &
  (
    | { type: "READY_MADE"; outfitSlug: string; setLabel: string; paymentMethod: PaymentMethod }
    | { type: "MADE_TO_MEASURE"; outfitSlug: string; measurements: Record<string, unknown> }
    | { type: "CUSTOM_DESIGN"; description: string; photoPaths: string[] }
    | { type: "CART"; items: CartItemInput[]; paymentMethod: PaymentMethod }
  );

/** One cart line as the browser sends it: which outfit, which size, how many. */
export type CartItemInput = { outfitSlug: string; setLabel: string; qty: number };
export const CART_MAX_ITEMS = 10;
export const CART_MAX_QTY = 5;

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
} & BankDetails): PaymentMethod[] {
  const methods: PaymentMethod[] = [];
  if (settings.enabledPaymentMethods.includes(PaymentMethod.CASH_ON_DELIVERY)) methods.push(PaymentMethod.CASH_ON_DELIVERY);
  if (isMomoConfigured(settings)) methods.push(PaymentMethod.MTN_MOMO);
  if (isBankConfigured(settings)) methods.push(PaymentMethod.BANK_TRANSFER);
  return methods;
}

export type BankDetails = { bankName?: string | null; bankAccountNumber?: string | null; bankAccountName?: string | null };

/** Bank transfer is offered only when the bank, account number and account name are all set. */
export function isBankConfigured(s: BankDetails): boolean {
  return Boolean(s.bankName?.trim() && s.bankAccountNumber?.trim() && s.bankAccountName?.trim());
}

export function isMomoConfigured(s: { momoNumber: string | null; momoAccountName: string | null }): boolean {
  return Boolean(s.momoNumber?.trim() && s.momoAccountName?.trim());
}

export async function placeOrder(input: PlaceOrderInput, deps: Deps = {}): Promise<PlacedOrder> {
  const now = deps.now ?? new Date();
  const settings = await getSettings();
  if (!settings.ordersOpen) throw new OrderError("closed", "Online ordering is not open yet.");

  // Same form sent twice (double tap, slow network, back button): the first order stands.
  const checkoutToken = typeof input.checkoutToken === "string" && TOKEN_PATTERN.test(input.checkoutToken) ? input.checkoutToken : null;
  if (checkoutToken) {
    const existing = await db().order.findUnique({ where: { checkoutToken }, select: { id: true, trackingCode: true } });
    if (existing) return { orderId: existing.id, trackingCode: existing.trackingCode };
  }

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
    checkoutToken,
    trackingCode: generateTrackingCode(),
    depositPercent: settings.depositPercent,
    deliveryZoneId: zone.id,
    deliveryZoneName: zone.name,
    deliveryFeeRwf: zone.feeRwf,
  };

  if (input.type === "CUSTOM_DESIGN") return placeCustom(input, base, personal, c.notes, deps);
  if (input.type === "CART") {
    if (!readyMadeMethods(settings).includes(input.paymentMethod)) {
      throw new OrderError("payment_method", "Choose an available payment method.", { paymentMethod: "Choose how you will pay" });
    }
    return placeCart(input.items, input.paymentMethod, base, { ...personal, notes: c.notes ?? null }, settings.stockHoldHours, now);
  }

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
  if (fields.length === 0) throw new OrderError("invalid", "This outfit is sold in ready sizes only. Choose a size and add it to your cart.");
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

/**
 * A cart: several ready-made outfits (each a size and a number of pieces) in
 * ONE order, one delivery fee. Prices come from the database; every piece is
 * held from stock in the same transaction, so the order is placed whole or
 * not at all.
 */
async function placeCart(
  raw: CartItemInput[],
  paymentMethod: PaymentMethod,
  base: { trackingCode: string; depositPercent: number; deliveryZoneId: string; deliveryZoneName: string; deliveryFeeRwf: number },
  personal: { name: string; phone: string; email: string | null; address: string; notes: string | null },
  holdHours: number,
  now: Date,
): Promise<PlacedOrder> {
  if (!Array.isArray(raw) || raw.length === 0) throw new OrderError("invalid", "Your cart is empty.");
  const lines: CartItemInput[] = [];
  for (const r of raw) {
    const qty = Number(r?.qty);
    if (typeof r?.outfitSlug !== "string" || typeof r?.setLabel !== "string" || !Number.isInteger(qty) || qty < 1 || qty > CART_MAX_QTY) {
      throw new OrderError("invalid", `Check your cart: 1 to ${CART_MAX_QTY} pieces of each item.`);
    }
    const same = lines.find((l) => l.outfitSlug === r.outfitSlug && l.setLabel === r.setLabel);
    if (same) same.qty += qty;
    else lines.push({ outfitSlug: r.outfitSlug, setLabel: r.setLabel, qty });
  }
  if (lines.length > CART_MAX_ITEMS) throw new OrderError("invalid", `At most ${CART_MAX_ITEMS} different items in one order.`);
  if (lines.some((l) => l.qty > CART_MAX_QTY)) throw new OrderError("invalid", `At most ${CART_MAX_QTY} pieces of each item.`);

  const outfits = await db().outfit.findMany({
    where: { slug: { in: [...new Set(lines.map((l) => l.outfitSlug))] }, status: "PUBLISHED" },
    select: {
      id: true, slug: true, name: true, fabric: true, priceRwf: true,
      template: { select: { fields: true } },
      sets: { where: { active: true }, select: { id: true, label: true } },
    },
  });
  const items = lines.map((l) => {
    const outfit = outfits.find((o) => o.slug === l.outfitSlug);
    if (!outfit) throw new OrderError("not_found", "An outfit in your cart is no longer available. Remove it and try again.");
    const set = outfit.sets.find((s) => s.label === l.setLabel);
    if (!set) throw new OrderError("not_found", `${outfit.name} in size ${l.setLabel} is no longer available. Remove it and try again.`);
    // Outfits added with the simple form don't count stock (always available).
    const counted = Array.isArray(outfit.template.fields) && outfit.template.fields.length > 0;
    return { outfit, set, qty: l.qty, counted };
  });
  for (const i of items) if (i.counted) await releaseExpiredHolds({ measurementSetId: i.set.id, now });

  const subtotalRwf = items.reduce((n, i) => n + i.outfit.priceRwf * i.qty, 0);
  let failed: (typeof items)[number] | null = null;
  try {
    return await withUniqueCode(base, (code) =>
      db().$transaction(async (tx) => {
        const order = await tx.order.create({
          data: {
            ...base,
            trackingCode: code,
            type: OrderType.READY_MADE,
            paymentMethod,
            subtotalRwf,
            totalRwf: subtotalRwf + base.deliveryFeeRwf,
            items: {
              create: items.map((i) => ({
                outfitId: i.outfit.id,
                outfitName: i.outfit.name,
                fabric: i.outfit.fabric || null,
                quantity: i.qty,
                unitPriceRwf: i.outfit.priceRwf,
                measurementSetId: i.set.id,
                setLabel: i.set.label,
              })),
            },
            personal: { create: personal },
          },
          select: { id: true, trackingCode: true },
        });
        for (const i of items) {
          if (!i.counted) continue;
          failed = i;
          await reserveStock(tx, { orderId: order.id, measurementSetId: i.set.id, quantity: i.qty, holdHours, now });
        }
        failed = null;
        const pieces = items.reduce((n, i) => n + i.qty, 0);
        await audit(tx, {
          action: AuditAction.ORDER_PLACED,
          staffId: null,
          orderId: order.id,
          detail: `READY_MADE cart: ${pieces} piece(s), ${items.map((i) => `${i.outfit.name} ${i.set.label}${i.qty > 1 ? ` x${i.qty}` : ""}`).join("; ")}`,
        });
        return { orderId: order.id, trackingCode: order.trackingCode };
      }),
    );
  } catch (error) {
    if (error instanceof OutOfStockError) {
      const f = failed as (typeof items)[number] | null;
      throw new OrderError(
        "out_of_stock",
        f ? `Not enough pieces left of ${f.outfit.name} in size ${f.set.label}. Lower the number or remove it, then try again.` : "An item in your cart has just sold out.",
      );
    }
    throw error;
  }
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
async function withUniqueCode<T>(base: { trackingCode: string; checkoutToken?: string | null }, run: (code: string) => Promise<T>): Promise<T> {
  try {
    return await run(base.trackingCode);
  } catch (error) {
    const target = error instanceof Prisma.PrismaClientKnownRequestError ? JSON.stringify(error.meta ?? {}) : "";
    // Two copies of the same form at the same moment: the database kept one; return it.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002" && target.includes("checkoutToken") && base.checkoutToken) {
      const existing = await db().order.findUnique({ where: { checkoutToken: base.checkoutToken }, select: { id: true, trackingCode: true } });
      if (existing) return { orderId: existing.id, trackingCode: existing.trackingCode } as T;
    }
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
