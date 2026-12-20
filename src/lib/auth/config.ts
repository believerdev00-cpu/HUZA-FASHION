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
      if (user) token.sub = user.id;
      return token;
    },
    session({ session, token }) {
      if (token.sub) session.user.id = token.sub;
      return session;
    },
  },
} satisfies NextAuthConfig;

declare module "next-auth" {
  interface Session {
    user: { id: string; name?: string | null; email?: string | null };
  }
}
