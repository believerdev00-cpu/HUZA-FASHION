"use server";

import { runAdminAction, type ActionResult } from "@/lib/admin/admin-action";
import { deleteContactMessage, setContactMessageHandled } from "@/lib/contact/messages";

// Contact page messages. Every action checks the admin login (runAdminAction).

const id = (fd: FormData) => {
  const v = fd.get("id");
  return typeof v === "string" ? v : "";
};

export async function markHandledAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return runAdminAction(async () => {
    const handled = fd.get("handled") === "yes";
    if (!(await setContactMessageHandled(id(fd), handled))) return "This message was already deleted.";
    return handled ? "Marked as answered." : "Moved back to new messages.";
  });
}

export async function deleteMessageAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return runAdminAction(async () => {
    await deleteContactMessage(id(fd));
    return "Deleted.";
  });
}
