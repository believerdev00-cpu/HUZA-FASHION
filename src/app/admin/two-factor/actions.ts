"use server";

import { cookies } from "next/headers";
import { signOut } from "@/lib/auth";
import { requirePasswordLogin } from "@/lib/auth/admin";
import {
  checkSecondStep,
  createSetupPass,
  createTwoFactorPass,
  isSetupPass,
  SETUP_COOKIE,
  setupCookieOptions,
  TWO_FACTOR_COOKIE,
  twoFactorCookieOptions,
  unlockSetup,
} from "@/lib/auth/two-factor";

export type TwoFactorState = { error?: string; done?: boolean; recoveryCodes?: string[] };
export type SetupCodeState = { error?: string };

export async function verifyCode(_prev: TwoFactorState, fd: FormData): Promise<TwoFactorState> {
  const admin = await requirePasswordLogin();
  const code = fd.get("code");
  if (typeof code !== "string" || code.length > 40) return { error: "Enter the 6-digit code from your app." };

  const jar = await cookies();
  // Switching two-step login on needs the setup pass from the setup code.
  const mayEnrol = !admin.twoFactorOn && isSetupPass(jar.get(SETUP_COOKIE)?.value, admin.id, admin.sid);
  if (!admin.twoFactorOn && !mayEnrol) return { error: "Your setup time ran out. Enter the setup code again." };

  const result = await checkSecondStep(admin.id, code, Date.now(), { mayEnrol });
  if (!result.ok) {
    return {
      error:
        result.reason === "rate_limited"
          ? "Too many attempts. Please wait 15 minutes and try again."
          : "That code is wrong or was already used. Wait for the next code and try again.",
    };
  }
  jar.set(TWO_FACTOR_COOKIE, createTwoFactorPass(admin.id, admin.sid), twoFactorCookieOptions);
  if (mayEnrol) jar.set(SETUP_COOKIE, "", { ...setupCookieOptions, maxAge: 0 });
  return { done: true, recoveryCodes: result.recoveryCodes };
}

/** The one-time setup code: right → this login sees the QR code for 30 minutes. */
export async function enterSetupCode(_prev: SetupCodeState, fd: FormData): Promise<SetupCodeState> {
  const admin = await requirePasswordLogin();
  if (admin.twoFactorOn) return {};
  const code = fd.get("setupCode");
  if (typeof code !== "string" || !code.trim() || code.length > 40) return { error: "Enter the setup code." };

  const result = await unlockSetup(admin.id, code);
  if (!result.ok) {
    return {
      error:
        result.reason === "rate_limited"
          ? "Too many attempts. Please wait 15 minutes and try again."
          : result.reason === "expired"
            ? "This setup code has expired (they last 24 hours). Ask for a new one."
            : "That setup code is wrong.",
    };
  }
  (await cookies()).set(SETUP_COOKIE, createSetupPass(admin.id, admin.sid), setupCookieOptions);
  return {};
}

export async function cancelLogin() {
  await signOut({ redirectTo: "/admin/login" });
}
