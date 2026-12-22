"use server";

import { headers } from "next/headers";
import { clientIp, consumeRateLimit } from "@/lib/rate-limit";
import { saveContactMessage, validateContact } from "@/lib/contact/messages";
import type { FormState } from "../order/actions";

export type ContactState = FormState & { sent?: boolean };

const str = (fd: FormData, key: string) => {
  const v = fd.get(key);
  return typeof v === "string" ? v : "";
};

export async function sendContactAction(_prev: ContactState, fd: FormData): Promise<ContactState> {
  const values = { topic: str(fd, "topic"), name: str(fd, "name"), phone: str(fd, "phone"), message: str(fd, "message"), trackingCode: str(fd, "trackingCode") };
  // A hidden field people never see: only bots fill it. They get the same
  // "sent" answer, so they learn nothing, and nothing is saved.
  if (str(fd, "website")) return { sent: true };

  const checked = validateContact(values);
  if ("fieldErrors" in checked) return { fieldErrors: checked.fieldErrors, values };

  const limit = await consumeRateLimit("contactMessage", clientIp(await headers()));
  if (!limit.allowed) return { error: "You sent several messages already. Please try again in an hour, or write to us on WhatsApp.", values };

  try {
    await saveContactMessage(checked.data);
  } catch (error) {
    console.error("contact message failed", error instanceof Error ? error.message : error);
    return { error: "Your message could not be sent. Please try again in a moment.", values };
  }
  return { sent: true };
}
