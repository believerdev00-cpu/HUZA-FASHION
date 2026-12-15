import { createHmac, timingSafeEqual } from "node:crypto";
import { authEnv } from "@/lib/env";

// After a client proves they own an order (tracking code + phone, or by
// placing it), the browser gets a short-lived, signed, httpOnly cookie naming
// that ONE order. The tracking page and its actions (accept a quote, submit a
// MoMo transaction ID) require it. It holds only the order id and an expiry:
// no personal data, and it can't be forged without AUTH_SECRET.

export const TRACK_COOKIE = "huza_track";
export const TRACK_COOKIE_MAX_AGE = 30 * 60; // seconds

function sign(payload: string): string {
  return createHmac("sha256", authEnv().AUTH_SECRET).update(`track:${payload}`).digest("base64url");
}

export function createTrackToken(orderId: string, now = Date.now()): string {
  const payload = `${orderId}.${Math.floor(now / 1000) + TRACK_COOKIE_MAX_AGE}`;
  return `${payload}.${sign(payload)}`;
}

/** The order id, or null when the token is missing, forged or expired. */
export function readTrackToken(token: string | undefined, now = Date.now()): string | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [orderId, exp, mac] = parts as [string, string, string];
  const expected = Buffer.from(sign(`${orderId}.${exp}`));
  const given = Buffer.from(mac);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  if (!/^\d+$/.test(exp) || Number(exp) * 1000 < now) return null;
  return orderId;
}

export const trackCookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: TRACK_COOKIE_MAX_AGE,
};
