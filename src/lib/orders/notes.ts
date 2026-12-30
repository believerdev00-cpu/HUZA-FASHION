import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import type { AdminRef } from "@/lib/auth/admin";
import { AuditAction } from "@/generated/prisma/enums";

// Internal notes on an order, written from the admin account; the client
// never sees them. They are deleted with the client's personal data
// (src/lib/privacy/purge.ts), because a note may mention the client.

export class NoteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NoteError";
  }
}

const noteSchema = z.string().trim().min(1, "Write a note first.").max(1000, "Keep notes under 1000 characters.");

export async function addNote(orderId: string, text: string, admin: Pick<AdminRef, "id">) {
  const parsed = noteSchema.safeParse(text);
  if (!parsed.success) throw new NoteError(parsed.error.issues[0]?.message ?? "Check the note.");

  return db().$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId }, select: { id: true } });
    if (!order) throw new NoteError("Order not found.");
    const note = await tx.staffNote.create({ data: { orderId, staffId: admin.id, text: parsed.data }, select: { id: true } });
    // The audit row records THAT a note was added, never its text.
    await audit(tx, { action: AuditAction.NOTE_ADDED, staffId: admin.id, orderId, targetId: note.id });
    return note;
  });
}
