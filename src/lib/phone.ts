import { parsePhoneNumberFromString } from "libphonenumber-js";

/**
 * Normalises a phone number to E.164 (+250788123456). Numbers without a
 * country code are read as Rwandan, so "0788 123 456" and "+250 788 123 456"
 * give the same result. Returns null for an invalid number.
 */
export function normalizePhone(input: string, defaultCountry: "RW" = "RW"): string | null {
  const parsed = parsePhoneNumberFromString(input.trim(), defaultCountry);
  if (!parsed || !parsed.isValid()) return null;
  return parsed.number;
}

/** For display: "+250 783 499 962". Falls back to the stored text. */
export function displayPhone(stored: string): string {
  return parsePhoneNumberFromString(stored, "RW")?.formatInternational() ?? stored;
}
