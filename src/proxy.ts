import NextAuth from "next-auth";
import { authConfig } from "@/lib/auth/config";

// Optimistic gate for /admin: no session cookie → login page.
// This is NOT the security boundary; every admin page and action also calls
// requireStaff() on the server (src/lib/auth/staff.ts).
const { auth } = NextAuth(authConfig);

export const proxy = auth;

export const config = {
  matcher: ["/admin/:path*"],
};
