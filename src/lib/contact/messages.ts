import { db } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { enqueue } from "@/lib/notify";
import { normalizePhone } from "@/lib/phone";
import { normalizeTrackingCode } from "@/lib/orders/tracking-code";

// Messages from the Contact page. They hold personal data (name, phone,
// message), so they are deleted Settings.personalDataRetentionDays after they
// arrive (deleteOldContactMessages, run by the daily job). The admin alert
// says only that a message arrived, never who wrote or what.

export const TOPICS = {
  outfit: "An outfit in the Collection",
  order: "An order I placed",
  custom: "A custom design",
  other: "Something else",
} as const;
export type Topic = keyof typeof TOPICS;

export const LIMITS = { name: [2, 80], message: [5, 1000] } as const;

export type ContactInput = { topic: string; name: string; phone: string; message: string; trackingCode?: string };
export type ContactData = { topic: Topic; name: string; phone: string; message: string; trackingCode: string | null };

/** Checks what the visitor typed. Field errors are written for the visitor. */
export function validateContact(input: ContactInput): { data: ContactData } | { fieldErrors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const topic = input.topic.trim();
  const name = input.name.trim().replace(/\s+/g, " ");
  const message = input.message.trim().replace(/\r\n/g, "\n");
  const code = input.trackingCode?.trim() ?? "";

  if (!(topic in TOPICS)) errors.topic = "Choose what your message is about.";
  if (name.length < LIMITS.name[0] || name.length > LIMITS.name[1]) errors.name = "Write your name (2 to 80 letters).";
  const phone = normalizePhone(input.phone);
  if (!phone) errors.phone = "Write a phone number we can call or WhatsApp, e.g. 0788 123 456.";
  if (message.length < LIMITS.message[0]) errors.message = "Write your message.";
  else if (message.length > LIMITS.message[1]) errors.message = `Please keep it under ${LIMITS.message[1]} characters.`;
  let trackingCode: string | null = null;
  if (code) {
    trackingCode = normalizeTrackingCode(code);
    if (!trackingCode) errors.trackingCode = "This doesn't look like a tracking code (HZ-XXXX-XXXX-XXXX). You can leave it empty.";
  }

  if (Object.keys(errors).length > 0) return { fieldErrors: errors };
  return { data: { topic: topic as Topic, name, phone: phone!, message, trackingCode } };
}

/** Saves the message and, in the same transaction, the admin alert. */
export async function saveContactMessage(data: ContactData): Promise<string> {
  return db().$transaction(async (tx) => {
    const row = await tx.contactMessage.create({ data, select: { id: true } });
    await enqueue(tx, "new_message", { targetId: row.id });
    return row.id;
  });
}

export async function listContactMessages() {
  return db().contactMessage.findMany({ orderBy: [{ handledAt: { sort: "asc", nulls: "first" } }, { createdAt: "desc" }], take: 200 });
}

export async function countNewContactMessages(): Promise<number> {
  return db().contactMessage.count({ where: { handledAt: null } });
}

export async function setContactMessageHandled(id: string, handled: boolean): Promise<boolean> {
  const { count } = await db().contactMessage.updateMany({ where: { id }, data: { handledAt: handled ? new Date() : null } });
  return count === 1;
}

export async function deleteContactMessage(id: string): Promise<boolean> {
  const { count } = await db().contactMessage.deleteMany({ where: { id } });
  return count === 1;
}

/** Daily job: messages older than the privacy period are deleted, read or not. */
export async function deleteOldContactMessages(now = new Date()): Promise<number> {
  const { personalDataRetentionDays } = await getSettings();
  const cutoff = new Date(now.getTime() - personalDataRetentionDays * 24 * 60 * 60 * 1000);
  const { count } = await db().contactMessage.deleteMany({ where: { createdAt: { lt: cutoff } } });
  return count;
}
