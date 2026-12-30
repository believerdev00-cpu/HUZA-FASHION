import bcrypt from "bcryptjs";
import { cleanMapLink } from "@/lib/contact/map-link";
import { z } from "zod";
import { db, type Tx } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { normalizePhone } from "@/lib/phone";
import { isBankConfigured, isMomoConfigured, readyMadeMethods } from "@/lib/orders/place";
import { EXCHANGE_DAYS_MAX, EXCHANGE_DAYS_MIN } from "@/lib/orders/exchange";
import type { PaymentMethod } from "@/generated/prisma/enums";

// SETTINGS (admin only; callers check the login with requireAdmin). Every
// change is written to the history in the same transaction.
//
// Nothing here invents business information: contact details, delivery
// zones and fees, and the MoMo number are entered by the admin. Until the
// essentials exist, online ordering cannot be switched on (readiness()).

export class SettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SettingsError";
  }
}

type Admin = { id: string };

/** Same rule as the seed and src/lib/auth (kept here so this file needs no Auth.js). */
export const PASSWORD_MIN_LENGTH = 12;

function fail(result: { success: false; error: z.ZodError }): never {
  throw new SettingsError(result.error.issues[0]?.message ?? "Check the details.");
}

async function log(tx: Tx, admin: Admin, action: "SETTINGS_CHANGED" | "ZONE_CHANGED" | "STAFF_CHANGED", detail: string, targetId?: string) {
  await tx.auditEvent.create({ data: { action, staffId: admin.id, detail, targetId } });
}

const optionalText = (max: number, what: string) =>
  z
    .string()
    .trim()
    .max(max, `Keep the ${what} under ${max} characters`)
    .transform((v) => v || null);

function optionalPhone(value: string, what: string): string | null {
  if (!value.trim()) return null;
  const e164 = normalizePhone(value);
  if (!e164) throw new SettingsError(`Enter a valid ${what}, e.g. 0788 123 456.`);
  return e164;
}

function mapLinkOrFail(value: string): string | null {
  const link = cleanMapLink(value);
  if (link === null) throw new SettingsError("Paste a Google Maps link (Share → Copy link), or leave it empty.");
  return link || null;
}

// ─── Shop details (shown to clients) ────────────────────────────────────

const shopSchema = z.object({
  businessName: z.string().trim().min(1, "Enter the business name").max(100, "Keep the business name under 100 characters"),
  phone: z.string(),
  whatsappNumber: z.string(),
  email: z
    .string()
    .trim()
    .max(200)
    .refine((v) => v === "" || z.email().safeParse(v).success, "Enter a valid email address, or leave it empty")
    .transform((v) => v.toLowerCase() || null),
  address: optionalText(300, "address"),
  openingHours: optionalText(200, "opening hours"),
  mapUrl: z.string().max(2000, "This map link is too long").default(""),
  alertEmail: z
    .string()
    .trim()
    .max(200)
    .refine((v) => v === "" || z.email().safeParse(v).success, "Enter a valid email address for alerts, or leave it empty")
    .transform((v) => v.toLowerCase() || null)
    .default(""),
});

export async function updateShopDetails(input: z.input<typeof shopSchema>, admin: Admin) {
  const parsed = shopSchema.safeParse(input);
  if (!parsed.success) fail(parsed);
  const data = {
    ...parsed.data,
    phone: optionalPhone(parsed.data.phone, "phone number"),
    whatsappNumber: optionalPhone(parsed.data.whatsappNumber, "WhatsApp number"),
    mapUrl: mapLinkOrFail(parsed.data.mapUrl),
  };
  await getSettings();
  await db().$transaction(async (tx) => {
    const before = await tx.settings.findUniqueOrThrow({ where: { id: 1 } });
    if (before.ordersOpen && !data.phone && !data.whatsappNumber) {
      throw new SettingsError("Clients need a phone or WhatsApp number while orders are open.");
    }
    await tx.settings.update({ where: { id: 1 }, data });
    await log(tx, admin, "SETTINGS_CHANGED", "Shop details changed");
  });
}

// ─── Order rules ────────────────────────────────────────────────────────

const int = (min: number, max: number, what: string) =>
  z.coerce.number(`Enter the ${what}`).int(`Use a whole number for the ${what}`).min(min, `The ${what} must be at least ${min}`).max(max, `The ${what} can be at most ${max}`);
const cm = (what: string) =>
  z.coerce.number(`Enter the ${what}`).min(0, `The ${what} can't be negative`).max(10, `The ${what} can be at most 10 cm`);

const rulesSchema = z.object({
  depositPercent: int(10, 100, "deposit percentage"),
  stockHoldHours: int(1, 168, "hold time"),
  quoteExpiryDays: int(1, 60, "days to accept a price"),
  personalDataRetentionDays: int(1, 365, "days client details are kept"),
  fitMarginCm: cm("fit margin"),
  requestGroupMarginCm: cm("grouping margin"),
  requestAlertThreshold: int(1, 1000, "popular-request number"),
});

const RULE_LABELS: Record<keyof z.output<typeof rulesSchema>, string> = {
  depositPercent: "deposit %",
  stockHoldHours: "hold hours",
  quoteExpiryDays: "quote days",
  personalDataRetentionDays: "keep client details (days)",
  fitMarginCm: "fit margin cm",
  requestGroupMarginCm: "grouping margin cm",
  requestAlertThreshold: "popular at",
};

/** New values apply to new orders; orders already placed keep their deposit. */
export async function updateOrderRules(input: Record<string, string>, admin: Admin) {
  const parsed = rulesSchema.safeParse(input);
  if (!parsed.success) fail(parsed);
  await getSettings();
  await db().$transaction(async (tx) => {
    const before = await tx.settings.findUniqueOrThrow({ where: { id: 1 } });
    const changes = (Object.keys(parsed.data) as (keyof typeof parsed.data)[])
      .filter((k) => before[k] !== parsed.data[k])
      .map((k) => `${RULE_LABELS[k]} ${before[k]} → ${parsed.data[k]}`);
    await tx.settings.update({ where: { id: 1 }, data: parsed.data });
    await log(tx, admin, "SETTINGS_CHANGED", `Order rules changed${changes.length ? ` (${changes.join("; ")})` : ""}`);
  });
}

// ─── Exchange period (ready-made size exchanges) ────────────────────────

const exchangeSchema = z.object({
  exchangeDays: int(EXCHANGE_DAYS_MIN, EXCHANGE_DAYS_MAX, "number of days for exchanges"),
});

/**
 * Sets the days a client has, after delivery, to ask for a size exchange.
 * Applies to orders delivered from now on: each delivered order keeps the
 * number it was delivered with (src/lib/orders/exchange.ts).
 */
export async function updateExchangeDays(input: Record<string, string>, admin: Admin): Promise<{ changed: boolean; days: number }> {
  const parsed = exchangeSchema.safeParse(input);
  if (!parsed.success) fail(parsed);
  const days = parsed.data.exchangeDays;
  await getSettings();
  return db().$transaction(async (tx) => {
    const before = await tx.settings.findUniqueOrThrow({ where: { id: 1 }, select: { exchangeDays: true } });
    if (before.exchangeDays === days) return { changed: false, days };
    await tx.settings.update({ where: { id: 1 }, data: { exchangeDays: days } });
    await log(tx, admin, "SETTINGS_CHANGED", `Exchange period changed (${before.exchangeDays == null ? "not set" : `${before.exchangeDays} days`} → ${days} days)`);
    return { changed: true, days };
  });
}

// ─── Payment methods ────────────────────────────────────────────────────

/**
 * Cash on delivery on/off, and Huza's MTN MoMo number and account name (MoMo
 * is offered only while both are filled in). Clients send MoMo payments
 * themselves and type the transaction ID; the admin checks it on the phone.
 */
export async function updatePayments(
  input: { cash: boolean; momoNumber: string; momoAccountName: string; bankName?: string; bankAccountNumber?: string; bankAccountName?: string },
  admin: Admin,
) {
  const momoNumber = optionalPhone(input.momoNumber, "MoMo number");
  const momoAccountName = input.momoAccountName.trim() || null;
  if (momoAccountName && momoAccountName.length > 100) throw new SettingsError("Keep the account name under 100 characters.");
  if (Boolean(momoNumber) !== Boolean(momoAccountName)) {
    throw new SettingsError("Enter both the MoMo number and the name it is registered to, or leave both empty.");
  }
  // Bank transfer: all three or none. Account numbers: digits (spaces and dashes allowed).
  const bankName = (input.bankName ?? "").trim() || null;
  const bankAccountNumber = (input.bankAccountNumber ?? "").replace(/[\s-]/g, "") || null;
  const bankAccountName = (input.bankAccountName ?? "").trim() || null;
  const bankFilled = [bankName, bankAccountNumber, bankAccountName].filter(Boolean).length;
  if (bankFilled !== 0 && bankFilled !== 3) throw new SettingsError("Enter the bank, the account number and the account name, or leave all three empty.");
  if (bankAccountNumber && !/^\d{6,24}$/.test(bankAccountNumber)) throw new SettingsError("Check the bank account number: digits only.");
  if ((bankName?.length ?? 0) > 60 || (bankAccountName?.length ?? 0) > 100) throw new SettingsError("Keep the bank and account names short.");
  await getSettings();
  await db().$transaction(async (tx) => {
    const before = await tx.settings.findUniqueOrThrow({ where: { id: 1 } });
    const others = before.enabledPaymentMethods.filter((m) => m !== "CASH_ON_DELIVERY");
    const enabledPaymentMethods: PaymentMethod[] = input.cash ? ["CASH_ON_DELIVERY", ...others] : others;
    const next = { enabledPaymentMethods, momoNumber, momoAccountName, bankName, bankAccountNumber, bankAccountName };
    if (before.ordersOpen && readyMadeMethods(next).length === 0) {
      throw new SettingsError("Orders are open: keep at least one way to pay, or close orders first.");
    }
    await tx.settings.update({ where: { id: 1 }, data: next });
    const parts = [`cash ${input.cash ? "on" : "off"}`, `MoMo ${isMomoConfigured(next) ? "on" : "off"}`, `bank transfer ${isBankConfigured(next) ? "on" : "off"}`];
    if (before.momoNumber !== momoNumber) parts.push("MoMo number changed");
    if (before.bankAccountNumber !== bankAccountNumber) parts.push("bank account changed");
    await log(tx, admin, "SETTINGS_CHANGED", `Payment methods changed (${parts.join(", ")})`);
  });
}

// ─── Delivery zones ─────────────────────────────────────────────────────

const zoneSchema = z.object({
  name: z.string().trim().min(1, "Enter the zone name, e.g. Kigali – Gasabo").max(80, "Keep the zone name under 80 characters"),
  feeRwf: z.coerce
    .number("Enter the delivery fee in RWF")
    .int("Enter the fee in whole RWF")
    .min(0, "The fee can't be negative")
    .max(1_000_000, "Check the fee"),
});

function zoneNameTaken(e: unknown) {
  return typeof e === "object" && e !== null && "code" in e && (e as { code: string }).code === "P2002";
}

/** The fee is copied onto each order when it is placed: changing it never changes old orders. */
export async function saveZone(id: string | null, input: { name: string; feeRwf: string }, admin: Admin) {
  const parsed = zoneSchema.safeParse({ ...input, feeRwf: input.feeRwf.replace(/[\s,]/g, "") });
  if (!parsed.success) fail(parsed);
  try {
    await db().$transaction(async (tx) => {
      if (id) {
        const before = await tx.deliveryZone.findUnique({ where: { id } });
        if (!before) throw new SettingsError("Zone not found.");
        await tx.deliveryZone.update({ where: { id }, data: parsed.data });
        await log(tx, admin, "ZONE_CHANGED", `Zone "${parsed.data.name}" changed (fee ${before.feeRwf} → ${parsed.data.feeRwf} RWF)`, id);
      } else {
        const z1 = await tx.deliveryZone.create({ data: parsed.data, select: { id: true } });
        await log(tx, admin, "ZONE_CHANGED", `Zone "${parsed.data.name}" added (fee ${parsed.data.feeRwf} RWF)`, z1.id);
      }
    });
  } catch (e) {
    if (zoneNameTaken(e)) throw new SettingsError("A zone with this name already exists.");
    throw e;
  }
}

export async function setZoneActive(id: string, active: boolean, admin: Admin) {
  await db().$transaction(async (tx) => {
    const zone = await tx.deliveryZone.findUnique({ where: { id } });
    if (!zone) throw new SettingsError("Zone not found.");
    if (zone.active === active) return;
    if (!active) {
      const settings = await tx.settings.findUnique({ where: { id: 1 } });
      const others = await tx.deliveryZone.count({ where: { active: true, id: { not: id } } });
      if (settings?.ordersOpen && others === 0) throw new SettingsError("Orders are open: keep at least one zone, or close orders first.");
    }
    await tx.deliveryZone.update({ where: { id }, data: { active } });
    await log(tx, admin, "ZONE_CHANGED", `Zone "${zone.name}" switched ${active ? "on" : "off"}`, id);
  });
}

/** Only a zone no order used; otherwise switch it off. */
export async function deleteZone(id: string, admin: Admin) {
  await db().$transaction(async (tx) => {
    const zone = await tx.deliveryZone.findUnique({ where: { id }, include: { _count: { select: { orders: true } } } });
    if (!zone) throw new SettingsError("Zone not found.");
    if (zone._count.orders > 0) throw new SettingsError("Orders used this zone, so it can't be deleted. Switch it off instead.");
    if (zone.active) {
      const settings = await tx.settings.findUnique({ where: { id: 1 } });
      const others = await tx.deliveryZone.count({ where: { active: true, id: { not: id } } });
      if (settings?.ordersOpen && others === 0) throw new SettingsError("Orders are open: keep at least one zone, or close orders first.");
    }
    await tx.deliveryZone.delete({ where: { id } });
    await log(tx, admin, "ZONE_CHANGED", `Zone "${zone.name}" deleted (never used)`, id);
  });
}

export async function listZones() {
  return db().deliveryZone.findMany({ orderBy: { name: "asc" }, include: { _count: { select: { orders: true } } } });
}

// ─── Opening online orders ──────────────────────────────────────────────

/** What is still missing before clients can order online. Empty = ready. */
export async function readiness(): Promise<string[]> {
  const [s, zones, outfits] = await Promise.all([
    getSettings(),
    db().deliveryZone.count({ where: { active: true } }),
    db().outfit.count({ where: { status: "PUBLISHED" } }),
  ]);
  const missing: string[] = [];
  if (zones === 0) missing.push("Add at least one delivery zone with its fee.");
  if (readyMadeMethods(s).length === 0) missing.push("Switch on cash on delivery, or enter the MoMo number and its name.");
  if (!s.phone && !s.whatsappNumber) missing.push("Enter a phone or WhatsApp number for clients.");
  if (outfits === 0) missing.push("Publish at least one outfit in the Collection.");
  return missing;
}

export async function setOrdersOpen(open: boolean, admin: Admin) {
  if (open) {
    const missing = await readiness();
    if (missing.length > 0) throw new SettingsError(`Not ready yet: ${missing.join(" ")}`);
  }
  await getSettings();
  await db().$transaction(async (tx) => {
    await tx.settings.update({ where: { id: 1 }, data: { ordersOpen: open } });
    await log(tx, admin, "SETTINGS_CHANGED", open ? "Online orders opened" : "Online orders closed");
  });
}

// ─── Admin password ─────────────────────────────────────────────────────

/**
 * Checks the current password, saves the new one, and logs out EVERY
 * session (other phones and computers too): sessionVersion goes up.
 */
export async function changeAdminPassword(adminId: string, input: { current: string; next: string; confirm: string }) {
  if (input.next !== input.confirm) throw new SettingsError("The two new passwords are not the same.");
  if (input.next.length < PASSWORD_MIN_LENGTH) throw new SettingsError(`Use at least ${PASSWORD_MIN_LENGTH} characters for the new password.`);
  if (input.next.length > 200) throw new SettingsError("Use at most 200 characters.");
  if (input.next === input.current) throw new SettingsError("Choose a password different from the current one.");
  const admin = await db().adminUser.findUnique({ where: { id: adminId }, select: { passwordHash: true } });
  if (!admin || !(await bcrypt.compare(input.current, admin.passwordHash))) throw new SettingsError("The current password is wrong.");
  const passwordHash = await bcrypt.hash(input.next, 12);
  await db().$transaction(async (tx) => {
    // Conditional on the old hash: two changes at once can't both win.
    const changed = await tx.adminUser.updateMany({
      where: { id: adminId, passwordHash: admin.passwordHash },
      data: { passwordHash, sessionVersion: { increment: 1 } },
    });
    if (changed.count === 0) throw new SettingsError("The password was just changed. Please log in again.");
    await log(tx, { id: adminId }, "STAFF_CHANGED", "Admin password changed: all devices logged out");
  });
}
