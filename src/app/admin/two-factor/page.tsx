import type { Metadata } from "next";
import { connection } from "next/server";
import QRCode from "qrcode";
import { Suspense } from "react";
import { requirePasswordLogin } from "@/lib/auth/admin";
import { pendingSetup } from "@/lib/auth/two-factor";
import { cancelLogin } from "./actions";
import { CodeForm } from "./code-form";

export const metadata: Metadata = {
  title: "Two-step login",
  robots: { index: false, follow: false },
};

export default function TwoFactorPage() {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 px-4 py-16">
      <h1 className="text-2xl font-semibold">Two-step login</h1>
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <SecondStep />
      </Suspense>
      <form action={cancelLogin}>
        <button className="text-sm text-muted underline">Sign out</button>
      </form>
    </main>
  );
}

async function SecondStep() {
  await connection();
  const admin = await requirePasswordLogin();
  const setup = await pendingSetup(admin);
  // CodeForm stays in the same place in both cases: it holds the recovery
  // codes on screen when this page re-renders right after setup.
  return <CodeForm>{setup && <Setup {...setup} />}</CodeForm>;
}

async function Setup({ uri, keyText }: { uri: string; keyText: string }) {
  const src = await QRCode.toDataURL(uri, { margin: 2, width: 220 });
  return (
    <div className="flex flex-col gap-3">
      <p>
        Scan this with an authenticator app (Google Authenticator, Microsoft Authenticator…), then type the code it shows. You need the app
        every time you log in.
      </p>
      {/* eslint-disable-next-line @next/next/no-img-element -- made here, a data: image */}
      <img src={src} width={220} height={220} alt="QR code for the authenticator app" className="self-center rounded-md" />
      <p className="text-sm text-muted">
        Can&apos;t scan? Type this key in the app: <code className="break-all">{keyText}</code>
      </p>
    </div>
  );
}
