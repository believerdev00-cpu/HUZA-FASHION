"use server";

import { cookies } from "next/headers";
import { signOut } from "@/lib/auth";
import { requirePasswordLogin } from "@/lib/auth/admin";
import { checkSecondStep, createTwoFactorPass, TWO_FACTOR_COOKIE, twoFactorCookieOptions } from "@/lib/auth/two-factor";

export type TwoFactorState = { error?: string; done?: boolean; recoveryCodes?: string[] };

export async function verifyCode(_prev: TwoFactorState, fd: FormData): Promise<TwoFactorState> {
  const admin = await requirePasswordLogin();
  const code = fd.get("code");
  if (typeof code !== "string" || code.length > 40) return { error: "Enter the 6-digit code from your app." };

  const result = await checkSecondStep(admin.id, code);
  if (!result.ok) {
    return {
      error:
        result.reason === "rate_limited"
          ? "Too many attempts. Please wait 15 minutes and try again."
          : "That code is wrong or was already used. Wait for the next code and try again.",
    };
  }
  (await cookies()).set(TWO_FACTOR_COOKIE, createTwoFactorPass(admin.id, admin.sid), twoFactorCookieOptions);
  return { done: true, recoveryCodes: result.recoveryCodes };
}

export async function cancelLogin() {
  await signOut({ redirectTo: "/admin/login" });
}
