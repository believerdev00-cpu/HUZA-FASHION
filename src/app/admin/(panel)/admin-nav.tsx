"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Icon, type IconName } from "./ui";

// Admin navigation: a dark sidebar on computers, a bottom tab bar on phones.
// Counts (orders needing action, new messages) come from the server.

export type NavCounts = { orders?: number; messages?: number };

const ITEMS: { href: string; label: string; icon: IconName; count?: keyof NavCounts; tab?: boolean }[] = [
  { href: "/admin", label: "Home", icon: "home", tab: true },
  { href: "/admin/orders", label: "Orders", icon: "list", count: "orders", tab: true },
  { href: "/admin/messages", label: "Messages", icon: "inbox", count: "messages", tab: true },
  { href: "/admin/collection", label: "Collection", icon: "shirt", tab: true },
  { href: "/admin/reports", label: "Reports", icon: "chart" },
  { href: "/admin/personnel", label: "Personnel", icon: "users" },
  { href: "/admin/settings", label: "Settings", icon: "gear" },
];

const isActive = (path: string, href: string) => (href === "/admin" ? path === "/admin" : path === href || path.startsWith(href + "/"));

function Badge({ n, light = false }: { n?: number; light?: boolean }) {
  if (!n) return null;
  return (
    <span
      className={`ml-auto inline-flex min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-bold tabular-nums ${light ? "bg-brand text-white" : "bg-gold text-ink"}`}
    >
      {n > 99 ? "99+" : n}
    </span>
  );
}

/** Sidebar links (computers). */
export function SideLinks({ path = "", counts = {} }: { path?: string; counts?: NavCounts }) {
  return (
    <nav aria-label="Admin" className="grid gap-1 px-3">
      {ITEMS.map((i) => {
        const active = isActive(path, i.href);
        return (
          <Link
            key={i.href}
            href={i.href}
            aria-current={active ? "page" : undefined}
            className={`group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
              active ? "bg-white/10 text-white" : "text-sand/75 hover:bg-white/5 hover:text-white"
            }`}
          >
            <span
              className={`grid size-8 place-items-center rounded-lg transition-colors ${active ? "bg-gold text-ink" : "bg-white/5 text-sand group-hover:text-gold"}`}
            >
              <Icon name={i.icon} className="size-4" />
            </span>
            {i.label}
            {i.count && <Badge n={counts[i.count]} />}
          </Link>
        );
      })}
    </nav>
  );
}

export function SideNav({ counts }: { counts: NavCounts }) {
  return <SideLinks path={usePathname()} counts={counts} />;
}

/** Bottom tab bar (phones), with "More" for the other pages. */
export function TabBar({ path = "", counts = {} }: { path?: string; counts?: NavCounts }) {
  const [open, setOpen] = useState(false);
  const [lastPath, setLastPath] = useState(path);
  if (path !== lastPath) {
    setLastPath(path);
    setOpen(false);
  }
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const tabs = ITEMS.filter((i) => i.tab);
  const more = ITEMS.filter((i) => !i.tab);
  const moreActive = more.some((i) => isActive(path, i.href));

  return (
    <div className="lg:hidden">
      {open && (
        <>
          <button type="button" aria-label="Close menu" className="fixed inset-0 z-30 bg-ink/40" onClick={() => setOpen(false)} />
          <div id="admin-more" className="rise fixed inset-x-3 bottom-[5.25rem] z-40 rounded-2xl bg-ink p-2 text-sand shadow-2xl">
            {more.map((i) => (
              <Link
                key={i.href}
                href={i.href}
                aria-current={isActive(path, i.href) ? "page" : undefined}
                className="flex items-center gap-3 rounded-xl px-4 py-3.5 font-medium aria-[current=page]:bg-white/10 aria-[current=page]:text-white"
              >
                <Icon name={i.icon} className="size-5 text-gold" />
                {i.label}
              </Link>
            ))}
          </div>
        </>
      )}
      <nav
        aria-label="Admin"
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
      >
        {tabs.map((i) => {
          const active = isActive(path, i.href);
          return (
            <Link
              key={i.href}
              href={i.href}
              aria-current={active ? "page" : undefined}
              className={`relative flex min-h-16 flex-col items-center justify-center gap-1 text-[0.7rem] font-semibold ${active ? "text-brand" : "text-muted"}`}
            >
              <span className={`grid h-7 w-12 place-items-center rounded-full transition-colors ${active ? "bg-brand/10" : ""}`}>
                <Icon name={i.icon} className="size-5" />
              </span>
              {i.label}
              {i.count && counts[i.count] ? (
                <span className="absolute top-1.5 left-1/2 ml-2 min-w-5 rounded-full bg-brand px-1 text-center text-[0.65rem] leading-5 font-bold text-white">
                  {counts[i.count]! > 99 ? "99+" : counts[i.count]}
                </span>
              ) : null}
            </Link>
          );
        })}
        <button
          type="button"
          aria-expanded={open}
          aria-controls="admin-more"
          onClick={() => setOpen((v) => !v)}
          className={`flex min-h-16 flex-col items-center justify-center gap-1 text-[0.7rem] font-semibold ${open || moreActive ? "text-brand" : "text-muted"}`}
        >
          <span className={`grid h-7 w-12 place-items-center rounded-full ${open || moreActive ? "bg-brand/10" : ""}`}>
            <Icon name={open ? "x" : "menu"} className="size-5" />
          </span>
          More
        </button>
      </nav>
    </div>
  );
}

export function TabNav({ counts }: { counts: NavCounts }) {
  return <TabBar path={usePathname()} counts={counts} />;
}
