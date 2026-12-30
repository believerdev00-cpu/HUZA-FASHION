import { shareCard, shareSize } from "@/lib/share";

export const alt = "The HUZA FASHION Collection";
export const size = shareSize;
export const contentType = "image/png";

export default function Image() {
  return shareCard({ eyebrow: "The Collection", title: "Outfits from the Huza Collection", line: "In a ready size or sewn in your measurements." });
}
