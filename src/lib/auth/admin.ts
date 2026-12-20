import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { auth } from "./index";

/** The admin account doing something: who to write in the history. */
export type AdminRef = { id: string; name: string };

/**
 * THE security check for every admin page, route and server action: someone
 * is logged in with the admin account, and that account is still active.
 * There is one role (admin, full access), so there is nothing else to check.
 * Reads the database each time, so switching the account off, or changing
 * the password, takes effect at once even though sessions are JWT cookies.
 */
export async function requireAdmin(): Promise<AdminRef & { email: string }> {
  const session = await auth();
  if (!session?.user?.id) redirect("/admin/login");

  const admin = await db().adminUser.findUnique({
    where: { id: session.user.id },
    select: { id: true, name: true, email: true, active: true, sessionVersion: true },
  });
  if (!admin || !admin.active) redirect("/admin/login");
  // Logged in before the last password change (e.g. on a lost phone): refused.
  if ((session.user.sessionVersion ?? 0) !== admin.sessionVersion) redirect("/admin/login");

  return { id: admin.id, name: admin.name, email: admin.email };
}
