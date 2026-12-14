const rwf = new Intl.NumberFormat("en-RW", { maximumFractionDigits: 0 });

/** "45,000 RWF" — RWF has no decimals. */
export function formatRwf(amount: number): string {
  return `${rwf.format(amount)} RWF`;
}

export const AUDIENCE_LABEL = {
  WOMEN: "Women",
  MEN: "Men",
  CHILDREN: "Children",
} as const;

export type AudienceKey = keyof typeof AUDIENCE_LABEL;

/** Short stock wording for clients; exact counts above 3 are not shown. */
export function stockLabel(available: number): string {
  if (available <= 0) return "Sold out";
  if (available <= 3) return `${available} left`;
  return "In stock";
}
