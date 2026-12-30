"use client";

import { useActionState, useState } from "react";
import { Field, FormError, inputClass, SubmitButton } from "../order/form-parts";
import { sendContactAction, type ContactState } from "./actions";

type Topic = { value: string; label: string };

export function ContactForm({ topics, retentionDays, whatsappHref }: { topics: Topic[]; retentionDays: number; whatsappHref: string | null }) {
  const [state, action] = useActionState<ContactState, FormData>(sendContactAction, {});
  const [topic, setTopic] = useState(state.values?.topic ?? "");
  const [again, setAgain] = useState(0);

  if (state.sent && again === 0) {
    return (
      <div role="status" className="rise grid justify-items-start gap-3">
        <p className="grid size-12 place-items-center rounded-full bg-brand/10 text-2xl text-brand" aria-hidden="true">
          ✓
        </p>
        <h3 className="text-3xl">Thank you, we got your message.</h3>
        <p className="text-muted">We will call or WhatsApp you on the number you gave.</p>
        {whatsappHref && (
          <p className="text-sm text-muted">
            In a hurry?{" "}
            <a href={whatsappHref} className="font-medium text-brand underline underline-offset-4" target="_blank" rel="noopener">
              Write to us on WhatsApp
            </a>
            .
          </p>
        )}
        <button type="button" onClick={() => setAgain(1)} className="btn-outline mt-2 border-border hover:border-brand hover:text-brand">
          Send another message
        </button>
      </div>
    );
  }

  const topicError = state.fieldErrors?.topic;
  return (
    <form key={again} action={action} className="grid gap-5" noValidate>
      <fieldset aria-describedby={topicError ? "f-topic-error" : undefined}>
        <legend className="mb-2 text-sm font-medium">What is it about?</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {topics.map((t) => (
            <label
              key={t.value}
              className="flex cursor-pointer items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-sm transition hover:border-brand/50 has-checked:border-brand has-checked:bg-brand/5 has-checked:font-medium has-focus-visible:ring-2 has-focus-visible:ring-brand/30"
            >
              <input type="radio" name="topic" value={t.value} checked={topic === t.value} onChange={() => setTopic(t.value)} className="accent-brand" />
              {t.label}
            </label>
          ))}
        </div>
        {topicError && (
          <p id="f-topic-error" className="mt-1 text-sm text-red-700">
            {topicError}
          </p>
        )}
      </fieldset>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field name="name" label="Your name" state={state}>
          {(p) => <input {...p} type="text" autoComplete="name" required maxLength={80} className={inputClass} />}
        </Field>
        <Field name="phone" label="Phone or WhatsApp number" state={state}>
          {(p) => <input {...p} type="tel" inputMode="tel" autoComplete="tel" required maxLength={30} className={inputClass} />}
        </Field>
      </div>

      {topic === "order" && (
        <Field name="trackingCode" label="Tracking code (if you have it)" hint="In the message we sent you, e.g. HZ-7KQM-3XPD-9TWR." state={state}>
          {(p) => <input {...p} type="text" autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={30} className={inputClass} />}
        </Field>
      )}

      <Field name="message" label="Your message" state={state}>
        {(p) => <textarea {...p} required rows={5} maxLength={1000} className={inputClass} />}
      </Field>

      {/* Only bots fill this in. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label>
          Website
          <input type="text" name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>

      <FormError state={state} />
      <SubmitButton pendingText="Sending…">Send message</SubmitButton>
      <p className="text-xs text-muted">
        We use your name and phone only to answer you, and delete your message after {retentionDays} days. No account, no mailing list.
      </p>
    </form>
  );
}
