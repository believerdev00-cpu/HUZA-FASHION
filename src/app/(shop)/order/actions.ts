"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { refresh, updateTag } from "next/cache";
import { COLLECTION_TAG } from "@/lib/collection/catalog";
import { clientIp, consumeRateLimit } from "@/lib/rate-limit";
import { OrderError, placeOrder, type PlaceOrderInput } from "@/lib/orders/place";
import { findOrderForTracking } from "@/lib/orders/track";
import { acceptQuote, declineQuote, parseShownQuote, QuoteError } from "@/lib/orders/quote";
import { PaymentError, submitMomoPayment } from "@/lib/orders/payments";
import { createTrackToken, readTrackToken, TRACK_COOKIE, trackCookieOptions } from "@/lib/orders/track-cookie";
import { PaymentMethod } from "@/generated/prisma/enums";

// Client actions (no account). Ownership of an order is proven by the
// tracking code + phone (lookup) or by having just placed it; either gives a
// short-lived signed cookie for that ONE order.

export type FormState = { error?: string; fieldErrors?: Record<string, string>; values?: Record<string, string> };

const str = (fd: FormData, key: string) => {
  const v = fd.get(key);
  return typeof v === "string" ? v : "";
};

async function rateLimited(scope: "placeOrder" | "trackingLookup" | "trackAction"): Promise<boolean> {
  const result = await consumeRateLimit(scope, clientIp(await headers()));
  return !result.allowed;
}

async function rememberOrder(orderId: string) {
  (await cookies()).set(TRACK_COOKIE, createTrackToken(orderId), trackCookieOptions);
}

/** Sends the client's own input back to their browser after an error, so the form keeps it. Never logged or stored. */
function echo(fd: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of fd.entries()) if (typeof v === "string" && !k.startsWith("$")) out[k] = v;
  return out;
}

export async function placeOrderAction(_prev: FormState, fd: FormData): Promise<FormState> {
  if (await rateLimited("placeOrder")) return { error: "Too many orders from this connection. Please try again in an hour.", values: echo(fd) };

  const type = str(fd, "type");
  const contact = {
    name: str(fd, "name"),
    phone: str(fd, "phone"),
    email: str(fd, "email") || undefined,
    address: str(fd, "address"),
    zoneId: str(fd, "zoneId"),
    notes: str(fd, "notes") || undefined,
    consent: (fd.get("consent") === "on") as true,
    checkoutToken: str(fd, "checkoutToken") || undefined,
  };

  let input: PlaceOrderInput;
  if (type === "READY_MADE") {
    const method = str(fd, "paymentMethod");
    input = {
      ...contact,
      type,
      outfitSlug: str(fd, "outfitSlug"),
      setLabel: str(fd, "setLabel"),
      paymentMethod: parseMethod(method),
    };
  } else if (type === "MADE_TO_MEASURE") {
    const measurements: Record<string, string> = {};
    for (const [k, v] of fd.entries()) if (k.startsWith("m_") && typeof v === "string") measurements[k.slice(2)] = v;
    input = { ...contact, type, outfitSlug: str(fd, "outfitSlug"), measurements };
  } else if (type === "CART") {
    const method = str(fd, "paymentMethod");
    input = {
      ...contact,
      type,
      items: cartItems(str(fd, "cart")),
      paymentMethod: parseMethod(method),
    };
  } else if (type === "CUSTOM_DESIGN") {
    input = { ...contact, type, description: str(fd, "description"), photoPaths: fd.getAll("photoPath").map(String).slice(0, 10) };
  } else {
    return { error: "Unknown order type." };
  }

  let placed;
  try {
    placed = await placeOrder(input);
  } catch (error) {
    if (error instanceof OrderError) return { error: error.message, fieldErrors: error.fieldErrors, values: echo(fd) };
    console.error("placeOrder failed", error instanceof Error ? error.message : error);
    return { error: "Something went wrong. Your order was not placed. Please try again.", values: echo(fd) };
  }

  // Stock changed (ready-made): Collection and outfit pages refresh at once.
  if (type === "READY_MADE" || type === "CART") updateTag(COLLECTION_TAG);
  await rememberOrder(placed.orderId);
  // ?cart=1 empties the cart in the browser once the order is safely placed.
  redirect(type === "CART" ? "/track?placed=1&cart=1" : "/track?placed=1");
}

/** A checkout payment choice; anything else is refused by placeOrder. */
function parseMethod(method: string): PaymentMethod {
  const allowed: string[] = [PaymentMethod.CASH_ON_DELIVERY, PaymentMethod.MTN_MOMO, PaymentMethod.BANK_TRANSFER];
  return (allowed.includes(method) ? method : "") as PaymentMethod;
}

/** The cart as the browser sent it; anything malformed becomes an empty cart (placeOrder then says so). */
function cartItems(json: string): { outfitSlug: string; setLabel: string; qty: number }[] {
  if (!json || json.length > 4000) return [];
  try {
    const value: unknown = JSON.parse(json);
    if (!Array.isArray(value)) return [];
    return value.slice(0, 20).map((v) => {
      const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
      return { outfitSlug: String(o.slug ?? ""), setLabel: String(o.size ?? ""), qty: Number(o.qty) };
    });
  } catch {
    return [];
  }
}

export async function lookupAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const values = { code: str(fd, "code"), phone: str(fd, "phone") };
  if (await rateLimited("trackingLookup")) return { error: "Too many attempts. Please wait 15 minutes and try again.", values };
  const orderId = await findOrderForTracking(values.code, values.phone);
  if (!orderId) {
    return {
      error: "We couldn't find an order with this tracking code and phone number. Details are deleted 30 days after delivery or cancellation.",
      values,
    };
  }
  await rememberOrder(orderId);
  redirect("/track");
}

async function currentOrderId(): Promise<string | null> {
  return readTrackToken((await cookies()).get(TRACK_COOKIE)?.value);
}

export async function acceptQuoteAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const orderId = await currentOrderId();
  if (!orderId) return { error: "Your session ended. Please look up your order again." };
  // The exact price the page showed; the server accepts only that price.
  const shown = parseShownQuote(fd.get("price"), fd.get("sentAt"));
  if (!shown) {
    refresh();
    return { error: "Please read the price below again before you accept." };
  }
  if (await rateLimited("trackAction")) return { error: "Too many attempts. Please try again later." };
  try {
    await acceptQuote(orderId, shown);
  } catch (error) {
    if (error instanceof QuoteError) {
      // Price changed: show the new price under the message.
      if (error.code === "changed") refresh();
      return { error: error.message };
    }
    throw error;
  }
  await rememberOrder(orderId);
  redirect("/track");
}

export async function declineQuoteAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const orderId = await currentOrderId();
  if (!orderId) return { error: "Your session ended. Please look up your order again." };
  // The button asks "are you sure?" first; this field is only sent by the second button.
  if (fd.get("confirm") !== "yes") return { error: "Please confirm." };
  if (await rateLimited("trackAction")) return { error: "Too many attempts. Please try again later." };
  try {
    await declineQuote(orderId);
  } catch (error) {
    if (error instanceof QuoteError) return { error: error.message };
    throw error;
  }
  await rememberOrder(orderId);
  redirect("/track");
}

export async function submitMomoAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const orderId = await currentOrderId();
  const values = { reference: str(fd, "reference"), method: str(fd, "method") };
  if (!orderId) return { error: "Your session ended. Please look up your order again." };
  if (await rateLimited("trackAction")) return { error: "Too many attempts. Please try again later.", values };
  try {
    await submitMomoPayment(orderId, values.reference, new Date(), {
      receiptStagingPath: str(fd, "receiptPath") || null,
      method: values.method === PaymentMethod.BANK_TRANSFER ? PaymentMethod.BANK_TRANSFER : PaymentMethod.MTN_MOMO,
    });
  } catch (error) {
    if (error instanceof PaymentError) return { error: error.message, values };
    throw error;
  }
  await rememberOrder(orderId);
  redirect("/track?paid=1");
}

export async function forgetOrderAction(): Promise<void> {
  (await cookies()).delete(TRACK_COOKIE);
  redirect("/track");
}
