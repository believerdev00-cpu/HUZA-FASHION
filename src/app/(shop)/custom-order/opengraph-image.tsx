import { shareCard, shareSize } from "@/lib/share";

export const alt = "Custom design at HUZA FASHION";
export const size = shareSize;
export const contentType = "image/png";

export default function Image() {
  return shareCard({ eyebrow: "Custom design", title: "Send a photo of the outfit you want", line: "We reply with a price before anything is sewn." });
}
