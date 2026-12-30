// Reads the opening hours the admin typed in Settings, such as
// "Mon–Fri 8:00–18:00; Sat 9:00–14:00; Sun closed", so the Contact page can
// say "Open now" or "Closed now". If any part can't be read, the page simply
// shows the text as typed, without guessing.

const DAY_NAMES = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

/** For each day, Monday first: opening ranges in minutes after midnight. */
export type Schedule = { open: number; close: number }[][];

const DASH = String.raw`\s*(?:-|–|—|to)\s*`;
const TIME = String.raw`(\d{1,2})(?:[:.h](\d{2}))?\s*(am|pm)?`;
const DAY = String.raw`([a-z]{3,9})`;
const SEGMENT = new RegExp(String.raw`^(?:${DAY}(?:${DASH}${DAY})?|daily|every\s*day)\s*:?\s*(?:(closed)|${TIME}${DASH}${TIME})$`, "i");

function dayIndex(word: string | undefined): number | null {
  if (!word) return null;
  const i = DAY_NAMES.indexOf(word.slice(0, 3).toLowerCase() as (typeof DAY_NAMES)[number]);
  return i === -1 ? null : i;
}

function minutes(h: string, m: string | undefined, ampm: string | undefined): number | null {
  let hour = Number(h);
  const min = m ? Number(m) : 0;
  if (min > 59) return null;
  if (ampm) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (ampm.toLowerCase() === "pm" ? 12 : 0);
  } else if (hour > 24) return null;
  const total = hour * 60 + min;
  return total > 24 * 60 ? null : total;
}

/** "Open 24 hours · Every day", "24/7", "Open 24 hours, 7 days a week" */
const ALWAYS = /^(?:open\s*)?(?:24\s*\/\s*7|24\s*(?:hours|hrs|h))(?:\s*[·,;.\-–—]?\s*(?:every\s*day|daily|7\s*days(?:\s*a\s*week)?))?\.?$/i;

export function parseOpeningHours(text: string | null | undefined): Schedule | null {
  if (!text?.trim()) return null;
  if (ALWAYS.test(text.trim())) return DAY_NAMES.map(() => [{ open: 0, close: 24 * 60 }]);
  const schedule: Schedule = DAY_NAMES.map(() => []);
  const segments = text.split(/[;\n]|,(?=\s*[a-z])/i).map((s) => s.trim()).filter(Boolean);
  for (const segment of segments) {
    const m = SEGMENT.exec(segment);
    if (!m) return null;
    const [, from, to, closed, h1, m1, ap1, h2, m2, ap2] = m;
    let days: number[];
    if (!from) days = [0, 1, 2, 3, 4, 5, 6];
    else {
      const a = dayIndex(from);
      const b = to ? dayIndex(to) : a;
      if (a === null || b === null) return null;
      days = [];
      for (let d = a; ; d = (d + 1) % 7) {
        days.push(d);
        if (d === b) break;
      }
    }
    if (closed) {
      for (const d of days) schedule[d] = [];
      continue;
    }
    const open = minutes(h1!, m1, ap1);
    const close = minutes(h2!, m2, ap2);
    if (open === null || close === null || close <= open) return null;
    for (const d of days) schedule[d]!.push({ open, close });
  }
  return schedule;
}

/** Rwanda is on UTC+2 all year (no summer time). Monday = day 0. */
export function kigaliMinuteOfWeek(at: Date): number {
  const k = new Date(at.getTime() + 2 * 60 * 60 * 1000);
  const day = (k.getUTCDay() + 6) % 7;
  return day * 24 * 60 + k.getUTCHours() * 60 + k.getUTCMinutes();
}

export function isOpenAt(schedule: Schedule, minuteOfWeek: number): boolean {
  const day = Math.floor(minuteOfWeek / (24 * 60));
  const minute = minuteOfWeek % (24 * 60);
  return schedule[day]!.some((r) => minute >= r.open && minute < r.close);
}
