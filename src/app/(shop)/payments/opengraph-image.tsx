import { shareCard, shareSize } from "@/lib/share";

export const alt = "How payment works at HUZA FASHION";
export const size = shareSize;
export const contentType = "image/png";

export default function Image() {
  return shareCard({ eyebrow: "Help", title: "How payment works", line: "Cash on delivery or MoMo. Sewn outfits: a deposit, then the balance on delivery." });
}
