// Lost phone and no recovery codes: forgets the authenticator app, logs out
// every device, sets a NEW random password and prints a one-time setup code.
// Both are shown once, here only: give them to the owner privately. Someone
// who knew the old password can't link their own phone. Needs DATABASE_URL.
//
//   npm run admin:reset-2fa
import "dotenv/config";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { issueSetupCode, resetTwoFactor } from "@/lib/auth/two-factor";
import { db } from "@/lib/db";

async function main() {
  const admin = await db().adminUser.findFirst({ where: { active: true }, select: { id: true, email: true } });
  if (!admin) throw new Error("No active admin account found.");
  await resetTwoFactor(admin.id);
  const password = randomBytes(15).toString("base64url"); // 20 characters
  await db().adminUser.update({ where: { id: admin.id }, data: { passwordHash: await bcrypt.hash(password, 12) } });
  const code = await issueSetupCode(admin.id);
  console.log(`Two-step login reset for ${admin.email}; every device is logged out.`);
  console.log(`New password:  ${password}`);
  console.log(`Setup code:    ${code}   (works for 24 hours)`);
  console.log("Log in with the new password, enter the setup code, then scan the QR code. Change the password in Settings afterwards.");
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => db().$disconnect());
