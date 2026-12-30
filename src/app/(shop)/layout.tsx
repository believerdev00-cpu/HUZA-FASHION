import Link from "next/link";
import { Suspense } from "react";
import { getShopInfo } from "@/lib/collection/catalog";
import { displayPhone } from "@/lib/phone";
import { mapEmbedUrl } from "@/lib/contact/map-link";
import { HuzaMonogram, HuzaWordmark } from "@/components/huza-logo";
import {
  DesktopLinks,
  DesktopNav,
  MobileMenu,
  MobileNav,
} from "@/components/site-nav";
import { CartLink } from "@/components/cart-link";

export default function ShopLayout({ children }: LayoutProps<"/">) {
  return (
    <div data-shop className="flex flex-1 flex-col">
      <a
        href="#main"
        className="sr-only z-50 rounded-full bg-gold px-4 py-2 text-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-40 bg-ink text-sand shadow-[0_1px_0_rgb(255_255_255/0.06)]">
        <div className="container-page relative flex min-h-16 items-center justify-between gap-6">
          <Wordmark />
          <Suspense fallback={<DesktopLinks />}>
            <DesktopNav />
          </Suspense>
          <div className="flex items-center gap-3">
            <CartLink />
            <Suspense fallback={<MobileMenu />}>
              <MobileNav />
            </Suspense>
          </div>
        </div>
      </header>
      <div id="main" className="flex flex-1 flex-col">
        {children}
      </div>
      <footer className="mt-20 bg-ink text-sand">
        <div aria-hidden="true" className="imigongo" />
        <div className="container-page grid gap-x-10 gap-y-12 py-14 sm:grid-cols-2 lg:grid-cols-[1.35fr_0.9fr_1fr_1.45fr] lg:py-16">
          <div className="max-w-sm">
            <Link
              href="/"
              className="group inline-flex flex-col items-start gap-4 text-white"
              aria-label="Huza Fashion, home"
            >
              <HuzaMonogram className="h-12 w-auto transition-colors duration-300 group-hover:text-gold" />
              <HuzaWordmark className="h-[0.75rem] w-auto max-w-full" />
            </Link>
            <p className="mt-5 font-display text-xl text-gold italic">
              Made with care in Kigali.
            </p>
            <p className="mt-3 text-sm leading-relaxed text-sand/80">
              Outfits designed and sewn for women, men and children. No account
              needed: we keep your details only until your order is delivered.
            </p>
          </div>
          <nav aria-label="Help">
            <p className="eyebrow text-gold">Help</p>
            <ul className="mt-4 grid gap-1 text-sm">
              {HELP.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className="link-grow tap text-sand/90 hover:text-white"
                  >
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <Suspense
            fallback={<div className="h-40 sm:col-span-1 lg:col-span-2" />}
          >
            <FooterDetails />
          </Suspense>
        </div>
        <div className="border-t border-white/10">
          <div className="container-page flex flex-wrap items-center justify-between gap-3 py-5 text-xs text-sand/60">
            <p>© HUZA FASHION. All rights reserved.</p>
            <Link href="/admin" className="tap hover:text-white" rel="nofollow">
              Admin
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}

function Wordmark() {
  return (
    <Link
      href="/"
      className="group flex items-center gap-3 text-white"
      aria-label="Huza Fashion, home"
    >
      <HuzaMonogram className="h-9 w-auto transition-colors duration-300 group-hover:text-gold sm:h-10" />
      <HuzaWordmark className="hidden h-[0.7rem] w-auto sm:block md:hidden lg:block" />
    </Link>
  );
}

/** Help links: the shop's own pages only. */
const HELP = [
  { href: "/payments", label: "How payment works" },
  { href: "/returns", label: "Returns & refunds" },
  { href: "/track", label: "Track your order" },
  { href: "/find-my-fit", label: "Find my fit" },
  { href: "/custom-order", label: "Custom order" },
  { href: "/collection", label: "Collection" },
];

/** "Contact us" and "Find us": the details saved in Admin → Settings. */
async function FooterDetails() {
  const shop = await getShopInfo();
  const wa = shop.whatsappNumber?.replace(/\D/g, "");
  const embed = mapEmbedUrl(shop.mapUrl);
  const linkCls = "link-grow tap text-sand/90 hover:text-white";
  return (
    <>
      <div className="text-sm">
        <p className="eyebrow text-gold">Contact us</p>
        <ul className="mt-4 grid gap-1">
          {shop.phone && (
            <li>
              <a
                href={`tel:${shop.phone.replace(/\s/g, "")}`}
                className={linkCls}
              >
                {displayPhone(shop.phone)}
              </a>
            </li>
          )}
          {wa && (
            <li>
              <a
                href={`https://wa.me/${wa}`}
                target="_blank"
                rel="noopener"
                className={linkCls}
              >
                WhatsApp
              </a>
            </li>
          )}
          {shop.email && (
            <li>
              <a
                href={`mailto:${shop.email}`}
                className={`${linkCls} break-all`}
              >
                {shop.email}
              </a>
            </li>
          )}
          <li>
            <Link href="/contact" className={linkCls}>
              Contact us
            </Link>
          </li>
        </ul>
      </div>
      <div className="text-sm">
        <p className="eyebrow text-gold">Find us</p>
        <div className="mt-4 grid gap-1 text-sand/90">
          {shop.address && <p>{shop.address}</p>}
          {shop.openingHours && <p>Opening hours: {shop.openingHours}</p>}
        </div>
        {embed && (
          <div className="mt-4 overflow-hidden rounded-xl border border-white/10 bg-ink-soft">
            <iframe
              src={embed}
              title={`Map: ${shop.businessName}${shop.address ? `, ${shop.address}` : ""}`}
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
              className="block aspect-[16/9] w-full border-0"
            />
          </div>
        )}
        {shop.mapUrl && (
          <a
            href={shop.mapUrl}
            target="_blank"
            rel="noopener"
            className={`${linkCls} mt-3 inline-flex items-center gap-1`}
          >
            Open in Google Maps <span aria-hidden="true">↗</span>
          </a>
        )}
      </div>
    </>
  );
}
