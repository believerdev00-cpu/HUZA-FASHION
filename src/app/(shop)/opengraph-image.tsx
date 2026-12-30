import { shareCard, shareSize } from "@/lib/share";

export const alt = "HUZA FASHION, outfits designed and sewn in Kigali";
export const size = shareSize;
export const contentType = "image/png";

export default function Image() {
  return shareCard({ eyebrow: "Kigali · Rwanda", title: "Outfits designed and sewn in Kigali", line: "Ready sizes, made to measure, or a custom design from your photo." });
}
