"use client";

import { useActionState } from "react";
import { acceptQuoteAction, forgetOrderAction, lookupAction, submitMomoAction, type FormState } from "../order/actions";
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

export function AcceptQuoteForm({ label }: { label: string }) {
  const [state, action] = useActionState<FormState, FormData>(acceptQuoteAction, {});
  return (
    <form action={action} className="mt-4 grid gap-3">
      <FormError state={state} />
      <SubmitButton pendingText="Saving…">{label}</SubmitButton>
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
