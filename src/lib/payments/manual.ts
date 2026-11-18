import { PaymentMethod } from "@/generated/prisma/enums";
import type { PaymentProvider } from "./types";

/**
 * Cash on delivery (and any payment staff record by hand). Nothing is sent
 * anywhere: the payment stays pending until staff mark it as paid in the
 * admin, which records who did it (Payment.recordedById).
 */
export const manualProvider: PaymentProvider = {
  id: "manual",
  methods: [PaymentMethod.CASH_ON_DELIVERY],

  async createCharge(input) {
    return { providerRef: `manual:${input.paymentId}`, status: "pending" };
  },

  async getChargeStatus() {
    return "pending";
  },

  async parseWebhook() {
    return null;
  },
};
