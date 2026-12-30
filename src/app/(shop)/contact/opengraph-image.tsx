import { shareCard, shareSize } from "@/lib/share";

export const alt = "Contact HUZA FASHION in Kimironko, Kigali";
export const size = shareSize;
export const contentType = "image/png";

export default function Image() {
  return shareCard({ eyebrow: "Contact", title: "Talk to Huza", line: "WhatsApp, call or email. Kimironko, Kigali, Rwanda." });
}
