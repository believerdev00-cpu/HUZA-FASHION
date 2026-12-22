import { after } from "next/server";
import { db, type Tx } from "@/lib/db";
import type { AuditInput } from "@/lib/audit";
import { getSettings } from "@/lib/settings";
import { CLIENT_EVENTS, eventsForAudit, messageFor, type NotifyEvent } from "./events";

// NOTIFICATIONS — email (Resend) and WhatsApp (Meta Cloud API).
//
// 1. enqueue: a Notification row is written in the SAME transaction as the
//    order change (called from audit()), one per configured channel. If no
//    channel is configured, nothing is written: the site works without
//    messages, and clients follow their order on the tracking page.
// 2. deliver: after the response (next/server `after`), and again by the
//    daily job for anything that failed. The recipient and text are worked out
//    at that moment from the order; once the client's details are deleted,
//    the row is SKIPPED. Up to MAX_ATTEMPTS tries, then FAILED.
//
// Channels are switched on by environment variables only (see .env.example):
//   email:    RESEND_API_KEY + EMAIL_FROM
//   WhatsApp: WHATSAPP_ACCESS_TOKEN + WHATSAPP_PHONE_NUMBER_ID, and an approved
//             template (WHATSAPP_TEMPLATE_NAME, default "huza_order_update")
//             with ONE body parameter: the message text.
//   NOTIFY_LOG=1 (development only): print messages instead of sending.
// Messages to the admin go by email only, to the admin account's email.

export const MAX_ATTEMPTS = 5;
type Channel = "EMAIL" | "WHATSAPP";

function logOnly(): boolean {
  return process.env.NOTIFY_LOG === "1" && process.env.NODE_ENV !== "production";
}

export function channelsOn(): { email: boolean; whatsapp: boolean } {
  if (logOnly()) return { email: true, whatsapp: true };
  return {
    email: Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM),
    whatsapp: Boolean(process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID),
  };
}

/**
 * Resend's shared test sender (…@resend.dev) only delivers to the Resend
 * account owner's own address. While it is used, email goes to the admin
 * only; clients get email once EMAIL_FROM uses Huza's own verified domain.
 */
export function emailToClients(): boolean {
  return !/@resend\.dev\s*>?\s*$/i.test(process.env.EMAIL_FROM ?? "");
}

function channelsFor(event: NotifyEvent): Channel[] {
  const on = channelsOn();
  const list: Channel[] = [];
  if (on.email && (!CLIENT_EVENTS.has(event) || emailToClients() || logOnly())) list.push("EMAIL");
  if (on.whatsapp && CLIENT_EVENTS.has(event)) list.push("WHATSAPP");
  return list;
}

/** Writes the outbox rows for one event. Call inside the change's transaction. */
export async function enqueue(tx: Tx, event: NotifyEvent, data: { orderId?: string; targetId?: string; amountRwf?: number }) {
  const channels = channelsFor(event);
  if (channels.length === 0) return;
  await tx.notification.createMany({
    data: channels.map((channel) => ({
      event,
      toClient: CLIENT_EVENTS.has(event),
      channel,
      orderId: data.orderId,
      targetId: data.targetId,
      amountRwf: data.amountRwf,
    })),
  });
  scheduleDelivery();
}

/** Called by audit(): the messages an order change causes. */
export async function enqueueForAudit(tx: Tx, input: AuditInput) {
  if (!input.orderId) return;
  for (const event of eventsForAudit(input)) {
    await enqueue(tx, event, { orderId: input.orderId, amountRwf: input.amountRwf });
  }
}

/** Sends after the response. Outside a request (tests, scripts) the daily job sends instead. */
function scheduleDelivery() {
  try {
    after(() => deliverPending().catch((e) => console.error("notification delivery failed", e instanceof Error ? e.message : e)));
  } catch {
    // Not in a request: nothing to schedule.
  }
}

// ─── Delivery ───────────────────────────────────────────────────────────

type Recipient = { email?: string | null; phone?: string | null };
type Built = { recipient: Recipient; subject: string; text: string } | { skip: string };

async function build(n: { event: string; toClient: boolean; orderId: string | null; targetId: string | null; amountRwf: number | null }): Promise<Built> {
  const s = await getSettings();
  const appUrl = process.env.APP_URL?.replace(/\/+$/, "") || null;
  const event = n.event as NotifyEvent;

  if (event === "popular_request") {
    const group = n.targetId
      ? await db().requestedMeasurementGroup.findUnique({ where: { id: n.targetId }, select: { requestCount: true, outfit: { select: { name: true } } } })
      : null;
    const admin = await adminEmail();
    if (!group || !admin) return { skip: "nothing to send" };
    return { recipient: { email: admin }, ...messageFor(event, { business: s.businessName, appUrl, outfitName: group.outfit.name, requestCount: group.requestCount }) };
  }

  if (event === "new_message") {
    // The alert never carries the message itself: the admin reads it after logging in.
    const exists = n.targetId ? await db().contactMessage.count({ where: { id: n.targetId } }) : 0;
    const admin = await adminEmail();
    if (!exists || !admin) return { skip: "nothing to send" };
    return { recipient: { email: admin }, ...messageFor(event, { business: s.businessName, appUrl }) };
  }

  if (!n.orderId) return { skip: "no order" };
  const order = await db().order.findUnique({
    where: { id: n.orderId },
    select: {
      id: true,
      trackingCode: true,
      type: true,
      subtotalRwf: true,
      refundDueRwf: true,
      personalDataDeletedAt: true,
      personal: { select: { email: true, phone: true } },
    },
  });
  if (!order) return { skip: "order gone" };
  const msg = messageFor(event, {
    business: s.businessName,
    appUrl,
    trackingCode: order.trackingCode,
    orderType: order.type,
    orderId: order.id,
    amountRwf: n.amountRwf,
    priceRwf: order.subtotalRwf,
    refundDueRwf: order.refundDueRwf,
  });
  if (n.toClient) {
    if (order.personalDataDeletedAt || !order.personal) return { skip: "client details deleted" };
    return { recipient: { email: order.personal.email, phone: order.personal.phone }, ...msg };
  }
  const admin = await adminEmail();
  return admin ? { recipient: { email: admin }, ...msg } : { skip: "no admin email" };
}

async function adminEmail(): Promise<string | null> {
  const { alertEmail } = await getSettings();
  if (alertEmail) return alertEmail;
  const a = await db().adminUser.findFirst({ where: { active: true }, orderBy: { createdAt: "asc" }, select: { email: true } });
  return a?.email ?? null;
}

export class SendError extends Error {}

/** For the admin's Settings page: is email set up, and from which sender. Never shows the key. */
export function emailStatus(): { on: boolean; from: string | null; clients: boolean } {
  return { on: channelsOn().email && !logOnly(), from: process.env.EMAIL_FROM || null, clients: emailToClients() };
}

/**
 * Sends one test email to the alert address NOW (not through the queue) and
 * says what the provider answered, so the admin knows email really works.
 */
export async function sendTestAlert(): Promise<{ ok: boolean; message: string }> {
  const s = await getSettings();
  const to = await adminEmail();
  if (!to) return { ok: false, message: "There is no alert address. Enter one in “Send admin alerts to”." };
  if (!emailStatus().on) return { ok: false, message: "Email sending is not set up yet: RESEND_API_KEY and EMAIL_FROM are needed on the server." };
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM,
        to: [to],
        subject: `${s.businessName}: test alert`,
        text: "This is a test from your website. Admin alerts (new orders, payments to check, Contact page messages) will arrive at this address.",
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return { ok: true, message: `Sent to ${to}. Check that inbox (and its spam folder) in a minute.` };
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    return { ok: false, message: `Resend refused it (HTTP ${res.status})${body?.message ? `: ${body.message.slice(0, 200)}` : "."}` };
  } catch {
    return { ok: false, message: "Could not reach Resend. Try again in a moment." };
  }
}

async function sendEmail(to: string, subject: string, text: string, business: string) {
  if (logOnly()) return void console.log(`[notify] email to ${mask(to)}: ${subject} — ${text}`);
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], subject: `${business}: ${subject}`, text }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new SendError(`email HTTP ${res.status}`);
}

async function sendWhatsApp(to: string, text: string) {
  if (logOnly()) return void console.log(`[notify] WhatsApp to ${mask(to)}: ${text}`);
  const id = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(id ?? "")}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: to.replace(/^\+/, ""),
      type: "template",
      template: {
        name: process.env.WHATSAPP_TEMPLATE_NAME || "huza_order_update",
        language: { code: process.env.WHATSAPP_TEMPLATE_LANGUAGE || "en" },
        // WhatsApp refuses parameters with new lines or long runs of spaces.
        components: [{ type: "body", parameters: [{ type: "text", text: text.replace(/\s+/g, " ").slice(0, 1000) }] }],
      },
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    let code = "";
    try {
      code = String(((await res.json()) as { error?: { code?: number } }).error?.code ?? "");
    } catch {}
    throw new SendError(`WhatsApp HTTP ${res.status}${code ? ` code ${code}` : ""}`);
  }
}

/** "+250788123456" → "+2507…56": logs never hold a full phone number or email. */
function mask(v: string) {
  return v.length <= 6 ? "…" : `${v.slice(0, 5)}…${v.slice(-2)}`;
}

/**
 * Sends waiting messages. Each row is claimed with a conditional update on
 * its attempt count, so two runs at once never send the same message twice.
 */
export async function deliverPending(limit = 50): Promise<{ sent: number; skipped: number; failed: number }> {
  const result = { sent: 0, skipped: 0, failed: 0 };
  const rows = await db().notification.findMany({ where: { status: "PENDING" }, orderBy: { createdAt: "asc" }, take: limit });
  if (rows.length === 0) return result;
  const business = (await getSettings()).businessName;

  for (const n of rows) {
    const claimed = await db().notification.updateMany({ where: { id: n.id, status: "PENDING", attempts: n.attempts }, data: { attempts: n.attempts + 1 } });
    if (claimed.count === 0) continue;
    try {
      const built = await build(n);
      if ("skip" in built) {
        await db().notification.update({ where: { id: n.id }, data: { status: "SKIPPED", lastError: built.skip } });
        result.skipped++;
        continue;
      }
      const on = channelsOn();
      if (n.channel === "EMAIL") {
        if (!on.email || !built.recipient.email) {
          await db().notification.update({ where: { id: n.id }, data: { status: "SKIPPED", lastError: on.email ? "no email given" : "email off" } });
          result.skipped++;
          continue;
        }
        await sendEmail(built.recipient.email, built.subject, built.text, business);
      } else {
        if (!on.whatsapp || !built.recipient.phone) {
          await db().notification.update({ where: { id: n.id }, data: { status: "SKIPPED", lastError: on.whatsapp ? "no phone" : "WhatsApp off" } });
          result.skipped++;
          continue;
        }
        await sendWhatsApp(built.recipient.phone, `${business}: ${built.text}`);
      }
      await db().notification.update({ where: { id: n.id }, data: { status: "SENT", sentAt: new Date(), lastError: null } });
      result.sent++;
    } catch (e) {
      const message = e instanceof SendError ? e.message : e instanceof Error && e.name === "TimeoutError" ? "timeout" : "send error";
      const last = n.attempts + 1 >= MAX_ATTEMPTS;
      await db().notification.update({ where: { id: n.id }, data: { status: last ? "FAILED" : "PENDING", lastError: message } });
      if (last) result.failed++;
    }
  }
  return result;
}
