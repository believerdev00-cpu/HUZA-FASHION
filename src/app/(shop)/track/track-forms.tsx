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

export function MomoForm() {
  const [state, action] = useActionState<FormState, FormData>(submitMomoAction, {});
  return (
    <form action={action} className="mt-4 grid gap-3" noValidate>
      <Field
        name="reference"
        label="MoMo transaction ID"
        hint="From the MoMo confirmation SMS you received after paying (often labelled “Financial Transaction Id”)."
        state={state}
      >
        {(p) => <input {...p} type="text" required autoComplete="off" spellCheck={false} maxLength={40} className={inputClass} />}
      </Field>
      <FormError state={state} />
      <SubmitButton pendingText="Sending…">I have paid</SubmitButton>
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
