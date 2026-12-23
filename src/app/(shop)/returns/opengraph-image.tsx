import { shareCard, shareSize } from "@/lib/share";

export const alt = "Returns and refunds at HUZA FASHION";
export const size = shareSize;
export const contentType = "image/png";

export default function Image() {
  return shareCard({ eyebrow: "Help", title: "Returns & refunds", line: "Size exchanges, deposits and refunds, explained clearly." });
}
