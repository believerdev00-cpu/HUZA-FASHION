import type { Metadata } from "next";
import { Suspense } from "react";
import { signOut } from "@/lib/auth";
import { requireStaff } from "@/lib/auth/staff";
import { PERMISSIONS, can, type Permission } from "@/lib/auth/permissions";

export const metadata: Metadata = {
  title: "Admin",
  robots: { index: false, follow: false },
};

// Placeholder dashboard: proves login and roles work. The real admin
// (outfits, stock, orders) is built in a later step.
export default function AdminHomePage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10">
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Dashboard />
      </Suspense>
    </main>
  );
}

async function Dashboard() {
  const staff = await requireStaff();
  const allowed = (Object.keys(PERMISSIONS) as Permission[]).filter((p) => can(staff.role, p));

  async function logout() {
    "use server";
    await signOut({ redirectTo: "/admin/login" });
  }

  return (
    <>
      <header className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Hello, {staff.name}</h1>
          <p className="text-sm text-muted">Role: {staff.role.toLowerCase()}</p>
        </div>
        <form action={logout}>
          <button className="rounded-md border border-border px-3 py-2 text-sm">Sign out</button>
        </form>
      </header>
      <section className="rounded-lg border border-border bg-surface p-4">
        <h2 className="mb-2 font-medium">What you can do</h2>
        <ul className="list-inside list-disc text-sm text-muted">
          {allowed.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </section>
    </>
  );
}
