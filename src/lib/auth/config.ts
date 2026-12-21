import type { NextAuthConfig } from "next-auth";

// Shared Auth.js settings with NO database or password code, so the proxy
// (src/proxy.ts) can import it cheaply. The full setup, with the login
// provider, is in ./index.ts.
//
// Only the admin logs in. Clients never have accounts, and employees are
// records kept by the admin, not logins.

export const authConfig = {
  pages: { signIn: "/admin/login" },
  session: { strategy: "jwt", maxAge: 12 * 60 * 60 }, // a working day
  providers: [],
  callbacks: {
    // Optimistic check used by the proxy: is there a session at all?
    // The real check (account still active) is requireAdmin().
    authorized({ auth, request }) {
      if (request.nextUrl.pathname.startsWith("/admin/login")) return true;
      return Boolean(auth?.user);
    },
    jwt({ token, user }) {
      if (user) {
        token.sub = user.id;
        // Names this one login, so a two-step pass belongs to it alone.
        token.sid = crypto.randomUUID();
        // Copied at login; a password change raises the account's number,
        // so this session is then refused by requireAdmin().
        token.sv = (user as { sessionVersion?: number }).sessionVersion ?? 0;
      }
      return token;
    },
    session({ session, token }) {
      if (token.sub) session.user.id = token.sub;
      session.user.sessionVersion = typeof token.sv === "number" ? token.sv : 0;
      session.user.sid = typeof token.sid === "string" ? token.sid : "";
      return session;
    },
  },
} satisfies NextAuthConfig;

declare module "next-auth" {
  interface Session {
    user: { id: string; name?: string | null; email?: string | null; sessionVersion?: number; sid?: string };
  }
}
