import type { PaymentMethod } from "@/generated/prisma/enums";

// Every payment provider (Flutterwave, Paypack, ...) implements this
// interface. The rest of the app only talks to PaymentProvider, so choosing
// or switching providers means adding one folder under src/lib/payments/.
//
// Privacy: the payer's phone number is passed through to the provider to
// start a mobile-money prompt, but it is never stored by us. Do not store raw
// provider payloads either: they often contain the payer's phone or name.

export type ProviderId = "manual" | "flutterwave" | "paypack";

export type ChargeStatus = "pending" | "succeeded" | "failed" | "cancelled";

export type CreateChargeInput = {
  /** Our Payment.id: sent to the provider as the merchant reference. */
  paymentId: string;
  amountRwf: number;
  method: PaymentMethod;
  /** Mobile money only: the number that receives the payment prompt. Not stored. */
  payerPhone?: string;
  description: string;
  /** Card only: where the provider sends the client back after paying. */
  returnUrl?: string;
};

export type CreateChargeResult = {
  /** The provider's reference, stored as Payment.providerRef. */
  providerRef: string;
  status: ChargeStatus;
  /** Card only: hosted payment page to send the client to. */
  redirectUrl?: string;
};

export type WebhookEvent = {
  providerRef: string;
  paymentId?: string;
  status: ChargeStatus;
  amountRwf?: number;
};

export interface PaymentProvider {
  readonly id: ProviderId;
  /** Methods this provider can take. */
  readonly methods: readonly PaymentMethod[];

  createCharge(input: CreateChargeInput): Promise<CreateChargeResult>;

  /**
   * Asks the provider for the real status. A payment is only marked as
   * succeeded after this check, never on the client's word or on an
   * unverified webhook alone.
   */
  getChargeStatus(providerRef: string): Promise<ChargeStatus>;

  /**
   * Verifies the webhook signature and parses it. Returns null when the
   * signature is invalid or the event is not a payment update.
   */
  parseWebhook(request: { headers: Headers; rawBody: string }): Promise<WebhookEvent | null>;
}
