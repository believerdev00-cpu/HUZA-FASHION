import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { getShopInfo, type ShopInfo } from "@/lib/collection/catalog";
import { TOPICS } from "@/lib/contact/messages";
import { parseOpeningHours } from "@/lib/contact/hours";
import { displayPhone } from "@/lib/phone";
import { ContactForm } from "./contact-form";
import { OpenNow } from "./open-now";

export const metadata: Metadata = {
  title: "Contact",
  description: "Talk to Huza Fashion in Kigali: WhatsApp, call, email, or send us a message.",
};

const topics = Object.entries(TOPICS).map(([value, label]) => ({ value, label }));

export default function ContactPage() {
  return (
    <main>
      <section className="relative overflow-hidden bg-ink text-sand">
        <div aria-hidden="true" className="glow absolute -top-24 right-[-10%] size-96 rounded-full bg-brand/30 blur-3xl" />
        <div className="container-page relative py-14 sm:py-20">
          <p className="eyebrow rise text-gold" style={{ "--i": 0 } as React.CSSProperties}>
            Contact
          </p>
          <h1 className="rise mt-3 max-w-2xl text-5xl text-white sm:text-6xl" style={{ "--i": 1 } as React.CSSProperties}>
            Talk to <em className="text-gold">Huza</em>.
          </h1>
          <p className="rise mt-4 max-w-xl text-lg text-sand/80" style={{ "--i": 2 } as React.CSSProperties}>
            A question about an outfit, a size, your order or a design you dream of? Reach us the way you like.
          </p>
        </div>
        <div aria-hidden="true" className="imigongo" />
      </section>

      <Suspense fallback={<Skeleton />}>
        <ContactContent />
      </Suspense>
    </main>
  );
}

async function ContactContent() {
  const shop = await getShopInfo();
  const wa = shop.whatsappNumber?.replace(/\D/g, "");
  const whatsappHref = wa ? `https://wa.me/${wa}?text=${encodeURIComponent(`Hello ${shop.businessName}, `)}` : null;

  return (
    <>
      <QuickCards shop={shop} whatsappHref={whatsappHref} />

      <section className="container-page grid gap-8 pb-16 lg:grid-cols-[1.5fr_1fr]">
        <div className="reveal card p-6 sm:p-8">
          <p className="eyebrow text-brand">Send a message</p>
          <h2 className="mt-2 text-4xl">Write to us</h2>
          <p className="mt-2 mb-6 text-muted">We answer by phone or WhatsApp.</p>
          <ContactForm topics={topics} retentionDays={shop.retentionDays} whatsappHref={whatsappHref} />
        </div>

        <div className="grid content-start gap-6">
          <VisitCard shop={shop} />
          <div className="reveal card p-6">
            <h2 className="text-2xl">Already ordered?</h2>
            <p className="mt-1 text-sm text-muted">See where your order is with your tracking code and phone number.</p>
            <Link href="/track" className="link-grow mt-3 inline-block font-medium text-brand">
              Track my order →
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}

function QuickCards({ shop, whatsappHref }: { shop: ShopInfo; whatsappHref: string | null }) {
  const cards: { key: string; title: string; value: string; href: string; action: string; icon: ReactNode; external?: boolean }[] = [];
  if (whatsappHref)
    cards.push({ key: "wa", title: "WhatsApp", value: displayPhone(shop.whatsappNumber!), href: whatsappHref, action: "Chat with us", icon: <WhatsAppIcon />, external: true });
  if (shop.phone) cards.push({ key: "tel", title: "Call", value: displayPhone(shop.phone), href: `tel:${shop.phone.replace(/\s/g, "")}`, action: "Call now", icon: <PhoneIcon /> });
  if (shop.email) cards.push({ key: "mail", title: "Email", value: shop.email, href: `mailto:${shop.email}`, action: "Write an email", icon: <MailIcon /> });

  if (cards.length === 0) return <div className="h-12" />;
  return (
    <section aria-label="Quick contact" className="container-page relative z-10 -mt-8 mb-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {cards.map((c, i) => (
        <a
          key={c.key}
          href={c.href}
          {...(c.external ? { target: "_blank", rel: "noopener" } : {})}
          className="group rise card flex items-center gap-4 p-5 transition duration-300 hover:-translate-y-1 hover:border-brand/40 hover:shadow-lg"
          style={{ "--i": i + 3 } as React.CSSProperties}
        >
          <span className="grid size-12 shrink-0 place-items-center rounded-full bg-brand/10 text-brand transition-colors duration-300 group-hover:bg-brand group-hover:text-white">
            {c.icon}
          </span>
          <span className="min-w-0">
            <span className="block text-xs font-semibold tracking-[0.18em] text-muted uppercase">{c.title}</span>
            <span className="block truncate font-medium">{c.value}</span>
            <span className="text-sm text-brand">{c.action} →</span>
          </span>
        </a>
      ))}
    </section>
  );
}

function VisitCard({ shop }: { shop: ShopInfo }) {
  if (!shop.address && !shop.openingHours && !shop.mapUrl) return null;
  const mapHref = shop.mapUrl ?? (shop.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${shop.address}, Kigali, Rwanda`)}` : null);
  const schedule = parseOpeningHours(shop.openingHours);
  const hourLines = shop.openingHours?.split(/[;\n]/).map((s) => s.trim()).filter(Boolean) ?? [];
  return (
    <div className="reveal card overflow-hidden">
      <div aria-hidden="true" className="imigongo" />
      <div className="p-6">
        {mapHref && (
          <>
            <p className="eyebrow text-brand">Visit us</p>
            <p className="mt-2 text-lg">{shop.address ?? shop.businessName}</p>
            <a
              href={mapHref}
              target="_blank"
              rel="noopener"
              className="btn-outline mt-4 border-border hover:border-brand hover:text-brand"
            >
              Find us on Google Maps ↗
            </a>
          </>
        )}
        {shop.openingHours && (
          <div className={mapHref ? "mt-6 border-t border-border pt-5" : ""}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="eyebrow text-brand">Opening hours</p>
              {schedule && <OpenNow schedule={schedule} />}
            </div>
            <ul className="mt-3 grid gap-1">
              {hourLines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            {schedule && <p className="mt-2 text-xs text-muted">Kigali time</p>}
          </div>
        )}
      </div>
    </div>
  );
}

function Skeleton() {
  return (
    <div className="container-page grid gap-4 py-10" aria-hidden="true">
      <div className="h-24 animate-pulse rounded-2xl bg-border/60" />
      <div className="h-96 animate-pulse rounded-2xl bg-border/60" />
    </div>
  );
}

const iconProps = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", className: "size-6", "aria-hidden": true } as const;
function WhatsAppIcon() {
  return (
    <svg {...iconProps}>
      <path d="M3.5 20.5l1.3-4.2A8.5 8.5 0 1 1 8 19.6z" />
      <path d="M9 8.5c0 3.5 3 6.5 6.5 6.5l1-1.6-2-1-1 .9a5 5 0 0 1-2.8-2.8l.9-1-1-2z" />
    </svg>
  );
}
function PhoneIcon() {
  return (
    <svg {...iconProps}>
      <path d="M5 3h4l2 5-3 2a11 11 0 0 0 6 6l2-3 5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2z" />
    </svg>
  );
}
function MailIcon() {
  return (
    <svg {...iconProps}>
      <path d="M3 5h18v14H3z" />
      <path d="M3 6l9 7 9-7" />
    </svg>
  );
}
