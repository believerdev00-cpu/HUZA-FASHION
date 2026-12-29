import bcrypt from "bcryptjs";
import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { z } from "zod";
import { db } from "@/lib/db";
import { clientIp, consumeRateLimit } from "@/lib/rate-limit";
import { authConfig } from "./config";

class TooManyAttempts extends CredentialsSignin {
  code = "rate_limited";
}

const loginSchema = z.object({
  email: z.email().trim().toLowerCase(),
  password: z.string().min(1).max(200),
});

// Compared against when the email is unknown, so a wrong email takes as long
// as a wrong password and doesn't reveal which email the admin uses.
let dummyHash: string | undefined;
function getDummyHash() {
  dummyHash ??= bcrypt.hashSync("not-a-real-password", 12);
  return dummyHash;
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      credentials: { email: {}, password: {} },
      async authorize(raw, request) {
        const parsed = loginSchema.safeParse(raw);
        if (!parsed.success) return null;
        const { email, password } = parsed.data;

        // Rate limits (same RateLimitBucket table as the tracking lookup),
        // checked BEFORE the password, so guessing is slow. The email limit
        // counts per IP: someone elsewhere who knows the admin email can't
        // lock the owner out. The wide cap slows guessing from many IPs; the
        // password (12+ characters) and the second step do the rest.
        const ip = clientIp(request.headers);
        const [byIp, byEmailHere, byEmailAll] = await Promise.all([
          consumeRateLimit("loginIp", ip),
          consumeRateLimit("loginEmailIp", `${email}|${ip}`),
          consumeRateLimit("loginEmailWide", email),
        ]);
        if (!byIp.allowed || !byEmailHere.allowed || !byEmailAll.allowed) throw new TooManyAttempts();

        const admin = await db().adminUser.findUnique({ where: { email } });
        const passwordOk = await bcrypt.compare(password, admin?.passwordHash ?? getDummyHash());
        if (!admin || !passwordOk || !admin.active) return null;

        return { id: admin.id, name: admin.name, email: admin.email, sessionVersion: admin.sessionVersion };
      },
    }),
  ],
});

export const PASSWORD_MIN_LENGTH = 12;

export async function hashPassword(password: string): Promise<string> {
  if (password.length < PASSWORD_MIN_LENGTH) {
    throw new Error(`The admin password must be at least ${PASSWORD_MIN_LENGTH} characters.`);
  }
  return bcrypt.hash(password, 12);
}
