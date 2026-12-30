// A new one-time setup code for linking the authenticator app (valid 24
// hours), for an admin account that has no two-step login yet, e.g. when the
// first code expired. Printed once, here only. Needs DATABASE_URL.
//
//   npm run admin:setup-code
import "dotenv/config";
import { issueSetupCode } from "@/lib/auth/two-factor";
import { db } from "@/lib/db";

async function main() {
  const admin = await db().adminUser.findFirst({ where: { active: true }, select: { id: true, email: true } });
  if (!admin) throw new Error("No active admin account found.");
  const code = await issueSetupCode(admin.id);
  console.log(`Setup code for ${admin.email}:  ${code}   (works for 24 hours, until two-step login is set up)`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => db().$disconnect());
