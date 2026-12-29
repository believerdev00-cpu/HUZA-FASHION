"use client";

import Link from "next/link";
import { useCart } from "@/components/use-cart";

/** Header cart button with the number of pieces in the cart (from this browser). */
export function CartLink() {
  const { count, ready } = useCart();
  const shown = ready && count > 0;
  return (
    <Link
      href="/cart"
      aria-label={shown ? `Cart, ${count} ${count === 1 ? "piece" : "pieces"}` : "Cart"}
      className="relative flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full border border-white/20 text-sand transition-colors hover:border-gold hover:text-white"
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M6 8h12l-1 12H7L6 8Z" />
        <path d="M9 8V6a3 3 0 0 1 6 0v2" />
      </svg>
      {shown && (
        <span aria-hidden="true" className="absolute -top-1 -right-1 grid min-w-5 place-items-center rounded-full bg-gold px-1 text-xs font-semibold text-ink">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </Link>
  );
}
