"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, type ReactNode } from "react";
import { verifyCode, type TwoFactorState } from "./actions";

/** `children` = the QR code while setting up. After setup the recovery codes replace it, once. */
export function CodeForm({ children }: { children?: ReactNode }) {
  const [state, action, pending] = useActionState<TwoFactorState, FormData>(verifyCode, {});
  const router = useRouter();
  const straightIn = state.done === true && !state.recoveryCodes;

  useEffect(() => {
    if (straightIn) router.replace("/admin");
  }, [straightIn, router]);

  if (state.recoveryCodes) {
    return (
      <div className="flex flex-col gap-4">
        <p role="status" className="rounded-md border border-green-300 bg-green-50 p-3 text-green-900">
          ✓ Two-step login is on.
        </p>
        <p>
          Write down these <strong>recovery codes</strong> and keep them safe. If you lose your phone, each one logs you in once. They are not
          shown again.
        </p>
        <ul className="grid grid-cols-2 gap-2 rounded-md border border-border bg-surface p-3 font-mono text-sm">
          {state.recoveryCodes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <button
          type="button"
          onClick={() => router.replace("/admin")}
          className="rounded-md bg-brand px-4 py-2.5 font-medium text-brand-foreground"
        >
          I saved them, continue
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {children}
      <form action={action} className="flex flex-col gap-4">
        <label className="flex flex-col gap-1 text-sm font-medium">
          {children ? "6-digit code from the app" : "6-digit code, or a recovery code"}
          <input
            name="code"
            required
            autoFocus
            maxLength={40}
            autoComplete="one-time-code"
            autoCapitalize="characters"
            inputMode={children ? "numeric" : "text"}
            className="rounded-md border border-border bg-surface px-3 py-2 text-base"
          />
        </label>
        {state.error && (
          <p role="alert" className="text-sm text-red-700">
            {state.error}
          </p>
        )}
        <button
          type="submit"
          disabled={pending || straightIn}
          className="rounded-md bg-brand px-4 py-2.5 font-medium text-brand-foreground disabled:opacity-60"
        >
          {pending || straightIn ? "Checking…" : "Continue"}
        </button>
      </form>
    </div>
  );
}
