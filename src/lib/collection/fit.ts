// "Find my fit": which measurement sets of an outfit fit the client.
//
// PRIVACY: the client's measurements stay in their browser (localStorage).
// This file is pure so it runs in the browser; nothing here is ever sent to
// Huza's server. Measurement sets themselves are public outfit data.

/** The client's saved measurements, per template name ("Dress", "Shirt"...), in cm. */
export type FitProfile = Record<string, Record<string, number>>;

export type FitField = { key: string; label: string };

export type FitResult =
  /** The client hasn't entered every measurement this outfit uses. */
  | { kind: "incomplete"; missing: FitField[] }
  /** Sets within the margin, best first (smallest largest-difference). */
  | { kind: "fits"; labels: string[] }
  | { kind: "none" };

/**
 * A set fits when EVERY measurement of the outfit's template is within
 * `marginCm` of the client's. Measurements are compared per template name,
 * because the same key can mean different things ("length" of a dress vs a
 * shirt).
 */
export function matchSets(
  profile: FitProfile,
  templateName: string,
  fields: FitField[],
  sets: { label: string; measurements: Record<string, number> }[],
  marginCm: number,
): FitResult {
  // Outfits sold by size name only (no measurements) can't be matched.
  if (fields.length === 0) return { kind: "none" };
  const mine = profile[templateName] ?? {};
  const missing = fields.filter((f) => !isValidCm(mine[f.key]));
  if (missing.length > 0) return { kind: "incomplete", missing };

  const scored = sets
    .map((s) => ({
      label: s.label,
      worst: Math.max(...fields.map((f) => Math.abs((s.measurements[f.key] ?? Infinity) - mine[f.key]!))),
    }))
    .filter((s) => s.worst <= marginCm + 1e-9)
    .sort((a, b) => a.worst - b.worst);

  return scored.length > 0 ? { kind: "fits", labels: scored.map((s) => s.label) } : { kind: "none" };
}

export function isValidCm(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 1 && value <= 300;
}

/** Keeps only well-formed entries; anything else in localStorage is dropped. */
export function sanitizeProfile(value: unknown): FitProfile {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: FitProfile = {};
  for (const [template, entries] of Object.entries(value)) {
    if (!entries || typeof entries !== "object" || Array.isArray(entries)) continue;
    const clean: Record<string, number> = {};
    for (const [key, cm] of Object.entries(entries)) if (isValidCm(cm)) clean[key] = cm;
    if (Object.keys(clean).length > 0) out[template] = clean;
  }
  return out;
}
