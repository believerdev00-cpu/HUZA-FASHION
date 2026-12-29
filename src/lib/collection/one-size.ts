// Outfits added with the simple form ("Sizes only" template) don't count
// stock: they are always available, so they never show as sold out. Sizes
// are optional names; without any, the outfit has one size.

/** The size label of an outfit added without sizes. */
export const ONE_SIZE = "ONE SIZE";

/** What the shop says about a size: "One size" or "size M". */
export function sizeText(label: string | null | undefined): string {
  if (!label) return "";
  return label === ONE_SIZE ? "One size" : `size ${label}`;
}

/** Stock shown to the shop for outfits that don't count stock (more than any cart can hold). */
export const ALWAYS_AVAILABLE = 999;
