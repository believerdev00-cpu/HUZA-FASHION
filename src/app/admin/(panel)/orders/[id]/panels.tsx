"use client";

import { createContext, useActionState, useContext, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import Link from "next/link";
import type { ActionResult } from "@/lib/admin/admin-action";
import { CLOSE_REASONS, REFUND_METHODS } from "@/lib/orders/refunds-text";
import { formatRwf } from "@/lib/format";
import {
  addNoteAction,
  assignDeliveryAction,
  cancelOrderAction,
  changeStatusAction,
  closeRefundAction,
  recordRefundAction,
  confirmCashOrderAction,
  recordCashAction,
  rejectPaymentAction,
  sendQuoteAction,
  receivedAfterCancelAction,
  verifyPaymentAction,
} from "./actions";

// Each panel is ONE action with ONE big button. The server checks the admin
// login and the order's state again on every click.

type Action = (prev: ActionResult, fd: FormData) => Promise<ActionResult>;

const input = "w-full rounded-md border border-border bg-surface px-3 py-3 text-base outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";

function Big({ children, pending, tone = "brand" }: { children: ReactNode; pending: string; tone?: "brand" | "plain" | "danger" }) {
  const { pending: busy } = useFormStatus();
  const cls =
    tone === "brand"
      ? "bg-brand text-brand-foreground"
      : tone === "danger"
        ? "bg-red-700 text-white"
        : "border border-border bg-surface";
  return (
    <button type="submit" disabled={busy} className={`w-full rounded-md px-5 py-4 text-lg font-semibold disabled:opacity-60 ${cls}`}>
      {busy ? pending : children}
    </button>
  );
}

/** Errors stay next to the button that failed (success is shown by FlashArea). */
function Message({ state }: { state: ActionResult }) {
  if (state.error) return <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-red-800">{state.error}</p>;
  return null;
}

// The last success message lives ABOVE the panels: after a step succeeds the
// order moves on, the "Next step" box shows a different panel, and a message
// kept inside the old panel would vanish with it.
const FlashContext = createContext<(r: ActionResult) => void>(() => {});

export function FlashArea({ children }: { children: ReactNode }) {
  const [flash, setFlash] = useState<string | null>(null);
  return (
    <FlashContext.Provider value={(r) => setFlash(r.ok ?? null)}>
      <div aria-live="polite" className="sticky top-16 z-10 empty:hidden">
        {flash && (
          <p role="status" className="flex items-start justify-between gap-3 rounded-md border border-green-300 bg-green-50 p-3 text-green-900 shadow-sm">
            <span>✓ {flash}</span>
            <button type="button" onClick={() => setFlash(null)} aria-label="Close message" className="px-2 text-lg leading-none">
              ×
            </button>
          </p>
        )}
      </div>
      {children}
    </FlashContext.Provider>
  );
}

function Panel({ action, orderId, children }: { action: Action; orderId: string; children: (state: ActionResult) => ReactNode }) {
  const flash = useContext(FlashContext);
  const [state, run] = useActionState<ActionResult, FormData>(async (prev, fd) => {
    const result = await action(prev, fd);
    flash(result); // success → shown above; an error clears an old success message
    return result;
  }, {});
  return (
    <form action={run} className="grid gap-3">
      <input type="hidden" name="orderId" value={orderId} />
      {children(state)}
      <Message state={state} />
    </form>
  );
}

/** A single step: "Start sewing", "Mark ready"… */
export function StepButton({ orderId, to, label, pending }: { orderId: string; to: string; label: string; pending: string }) {
  return (
    <Panel action={changeStatusAction} orderId={orderId}>
      {() => (
        <>
          <input type="hidden" name="to" value={to} />
          <Big pending={pending}>{label}</Big>
        </>
      )}
    </Panel>
  );
}

export function ConfirmCashOrder({ orderId }: { orderId: string }) {
  return (
    <Panel action={confirmCashOrderAction} orderId={orderId}>
      {() => (
        <>
          <p>Call the client on the number below. When they confirm, press the button: the size stays reserved for them.</p>
          <Big pending="Confirming…">Client confirmed the order</Big>
        </>
      )}
    </Panel>
  );
}

export function QuoteForm({ orderId, current, deliveryFeeRwf, depositPercent }: { orderId: string; current: number | null; deliveryFeeRwf: number; depositPercent: number }) {
  const [price, setPrice] = useState(current ? String(current) : "");
  const n = Number(price.replace(/[\s,.]/g, ""));
  const valid = Number.isInteger(n) && n > 0;
  return (
    <Panel action={sendQuoteAction} orderId={orderId}>
      {(state) => (
        <>
          <label className="grid gap-1">
            <span className="font-medium">Price for the outfit (RWF)</span>
            <input name="price" inputMode="numeric" required value={price} onChange={(e) => setPrice(e.target.value)} className={input} placeholder="e.g. 65000" />
          </label>
          <label className="grid gap-1">
            <span className="font-medium">Message to the client (optional)</span>
            <textarea name="note" rows={3} maxLength={500} className={input} placeholder="e.g. Includes lining. Ready 2 weeks after the deposit." />
            <span className="text-xs text-muted">The client sees this. Don&apos;t write anything private.</span>
          </label>
          {valid && (
            <p className="rounded-md bg-brand/5 p-3 text-sm">
              The client will see: <strong>{formatRwf(n)}</strong> + delivery {formatRwf(deliveryFeeRwf)} = <strong>{formatRwf(n + deliveryFeeRwf)}</strong>. Deposit{" "}
              {depositPercent}%: {formatRwf(Math.ceil(((n + deliveryFeeRwf) * depositPercent) / 100))}.
            </p>
          )}
          {!state.ok && <Big pending="Sending…">{current ? "Change the price" : "Send price to client"}</Big>}
        </>
      )}
    </Panel>
  );
}

export function CheckPayment({
  orderId,
  paymentId,
  momoId,
  amountRwf,
  kindLabel,
  method,
  receiptType,
  orderCancelled = false,
}: {
  orderId: string;
  paymentId: string;
  momoId: string | null;
  amountRwf: number;
  kindLabel: string;
  method: string;
  receiptType: string | null;
  /** The order is cancelled: found money is recorded but not counted, and the order stays cancelled. */
  orderCancelled?: boolean;
}) {
  const [rejecting, setRejecting] = useState(false);
  return (
    <div className="grid gap-4">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-md bg-brand/5 p-3">
        <dt className="text-muted">Paid by</dt>
        <dd className="font-semibold">{method === "BANK_TRANSFER" ? "Bank transfer" : "MTN MoMo"}</dd>
        <dt className="text-muted">Transaction ID</dt>
        <dd className="font-mono text-lg font-semibold select-all">{momoId ?? "– (not given)"}</dd>
        <dt className="text-muted">Receipt</dt>
        <dd>
          {receiptType ? (
            <a href={`/admin/payment-receipts/${paymentId}`} target="_blank" rel="noopener noreferrer" className="font-medium text-brand underline underline-offset-4">
              {receiptType === "application/pdf" ? "Download the PDF receipt" : "Open the receipt photo"}
            </a>
          ) : (
            "–"
          )}
        </dd>
        <dt className="text-muted">Amount expected</dt>
        <dd className="text-lg font-semibold">{formatRwf(amountRwf)} <span className="text-sm font-normal text-muted">({kindLabel})</span></dd>
      </dl>
      {orderCancelled && (
        <p className="rounded-md border border-border p-3 text-sm">
          This order is cancelled, so the order stays cancelled whatever you find. If the money is in Huza&apos;s MoMo statement, record it here: it is
          added to the refund to make. Nothing is refunded automatically.
        </p>
      )}
      {!rejecting ? (
        <>
          {orderCancelled ? (
            <Panel action={receivedAfterCancelAction} orderId={orderId}>
              {() => (
                <>
                  <input type="hidden" name="paymentId" value={paymentId} />
                  <label className="flex items-start gap-3">
                    <input type="checkbox" name="found" value="yes" required className="mt-1 size-5" />
                    <span>I found this transaction ID in Huza&apos;s MoMo statement, for {formatRwf(amountRwf)}.</span>
                  </label>
                  <Big pending="Saving…">Found it: record it for a refund</Big>
                </>
              )}
            </Panel>
          ) : (
            <Panel action={verifyPaymentAction} orderId={orderId}>
              {() => (
                <>
                  <input type="hidden" name="paymentId" value={paymentId} />
                  <p className="text-sm text-muted">
                    A receipt is only a picture: check that the money is really in Huza&apos;s {method === "BANK_TRANSFER" ? "bank account" : "MoMo account"} before approving.
                  </p>
                  <label className="grid gap-1">
                    <span className="font-medium">Amount you found (RWF)</span>
                    <input name="amountReceived" inputMode="numeric" required defaultValue={String(amountRwf)} className="rounded-md border border-border bg-surface px-3 py-3" />
                  </label>
                  <label className="grid gap-1">
                    <span className="font-medium">Transaction ID in the statement{momoId ? "" : " (required)"}</span>
                    <input name="reference" defaultValue={momoId ?? ""} required={!momoId} autoComplete="off" spellCheck={false} maxLength={40} className="rounded-md border border-border bg-surface px-3 py-3 font-mono" />
                  </label>
                  <label className="flex items-start gap-3">
                    <input type="checkbox" name="found" value="yes" required className="mt-1 size-5" />
                    <span>I found this payment in Huza&apos;s account.</span>
                  </label>
                  <Big pending="Saving…">Approve payment</Big>
                </>
              )}
            </Panel>
          )}
          <button type="button" onClick={() => setRejecting(true)} className="w-full rounded-md border border-border bg-surface px-5 py-3 font-medium">
            Reject: I can&apos;t find it or it is wrong
          </button>
        </>
      ) : (
        <Panel action={rejectPaymentAction} orderId={orderId}>
          {() => (
            <>
              <input type="hidden" name="paymentId" value={paymentId} />
              <fieldset className="grid gap-2">
                <legend className="mb-1 font-medium">What is wrong?</legend>
                {[
                  ["not_found", "Not in the MoMo statement"],
                  ["wrong_amount", "The amount is different"],
                  ["other", "Other (I contacted the client)"],
                ].map(([v, l]) => (
                  <label key={v} className="flex items-center gap-3 rounded-md border border-border bg-surface p-3">
                    <input type="radio" name="reason" value={v} required className="size-5" />
                    {l}
                  </label>
                ))}
              </fieldset>
              <label className="grid gap-1">
                <span className="font-medium">Message to the client (shown on their tracking page)</span>
                <textarea name="note" rows={2} maxLength={300} className="rounded-md border border-border bg-surface px-3 py-2" placeholder="e.g. We received 40,000 RWF instead of 80,000 RWF. Please send the rest." />
              </label>
              <Big pending="Saving…" tone="danger">
                Reject payment
              </Big>
              <button type="button" onClick={() => setRejecting(false)} className="text-muted underline underline-offset-4">
                Back
              </button>
            </>
          )}
        </Panel>
      )}
    </div>
  );
}

export function RecordCash({ orderId, amountRwf, kindLabel }: { orderId: string; amountRwf: number; kindLabel: string }) {
  return (
    <Panel action={recordCashAction} orderId={orderId}>
      {() => (
        <>
          <label className="flex items-start gap-3">
            <input type="checkbox" name="received" value="yes" required className="mt-1 size-5" />
            <span>
              I have received <strong>{formatRwf(amountRwf)}</strong> in cash ({kindLabel}).
            </span>
          </label>
          <Big pending="Saving…" tone="plain">
            Record cash payment
          </Big>
        </>
      )}
    </Panel>
  );
}

export function AssignDelivery({ orderId, people, current }: { orderId: string; people: { id: string; name: string; jobTitle: string }[]; current: string | null }) {
  if (people.length === 0) {
    return (
      <p className="rounded-md border border-border p-3">
        No employees yet. <Link href="/admin/personnel" className="font-medium underline underline-offset-4">Add the delivery person in Personnel</Link>, then come back.
      </p>
    );
  }
  return (
    <Panel action={assignDeliveryAction} orderId={orderId}>
      {() => (
        <>
          <label className="grid gap-1">
            <span className="font-medium">Who delivers it?</span>
            <select name="employeeId" required defaultValue={current ?? ""} className={input}>
              <option value="">Choose…</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.jobTitle})
                </option>
              ))}
            </select>
          </label>
          <Big pending="Saving…" tone={current ? "plain" : "brand"}>
            {current ? "Change delivery person" : "Choose delivery person"}
          </Big>
        </>
      )}
    </Panel>
  );
}

export function CancelOrder({ orderId, paidRwf }: { orderId: string; paidRwf: number }) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button type="button" onClick={() => setAsking(true)} className="w-full rounded-md border border-red-300 bg-surface px-5 py-3 font-medium text-red-800">
        Cancel this order…
      </button>
    );
  }
  return (
    <Panel action={cancelOrderAction} orderId={orderId}>
      {() => (
        <>
          <input type="hidden" name="confirm" value="yes" />
          <p className="font-medium">Cancel this order? Any reserved size goes back on sale. This cannot be undone.</p>
          {paidRwf > 0 && (
            <p className="rounded-md border border-red-200 bg-red-50 p-3 text-red-800">
              The client has already paid {formatRwf(paidRwf)}. After cancelling, the order shows under &quot;Refund to make&quot;: send the money back,
              then record the refund there.
            </p>
          )}
          <Big pending="Cancelling…" tone="danger">
            Yes, cancel the order
          </Big>
          <button type="button" onClick={() => setAsking(false)} className="text-muted underline underline-offset-4">
            No, keep it
          </button>
        </>
      )}
    </Panel>
  );
}

export function AddNote({ orderId }: { orderId: string }) {
  const [key, setKey] = useState(0);
  return (
    <Panel
      action={async (prev, fd) => {
        const r = await addNoteAction(prev, fd);
        if (r.ok) setKey((k) => k + 1);
        return r;
      }}
      orderId={orderId}
    >
      {() => (
        <>
          <textarea key={key} name="text" rows={2} maxLength={1000} required className={input} placeholder="Write an internal note (the client never sees it)" />
          <Big pending="Saving…" tone="plain">
            Add note
          </Big>
        </>
      )}
    </Panel>
  );
}

/** Cancelled order with money to give back: record the refund, or settle without one. */
export function RefundPanel({ orderId, dueRwf }: { orderId: string; dueRwf: number }) {
  const [closing, setClosing] = useState(false);
  if (closing) {
    return (
      <Panel action={closeRefundAction} orderId={orderId}>
        {() => (
          <>
            <fieldset className="grid gap-2">
              <legend className="mb-1 font-medium">Why will nothing more be refunded?</legend>
              {Object.entries(CLOSE_REASONS).map(([v, l]) => (
                <label key={v} className="flex items-center gap-3 rounded-md border border-border bg-surface p-3">
                  <input type="radio" name="reason" value={v} required className="size-5" />
                  {l}
                </label>
              ))}
            </fieldset>
            <p className="text-sm text-muted">If you choose &quot;Other&quot;, add a note below saying why.</p>
            <Big pending="Saving…" tone="danger">
              Close without refunding {formatRwf(dueRwf)}
            </Big>
            <button type="button" onClick={() => setClosing(false)} className="text-muted underline underline-offset-4">
              Back
            </button>
          </>
        )}
      </Panel>
    );
  }
  return (
    <div className="grid gap-3">
      <Panel action={recordRefundAction} orderId={orderId}>
        {() => (
          <>
            <p>
              Send the money back to the client (MoMo, Airtel Money or cash), then record it here. Still to refund: <strong>{formatRwf(dueRwf)}</strong>.
            </p>
            <label className="grid gap-1">
              <span className="font-medium">Amount sent back (RWF)</span>
              <input name="amount" inputMode="numeric" required defaultValue={String(dueRwf)} className={input} />
            </label>
            <label className="grid gap-1">
              <span className="font-medium">How</span>
              <select name="method" required defaultValue="" className={input}>
                <option value="">Choose…</option>
                {Object.entries(REFUND_METHODS).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1">
              <span className="font-medium">Transaction ID or receipt number (optional)</span>
              <input name="reference" maxLength={40} className={input} placeholder="e.g. 12345678901" />
            </label>
            <label className="flex items-start gap-3">
              <input type="checkbox" name="sent" value="yes" required className="mt-1 size-5" />
              <span>The money has been sent back to the client.</span>
            </label>
            <Big pending="Saving…">Record the refund</Big>
          </>
        )}
      </Panel>
      <button type="button" onClick={() => setClosing(true)} className="w-full rounded-md border border-border bg-surface px-5 py-3 font-medium">
        Nothing more will be refunded…
      </button>
    </div>
  );
}
