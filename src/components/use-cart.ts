"use client";

import { useCallback, useSyncExternalStore } from "react";

// The cart lives ONLY in this browser's localStorage: which outfit, which
// size, how many. No personal details. Prices and stock are always read
// again from the server when the cart is shown and when the order is placed.

export type CartLine = { slug: string; size: string; qty: number };

export const CART_MAX_LINES = 10;
export const CART_MAX_QTY = 5;

const KEY = "huza.cart.v1";
const EVENT = "huza-cart-change";

let cachedRaw: string | null | undefined;
let cachedLines: CartLine[] = [];

export function sanitizeCart(value: unknown): CartLine[] {
  if (!Array.isArray(value)) return [];
  const out: CartLine[] = [];
  for (const v of value) {
    if (!v || typeof v !== "object") continue;
    const { slug, size, qty } = v as Record<string, unknown>;
    if (typeof slug !== "string" || !/^[a-z0-9-]{1,80}$/.test(slug)) continue;
    if (typeof size !== "string" || size.length < 1 || size.length > 10) continue;
    const n = typeof qty === "number" && Number.isInteger(qty) ? Math.min(Math.max(qty, 1), CART_MAX_QTY) : 1;
    const same = out.find((l) => l.slug === slug && l.size === size);
    if (same) same.qty = Math.min(same.qty + n, CART_MAX_QTY);
    else if (out.length < CART_MAX_LINES) out.push({ slug, size, qty: n });
  }
  return out;
}

function read(): CartLine[] {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(KEY);
  } catch {
    // Private mode or blocked storage: an empty cart.
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    try {
      cachedLines = raw ? sanitizeCart(JSON.parse(raw)) : [];
    } catch {
      cachedLines = [];
    }
  }
  return cachedLines;
}

function write(lines: CartLine[]): boolean {
  try {
    const clean = sanitizeCart(lines);
    if (clean.length === 0) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, JSON.stringify(clean));
    window.dispatchEvent(new Event(EVENT));
    return true;
  } catch {
    return false;
  }
}

function subscribe(onChange: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === KEY) onChange();
  };
  window.addEventListener("storage", onStorage); // other tabs
  window.addEventListener(EVENT, onChange); // this tab
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(EVENT, onChange);
  };
}

const EMPTY: CartLine[] = [];

/** `ready` is false during server rendering and hydration (the server has no cart). */
export function useCart() {
  const lines = useSyncExternalStore(subscribe, read, () => EMPTY);
  const ready = useSyncExternalStore(subscribe, () => true, () => false);

  /** Returns "added", "full" (10 different items already) or "failed" (storage blocked). */
  const add = useCallback((slug: string, size: string, qty = 1): "added" | "full" | "failed" => {
    const current = read();
    const exists = current.some((l) => l.slug === slug && l.size === size);
    if (!exists && current.length >= CART_MAX_LINES) return "full";
    const next = exists
      ? current.map((l) => (l.slug === slug && l.size === size ? { ...l, qty: Math.min(l.qty + qty, CART_MAX_QTY) } : l))
      : [...current, { slug, size, qty }];
    return write(next) ? "added" : "failed";
  }, []);

  const setQty = useCallback((slug: string, size: string, qty: number) => {
    write(read().map((l) => (l.slug === slug && l.size === size ? { ...l, qty } : l)));
  }, []);

  const remove = useCallback((slug: string, size: string) => {
    write(read().filter((l) => !(l.slug === slug && l.size === size)));
  }, []);

  const clear = useCallback(() => write([]), []);

  return { lines, ready, add, setQty, remove, clear, count: lines.reduce((n, l) => n + l.qty, 0) };
}
