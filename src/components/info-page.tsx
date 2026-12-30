import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";

// Shared look for the plain information pages (How payment works, Returns &
// refunds): a dark hero like the Contact page, then numbered sections.

export function InfoHero({ eyebrow, title, intro }: { eyebrow: string; title: ReactNode; intro: string }) {
  return (
    <section className="relative overflow-hidden bg-ink text-sand">
      <div aria-hidden="true" className="glow absolute -top-24 right-[-10%] size-96 rounded-full bg-[radial-gradient(closest-side,rgb(163_64_28/0.42),transparent)]" />
      <div className="container-page relative py-14 sm:py-20">
        <p className="eyebrow rise text-gold" style={{ "--i": 0 } as CSSProperties}>
          {eyebrow}
        </p>
        <h1 className="rise mt-3 max-w-2xl text-5xl text-white sm:text-6xl" style={{ "--i": 1 } as CSSProperties}>
          {title}
        </h1>
        <p className="rise mt-4 max-w-xl text-lg text-sand/80" style={{ "--i": 2 } as CSSProperties}>
          {intro}
        </p>
      </div>
      <div aria-hidden="true" className="imigongo" />
    </section>
  );
}

export function InfoSection({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="reveal card grid gap-4 p-6 sm:grid-cols-[3.5rem_1fr] sm:p-8">
      <span className="grid size-12 place-items-center rounded-full bg-brand/10 font-display text-2xl text-brand" aria-hidden="true">
        {n}
      </span>
      <div>
        <h2 className="text-3xl">{title}</h2>
        <div className="mt-3 grid gap-3 leading-relaxed text-muted [&_strong]:text-foreground">{children}</div>
      </div>
    </section>
  );
}

export function InfoFooter() {
  return (
    <div className="reveal flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-ink p-6 text-sand sm:p-8">
      <p className="max-w-md">
        <span className="font-display text-2xl text-white">Still have a question?</span>
        <br />
        We answer by phone or WhatsApp.
      </p>
      <div className="flex flex-wrap gap-3">
        <Link href="/contact" className="btn-primary">
          Contact us
        </Link>
        <Link href="/track" className="btn-outline text-sand hover:text-white">
          Track an order
        </Link>
      </div>
    </div>
  );
}
