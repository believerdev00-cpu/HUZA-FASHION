import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { Suspense } from "react";
import { formatRwf } from "@/lib/format";
import { getTrackingView, type TrackingView } from "@/lib/orders/track";
import { readTrackToken, TRACK_COOKIE } from "@/lib/orders/track-cookie";
import { STATUS_LABEL } from "@/lib/orders/status";
import { daysLabel, type ExchangeWindow } from "@/lib/orders/exchange";
import {
  AcceptQuoteForm,
  DeclineQuoteForm,
  ForgetButton,
  LookupForm,
  PaymentProofForm,
} from "./track-forms";
import { ClearCart } from "./clear-cart";
import { sizeText } from "@/lib/collection/one-size";

export const metadata: Metadata = {
  title: "Track my order",
  robots: { index: false },
};

// The order shown is the one named in the signed, short-lived track cookie
// (set by placing an order or by the code + phone lookup). Nothing personal
// is shown: see getTrackingView.
export default function TrackPage(props: PageProps<"/track">) {
  return (
    <main className="mx-auto w-full max-w-xl px-4 py-10 sm:px-6 sm:py-14">
      <Suspense
        fallback={
          <div
            className="h-96 animate-pulse rounded-lg bg-border/60"
            aria-hidden="true"
          />
        }
      >
        <TrackContent {...props} />
      </Suspense>
    </main>
  );
}

async function TrackContent({ searchParams }: PageProps<"/track">) {
  // Per request: the track cookie is checked against the current time.
  await connection();
  const [query, jar] = await Promise.all([searchParams, cookies()]);
  const orderId = readTrackToken(jar.get(TRACK_COOKIE)?.value);
  const view = orderId ? await getTrackingView(orderId) : null;

  if (!view) {
    return (
      <>
        <h1 className="text-4xl sm:text-5xl">Track my order</h1>
        <p className="mt-2 text-muted">
          Enter the tracking code we sent you and the phone number you ordered
          with.
        </p>
        <LookupForm />
      </>
    );
  }
  return (
    <OrderView
      view={view}
      placed={query.placed === "1"}
      fromCart={query.cart === "1"}
      paid={query.paid === "1"}
    />
  );
}

const TYPE_LABEL = {
  READY_MADE: "Ready-made",
  MADE_TO_MEASURE: "Sewn in your measurements",
  CUSTOM_DESIGN: "Custom design",
} as const;
const KIND_LABEL = {
  FULL: "amount",
  DEPOSIT: "deposit",
  BALANCE: "balance",
  REFUND: "refund",
} as const;
const CANCEL_TEXT = {
  by_huza:
    "Huza cancelled this order. If you paid anything, Huza will contact you about a refund.",
  not_confirmed:
    "This order was cancelled because it was not confirmed in time, so the size was released.",
  quote_expired:
    "This order was closed because the price was not accepted in time.",
  declined:
    "You said no to the price, so this order is closed. You are welcome to send a new design at any time.",
  refused: "This order was refused at delivery.",
} as const;

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Africa/Kigali",
});

function OrderView({
  view,
  placed,
  fromCart,
  paid,
}: {
  view: TrackingView;
  placed: boolean;
  fromCart: boolean;
  paid: boolean;
}) {
  const m = view.money;
  return (
    <>
      {placed && (
        <div
          role="status"
          className="mb-6 rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-900"
        >
          {fromCart && <ClearCart />}
          <p className="font-semibold">Thank you, your order is placed.</p>
          <p className="mt-1">
            Write down your tracking code. With it and your phone number you can
            come back to this page at any time.
          </p>
        </div>
      )}
      {paid && view.pendingPayment && (
        <div
          role="status"
          className="mb-6 rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-900"
        >
          Thank you. Huza will check your payment and update this page.
        </div>
      )}

      <p className="text-sm text-muted">Tracking code</p>
      <p className="font-mono text-2xl font-semibold tracking-wider select-all">
        {view.trackingCode}
      </p>
      <p className="mt-1 text-sm text-muted">
        {TYPE_LABEL[view.type]} · placed {dateFmt.format(view.placedAt)}
      </p>

      <section
        aria-labelledby="status"
        className="mt-6 rounded-2xl border border-border bg-surface shadow-[var(--shadow-card)] p-4"
      >
        <h1 id="status" className="text-xl font-semibold">
          {STATUS_LABEL[view.status]}
        </h1>
        {view.cancelled && (
          <p className="mt-2 text-sm">{CANCEL_TEXT[view.cancelled.reason]}</p>
        )}
        <StatusLines view={view} />
        {view.exchange && <ExchangeText exchange={view.exchange} />}
        <ol className="mt-3 grid gap-1 text-sm">
          {view.timeline.map((t) => (
            <li
              key={`${t.status}-${t.at.toISOString()}`}
              className="flex justify-between gap-4"
            >
              <span>{STATUS_LABEL[t.status]}</span>
              <span className="text-muted tabular-nums">
                {dateFmt.format(t.at)}
              </span>
            </li>
          ))}
        </ol>
      </section>

      <NextStep view={view} />

      <section
        aria-labelledby="summary"
        className="mt-6 grid gap-1 rounded-2xl border border-border bg-surface shadow-[var(--shadow-card)] p-4 text-sm"
      >
        <h2 id="summary" className="mb-1 font-semibold">
          Summary
        </h2>
        {view.items.map((i, n) => (
          <Row
            key={n}
            label={`${i.name}${i.size ? ` · ${sizeText(i.size)}` : ""}${i.quantity > 1 ? ` × ${i.quantity}` : ""}`}
            value={
              m.subtotalRwf === null
                ? "Price to come"
                : formatRwf(view.items.length === 1 ? m.subtotalRwf : (i.lineRwf ?? 0))
            }
          />
        ))}
        <Row
          label={`Delivery${view.deliveryZone ? ` (${view.deliveryZone})` : ""}`}
          value={m.deliveryFeeRwf === 0 ? "Free" : formatRwf(m.deliveryFeeRwf)}
        />
        <div className="mt-1 border-t border-border pt-2">
          <Row
            label="Total"
            value={m.totalRwf === null ? "–" : formatRwf(m.totalRwf)}
            strong
          />
          <Row label="Paid" value={formatRwf(m.paidRwf)} />
        </div>
      </section>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-4">
        <Link
          href="/collection"
          className="text-sm font-medium text-brand underline underline-offset-4"
        >
          Back to the collection
        </Link>
        <ForgetButton />
      </div>
    </>
  );
}

/** Three separate answers for the client: money, making, delivery. */
function StatusLines({ view }: { view: TrackingView }) {
  const m = view.money;
  const paidInFull = m.totalRwf !== null && m.paidRwf >= m.totalRwf;
  const cod = view.type === "READY_MADE" && m.paymentMethod === "CASH_ON_DELIVERY";
  const payment: [string, string] = view.cancelled
    ? ["Cancelled", m.paidRwf > 0 ? "Huza will contact you about the money you paid." : "Nothing more to pay."]
    : paidInFull
      ? ["Paid", "Huza has confirmed your payment."]
      : view.pendingPayment
        ? ["Pending verification", "Huza is checking your payment in its account. Sending a receipt never counts as paid until Huza approves it."]
        : cod
          ? ["Cash on delivery", "You pay in cash when the order arrives."]
          : m.paidRwf > 0
            ? ["Deposit paid", "The rest is paid on delivery."]
            : view.lastRejected
              ? ["Not accepted", "Your last payment could not be confirmed: see the message below."]
              : m.totalRwf === null
                ? ["Waiting for the price", "Huza will send you a price first."]
                : ["Not paid yet", "Follow the payment steps below."];
  const making: Record<string, string> = {
    RECEIVED: "Huza has your order and will confirm it.",
    PRICE_SENT: "Huza sent you a price: accept it to continue.",
    BEING_SEWN: "Your outfit is being made.",
    READY: "Your outfit is ready.",
    ON_THE_WAY: "Your outfit is ready.",
    DELIVERED: "Done.",
    CANCELLED: "This order is cancelled.",
  };
  const delivery =
    view.status === "DELIVERED"
      ? ["Delivered", "Thank you for shopping with Huza."]
      : view.status === "ON_THE_WAY"
        ? ["On the way", `Huza is bringing it to ${view.deliveryZone ?? "you"}.`]
        : view.status === "CANCELLED"
          ? ["Not delivered", "The order was cancelled."]
          : ["Not sent yet", `It goes to ${view.deliveryZone ?? "your delivery zone"} once ready.`];
  const rows: [string, string, string][] = [
    ["Payment", ...payment],
    ["Order", STATUS_LABEL[view.status], making[view.status] ?? ""],
    ["Delivery", delivery[0]!, delivery[1]!],
  ];
  return (
    <dl className="mt-4 grid gap-3 text-sm">
      {rows.map(([title, state, help]) => (
        <div key={title} className="grid grid-cols-[6rem_1fr] gap-x-3">
          <dt className="text-muted">{title}</dt>
          <dd>
            <span className="font-semibold">{state}</span>
            <span className="block text-muted">{help}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function NextStep({ view }: { view: TrackingView }) {
  if (view.cancelled || view.status === "DELIVERED") return null;
  const box = "mt-6 rounded-2xl border border-brand/30 bg-brand/5 p-5 text-sm";

  if (view.pendingPayment) {
    return (
      <section className={box}>
        <h2 className="font-semibold">Payment: pending verification</h2>
        <p className="mt-1">
          We received your {view.pendingPayment.method === "BANK_TRANSFER" ? "bank transfer" : "MoMo payment"}
          {view.pendingPayment.withReceipt ? " receipt" : " transaction ID"} for the{" "}
          {KIND_LABEL[view.pendingPayment.kind]} of{" "}
          <strong>{formatRwf(view.pendingPayment.amountRwf)}</strong>. Huza is
          checking it in its account. This page changes to &ldquo;Paid&rdquo; once it is approved.
        </p>
      </section>
    );
  }

  // Custom design: waiting for a price, or a price waiting for the client.
  if (view.quote && !view.quote.acceptedAt) {
    if (view.status !== "PRICE_SENT" || view.quote.priceRwf === null) {
      return (
        <section className={box}>
          <p>
            Huza is looking at your design and will send you a price here.
            Nothing is paid until you accept it.
          </p>
        </section>
      );
    }
    return (
      <section className={box}>
        <h2 className="font-semibold">Your price</h2>
        <p className="mt-1 text-2xl font-semibold">
          {formatRwf(view.quote.priceRwf)}
        </p>
        <p className="text-muted">
          + delivery{" "}
          {view.money.deliveryFeeRwf === 0
            ? "(free)"
            : formatRwf(view.money.deliveryFeeRwf)}
        </p>
        {view.quote.note && (
          <p className="mt-2 whitespace-pre-line">{view.quote.note}</p>
        )}
        <AcceptQuoteForm
          label={`Accept and continue to the ${view.money.depositPercent}% deposit`}
          priceRwf={view.quote.priceRwf}
          sentAtMs={view.quote.sentAt?.getTime() ?? 0}
        />
        <DeclineQuoteForm />
        <p className="mt-2 text-xs text-muted">
          Questions about the price? Contact Huza: details at the bottom of the
          page.
        </p>
      </section>
    );
  }

  const due = view.nextDue;
  if (!due) return null;

  if (
    view.type === "READY_MADE" &&
    view.money.paymentMethod === "CASH_ON_DELIVERY"
  ) {
    return (
      <section className={box}>
        <p>
          Pay <strong>{formatRwf(due.amountRwf)}</strong> in cash when your
          outfit arrives. Huza will contact you to confirm the order.
        </p>
      </section>
    );
  }
  // The balance of a sewn order is paid on delivery (cash or MoMo).
  if (
    due.kind === "BALANCE" &&
    view.status !== "ON_THE_WAY" &&
    view.status !== "READY"
  ) {
    return (
      <section className={box}>
        <p>
          Deposit received. The balance of{" "}
          <strong>{formatRwf(due.amountRwf)}</strong> is paid on delivery.
        </p>
      </section>
    );
  }
  const methods = (
    view.type === "READY_MADE"
      ? [view.money.paymentMethod].filter((m) => (m === "MTN_MOMO" && view.momo) || (m === "BANK_TRANSFER" && view.bank))
      : [view.momo && "MTN_MOMO", view.bank && "BANK_TRANSFER"].filter(Boolean)
  ) as ("MTN_MOMO" | "BANK_TRANSFER")[];
  if (methods.length === 0) {
    return (
      <section className={box}>
        <p>
          Huza will contact you about paying the {KIND_LABEL[due.kind]} of{" "}
          <strong>{formatRwf(due.amountRwf)}</strong>.
        </p>
      </section>
    );
  }
  return (
    <section className={box}>
      <h2 className="font-semibold">
        Pay the {KIND_LABEL[due.kind]}: {formatRwf(due.amountRwf)}
      </h2>
      {view.lastRejected && (
        <p
          role="alert"
          className="mt-2 rounded-md border border-red-200 bg-red-50 p-2 text-red-800"
        >
          Your last payment was not accepted.{" "}
          {view.lastRejected.note ?? "Please check the details, or contact Huza."} You can send it again below.
        </p>
      )}
      <PaymentProofForm
        methods={methods}
        amountText={formatRwf(due.amountRwf)}
        reference={view.trackingCode}
        momo={view.momo}
        bank={view.bank}
      />
    </section>
  );
}

function Row({
  label,
  value,
  strong,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div
      className={
        "flex justify-between gap-4 " + (strong ? "font-semibold" : "")
      }
    >
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

/** Delivered ready-made outfit: until when a size exchange can be asked for. */
function ExchangeText({ exchange }: { exchange: ExchangeWindow }) {
  if (exchange.kind === "not_set") {
    return (
      <p className="mt-2 text-sm">
        Does it not fit? Contact us about a size exchange (see{" "}
        <Link href="/returns" className="font-medium text-brand underline underline-offset-4">
          Returns
        </Link>
        ).
      </p>
    );
  }
  return exchange.open ? (
    <p className="mt-2 text-sm">
      Does it not fit? You can ask for a <strong>size exchange until {dateFmt.format(exchange.until)}</strong> ({daysLabel(exchange.days)} after
      delivery; unworn, with its tags). See{" "}
      <Link href="/returns" className="font-medium text-brand underline underline-offset-4">
        Returns
      </Link>
      .
    </p>
  ) : (
    <p className="mt-2 text-sm text-muted">The size-exchange period ended on {dateFmt.format(exchange.until)}.</p>
  );
}
