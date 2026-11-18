import { randomInt } from "node:crypto";

// Tracking codes are the only order identifier clients ever see.
// - Random from a cryptographic source, never sequential, so they can't be
//   guessed or used to estimate sales volume.
// - 12 characters from a 31-character alphabet with look-alikes removed
//   (no 0/O, 1/I/L): 31^12 ≈ 7.9 × 10^17 codes (≈ 59 bits).
// - Looking an order up also requires the phone number used on the order,
//   and the lookup route is rate limited.

const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const LENGTH = 12;
const PREFIX = "HZ";

export function generateTrackingCode(): string {
  let raw = "";
  for (let i = 0; i < LENGTH; i++) raw += ALPHABET[randomInt(ALPHABET.length)];
  return format(raw);
}

/**
 * Turns whatever the client typed ("hz 7kqm3xpd9twr", "HZ-7KQM-3XPD-9TWR")
 * into the stored format, or null if it can't be a valid code.
 */
export function normalizeTrackingCode(input: string): string | null {
  let raw = input.toUpperCase().replace(/[\s-]/g, "");
  if (raw.startsWith(PREFIX)) raw = raw.slice(PREFIX.length);
  if (raw.length !== LENGTH) return null;
  for (const ch of raw) if (!ALPHABET.includes(ch)) return null;
  return format(raw);
}

function format(raw: string): string {
  return `${PREFIX}-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}
