import { sizeText } from "@/lib/collection/one-size";
import type { Metadata } from "next";
import { displayPhone } from "@/lib/phone";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { requireAdmin } from "@/lib/auth/admin";
import {
  getOrder,
  listDeliveryPeople,
  type AdminOrderDetail,
} from "@/lib/orders/admin-queries";
import { STAGE_TEXT } from "@/lib/orders/stage";
import { STATUS_LABEL } from "@/lib/orders/status";
import { daysLabel, type ExchangeWindow } from "@/lib/orders/exchange";
import { formatRwf } from "@/lib/format";
import { getSettings } from "@/lib/settings";
import { clientUpdateLink, clientUpdateText } from "@/lib/orders/client-update";
import { Icon, StageBadge, TYPE_LABEL } from "../../ui";
import {
  AddNote,
  AssignDelivery,
  CancelOrder,
  CheckPayment,
  ConfirmCashOrder,
  FlashArea,
  QuoteForm,
  RecordCash,
  RefundPanel,
  StepButton,
} from "./panels";

export const metadata: Metadata = { title: "Order" };

export default function OrderPage(props: PageProps<"/admin/orders/[id]">) {
  return (
    <Suspense fallback={<p className="text-muted">Loading…</p>}>
      <Order {...props} />
    </Suspense>
  );
}

const KIND = {
  FULL: "full payment",
  DEPOSIT: "deposit",
  BALANCE: "balance",
  REFUND: "refund",
} as const;
const PAY_STATUS = {
  PENDING: "Pending verification",
  SUCCEEDED: "Approved",
  FAILED: "Rejected",
  CANCELLED: "Arrived after the order was cancelled (not counted, to refund)",
} as const;
const ACTION_TEXT: Record<string, string> = {
  ORDER_PLACED: "Order placed by the client",
  ORDER_CONFIRMED: "Order confirmed",
  STATUS_CHANGED: "Status changed",
  ORDER_CANCELLED: "Order cancelled",
  DELIVERY_ASSIGNED: "Delivery person chosen",
  QUOTE_SENT: "Price sent",
  QUOTE_ACCEPTED: "Client accepted the price",
  QUOTE_DECLINED: "Client said no to the price",
  PAYMENT_SUBMITTED: "Client sent a MoMo transaction ID",
  PAYMENT_VERIFIED: "MoMo payment checked: received",
  PAYMENT_REJECTED: "MoMo payment checked: not received",
  PAYMENT_RECEIVED_AFTER_CANCEL:
    "MoMo payment checked: arrived after the order was cancelled (not counted, to refund)",
  CASH_RECORDED: "Cash received",
  NOTE_ADDED: "Note added",
  REFUND_RECORDED: "Refund sent back to the client",
  REFUND_CLOSED: "Closed without (further) refund",
};
const METHOD = {
  MTN_MOMO: "MoMo",
  AIRTEL_MONEY: "Airtel Money",
  CARD: "Card",
  CASH_ON_DELIVERY: "Cash",
  BANK_TRANSFER: "Bank transfer",
} as const;
const when = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Africa/Kigali",
});

async function Order({ params }: PageProps<"/admin/orders/[id]">) {
  await connection();
  const [, { id }] = await Promise.all([requireAdmin(), params]);
  const order = await getOrder(id);
  if (!order) notFound();
  const people = order.stage === "ready" ? await listDeliveryPeople() : [];
  const m = order.money;
  // Shown in the page flow on phones, and pinned in a side column on wide screens.
  const moneyPanel = (className: string) => (
    <Section title="Money" icon="wallet" className={className}>
      <dl className="grid gap-1">
        <Row
          label="Outfit"
          value={
            m.subtotalRwf === null
              ? "Price not sent yet"
              : formatRwf(m.subtotalRwf)
          }
          inline
        />
        <Row label="Delivery" value={formatRwf(m.deliveryFeeRwf)} inline />
        <Row
          label="Total"
          value={m.totalRwf === null ? "–" : formatRwf(m.totalRwf)}
          inline
          strong
        />
        <Row label="Paid" value={formatRwf(m.paidRwf)} inline />
        {m.totalRwf !== null && order.status !== "CANCELLED" && (
          <Row
            label="Still to pay"
            value={formatRwf(m.balanceRwf)}
            inline
            strong
          />
        )}
        {m.refundedRwf > 0 && (
          <Row label="Refunded" value={formatRwf(m.refundedRwf)} inline />
        )}
        {m.refundDueRwf > 0 && (
          <Row
            label="Still to refund"
            value={formatRwf(m.refundDueRwf)}
            inline
            strong
          />
        )}
        {m.depositRwf !== null && (
          <Row
            label={`Deposit (${m.depositPercent}%)`}
            value={formatRwf(m.depositRwf)}
            inline
          />
        )}
        <Row
          label="Payment"
          value={
            m.paymentMethod === "MTN_MOMO"
              ? "MTN MoMo"
              : m.paymentMethod === "CASH_ON_DELIVERY"
                ? "Cash on delivery"
                : "Deposit, then balance"
          }
          inline
        />
      </dl>
      {order.payments && order.payments.length > 0 && (
        <ul className="mt-4 grid gap-2">
          {order.payments.map((p) => (
            <li key={p.id} className="rounded-md bg-background p-3 text-sm">
              <p className="font-medium">
                {formatRwf(p.amountRwf)} · {KIND[p.kind]} · {METHOD[p.method]}
                {p.momoId ? ` ${p.momoId}` : ""}
              </p>
              <p className="text-muted">
                {p.kind === "REFUND"
                  ? "Sent back to the client"
                  : PAY_STATUS[p.status]}
                {p.recordedBy && ` · by ${p.recordedBy}`} ·{" "}
                {when.format(p.paidAt ?? p.submittedAt)}
              </p>
              {p.amountReceivedRwf !== null && p.amountReceivedRwf !== p.amountRwf && (
                <p className="text-muted">Received: {formatRwf(p.amountReceivedRwf)}</p>
              )}
              {p.rejectNote && <p className="text-red-800">Told the client: {p.rejectNote}</p>}
              {p.receiptType && (
                <a href={`/admin/payment-receipts/${p.id}`} target="_blank" rel="noopener noreferrer" className="text-brand underline underline-offset-4">
                  {p.receiptType === "application/pdf" ? "Receipt (PDF)" : "Receipt (photo)"}
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );

  return (
    <FlashArea>
      <article className="grid gap-6">
        <div>
          <Link href="/admin/orders" className="text-muted">
            ← Orders
          </Link>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <StageBadge stage={order.stage} />
            <span className="text-sm text-muted">{TYPE_LABEL[order.type]}</span>
          </div>
          <h1 className="mt-2 font-semibold">
            {order.items[0]?.name}
            {order.items.length > 1 && <span className="font-normal text-muted"> + {order.items.length - 1} more</span>}
            {order.items[0]?.size && (
              <span className="font-normal text-muted">
                {" "}
                · {sizeText(order.items[0].size)}
              </span>
            )}
          </h1>
          {(order.items.length > 1 || order.items.some((i) => i.quantity > 1)) && (
            <ul className="mt-2 grid gap-1" aria-label="Items to pack">
              {order.items.map((i, n) => (
                <li key={n} className="flex flex-wrap gap-x-2">
                  <span className="font-medium">{i.name}</span>
                  {i.size && <span className="text-muted">{sizeText(i.size)}</span>}
                  <span className="tabular-nums">× {i.quantity}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-1 font-mono text-muted">{order.trackingCode}</p>
          {order.exchange && <ExchangeNotice exchange={order.exchange} />}
        </div>

        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="grid min-w-0 gap-6">
            <NextStep order={order} people={people} />

            {order.items.some((i) => i.measurements) && (
              <Section title="Measurements (cm)" icon="scissors">
                {order.items.map((i, n) =>
                  i.measurements ? (
                    <dl
                      key={n}
                      className="grid grid-cols-2 gap-2 sm:grid-cols-3"
                    >
                      {Object.entries(i.measurements).map(([k, v]) => (
                        <div key={k} className="rounded-md bg-background p-3">
                          <dt className="text-sm text-muted capitalize">
                            {k.replace(/([A-Z])/g, " $1")}
                          </dt>
                          <dd className="text-xl font-semibold tabular-nums">
                            {v}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  ) : null,
                )}
              </Section>
            )}
            {order.type !== "READY_MADE" &&
              order.items.some((i) => i.measurements === null) &&
              order.personalDeleted && (
                <p className="text-sm text-muted">
                  The client&apos;s measurements were deleted after the order
                  closed.
                </p>
              )}

            {order.photos.length > 0 && (
              <Section title="Design photos" icon="tag">
                <p className="text-sm text-muted">
                  Private: they open only when logged in as admin. Deleted with
                  the client&apos;s details after the order closes.
                </p>
                <ul className="mt-3 grid grid-cols-2 gap-3">
                  {order.photos.map((p) =>
                    p.url ? (
                      <li key={p.id}>
                        <a
                          href={p.url}
                          target="_blank"
                          rel="noreferrer noopener"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element -- private, short-lived link: must not go through the image optimizer cache */}
                          <img
                            src={p.url}
                            alt="Client's design photo"
                            referrerPolicy="no-referrer"
                            className="aspect-square w-full rounded-md border border-border object-cover"
                          />
                        </a>
                      </li>
                    ) : (
                      <li
                        key={p.id}
                        className="flex aspect-square items-center justify-center rounded-md border border-border text-sm text-muted"
                      >
                        Photo unavailable
                      </li>
                    ),
                  )}
                </ul>
              </Section>
            )}

            {order.client && (
              <Section title="Client" icon="phone">
                <dl className="grid gap-2">
                  <Row label="Name" value={order.client.name} />
                  <div>
                    <dt className="text-sm text-muted">Phone</dt>
                    <dd className="flex flex-wrap gap-2">
                      <a
                        href={`tel:${order.client.phone}`}
                        className="rounded-md border border-border px-4 py-2 font-medium"
                      >
                        Call {displayPhone(order.client.phone)}
                      </a>
                      <a
                        href={`https://wa.me/${order.client.phone.replace(/\D/g, "")}`}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="rounded-md border border-border px-4 py-2 font-medium"
                      >
                        WhatsApp
                      </a>
                    </dd>
                  </div>
                  <WhatsAppUpdate order={order} phone={order.client.phone} />
                  {order.client.email && (
                    <Row label="Email" value={order.client.email} />
                  )}
                  <Row
                    label="Address"
                    value={`${order.client.address}${order.deliveryZone ? ` (${order.deliveryZone})` : ""}`}
                  />
                  {order.client.notes && (
                    <Row
                      label="Client's notes"
                      value={order.client.notes}
                      pre
                    />
                  )}
                </dl>
              </Section>
            )}
            {!order.client && order.personalDeleted && (
              <p className="text-sm text-muted">
                The client&apos;s details were deleted after the order closed.
              </p>
            )}

            {moneyPanel("lg:hidden")}

            {order.quote?.sentAt && (
              <Section title="Price sent to the client" icon="tag">
                <p className="text-xl font-semibold">
                  {order.quote.priceRwf !== null
                    ? formatRwf(order.quote.priceRwf)
                    : "–"}
                </p>
                {order.quote.note && (
                  <p className="mt-1 whitespace-pre-line">{order.quote.note}</p>
                )}
                <p className="mt-1 text-sm text-muted">
                  Sent {when.format(order.quote.sentAt)}
                  {order.quote.acceptedAt
                    ? ` · accepted ${when.format(order.quote.acceptedAt)}`
                    : " · not accepted yet"}
                </p>
              </Section>
            )}

            <Section title="Internal notes" icon="note">
              {order.notes.length === 0 ? (
                <p className="text-sm text-muted">No notes yet.</p>
              ) : (
                <ul className="grid gap-2">
                  {order.notes.map((n) => (
                    <li key={n.id} className="rounded-md bg-background p-3">
                      <p className="whitespace-pre-line">{n.text}</p>
                      <p className="mt-1 text-sm text-muted">
                        {n.staff.name} · {when.format(n.createdAt)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-3">
                <AddNote orderId={order.id} />
              </div>
            </Section>

            <Section title="History" icon="clock">
              <ol className="grid gap-2 text-sm">
                {order.history.map((h) => (
                  <li
                    key={h.id}
                    className="flex flex-wrap justify-between gap-x-4 border-b border-border pb-2"
                  >
                    <span>
                      {h.action === "STATUS_CHANGED" && h.toStatus
                        ? `Now: ${STATUS_LABEL[h.toStatus]}`
                        : (ACTION_TEXT[h.action] ?? h.action)}
                      {h.amountRwf !== null && ` · ${formatRwf(h.amountRwf)}`}
                      {h.by && <span className="text-muted"> · {h.by}</span>}
                    </span>
                    <span className="text-muted tabular-nums">
                      {when.format(h.at)}
                    </span>
                  </li>
                ))}
              </ol>
            </Section>

            {order.messages.length > 0 && (
              <Section title="Messages sent" icon="phone">
                <ol className="grid gap-2 text-sm">
                  {order.messages.map((n) => (
                    <li
                      key={n.id}
                      className="flex flex-wrap justify-between gap-x-4 border-b border-border pb-2"
                    >
                      <span>
                        {n.event.replace(/_/g, " ")} ·{" "}
                        {n.toClient ? "client" : "admin"} ·{" "}
                        {n.channel === "EMAIL" ? "email" : "WhatsApp"}
                      </span>
                      <span
                        className={
                          n.status === "FAILED" ? "text-red-800" : "text-muted"
                        }
                      >
                        {MESSAGE_STATUS[n.status]}
                        {n.status !== "SENT" && n.lastError
                          ? ` (${n.lastError})`
                          : ""}
                      </span>
                    </li>
                  ))}
                </ol>
              </Section>
            )}

            {order.stage !== "done" && order.stage !== "cancelled" && (
              <CancelOrder orderId={order.id} paidRwf={m.paidRwf} />
            )}
          </div>
          <aside
            aria-label="Money summary"
            className="hidden lg:sticky lg:top-6 lg:block"
          >
            {moneyPanel("")}
          </aside>
        </div>
      </article>
    </FlashArea>
  );
}

const MESSAGE_STATUS = {
  PENDING: "waiting",
  SENT: "sent",
  FAILED: "failed",
  SKIPPED: "not sent",
} as const;

/** The ONE main thing to do now. */
function NextStep({
  order,
  people,
}: {
  order: AdminOrderDetail;
  people: { id: string; name: string; jobTitle: string }[];
}) {
  const id = order.id;
  const m = order.money;
  const due = m.nextDue;
  const dueLabel = due ? KIND[due.kind] : "";
  const pending = order.payments.find((x) => x.id === order.pendingPaymentId);
  let body: ReactNode = null;
  let hint = STAGE_TEXT[order.stage].hint;

  switch (order.stage) {
    case "cancelled": {
      // A payment sent before (or after) the cancellation still has to be checked first.
      if (pending) {
        hint =
          "This order is cancelled, but a MoMo payment is still waiting to be checked.";
        body = (
          <CheckPayment
            orderId={id}
            paymentId={pending.id}
            momoId={pending.momoId}
            amountRwf={pending.amountRwf}
            kindLabel={KIND[pending.kind]}
            method={pending.method}
            receiptType={pending.receiptType}
            orderCancelled
          />
        );
      } else if (m.refundDueRwf > 0) {
        hint = STAGE_TEXT.refund_due.hint;
        body = <RefundPanel orderId={id} dueRwf={m.refundDueRwf} />;
      }
      break;
    }
    case "new":
      body = <ConfirmCashOrder orderId={id} />;
      break;
    case "needs_price":
    case "waiting_client":
      body = (
        <QuoteForm
          orderId={id}
          current={order.quote?.priceRwf ?? null}
          deliveryFeeRwf={m.deliveryFeeRwf}
          depositPercent={m.depositPercent}
        />
      );
      break;
    case "check_payment":
      if (pending)
        body = (
          <CheckPayment
            orderId={id}
            paymentId={pending.id}
            momoId={pending.momoId}
            amountRwf={pending.amountRwf}
            kindLabel={KIND[pending.kind]}
            method={pending.method}
            receiptType={pending.receiptType}
          />
        );
      break;
    case "waiting_payment":
      // The client may also pay the deposit in person at the shop.
      if (due)
        body = (
          <RecordCash
            orderId={id}
            amountRwf={due.amountRwf}
            kindLabel={dueLabel}
          />
        );
      break;
    case "to_prepare":
      body = (
        <StepButton
          orderId={id}
          to="READY"
          label="It is ready: mark ready"
          pending="Saving…"
        />
      );
      break;
    case "to_sew":
      body = (
        <StepButton
          orderId={id}
          to="BEING_SEWN"
          label="Start sewing"
          pending="Saving…"
        />
      );
      break;
    case "sewing":
      body = (
        <StepButton
          orderId={id}
          to="READY"
          label="Sewing finished: mark ready"
          pending="Saving…"
        />
      );
      break;
    case "ready":
      body = (
        <div className="grid gap-4">
          <AssignDelivery
            orderId={id}
            people={people}
            current={order.assignedTo?.id ?? null}
          />
          {order.assignedTo && (
            <StepButton
              orderId={id}
              to="ON_THE_WAY"
              label={`Out for delivery with ${order.assignedTo.name}`}
              pending="Saving…"
            />
          )}
        </div>
      );
      break;
    case "on_the_way":
      if (order.assignedTo)
        hint = `With ${order.assignedTo.name}${order.assignedTo.phone ? ` (${order.assignedTo.phone})` : ""}. ${hint}`;
      body = due ? (
        <RecordCash
          orderId={id}
          amountRwf={due.amountRwf}
          kindLabel={dueLabel}
        />
      ) : (
        <StepButton
          orderId={id}
          to="DELIVERED"
          label="Delivered to the client"
          pending="Saving…"
        />
      );
      break;
  }

  return (
    <section
      aria-labelledby="next"
      className="rounded-lg border-2 border-brand bg-surface p-4"
    >
      <h2 id="next" className="text-lg font-semibold">
        Next step
      </h2>
      <p className="mb-4 text-muted">{hint}</p>
      {body ?? (
        <p className="text-sm text-muted">Nothing to do here right now.</p>
      )}
    </section>
  );
}

function Section({
  title,
  icon,
  children,
  className = "",
}: {
  title: string;
  icon: Parameters<typeof Icon>[0]["name"];
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-2xl border border-border bg-surface p-5 shadow-card ${className}`}
    >
      <h2 className="mb-3 flex items-center gap-2 font-display text-2xl font-semibold">
        <Icon name={icon} />
        {title}
      </h2>
      {children}
    </section>
  );
}

function Row({
  label,
  value,
  inline,
  strong,
  pre,
}: {
  label: string;
  value: string;
  inline?: boolean;
  strong?: boolean;
  pre?: boolean;
}) {
  return inline ? (
    <div
      className={
        "flex justify-between gap-4 " + (strong ? "font-semibold" : "")
      }
    >
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  ) : (
    <div>
      <dt className="text-sm text-muted">{label}</dt>
      <dd className={pre ? "whitespace-pre-line" : ""}>{value}</dd>
    </div>
  );
}

/** Opens the admin's own WhatsApp with the order's current update written out (free; nothing is sent by the site). */
async function WhatsAppUpdate({
  order,
  phone,
}: {
  order: AdminOrderDetail;
  phone: string;
}) {
  const { businessName } = await getSettings();
  const text = clientUpdateText(order.status, {
    business: businessName,
    appUrl: process.env.APP_URL?.replace(/\/+$/, "") || null,
    trackingCode: order.trackingCode,
    priceRwf: order.quote?.priceRwf ?? null,
    amountRwf: order.money.paidRwf,
    refundDueRwf: order.money.refundDueRwf,
  });
  return (
    <div className="rounded-md border border-green-200 bg-green-50 p-3">
      <p className="text-sm font-medium text-green-900">
        Tell the client on WhatsApp (free)
      </p>
      <p className="mt-1 text-sm whitespace-pre-line text-green-900/80">
        {text}
      </p>
      <a
        href={clientUpdateLink(phone, text)}
        target="_blank"
        rel="noreferrer noopener"
        className="mt-2 inline-block rounded-md bg-green-700 px-4 py-2 text-sm font-semibold text-white"
      >
        Send this update on WhatsApp
      </a>
      <p className="mt-1 text-xs text-green-900/70">
        Opens WhatsApp on this phone with the message ready. You press send.
      </p>
    </div>
  );
}

/** Ready-made orders after delivery: can the client still exchange the size? */
function ExchangeNotice({ exchange }: { exchange: ExchangeWindow }) {
  if (exchange.kind === "not_set") {
    return (
      <p className="mt-3 rounded-md border border-border bg-background p-3 text-sm">
        <strong>Size exchange:</strong> no exchange period was set when this order was delivered ({when.format(exchange.deliveredAt)}). Decide
        with the client.
      </p>
    );
  }
  return exchange.open ? (
    <p role="status" className="mt-3 rounded-md border border-green-300 bg-green-50 p-3 text-sm text-green-900">
      <strong>Size exchange possible</strong> until {when.format(exchange.until)} ({daysLabel(exchange.days)} after delivery, the period in force
      when it was delivered).
    </p>
  ) : (
    <p className="mt-3 rounded-md border border-border bg-background p-3 text-sm text-muted">
      <strong>Size exchange period ended</strong> on {when.format(exchange.until)} ({daysLabel(exchange.days)} after delivery).
    </p>
  );
}
