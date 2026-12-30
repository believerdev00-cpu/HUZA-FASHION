import type { Metadata } from "next";
import { pageShare } from "@/lib/share";
import { Suspense } from "react";
import { getShopInfo } from "@/lib/collection/catalog";
import { daysLabel } from "@/lib/orders/exchange";
import { InfoFooter, InfoHero, InfoSection } from "@/components/info-page";

export const metadata: Metadata = {
  title: "Returns & refunds",
  description:
    "Huza Fashion's size exchanges for ready-made outfits, deposits on sewn outfits, and refunds when an order is cancelled.",
  ...pageShare(
    "Returns & refunds",
    "Huza Fashion's size exchanges for ready-made outfits, deposits on sewn outfits, and refunds when an order is cancelled.",
  ),
};

export default function ReturnsPage() {
  return (
    <main>
      <InfoHero
        eyebrow="Help"
        title={
          <>
            Returns &amp; <em className="text-gold">refunds</em>
          </>
        }
        intro="Clear rules, so you know what to expect before you order."
      />
      <div className="container-page grid gap-6 py-12 sm:py-16">
        <Suspense fallback={<div className="card h-56" />}>
          <ExchangeSection />
        </Suspense>

        <InfoSection n={2} title="Made to measure and custom designs">
          <p>
            These outfits are cut and sewn for you, so they cannot be returned
            or exchanged.
          </p>
          <p>
            Changed your mind? If you cancel{" "}
            <strong>before your fabric is cut</strong>, we give your{" "}
            <strong>deposit back in full</strong>. Once cutting has started, the
            deposit is kept: it has paid for your fabric and work.
          </p>
        </InfoSection>

        <InfoSection n={3} title="If Huza cancels an order">
          <p>
            If we must cancel your order (for example, the fabric is no longer
            available), we pay back <strong>everything you paid</strong>.
          </p>
        </InfoSection>

        <InfoSection n={4} title="How refunds are paid">
          <p>
            Refunds are sent by <strong>the same method you paid with</strong>:
            back to your MoMo number, or in cash. Your tracking page shows the
            refund once it is made.
          </p>
        </InfoSection>

        <InfoFooter />
      </div>
    </main>
  );
}

/** The exchange period is set by the admin (Settings → Size exchanges). */
async function ExchangeSection() {
  const { exchangeDays } = await getShopInfo();
  const when = exchangeDays == null ? "a few days of delivery" : `${daysLabel(exchangeDays)} of delivery`;
  return (
    <InfoSection n={1} title="Ready-made: size exchange">
      <p>
        If a ready-made outfit does not fit, you can{" "}
        <strong>exchange it for another size</strong> of the same outfit, if
        that size is in stock.
      </p>
      <p>
        Contact us <strong>within {when}</strong>. The
        outfit must be <strong>unworn and with its tags</strong>.
      </p>
      <p>
        Ready-made outfits are <strong>exchanged, not refunded</strong>. Not
        sure of your size? Use Find my fit before you order.
      </p>
    </InfoSection>
  );
}
