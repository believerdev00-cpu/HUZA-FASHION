import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth/admin";
import { db } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { listContactMessages, TOPICS, type Topic } from "@/lib/contact/messages";
import { ButtonForm } from "../form-bits";
import { ago, nowMs } from "../ui";
import { deleteMessageAction, markHandledAction } from "./actions";

export const metadata: Metadata = { title: "Messages" };

export default function MessagesPage() {
  return (
    <Suspense fallback={<p className="text-muted">Loading…</p>}>
      <Messages />
    </Suspense>
  );
}

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Kigali" });

async function Messages() {
  await connection();
  await requireAdmin();
  const [messages, settings] = await Promise.all([listContactMessages(), getSettings()]);
  const codes = [...new Set(messages.flatMap((m) => (m.trackingCode ? [m.trackingCode] : [])))];
  const orders = codes.length ? await db().order.findMany({ where: { trackingCode: { in: codes } }, select: { id: true, trackingCode: true } }) : [];
  const orderIds = new Map(orders.map((o) => [o.trackingCode, o.id]));
  const now = nowMs();
  const fresh = messages.filter((m) => !m.handledAt);
  const done = messages.filter((m) => m.handledAt);

  return (
    <>
      <h1 className="font-semibold">Messages</h1>
      <p className="mt-1 text-muted">
        Sent from the Contact page. Each message is deleted {settings.personalDataRetentionDays} days after it arrived, answered or not.
      </p>

      <h2 className="mt-8 text-lg font-semibold">New ({fresh.length})</h2>
      {fresh.length === 0 ? (
        <p className="mt-3 rounded-2xl border border-border bg-surface shadow-card p-6 text-center text-muted">No new messages.</p>
      ) : (
        <ul className="mt-3 grid gap-3">
          {fresh.map((m) => (
            <MessageCard key={m.id} m={m} now={now} orderId={m.trackingCode ? orderIds.get(m.trackingCode) : undefined} />
          ))}
        </ul>
      )}

      {done.length > 0 && (
        <>
          <h2 className="mt-10 text-lg font-semibold">Answered ({done.length})</h2>
          <ul className="mt-3 grid gap-3 opacity-80">
            {done.map((m) => (
              <MessageCard key={m.id} m={m} now={now} orderId={m.trackingCode ? orderIds.get(m.trackingCode) : undefined} />
            ))}
          </ul>
        </>
      )}
    </>
  );
}

type Message = Awaited<ReturnType<typeof listContactMessages>>[number];

function MessageCard({ m, now, orderId }: { m: Message; now: number; orderId?: string }) {
  const wa = m.phone.replace(/\D/g, "");
  return (
    <li className={"rounded-lg border bg-surface p-4 " + (m.handledAt ? "border-border" : "border-brand/40")}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-semibold">
          {m.name} <span className="font-normal text-muted">· {TOPICS[m.topic as Topic] ?? m.topic}</span>
        </p>
        <time dateTime={m.createdAt.toISOString()} className="text-sm text-muted" title={dateFmt.format(m.createdAt)}>
          {ago(m.createdAt, now)}
        </time>
      </div>
      {m.trackingCode && (
        <p className="mt-1 text-sm">
          Order{" "}
          {orderId ? (
            <Link href={`/admin/orders/${orderId}`} className="font-mono underline underline-offset-4">
              {m.trackingCode}
            </Link>
          ) : (
            <span className="font-mono">
              {m.trackingCode} <span className="font-sans text-muted">(no order with this code)</span>
            </span>
          )}
        </p>
      )}
      <p className="mt-2 whitespace-pre-line">{m.message}</p>
      <div className="mt-3 flex flex-wrap gap-2 text-sm">
        <a href={`tel:${m.phone}`} className="rounded-md border border-border px-3 py-2 font-medium">
          Call {m.phone}
        </a>
        <a href={`https://wa.me/${wa}`} target="_blank" rel="noopener" className="rounded-md border border-border px-3 py-2 font-medium">
          WhatsApp
        </a>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <ButtonForm action={markHandledAction} fields={{ id: m.id, handled: m.handledAt ? "no" : "yes" }} tone={m.handledAt ? "plain" : "brand"}>
          {m.handledAt ? "Move back to new" : "Mark as answered"}
        </ButtonForm>
        <ButtonForm action={deleteMessageAction} fields={{ id: m.id }} tone="danger" pendingText="Deleting…">
          Delete now
        </ButtonForm>
      </div>
    </li>
  );
}
