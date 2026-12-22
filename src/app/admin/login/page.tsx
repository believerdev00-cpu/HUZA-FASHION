import type { Metadata } from "next";
import { Suspense } from "react";
import { HuzaMonogram } from "@/components/huza-logo";
import { LoginForm } from "./login-form";

export const metadata: Metadata = {
  title: "Admin login",
  robots: { index: false, follow: false },
};

export default function LoginPage(props: PageProps<"/admin/login">) {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 px-4 py-16">
      <div>
        <HuzaMonogram title="Huza Fashion" className="mb-5 h-14 w-auto" />
        <h1 className="text-2xl font-semibold">Huza admin</h1>
        <p className="text-sm text-muted">Sign in to manage the Collection and orders.</p>
      </div>
      <Suspense fallback={null}>
        <Changed {...props} />
      </Suspense>
      <LoginForm />
    </main>
  );
}

async function Changed({ searchParams }: PageProps<"/admin/login">) {
  const q = await searchParams;
  if (q.changed !== "1") return null;
  return (
    <p role="status" className="rounded-md border border-green-300 bg-green-50 p-3 text-green-900">
      ✓ Password changed. Every device was logged out: log in with the new password.
    </p>
  );
}
