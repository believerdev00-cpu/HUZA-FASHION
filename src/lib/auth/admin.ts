import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { auth } from "./index";
import { isTwoFactorPass, TWO_FACTOR_COOKIE, twoFactorCookieOptions } from "./two-factor";

/** The admin account doing something: who to write in the history. */
export type AdminRef = { id: string; name: string };

/**
 * THE security check for every admin page, route and server action: someone
 * is logged in with the admin account, that account is still active, and this
 * login also passed the second step (a code from the authenticator app).
 * There is one role (admin, full access), so there is nothing else to check.
 * Reads the database each time, so switching the account off, or changing
 * the password, takes effect at once even though sessions are JWT cookies.
 */
export async function requireAdmin(): Promise<AdminRef & { email: string }> {
  const { sid, twoFactorOn, ...admin } = await requirePasswordLogin();
  const pass = (await cookies()).get(TWO_FACTOR_COOKIE)?.value;
  if (!twoFactorOn || !isTwoFactorPass(pass, admin.id, sid)) redirect("/admin/two-factor");
  return admin;
}

/** Password step only. Used by the two-step page itself; everything else uses requireAdmin(). */
export async function requirePasswordLogin(): Promise<AdminRef & { email: string; sid: string; twoFactorOn: boolean }> {
  const session = await auth();
  if (!session?.user?.id || !session.user.sid) redirect("/admin/login");

  const admin = await db().adminUser.findUnique({
    where: { id: session.user.id },
    select: { id: true, name: true, email: true, active: true, sessionVersion: true, totpEnabledAt: true },
  });
  if (!admin || !admin.active) redirect("/admin/login");
  // Logged in before the last password change (e.g. on a lost phone): refused.
  if ((session.user.sessionVersion ?? 0) !== admin.sessionVersion) redirect("/admin/login");

  return { id: admin.id, name: admin.name, email: admin.email, sid: session.user.sid, twoFactorOn: admin.totpEnabledAt !== null };
}

/**
 * Ends every session of this admin account, on every device (used by Log
 * out): the session number goes up, so any copy of an older session cookie
 * is refused by requirePasswordLogin() at once. Only a session that is still
 * current can do this. Returns true when it did.
 */
export async function endAllSessions(adminId: string, currentVersion: number): Promise<boolean> {
  return db().$transaction(async (tx) => {
    const { count } = await tx.adminUser.updateMany({
      where: { id: adminId, sessionVersion: currentVersion },
      data: { sessionVersion: { increment: 1 } },
    });
    if (count === 1) {
      await tx.auditEvent.create({ data: { action: "STAFF_CHANGED", staffId: adminId, detail: "Logged out (every device)" } });
    }
    return count === 1;
  });
}

/** Log out: end all sessions of the account, then clear this browser's cookies. */
export async function logOutEverywhere(): Promise<void> {
  const session = await auth();
  if (session?.user?.id) await endAllSessions(session.user.id, session.user.sessionVersion ?? 0);
  (await cookies()).set(TWO_FACTOR_COOKIE, "", { ...twoFactorCookieOptions, maxAge: 0 });
}
