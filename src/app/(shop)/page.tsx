import Link from "next/link";
import { Suspense } from "react";
import { getCollection, getShopInfo } from "@/lib/collection/catalog";
import { ContactList } from "@/components/contact-list";
import { OutfitCard } from "@/components/outfit-card";

// Home: hero, the two ways to order, how a custom order works, featured
// outfits, About and Contact (sections here until they need their own pages).

export default function HomePage() {
  return (
    <main className="mx-auto w-full max-w-5xl px-4">
      <section className="py-12 sm:py-20">
        <h1 className="max-w-2xl text-4xl font-semibold tracking-tight sm:text-5xl">
          Outfits made for you, without an account.
        </h1>
        <p className="mt-4 max-w-xl text-lg text-muted">
          Choose from the Huza Collection in a ready size or in your own measurements, or send us a photo of the outfit
          you dream of.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/collection" className="rounded-md bg-brand px-5 py-3 font-medium text-brand-foreground">
            See the Collection
          </Link>
          <Link href="/find-my-fit" className="rounded-md border border-border bg-surface px-5 py-3 font-medium">
            Find my fit
          </Link>
        </div>
      </section>

      <section aria-labelledby="ways" className="grid gap-4 sm:grid-cols-2">
        <h2 id="ways" className="sr-only">
          Two ways to order
        </h2>
        <div className="rounded-lg border border-border bg-surface p-6">
          <h3 className="text-lg font-semibold">From the Collection</h3>
          <p className="mt-2 text-muted">
            Pick an outfit. If one of its ready sizes fits you, it ships straight away. If not, we sew it in your
            measurements.
          </p>
          <Link href="/collection" className="mt-4 inline-block font-medium text-brand underline underline-offset-4">
            Browse outfits
          </Link>
        </div>
        <div id="custom-order" className="scroll-mt-20 rounded-lg border border-border bg-surface p-6">
          <h3 className="text-lg font-semibold">Custom design</h3>
          <p className="mt-2 text-muted">
            Have a design in mind? Send us a photo and your measurements. We reply with a price before anything is
            sewn.
          </p>
          <Link href="/custom-order" className="mt-4 inline-block rounded-md bg-brand px-5 py-3 font-medium text-brand-foreground">
            Send my design
          </Link>
        </div>
      </section>

      <section aria-labelledby="how" className="mt-16">
        <h2 id="how" className="text-2xl font-semibold tracking-tight">
          How a custom order works
        </h2>
        <Suspense fallback={<Steps depositPercent={null} />}>
          <StepsWithDeposit />
        </Suspense>
      </section>

      <section aria-labelledby="featured" className="mt-16">
        <div className="flex items-baseline justify-between gap-4">
          <h2 id="featured" className="text-2xl font-semibold tracking-tight">
            Featured outfits
          </h2>
          <Link href="/collection" className="text-sm font-medium text-brand underline underline-offset-4">
            See all
          </Link>
        </div>
        <Suspense fallback={<GridSkeleton />}>
          <Featured />
        </Suspense>
      </section>

      <section id="about" aria-labelledby="about-title" className="mt-16 scroll-mt-20 grid gap-8 sm:grid-cols-2">
        <div>
          <h2 id="about-title" className="text-2xl font-semibold tracking-tight">
            About Huza
          </h2>
          <p className="mt-3 text-muted">
            Huza Fashion designs and sews outfits for women, men and children, for weddings, ceremonies, the office and
            every day.
          </p>
          <p className="mt-3 text-muted">
            We don&apos;t keep client profiles. Your name, phone, address and measurements are used for your order
            only, and deleted after it is delivered.
          </p>
        </div>
        <div id="contact" className="scroll-mt-20">
          <h2 className="text-2xl font-semibold tracking-tight">Contact</h2>
          <div className="mt-3 text-sm">
            <Suspense fallback={<p className="text-muted">Loading…</p>}>
              <Contact />
            </Suspense>
          </div>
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
    ["Pay the rest and receive it", "You pay the balance when your outfit is ready, then we deliver."],
  ];
  return (
    <ol className="mt-6 grid gap-4 sm:grid-cols-4">
      {steps.map(([title, text], i) => (
        <li key={title} className="rounded-lg border border-border bg-surface p-4">
          <span className="text-sm font-semibold text-brand">{i + 1}</span>
          <p className="mt-1 font-medium">{title}</p>
          <p className="mt-1 text-sm text-muted">{text}</p>
        </li>
      ))}
    </ol>
  );
}

async function Featured() {
  const all = await getCollection();
  const featured = all.filter((o) => o.featured);
  const shown = (featured.length > 0 ? featured : all).slice(0, 4);
  if (shown.length === 0) return <p className="mt-6 text-muted">New outfits are on their way.</p>;
  return (
    <ul className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
      {shown.map((o) => (
        <li key={o.slug}>
          <OutfitCard outfit={o} />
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
    <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4" aria-hidden="true">
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className="aspect-[3/4] animate-pulse rounded-lg bg-border/60" />
      ))}
    </div>
  );
}
