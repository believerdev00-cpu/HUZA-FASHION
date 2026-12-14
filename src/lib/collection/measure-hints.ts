// How to take each measurement, shown under the fields in Find my fit.
//
// CONVENTION (pending Huza's confirmation): every measurement is a BODY
// measurement in cm, and a ready size records the body measurements it is
// made for. Lengths are the length the client wants the garment to be,
// measured on the body. Measurement sets in the admin must follow the same
// convention, or "fits you" will be wrong.
//
// Keys come from the measurement templates. A key without a hint simply
// shows no hint, so new templates keep working.

const HINTS: Record<string, string> = {
  bust: "Around the fullest part of your chest.",
  chest: "Around the fullest part of your chest, under the arms.",
  waist: "Around the narrowest part, just above the belly button.",
  hips: "Around the fullest part of your hips.",
  shoulder: "Across your back, from one shoulder edge to the other.",
  sleeve: "From the shoulder edge to where you want the sleeve to end.",
  inseam: "From the top of the inner leg to where you want the trousers to end.",
  jacketLength: "From the base of the neck, at the back, to where you want the jacket to end.",
  length: "To where you want the garment to end.",
};

/** "length" means something different for each garment type. */
const LENGTH_BY_TEMPLATE: Record<string, string> = {
  Dress: "From the top of the shoulder to where you want the hem.",
  Shirt: "From the top of the shoulder, next to the neck, to where you want the hem.",
  Trousers: "From your waist to where you want the hem.",
};

export function measureHint(templateName: string, key: string): string | undefined {
  if (key === "length") return LENGTH_BY_TEMPLATE[templateName] ?? HINTS.length;
  return HINTS[key];
}
