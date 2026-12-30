"use client";

import { useActionState, useState } from "react";
import { acceptQuoteAction, declineQuoteAction, forgetOrderAction, lookupAction, submitMomoAction, type FormState } from "../order/actions";
import { Field, FormError, inputClass, SubmitButton } from "../order/form-parts";

export function LookupForm() {
  const [state, action] = useActionState<FormState, FormData>(lookupAction, {});
  return (
    <form action={action} className="mt-6 grid gap-4" noValidate>
      <Field name="code" label="Tracking code" hint="In the message we sent you, e.g. HZ-7KQM-3XPD-9TWR." state={state}>
        {(p) => <input {...p} type="text" required autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={30} className={inputClass} />}
      </Field>
      <Field name="phone" label="Phone number used for the order" state={state}>
        {(p) => <input {...p} type="tel" inputMode="tel" autoComplete="tel" required maxLength={30} className={inputClass} />}
      </Field>
      <FormError state={state} />
      <SubmitButton pendingText="Looking…">Track my order</SubmitButton>
    </form>
  );
}

/** Sends the exact price shown, so a price Huza changed meanwhile is never accepted unseen. */
export function AcceptQuoteForm({ label, priceRwf, sentAtMs }: { label: string; priceRwf: number; sentAtMs: number }) {
  const [state, action] = useActionState<FormState, FormData>(acceptQuoteAction, {});
  return (
    <form action={action} className="mt-4 grid gap-3">
      <input type="hidden" name="price" value={priceRwf} />
      <input type="hidden" name="sentAt" value={sentAtMs} />
      <FormError state={state} />
      <SubmitButton pendingText="Saving…">{label}</SubmitButton>
    </form>
  );
}

export function DeclineQuoteForm() {
  const [state, action] = useActionState<FormState, FormData>(declineQuoteAction, {});
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button type="button" onClick={() => setAsking(true)} className="mt-3 w-full btn-outline border-border bg-surface hover:border-brand hover:text-brand">
        No thanks
      </button>
    );
  }
  return (
    <form action={action} className="mt-3 grid gap-3 rounded-2xl border border-border bg-surface p-4">
      <p className="text-sm">Close this order? Huza will not sew this design. You can send a new design at any time.</p>
      <input type="hidden" name="confirm" value="yes" />
      <FormError state={state} />
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => setAsking(false)} className="btn-outline border-border hover:border-brand hover:text-brand">
          Keep it
        </button>
        <SubmitButton pendingText="Closing…">Yes, close it</SubmitButton>
      </div>
    </form>
  );
}

type Method = "MTN_MOMO" | "BANK_TRANSFER";
type Upload = { status: "idle" | "uploading" | "done" | "error"; name?: string; path?: string; message?: string };
const RECEIPT_ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,application/pdf,.pdf";
const RECEIPT_MAX = 5 * 1024 * 1024;

/**
 * Pay by MoMo or bank transfer: the instructions (number or account, exact
 * amount, tracking code as reference), then the transaction ID and/or a
 * photo or PDF of the receipt. Sending it never marks anything as paid:
 * Huza checks it first.
 */
export function PaymentProofForm({
  methods,
  amountText,
  reference,
  momo,
  bank,
}: {
  methods: Method[];
  amountText: string;
  reference: string;
  momo: { number: string; accountName: string } | null;
  bank: { bankName: string; accountNumber: string; accountName: string } | null;
}) {
  const [state, action] = useActionState<FormState, FormData>(submitMomoAction, {});
  const [method, setMethod] = useState<Method>((state.values?.method as Method) || methods[0]!);
  const [upload, setUpload] = useState<Upload>({ status: "idle" });

  async function pick(file: File | undefined) {
    if (!file) return;
    if (file.size > RECEIPT_MAX) return setUpload({ status: "error", name: file.name, message: "Larger than 5 MB. Use a smaller photo or PDF." });
    setUpload({ status: "uploading", name: file.name });
    try {
      const res = await fetch("/api/uploads/receipt", { method: "POST" });
      const slot = (await res.json()) as { path?: string; signedUrl?: string; error?: string };
      if (!res.ok || !slot.path || !slot.signedUrl) throw new Error(slot.error ?? "Upload failed");
      const put = await fetch(slot.signedUrl, {
        method: "PUT",
        headers: { "content-type": file.type || "application/octet-stream", "x-upsert": "false" },
        body: file,
      });
      if (!put.ok) throw new Error("Upload failed. Check the file is a photo or PDF.");
      setUpload({ status: "done", name: file.name, path: slot.path });
    } catch (e) {
      setUpload({ status: "error", name: file.name, message: e instanceof Error && e.message !== "Failed to fetch" ? e.message : "Upload failed. Check your connection." });
    }
  }

  return (
    <form action={action} className="mt-3 grid gap-4" noValidate>
      {methods.length > 1 ? (
        <fieldset className="grid gap-2">
          <legend className="mb-1 font-medium">How are you paying?</legend>
          {methods.map((m) => (
            <label key={m} className="flex cursor-pointer items-center gap-3 rounded-xl border border-border bg-surface p-3 has-[:checked]:border-brand">
              <input type="radio" name="method" value={m} checked={method === m} onChange={() => setMethod(m)} className="size-4" />
              {m === "MTN_MOMO" ? "MTN Mobile Money" : "Bank transfer"}
            </label>
          ))}
        </fieldset>
      ) : (
        <input type="hidden" name="method" value={method} />
      )}

      <ol className="grid list-decimal gap-1 pl-5">
        {method === "MTN_MOMO" && momo ? (
          <li>
            Send <strong>{amountText}</strong> by MTN MoMo to <strong className="select-all">{momo.number}</strong> ({momo.accountName}).
          </li>
        ) : bank ? (
          <li>
            Transfer <strong>{amountText}</strong> to <strong>{bank.bankName}</strong>, account{" "}
            <strong className="select-all">{bank.accountNumber}</strong> ({bank.accountName}).
          </li>
        ) : null}
        <li>
          Write <strong className="select-all font-mono">{reference}</strong> as the reference (or message) of the payment.
        </li>
        <li>Then enter the transaction ID or add a photo or PDF of your receipt below (both is best).</li>
      </ol>

      <Field
        name="reference"
        label="Transaction ID (optional if you add the receipt)"
        hint={method === "MTN_MOMO" ? "From the MoMo confirmation SMS (often labelled “Financial Transaction Id”)." : "The reference on your bank receipt."}
        state={state}
      >
        {(p) => <input {...p} type="text" autoComplete="off" spellCheck={false} maxLength={40} className={inputClass} />}
      </Field>

      <div className="grid gap-1">
        <span className="text-sm font-medium">Receipt (photo or PDF, up to 5 MB)</span>
        <label className={"cursor-pointer justify-self-start rounded-xl border border-border bg-surface px-4 py-3 text-sm font-medium hover:border-brand " + (upload.status === "uploading" ? "opacity-60" : "")}>
          {upload.status === "done" ? "Change receipt" : "Add receipt"}
          <input
            type="file"
            accept={RECEIPT_ACCEPT}
            className="sr-only"
            disabled={upload.status === "uploading"}
            onChange={(e) => pick(e.target.files?.[0])}
          />
        </label>
        <p aria-live="polite" className={"text-sm " + (upload.status === "error" ? "text-red-700" : upload.status === "done" ? "text-green-800" : "text-muted")}>
          {upload.status === "uploading" && `Uploading ${upload.name}…`}
          {upload.status === "done" && `✓ ${upload.name} added`}
          {upload.status === "error" && `${upload.name}: ${upload.message}`}
        </p>
        {upload.status === "done" && upload.path && <input type="hidden" name="receiptPath" value={upload.path} />}
      </div>

      <FormError state={state} />
      <SubmitButton pendingText="Sending…" disabled={upload.status === "uploading"}>
        Send for checking
      </SubmitButton>
      <p className="text-xs text-muted">Huza checks every payment in its own account before confirming it. This page shows when it is approved.</p>
    </form>
  );
}

export function ForgetButton() {
  return (
    <form action={forgetOrderAction}>
      <button type="submit" className="text-sm text-muted underline underline-offset-4">
        Close this order on this device
      </button>
    </form>
  );
}
