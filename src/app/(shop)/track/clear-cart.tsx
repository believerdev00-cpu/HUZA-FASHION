"use client";

import { useEffect } from "react";
import { useCart } from "@/components/use-cart";

/** After a cart order is placed: the cart in this browser is emptied. */
export function ClearCart() {
  const { ready, clear } = useCart();
  useEffect(() => {
    if (ready) clear();
  }, [ready, clear]);
  return null;
}
