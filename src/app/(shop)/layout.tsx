import Link from "next/link";
import { Suspense } from "react";
import { getShopInfo } from "@/lib/collection/catalog";
import { ContactList } from "@/components/contact-list";
import { HuzaMonogram, HuzaWordmark } from "@/components/huza-logo";
import { NAV } from "@/components/site-links";
import { DesktopLinks, DesktopNav, MobileMenu, MobileNav } from "@/components/site-nav";

export default function ShopLayout({ children }: LayoutProps<"/">) {
  return (
    <div data-shop className="flex flex-1 flex-col">
      <a href="#main" className="sr-only z-50 rounded-full bg-gold px-4 py-2 text-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
        Skip to content
      </a>
      <header className="sticky top-0 z-40 bg-ink text-sand shadow-[0_1px_0_rgb(255_255_255/0.06)]">
        <div className="container-page relative flex min-h-16 items-center justify-between gap-6">
          <Wordmark />
          <Suspense fallback={<DesktopLinks />}>
            <DesktopNav />
          </Suspense>
          <Suspense fallback={<MobileMenu />}>
            <MobileNav />
          </Suspense>
        </div>
      </header>
      <div id="main" className="flex flex-1 flex-col">
        {children}
      </div>
      <footer className="mt-20 bg-ink text-sand">
        <div aria-hidden="true" className="imigongo" />
        <div className="container-page grid gap-10 py-14 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1.2fr]">
          <div className="max-w-sm">
            <Wordmark />
            <p className="mt-4 text-sm leading-relaxed text-sand/80">
              Outfits designed and sewn for women, men and children. No account needed: we keep your details only until your order is
              delivered.
            </p>
          </div>
          <nav aria-label="Footer">
            <p className="eyebrow text-gold">Explore</p>
            <ul className="mt-4 grid gap-1 text-sm">
              {NAV.map((item) => (
                <li key={item.href}>
                  <Link href={item.href} className="link-grow tap text-sand/90 hover:text-white">
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <div className="text-sm">
            <p className="eyebrow text-gold">Contact</p>
            <div className="mt-4">
              <Suspense fallback={<div className="h-24" />}>
                <FooterContact />
              </Suspense>
            </div>
          </div>
        </div>
        <div className="border-t border-white/10">
          <p className="container-page py-5 text-xs text-sand/60">© {"Huza Fashion"} · Made with care in Kigali</p>
        </div>
      </footer>
    </div>
  );
}

function Wordmark() {
  return (
    <Link href="/" className="group flex items-center gap-3 text-white" aria-label="Huza Fashion, home">
      <HuzaMonogram className="h-9 w-auto transition-colors duration-300 group-hover:text-gold sm:h-10" />
      <HuzaWordmark className="hidden h-[0.6rem] w-auto min-[380px]:block sm:h-[0.7rem]" />
    </Link>
  );
}

async function FooterContact() {
  const shop = await getShopInfo();
  return <ContactList shop={shop} dark />;
}
