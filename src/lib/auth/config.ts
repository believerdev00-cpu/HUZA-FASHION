import type { NextAuthConfig } from "next-auth";
import type { StaffRole } from "@/generated/prisma/enums";

// Shared Auth.js settings with NO database or password code, so the proxy
// (src/proxy.ts) can import it cheaply. The full setup, with the login
// provider, is in ./index.ts.
//
// Only staff log in. Clients never have accounts.

export const authConfig = {
  pages: { signIn: "/admin/login" },
  session: { strategy: "jwt", maxAge: 12 * 60 * 60 }, // a working day
  providers: [],
  callbacks: {
    // Optimistic check used by the proxy: is there a session at all?
    // The real check (account still active, right role) is requireStaff().
    authorized({ auth, request }) {
      if (request.nextUrl.pathname.startsWith("/admin/login")) return true;
      return Boolean(auth?.user);
    },
    jwt({ token, user }) {
      if (user) {
        token.sub = user.id;
        token.role = user.role;
      }
      return token;
    },
    session({ session, token }) {
      if (token.sub) session.user.id = token.sub;
      session.user.role = token.role as StaffRole;
      return session;
    },
  },
} satisfies NextAuthConfig;

declare module "next-auth" {
  interface User {
    role?: StaffRole;
  }
  interface Session {
    user: { id: string; role: StaffRole; name?: string | null; email?: string | null };
  }
}

declare module "@auth/core/jwt" {
  interface JWT {
    role?: StaffRole;
  }
}
