import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { authEnv } from "@/lib/env";
import { consumeRateLimit } from "@/lib/rate-limit";

// Mandatory second login step: a 6-digit code from an authenticator app
// (TOTP, RFC 6238: SHA-1, 30 seconds), or a one-time recovery code.
//
// - The app's secret is stored encrypted with a key made from AUTH_SECRET.
//   Changing AUTH_SECRET therefore needs `npm run admin:reset-2fa`.
// - A code works once, attempts are rate limited, and recovery codes are
//   stored only as hashes.
// - Passing gives a signed httpOnly cookie tied to this one login (sid).

const STEP_SECONDS = 30;
const RECOVERY_CODES = 8;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const READABLE = "23456789ABCDEFGHJKMNPQRSTVWXYZ"; // no look-alikes

export const TWO_FACTOR_COOKIE = "huza_2fa";
const PASS_SECONDS = 12 * 60 * 60; // same as the login session

export const twoFactorCookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/admin",
  maxAge: PASS_SECONDS,
};

export type TwoFactorResult = { ok: true; recoveryCodes?: string[] } | { ok: false; reason: "wrong" | "rate_limited" };

// ─── Codes ──────────────────────────────────────────────────────────────

export function toBase32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  return bits > 0 ? out + ALPHABET[(value << (5 - bits)) & 31] : out;
}

export function totpAt(secret: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", secret).update(counter).digest();
  const offset = mac[mac.length - 1]! & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

const stepAt = (now: number) => Math.floor(now / 1000 / STEP_SECONDS);

/** The step a code belongs to (one step of clock drift allowed), or null. */
export function matchingStep(secret: Buffer, code: string, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const current = stepAt(now);
  for (const step of [current, current - 1, current + 1]) {
    if (timingSafeEqual(Buffer.from(totpAt(secret, step)), Buffer.from(code))) return step;
  }
  return null;
}

// ─── Storage of secrets ─────────────────────────────────────────────────

const encryptionKey = () => Buffer.from(hkdfSync("sha256", authEnv().AUTH_SECRET, "", "huza-totp-secret", 32));

export function encryptSecret(secret: Buffer, adminId: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv).setAAD(Buffer.from(adminId));
  const data = Buffer.concat([cipher.update(secret), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url");
}

export function decryptSecret(stored: string, adminId: string): Buffer {
  const raw = Buffer.from(stored, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), raw.subarray(0, 12), { authTagLength: 16 });
  decipher.setAAD(Buffer.from(adminId)).setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]);
}

const normalizeRecovery = (code: string) => code.toUpperCase().replace(/[^0-9A-Z]/g, "");

function hashRecovery(code: string, adminId: string): string {
  return createHmac("sha256", authEnv().AUTH_SECRET).update(`recovery:${adminId}:${normalizeRecovery(code)}`).digest("base64url");
}

function newRecoveryCode(): string {
  const c = Array.from({ length: 12 }, () => READABLE[randomInt(READABLE.length)]).join("");
  return `${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8)}`;
}

// ─── The pass cookie ────────────────────────────────────────────────────

const signPass = (payload: string) => createHmac("sha256", authEnv().AUTH_SECRET).update(`2fa:${payload}`).digest("base64url");

export function createTwoFactorPass(adminId: string, sid: string, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + PASS_SECONDS;
  return `${exp}.${signPass(`${adminId}.${sid}.${exp}`)}`;
}

export function isTwoFactorPass(token: string | undefined, adminId: string, sid: string, now = Date.now()): boolean {
  const [exp, mac, extra] = (token ?? "").split(".");
  if (!sid || !exp || !mac || extra !== undefined || !/^\d+$/.test(exp) || Number(exp) * 1000 < now) return false;
  const expected = Buffer.from(signPass(`${adminId}.${sid}.${exp}`));
  const given = Buffer.from(mac);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// ─── Setting up and checking ────────────────────────────────────────────

/** The secret to scan, made on the first visit. Null once two-step login is on: it is never shown again. */
export async function pendingSetup(admin: { id: string; email: string }): Promise<{ keyText: string; uri: string } | null> {
  await db().adminUser.updateMany({
    where: { id: admin.id, totpSecret: null },
    data: { totpSecret: encryptSecret(randomBytes(20), admin.id) },
  });
  const row = await db().adminUser.findUniqueOrThrow({ where: { id: admin.id }, select: { totpSecret: true, totpEnabledAt: true } });
  if (row.totpEnabledAt || !row.totpSecret) return null;
  const key = toBase32(decryptSecret(row.totpSecret, admin.id));
  const uri = `otpauth://totp/${encodeURIComponent(`Huza Fashion:${admin.email}`)}?secret=${key}&issuer=${encodeURIComponent("Huza Fashion")}`;
  return { keyText: key, uri };
}

/** Checks a code. The first correct one switches two-step login on and returns the recovery codes. */
export async function checkSecondStep(adminId: string, input: string, now = Date.now()): Promise<TwoFactorResult> {
  if (!(await consumeRateLimit("twoFactor", adminId)).allowed) return { ok: false, reason: "rate_limited" };
  const admin = await db().adminUser.findUnique({
    where: { id: adminId },
    select: { totpSecret: true, totpEnabledAt: true, recoveryCodeHashes: true },
  });
  if (!admin?.totpSecret) return { ok: false, reason: "wrong" };

  const step = matchingStep(decryptSecret(admin.totpSecret, adminId), input.replace(/\s/g, ""), now);
  if (step !== null) {
    const recoveryCodes = admin.totpEnabledAt ? undefined : Array.from({ length: RECOVERY_CODES }, newRecoveryCode);
    const accepted = await db().$transaction(async (tx) => {
      // Conditional, so the same code can't be used twice, even at once.
      const { count } = await tx.adminUser.updateMany({
        where: { id: adminId, totpSecret: admin.totpSecret, totpEnabledAt: admin.totpEnabledAt, totpLastStep: { lt: step } },
        data: {
          totpLastStep: step,
          ...(recoveryCodes ? { totpEnabledAt: new Date(now), recoveryCodeHashes: recoveryCodes.map((c) => hashRecovery(c, adminId)) } : {}),
        },
      });
      if (count === 1 && recoveryCodes) {
        await tx.auditEvent.create({ data: { action: "STAFF_CHANGED", staffId: adminId, detail: "Two-step login switched on" } });
      }
      return count === 1;
    });
    return accepted ? { ok: true, recoveryCodes } : { ok: false, reason: "wrong" };
  }

  if (!admin.totpEnabledAt) return { ok: false, reason: "wrong" };
  const hash = hashRecovery(input, adminId);
  if (!admin.recoveryCodeHashes.includes(hash)) return { ok: false, reason: "wrong" };
  const used = await db().$transaction(async (tx) => {
    const count = await tx.$executeRaw`
      UPDATE "AdminUser" SET "recoveryCodeHashes" = array_remove("recoveryCodeHashes", ${hash})
      WHERE "id" = ${adminId} AND ${hash} = ANY("recoveryCodeHashes")`;
    if (count === 1) {
      const left = await tx.adminUser.findUniqueOrThrow({ where: { id: adminId }, select: { recoveryCodeHashes: true } });
      await tx.auditEvent.create({
        data: { action: "STAFF_CHANGED", staffId: adminId, detail: `Logged in with a recovery code (${left.recoveryCodeHashes.length} left)` },
      });
    }
    return count === 1;
  });
  return used ? { ok: true } : { ok: false, reason: "wrong" };
}

/** Lost phone and no recovery codes: forget the app and log out every session. The next login sets it up again. */
export async function resetTwoFactor(adminId: string): Promise<void> {
  await db().$transaction([
    db().adminUser.update({
      where: { id: adminId },
      data: { totpSecret: null, totpEnabledAt: null, totpLastStep: 0, recoveryCodeHashes: [], sessionVersion: { increment: 1 } },
    }),
    db().auditEvent.create({ data: { action: "STAFF_CHANGED", staffId: adminId, detail: "Two-step login reset: set up again at the next login" } }),
  ]);
}
