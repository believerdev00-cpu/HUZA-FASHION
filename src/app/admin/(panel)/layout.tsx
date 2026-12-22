import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { signOut } from "@/lib/auth";
import { requireAdmin } from "@/lib/auth/admin";
import { Icon } from "./ui";

export const metadata: Metadata = {
  title: { default: "Admin", template: "%s · Huza admin" },
  robots: { index: false, follow: false },
};

// The admin area shell. NOTE: this layout is not the security check; every
// page, route and action calls requireAdmin() itself (layouts are not re-run
// on every navigation).
export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-10 border-b border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-2 px-4 py-2">
          <nav aria-label="Admin" className="flex flex-wrap gap-1">
            <Link href="/admin" className="flex items-center gap-2 rounded-md px-3 py-3 font-medium">
              <Icon name="home" />
              Home
            </Link>
            <Link href="/admin/orders" className="flex items-center gap-2 rounded-md px-3 py-3 font-medium">
              <Icon name="list" />
              Orders
            </Link>
            <Link href="/admin/messages" className="flex items-center gap-2 rounded-md px-3 py-3 font-medium">
              <Icon name="inbox" />
              Messages
            </Link>
            <Link href="/admin/collection" className="flex items-center gap-2 rounded-md px-3 py-3 font-medium">
              <Icon name="shirt" />
              Collection
            </Link>
            <Link href="/admin/reports" className="flex items-center gap-2 rounded-md px-3 py-3 font-medium">
              <Icon name="chart" />
              Reports
            </Link>
            <Link href="/admin/personnel" className="flex items-center gap-2 rounded-md px-3 py-3 font-medium">
              <Icon name="users" />
              Personnel
            </Link>
            <Link href="/admin/settings" className="flex items-center gap-2 rounded-md px-3 py-3 font-medium">
              <Icon name="gear" />
              Settings
            </Link>
          </nav>
          <Suspense fallback={null}>
            <Who />
          </Suspense>
        </div>
      </header>
      <div className="mx-auto w-full max-w-3xl flex-1 px-4 py-6">{children}</div>
    </div>
  );
}

async function Who() {
  const admin = await requireAdmin();
  async function logout() {
    "use server";
    await signOut({ redirectTo: "/admin/login" });
  }
  return (
    <form action={logout} className="flex items-center gap-3">
      <span className="hidden text-sm text-muted sm:inline">{admin.name}</span>
      <button className="rounded-md border border-border px-3 py-2.5 text-sm font-medium">Sign out</button>
    </form>
  );
}
