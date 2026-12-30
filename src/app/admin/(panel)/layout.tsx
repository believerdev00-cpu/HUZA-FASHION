import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { signOut } from "@/lib/auth";
import { logOutEverywhere, requireAdmin } from "@/lib/auth/admin";
import { listOrders, needsWork } from "@/lib/orders/admin-queries";
import { countNewContactMessages } from "@/lib/contact/messages";
import { HuzaMonogram, HuzaWordmark } from "@/components/huza-logo";
import {
  SideLinks,
  SideNav,
  TabBar,
  TabNav,
  type NavCounts,
} from "./admin-nav";
import { Icon } from "./ui";

export const metadata: Metadata = {
  title: { default: "Admin", template: "%s · Huza admin" },
  robots: { index: false, follow: false },
};

// The admin area shell: a dark sidebar on computers, a top bar and a bottom
// tab bar on phones. NOTE: this layout is not the security check; every page,
// route and action calls requireAdmin() itself (layouts are not re-run on
// every navigation).
export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[17rem_1fr]">
      <div className="hidden bg-ink lg:block">
        <aside className="sticky top-0 flex h-dvh flex-col overflow-y-auto text-sand">
          <Link
            href="/admin"
            className="group flex items-center gap-3 px-6 pt-7 pb-6 text-white"
            aria-label="Huza admin home"
          >
            <HuzaMonogram className="h-9 w-auto shrink-0 transition-colors group-hover:text-gold" />
            <span className="grid gap-1.5">
              <HuzaWordmark className="h-[0.4rem] w-auto" />
              <span className="text-[0.65rem] font-semibold tracking-[0.3em] text-gold uppercase">
                Admin
              </span>
            </span>
          </Link>
          <div aria-hidden="true" className="imigongo mx-6 mb-5 opacity-80" />
          <Suspense fallback={<SideLinks />}>
            <CountedSideNav />
          </Suspense>
          <div className="mt-auto grid gap-3 p-4">
            <a
              href="/"
              target="_blank"
              rel="noopener"
              className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm text-sand/70 transition-colors hover:bg-white/5 hover:text-white"
            >
              <Icon name="external" className="size-4" />
              View the shop
            </a>
            <Suspense fallback={null}>
              <Who dark />
            </Suspense>
          </div>
        </aside>
      </div>

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-3 bg-ink px-4 py-3 text-white lg:hidden">
          <Link
            href="/admin"
            className="flex items-center gap-3"
            aria-label="Huza admin home"
          >
            <HuzaMonogram className="h-8 w-auto" />
            <span className="text-[0.65rem] font-semibold tracking-[0.3em] text-gold uppercase">
              Admin
            </span>
          </Link>
          <Suspense fallback={null}>
            <Who />
          </Suspense>
        </header>
        <main className="admin-main mx-auto w-full max-w-5xl flex-1 px-4 pt-6 pb-28 sm:px-6 lg:px-10 lg:pt-10 lg:pb-14">
          {children}
        </main>
      </div>

      <Suspense fallback={<TabBar />}>
        <CountedTabNav />
      </Suspense>
    </div>
  );
}

/** Orders needing action and unread Contact messages, for the menu badges. */
async function navCounts(): Promise<NavCounts> {
  await requireAdmin();
  const [orders, messages] = await Promise.all([
    listOrders(),
    countNewContactMessages(),
  ]);
  return { orders: orders.filter(needsWork).length, messages };
}

async function CountedSideNav() {
  const counts = await navCounts();
  return (
    <Suspense fallback={<SideLinks counts={counts} />}>
      <SideNav counts={counts} />
    </Suspense>
  );
}

async function CountedTabNav() {
  const counts = await navCounts();
  return (
    <Suspense fallback={<TabBar counts={counts} />}>
      <TabNav counts={counts} />
    </Suspense>
  );
}

async function Who({ dark = false }: { dark?: boolean }) {
  const admin = await requireAdmin();
  async function logout() {
    "use server";
    // Ends the session on every device (a copied cookie stops working too).
    await logOutEverywhere();
    await signOut({ redirectTo: "/admin/login" });
  }
  if (dark) {
    return (
      <form
        action={logout}
        className="flex items-center gap-3 rounded-xl bg-white/5 p-3"
      >
        <span
          className="grid size-9 shrink-0 place-items-center rounded-full bg-gold font-semibold text-ink"
          aria-hidden="true"
        >
          {admin.name.slice(0, 1).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-white">
            {admin.name}
          </span>
          <span className="block truncate text-xs text-sand/60">
            {admin.email}
          </span>
        </span>
        <button className="rounded-lg border border-white/15 px-2.5 py-1.5 text-xs font-medium text-sand transition-colors hover:border-gold hover:text-white">
          Sign out
        </button>
      </form>
    );
  }
  return (
    <form action={logout}>
      <button className="rounded-full border border-white/20 px-3.5 py-2 text-sm font-medium text-sand">
        Sign out
      </button>
    </form>
  );
}
