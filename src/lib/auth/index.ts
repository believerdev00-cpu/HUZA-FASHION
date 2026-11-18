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
// as a wrong password and doesn't reveal which staff emails exist.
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

        // Rate limit per IP and per email (same RateLimitBucket table as the
        // tracking lookup). Checked BEFORE the password, so guessing is slow.
        const [byIp, byEmail] = await Promise.all([
          consumeRateLimit("loginIp", clientIp(request.headers)),
          consumeRateLimit("loginEmail", email),
        ]);
        if (!byIp.allowed || !byEmail.allowed) throw new TooManyAttempts();

        const staff = await db().staffUser.findUnique({ where: { email } });
        const passwordOk = await bcrypt.compare(password, staff?.passwordHash ?? getDummyHash());
        if (!staff || !passwordOk || !staff.active) return null;

        return { id: staff.id, name: staff.name, email: staff.email, role: staff.role };
      },
    }),
  ],
});

export const PASSWORD_MIN_LENGTH = 12;

export async function hashPassword(password: string): Promise<string> {
  if (password.length < PASSWORD_MIN_LENGTH) {
    throw new Error(`Staff passwords must be at least ${PASSWORD_MIN_LENGTH} characters.`);
  }
  return bcrypt.hash(password, 12);
}
