// The "Open in Google Maps" link on the Contact page. The admin pastes any
// Google Maps link; when it carries the pin's coordinates we keep only those
// (a short, clean link without Google's tracking parameters). Short share
// links (maps.app.goo.gl) are kept as they are.

const COORD = String.raw`(-?\d{1,2}(?:\.\d+)?)`;
const LNG = String.raw`(-?\d{1,3}(?:\.\d+)?)`;

function pinLink(lat: number, lng: number): string | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}

/** A clean map link, "" for an empty field, or null if it isn't a Google Maps link. */
export function cleanMapLink(input: string): string | null {
  const text = input.trim();
  if (!text) return "";
  // Bare coordinates: "-1.9453472, 30.1265507"
  const bare = new RegExp(String.raw`^${COORD}\s*,\s*${LNG}$`).exec(text);
  if (bare) return pinLink(Number(bare[1]), Number(bare[2]));

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase();
  if (host === "maps.app.goo.gl" || (host === "goo.gl" && url.pathname.startsWith("/maps"))) return url.toString();
  const google = /^(www\.)?google\.[a-z.]{2,6}$/.test(host) || host === "maps.google.com";
  if (!google || (host !== "maps.google.com" && !url.pathname.startsWith("/maps"))) return null;

  const full = decodeURIComponent(url.pathname + url.search);
  // The pin itself (!3d<lat>!4d<lng>) is more exact than the map's centre (@lat,lng).
  const pin = new RegExp(String.raw`!3d${COORD}!4d${LNG}`).exec(full);
  if (pin) return pinLink(Number(pin[1]), Number(pin[2]));
  const query = url.searchParams.get("query") ?? url.searchParams.get("q");
  const q = query ? new RegExp(String.raw`^${COORD}\s*,\s*${LNG}$`).exec(query.trim()) : null;
  if (q) return pinLink(Number(q[1]), Number(q[2]));
  const at = new RegExp(String.raw`@${COORD},${LNG}`).exec(full);
  if (at) return pinLink(Number(at[1]), Number(at[2]));
  // A place link without coordinates: keep it, minus tracking parameters.
  url.search = query ? `?q=${encodeURIComponent(query)}` : "";
  url.hash = "";
  return url.toString();
}

/**
 * A small map to show in the page (Google's keyless, free embed) for a saved
 * map link that carries the pin's coordinates; null for share links without
 * them (those still work as the "Open in Google Maps" link).
 */
export function mapEmbedUrl(mapUrl: string | null | undefined): string | null {
  if (!mapUrl) return null;
  let url: URL;
  try {
    url = new URL(mapUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !/^(www\.)?google\.[a-z.]{2,6}$/.test(url.hostname)) return null;
  const q = (url.searchParams.get("query") ?? url.searchParams.get("q") ?? "").trim();
  const m = new RegExp(String.raw`^${COORD}\s*,\s*${LNG}$`).exec(q);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return `https://www.google.com/maps?q=${lat},${lng}&z=16&output=embed`;
}
