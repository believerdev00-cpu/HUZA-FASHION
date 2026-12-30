import type { ShopInfo } from "@/lib/collection/catalog";
import { displayPhone } from "@/lib/phone";

/** `dark`: on a dark background (the footer). */
export function ContactList({ shop, dark = false }: { shop: ShopInfo; dark?: boolean }) {
  const wa = shop.whatsappNumber?.replace(/\D/g, "");
  const items = [
    wa && { label: "WhatsApp", value: displayPhone(shop.whatsappNumber!), href: `https://wa.me/${wa}` },
    shop.phone && { label: "Phone", value: displayPhone(shop.phone), href: `tel:${shop.phone.replace(/\s/g, "")}` },
    shop.email && { label: "Email", value: shop.email, href: `mailto:${shop.email}` },
    shop.address && { label: "Address", value: shop.address },
    shop.mapUrl && { label: "Map", value: "Find us on Google Maps", href: shop.mapUrl },
    shop.openingHours && { label: "Hours", value: shop.openingHours },
  ].filter(Boolean) as { label: string; value: string; href?: string }[];

  const label = dark ? "text-sand/60" : "text-muted";
  if (items.length === 0) return <p className={label}>Contact details coming soon.</p>;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
      {items.map((i) => (
        <div key={i.label} className="contents">
          <dt className={label}>{i.label}</dt>
          <dd>
            {i.href ? (
              <a href={i.href} {...(i.href.startsWith("https:") ? { target: "_blank", rel: "noopener" } : {})} className={`underline underline-offset-4 ${dark ? "decoration-gold/60 hover:text-white" : "decoration-brand/40 hover:text-brand"}`}>
                {i.value}
              </a>
            ) : (
              i.value
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
