import Link from "next/link";
import { Suspense } from "react";
import { getShopInfo } from "@/lib/collection/catalog";
import { ContactList } from "@/components/contact-list";

const NAV = [
  { href: "/collection", label: "Collection" },
  { href: "/find-my-fit", label: "Find my fit" },
  { href: "/custom-order", label: "Custom order" },
  { href: "/track", label: "Track order" },
] as const;

export default function ShopLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <header className="sticky top-0 z-10 border-b border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-3">
          <Link href="/" className="text-lg font-semibold tracking-tight">
            Huza Fashion
          </Link>
          <nav aria-label="Main" className="-mx-2 flex gap-1 text-sm">
            {NAV.map((item) => (
              <Link key={item.href} href={item.href} className="rounded-md px-2 py-1.5 text-muted hover:text-foreground">
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
      </header>
      <div className="flex flex-1 flex-col">{children}</div>
      <footer className="mt-16 border-t border-border bg-surface">
        <Suspense fallback={<div className="h-32" />}>
          <FooterContent />
        </Suspense>
      </footer>
    </>
  );
}

async function FooterContent() {
  const shop = await getShopInfo();
  return (
    <div className="mx-auto grid max-w-5xl gap-6 px-4 py-8 text-sm sm:grid-cols-2">
      <div>
        <p className="font-semibold">{shop.businessName}</p>
        <p className="mt-1 text-muted">No account needed. We keep your details only until your order is delivered.</p>
      </div>
      <ContactList shop={shop} />
    </div>
  );
}
