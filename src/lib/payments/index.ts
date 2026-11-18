import type { PaymentMethod } from "@/generated/prisma/enums";
import { manualProvider } from "./manual";
import type { PaymentProvider, ProviderId } from "./types";

export type * from "./types";

// Registered providers. To add one later (decision still open):
//   1. create src/lib/payments/flutterwave/index.ts (or paypack/) implementing PaymentProvider
//   2. add it to this list
//   3. set PAYMENT_PROVIDER in the environment
const providers: Record<ProviderId, PaymentProvider | undefined> = {
  manual: manualProvider,
  flutterwave: undefined,
  paypack: undefined,
};

export function getProvider(id: ProviderId): PaymentProvider {
  const provider = providers[id];
  if (!provider) throw new Error(`Payment provider "${id}" is not set up yet.`);
  return provider;
}

/** The provider that handles a payment method: cash → manual, everything else → the online provider. */
export function providerForMethod(method: PaymentMethod): PaymentProvider {
  if (manualProvider.methods.includes(method)) return manualProvider;
  const online = process.env.PAYMENT_PROVIDER as ProviderId | undefined;
  if (!online || online === "manual") throw new Error("No online payment provider is configured.");
  const provider = getProvider(online);
  if (!provider.methods.includes(method)) {
    throw new Error(`Payment provider "${online}" does not support ${method}.`);
  }
  return provider;
}
