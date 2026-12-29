"use client";

import Link from "next/link";
import { useState } from "react";
import { useCart } from "@/components/use-cart";

/**
 * Add to cart straight from a Collection or home page card (simple-form
 * outfits). One size: added at once. Several sizes: opens the outfit page to
 * choose.
 */
export function CardCartButton({ slug, name, sizes }: { slug: string; name: string; sizes: string[] }) {
  const cart = useCart();
  const [result, setResult] = useState<"added" | "full" | "failed" | null>(null);
  const button = "btn-primary min-h-11 w-full px-4 py-2 text-sm";

  if (sizes.length !== 1) {
    return (
      <Link href={`/collection/${slug}`} className={button} aria-label={`Choose a size of ${name}`}>
        Choose size · Add to cart
      </Link>
    );
  }
  return (
    <div className="grid gap-1">
      <button type="button" className={button} onClick={() => setResult(cart.add(slug, sizes[0]!))} aria-label={`Add ${name} to cart`}>
        Add to cart
      </button>
      <p aria-live="polite" className="min-h-5 text-xs">
        {result === "added" && (
          <>
            <span className="text-green-800">✓ In your cart.</span>{" "}
            <Link href="/cart" className="font-medium text-brand underline underline-offset-4">
              View cart
            </Link>
          </>
        )}
        {result === "full" && <span className="text-red-800">Your cart is full. Remove an item first.</span>}
        {result === "failed" && <span className="text-red-800">This browser blocked the cart.</span>}
      </p>
    </div>
  );
}
