import { shareCard, shareSize } from "@/lib/share";

export const alt = "Find my fit at HUZA FASHION";
export const size = shareSize;
export const contentType = "image/png";

export default function Image() {
  return shareCard({ eyebrow: "Find my fit", title: "See which ready sizes fit you", line: "Enter your measurements once. They stay on your phone." });
}
