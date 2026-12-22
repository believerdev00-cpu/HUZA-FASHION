"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { NAV } from "@/components/site-links";


const isActive = (path: string, href: string) => path === href || path.startsWith(href + "/");

/** Desktop links, with the current page underlined. */
export function DesktopNav() {
  return <DesktopLinks path={usePathname()} />;
}

/** Without the address (while it loads): the same links, none marked. */
export function DesktopLinks({ path = "" }: { path?: string }) {
  return (
    <nav aria-label="Main" className="hidden md:block">
      <ul className="flex items-center gap-7 text-sm">
        {NAV.map((item) => (
          <li key={item.href}>
            <Link
              href={item.href}
              aria-current={isActive(path, item.href) ? "page" : undefined}
              className="link-grow tap text-sand transition-colors hover:text-white aria-[current=page]:text-gold"
            >
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Phones: a Menu button that opens the links in a panel under the header. */
export function MobileNav() {
  return <MobileMenu path={usePathname()} />;
}

export function MobileMenu({ path = "" }: { path?: string }) {
  const [open, setOpen] = useState(false);
  // Close after navigating, and with Escape.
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

  return (
    <div className="md:hidden">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="site-menu"
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-white/20 px-4 whitespace-nowrap text-sm font-medium text-sand transition-colors hover:border-gold hover:text-white"
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d={open ? "M6 6l12 12M18 6 6 18" : "M4 7h16M4 12h16M4 17h16"} />
        </svg>
        Menu
      </button>
      <div
        id="site-menu"
        hidden={!open}
        className="absolute inset-x-0 top-full max-h-[calc(100dvh-4rem)] overflow-y-auto border-y border-white/10 bg-ink px-4 pb-6 pt-2 shadow-[0_24px_40px_rgb(0_0_0/0.45)] motion-safe:animate-[fade_0.2s_ease-out]"
      >
        <nav aria-label="Menu">
          <ul>
            {NAV.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={isActive(path, item.href) ? "page" : undefined}
                  className="flex min-h-13 items-center justify-between border-b border-white/10 font-display text-2xl text-sand aria-[current=page]:text-gold"
                >
                  {item.label}
                  <span aria-hidden="true" className="text-base text-white/40">→</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </div>
  );
}
