// Lost phone and no recovery codes: makes the admin set up two-step login
// again at the next login, and logs out every device. Needs DATABASE_URL.
//
//   npm run admin:reset-2fa
import "dotenv/config";
import { resetTwoFactor } from "@/lib/auth/two-factor";
import { db } from "@/lib/db";

async function main() {
  const admin = await db().adminUser.findFirst({ where: { active: true }, select: { id: true } });
  if (!admin) throw new Error("No active admin account found.");
  await resetTwoFactor(admin.id);
  console.log("Two-step login reset. Log in with the password to set it up again.");
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => db().$disconnect());
