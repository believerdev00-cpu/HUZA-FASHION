import type { Metadata } from "next";
import { pageShare } from "@/lib/share";
import Link from "next/link";
import { Suspense } from "react";
import { getShopInfo } from "@/lib/collection/catalog";
import { InfoFooter, InfoHero, InfoSection } from "@/components/info-page";

export const metadata: Metadata = {
  title: "How payment works",
  description:
    "How to pay Huza Fashion: cash on delivery or MoMo for ready-made outfits, a deposit then the balance on delivery for sewn outfits.",
  ...pageShare(
    "How payment works",
    "How to pay Huza Fashion: cash on delivery or MoMo for ready-made outfits, a deposit then the balance on delivery for sewn outfits.",
  ),
};

export default function PaymentsPage() {
  return (
    <main>
      <InfoHero
        eyebrow="Help"
        title={
          <>
            How <em className="text-gold">payment</em> works
          </>
        }
        intro="Simple and in Rwandan francs. No card, no account: you pay in cash or by mobile money."
      />
      <div className="container-page grid gap-6 py-12 sm:py-16">
        <Suspense fallback={<div className="card h-64" />}>
          <Sections />
        </Suspense>
        <InfoFooter />
      </div>
    </main>
  );
}

async function Sections() {
  const { depositPercent } = await getShopInfo();
  return (
    <>
      <InfoSection n={1} title="Ready-made outfits">
        <p>
          You pay the <strong>full price plus the delivery fee</strong>. At
          checkout you choose how: <strong>cash on delivery</strong>, or{" "}
          <strong>mobile money (MoMo)</strong> when it is offered.
        </p>
        <p>We keep the outfit for you while we call to confirm your order.</p>
      </InfoSection>

      <InfoSection n={2} title="Made to measure and custom designs">
        <p>
          A sewn outfit starts with a <strong>{depositPercent}% deposit</strong>
          . We start cutting and sewing once the deposit is received.
        </p>
        <p>
          The{" "}
          <strong>balance ({100 - depositPercent}%) is paid on delivery</strong>
          , in cash or by MoMo, when you receive your outfit.
        </p>
        <p>
          For a <strong>custom design</strong>, we first study your idea and
          send you a price. Nothing is due until you accept it.
        </p>
      </InfoSection>

      <InfoSection n={3} title="Paying by MoMo">
        <p>
          Your order&apos;s tracking page shows{" "}
          <strong>
            the amount, Huza&apos;s MoMo number and the name on it
          </strong>
          . Send the money, then enter the MoMo transaction ID on the tracking
          page. We check it against our MoMo statement and confirm.
        </p>
        <p>
          <strong>Huza will never ask for your MoMo PIN.</strong> Only pay to
          the number shown on your tracking page.
        </p>
      </InfoSection>

      <InfoSection n={4} title="Delivery fee">
        <p>
          The fee depends on your <strong>delivery zone</strong>, chosen at
          checkout. You see it, and the total, before you confirm your order.
        </p>
      </InfoSection>

      <InfoSection n={5} title="Follow your order">
        <p>
          Every order gets a <strong>tracking code</strong>. On the{" "}
          <Link
            href="/track"
            className="text-brand underline underline-offset-4"
          >
            tracking page
          </Link>{" "}
          you see what you paid, what is still due, and where your outfit is.
        </p>
        <p>
          Cancellations and refunds are explained on{" "}
          <Link
            href="/returns"
            className="text-brand underline underline-offset-4"
          >
            Returns &amp; refunds
          </Link>
          .
        </p>
      </InfoSection>
    </>
  );
}
