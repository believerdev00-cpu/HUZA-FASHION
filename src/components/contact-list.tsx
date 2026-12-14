import type { ShopInfo } from "@/lib/collection/catalog";

export function ContactList({ shop }: { shop: ShopInfo }) {
  const wa = shop.whatsappNumber?.replace(/\D/g, "");
  const items = [
    wa && { label: "WhatsApp", value: shop.whatsappNumber!, href: `https://wa.me/${wa}` },
    shop.phone && { label: "Phone", value: shop.phone, href: `tel:${shop.phone.replace(/\s/g, "")}` },
    shop.email && { label: "Email", value: shop.email, href: `mailto:${shop.email}` },
    shop.address && { label: "Address", value: shop.address },
    shop.openingHours && { label: "Hours", value: shop.openingHours },
  ].filter(Boolean) as { label: string; value: string; href?: string }[];

  if (items.length === 0) return <p className="text-muted">Contact details coming soon.</p>;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
      {items.map((i) => (
        <div key={i.label} className="contents">
          <dt className="text-muted">{i.label}</dt>
          <dd>
            {i.href ? (
              <a href={i.href} className="underline underline-offset-2">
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
