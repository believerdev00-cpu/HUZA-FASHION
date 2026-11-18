import { notFound, redirect } from "next/navigation";
import { db } from "@/lib/db";
import { auth } from "./index";
import { can, type Permission } from "./permissions";

/**
 * The authoritative check for every admin page and server action: the staff
 * member is logged in, their account is still active, and (optionally) their
 * role has the permission. Reads the database each time, so deactivating an
 * account takes effect at once even though sessions are JWT cookies.
 */
export async function requireStaff(permission?: Permission) {
  const session = await auth();
  if (!session?.user?.id) redirect("/admin/login");

  const staff = await db().staffUser.findUnique({
    where: { id: session.user.id },
    select: { id: true, name: true, email: true, role: true, active: true },
  });
  if (!staff || !staff.active) redirect("/admin/login");
  if (permission && !can(staff.role, permission)) notFound();

  return staff;
}
