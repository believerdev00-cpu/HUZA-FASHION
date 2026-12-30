import Link from "next/link";
import { Suspense } from "react";
import { getCollection, getShopInfo } from "@/lib/collection/catalog";
import { AtelierArt } from "@/components/atelier-art";
import { ContactList } from "@/components/contact-list";
import { OutfitCard } from "@/components/outfit-card";

// Home: hero, what makes Huza different, featured outfits, how a custom
// order works, About and Contact.

/** Position in a staggered entrance (globals.css .rise). */
const order = (i: number) => ({ "--i": i }) as React.CSSProperties;

export default function HomePage() {
  return (
    <main>
      <section className="relative isolate overflow-hidden bg-ink text-sand">
        <div aria-hidden="true" className="glow absolute -right-40 -top-40 -z-10 size-[36rem] rounded-full bg-[radial-gradient(closest-side,rgb(163_64_28/0.45),transparent)]" />
        <div aria-hidden="true" className="glow absolute -bottom-48 -left-40 -z-10 size-[30rem] rounded-full bg-[radial-gradient(closest-side,rgb(209_169_84/0.16),transparent)] [animation-delay:-4s]" />
        <div className="container-page grid items-center gap-10 py-16 sm:py-24 lg:grid-cols-[1.15fr_0.85fr] lg:py-28">
          <div className="flex flex-col items-start gap-6">
            <p className="rise eyebrow text-gold">Huza Fashion · Kigali</p>
            <h1 className="rise max-w-3xl text-5xl leading-[1.02] text-white text-balance sm:text-6xl xl:text-7xl" style={order(1)}>
              Outfits made for you, <em className="font-medium text-gold not-italic sm:italic">without an account.</em>
            </h1>
            <p className="rise max-w-xl text-base leading-relaxed text-sand sm:text-lg" style={order(2)}>
              Choose from the Huza Collection in a ready size or in your own measurements, or send us a photo of the outfit you dream of.
            </p>
            <div className="rise mt-2 flex w-full flex-col gap-3 min-[420px]:w-auto min-[420px]:flex-row" style={order(3)}>
              <Link href="/collection" className="btn-primary">
                See the Collection <span aria-hidden="true">→</span>
              </Link>
              <Link href="/find-my-fit" className="btn-outline text-sand hover:text-gold">
                Find my fit
              </Link>
            </div>
          </div>
          <AtelierArt className="mx-auto w-full max-w-[15rem] text-gold/80 sm:max-w-xs lg:max-w-sm" />
        </div>
        <div aria-hidden="true" className="imigongo" />
      </section>

      <section aria-label="Why Huza" className="border-b border-border bg-surface">
        <ul className="container-page grid gap-4 py-10 sm:grid-cols-3 sm:gap-6 sm:py-14">
          {[
            ["Ready or made to measure", "Every outfit comes in ready sizes, or sewn in your own measurements."],
            ["See if it fits first", "Find my fit compares your measurements with each size, right on your phone."],
            ["Your details stay private", "No account and no profile. Your details are deleted after delivery."],
          ].map(([title, text]) => (
            <li key={title} className="reveal rounded-2xl border border-border border-t-2 border-t-brand bg-background/60 p-6 transition-shadow duration-300 hover:shadow-[var(--shadow-card)]">
              <h2 className="text-2xl">{title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-muted">{text}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="featured" className="container-page py-14 sm:py-20">
        <div className="reveal mb-8 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
          <div>
            <p className="eyebrow text-brand">The Collection</p>
            <h2 id="featured" className="mt-2 text-4xl sm:text-5xl">
              Featured outfits
            </h2>
          </div>
          <Link href="/collection" className="link-grow tap text-sm font-semibold text-brand">
            See all outfits →
          </Link>
        </div>
        <Suspense fallback={<GridSkeleton />}>
          <Featured />
        </Suspense>
      </section>

      <section aria-labelledby="ways" className="container-page grid gap-5 md:grid-cols-2">
        <h2 id="ways" className="sr-only">
          Two ways to order
        </h2>
        <div className="reveal card flex flex-col p-7 sm:p-9">
          <p className="eyebrow text-brand">From the Collection</p>
          <h3 className="mt-3 font-display text-3xl font-semibold">Pick an outfit you love</h3>
          <p className="mt-3 flex-1 leading-relaxed text-muted">
            If one of its ready sizes fits you, it ships straight away. If not, we sew it in your measurements.
          </p>
          <Link href="/collection" className="btn-outline mt-6 self-start text-brand hover:bg-brand hover:text-brand-foreground">
            Browse outfits
          </Link>
        </div>
        <div id="custom-order" className="reveal card flex flex-col p-7 sm:p-9">
          <p className="eyebrow text-brand">Custom design</p>
          <h3 className="mt-3 font-display text-3xl font-semibold">Have a design in mind?</h3>
          <p className="mt-3 flex-1 leading-relaxed text-muted">
            Send us a photo and your measurements. We reply with a price before anything is sewn.
          </p>
          <Link href="/custom-order" className="btn-primary mt-6 self-start">
            Send my design
          </Link>
        </div>
      </section>

      <section aria-labelledby="how" className="container-page py-14 sm:py-20">
        <div className="relative isolate overflow-hidden rounded-3xl bg-ink px-6 py-12 text-sand sm:px-12 sm:py-16">
          <div aria-hidden="true" className="glow absolute -right-24 -top-24 -z-10 size-80 rounded-full bg-[radial-gradient(closest-side,rgb(209_169_84/0.18),transparent)]" />
          <p className="reveal eyebrow text-gold">Step by step</p>
          <h2 id="how" className="reveal mt-3 text-4xl text-white sm:text-5xl">
            How a custom order works
          </h2>
          <Suspense fallback={<Steps depositPercent={null} />}>
            <StepsWithDeposit />
          </Suspense>
          <div className="mt-10 flex flex-col gap-3 min-[420px]:flex-row">
            <Link href="/custom-order" className="btn-gold">
              Start a custom order
            </Link>
            <Link href="/track" className="btn-outline text-sand hover:text-gold">
              Track an order
            </Link>
          </div>
        </div>
      </section>

      <section id="about" aria-labelledby="about-title" className="container-page grid gap-10 md:grid-cols-2">
        <div className="reveal">
          <p className="eyebrow text-brand">About</p>
          <h2 id="about-title" className="mt-2 text-4xl">
            About Huza
          </h2>
          <p className="mt-4 leading-relaxed text-muted">
            Huza Fashion designs and sews outfits for women, men and children, for weddings, ceremonies, the office and every day.
          </p>
          <p className="mt-3 leading-relaxed text-muted">
            We don&apos;t keep client profiles. Your name, phone, address and measurements are used for your order only, and deleted after it
            is delivered.
          </p>
        </div>
        <div id="contact" className="reveal card p-7">
          <h2 className="text-3xl">Contact</h2>
          <div className="mt-4 text-sm">
            <Suspense fallback={<p className="text-muted">Loading…</p>}>
              <Contact />
            </Suspense>
          </div>
          <Link href="/contact" className="link-grow mt-5 inline-block font-medium text-brand">
            All the ways to reach us →
          </Link>
        </div>
      </section>
    </main>
  );
}

async function StepsWithDeposit() {
  const { depositPercent } = await getShopInfo();
  return <Steps depositPercent={depositPercent} />;
}

function Steps({ depositPercent }: { depositPercent: number | null }) {
  const deposit = depositPercent === null ? "a deposit" : `${depositPercent}%`;
  const steps = [
    ["Send your design", "A photo of the outfit and your measurements. No account needed."],
    ["Get your price", "Huza reviews your design and sends you a price."],
    ["Pay " + deposit, "Sewing starts once the deposit is paid."],
    ["Receive it", "You pay the balance when your outfit is ready, then we deliver."],
  ];
  return (
    <ol className="mt-10 grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
      {steps.map(([title, text], i) => (
        <li key={title} className="reveal flex gap-4 lg:block">
          <span aria-hidden="true" className="font-display text-5xl leading-none text-gold">
            {i + 1}
          </span>
          <div className="lg:mt-4">
            <p className="font-semibold text-white">{title}</p>
            <p className="mt-1 text-sm leading-relaxed text-sand/80">{text}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

async function Featured() {
  const all = await getCollection();
  const featured = all.filter((o) => o.featured);
  const shown = (featured.length > 0 ? featured : all).slice(0, 4);
  if (shown.length === 0)
    return (
      <p className="reveal rounded-2xl border border-dashed border-border bg-surface p-10 text-center text-muted">
        New outfits are on their way.
      </p>
    );
  return (
    <ul className={`grid grid-cols-2 gap-x-4 gap-y-8 sm:gap-x-6 ${shown.length === 3 ? "lg:grid-cols-3" : "lg:grid-cols-4"}`}>
      {shown.map((o, i) => (
        <li key={o.slug}>
          <OutfitCard outfit={o} eager={i < 2} />
        </li>
      ))}
    </ul>
  );
}

async function Contact() {
  return <ContactList shop={await getShopInfo()} />;
}

function GridSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:gap-x-6 lg:grid-cols-4" aria-hidden="true">
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className="aspect-[3/4] animate-pulse rounded-2xl bg-border/60" />
      ))}
    </div>
  );
}
