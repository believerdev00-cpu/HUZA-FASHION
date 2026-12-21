"use server";

import { AuthError } from "next-auth";
import { signIn } from "@/lib/auth";

export type LoginState = { error?: string };

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  try {
    await signIn("credentials", {
      email: formData.get("email"),
      password: formData.get("password"),
      // Always the second step next; it continues to /admin.
      redirectTo: "/admin/two-factor",
    });
    return {};
  } catch (error) {
    // A successful sign-in throws Next's redirect, which must be re-thrown.
    if (error instanceof AuthError) {
      if ("code" in error && error.code === "rate_limited") {
        return { error: "Too many attempts. Please wait 15 minutes and try again." };
      }
      return { error: "Wrong email or password." };
    }
    throw error;
  }
}
