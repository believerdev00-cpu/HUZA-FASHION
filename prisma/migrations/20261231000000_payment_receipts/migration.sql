-- MoMo payment proof uploaded by the client (src/lib/orders/payments.ts):
-- a receipt file in the PRIVATE bucket, what the admin actually received,
-- and the message shown to the client when a payment is not accepted.
ALTER TABLE "Payment" ADD COLUMN "receiptPath" TEXT;
ALTER TABLE "Payment" ADD COLUMN "receiptType" TEXT;
ALTER TABLE "Payment" ADD COLUMN "amountReceivedRwf" INTEGER;
ALTER TABLE "Payment" ADD COLUMN "rejectNote" TEXT;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_receiptType_known"
  CHECK ("receiptType" IS NULL OR "receiptType" IN ('image/webp', 'application/pdf'));
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_amountReceived_positive"
  CHECK ("amountReceivedRwf" IS NULL OR "amountReceivedRwf" > 0);

-- Double-submit guard: the checkout form sends a one-time token; the same
-- token can place only one order (a second tap returns the first order).
ALTER TABLE "Order" ADD COLUMN "checkoutToken" TEXT;
CREATE UNIQUE INDEX "Order_checkoutToken_key" ON "Order"("checkoutToken");

-- Bank transfer: a third manual payment method, checked by the admin like
-- MoMo (client uploads the transfer receipt). Account details in Settings.
ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'BANK_TRANSFER';
ALTER TABLE "Settings" ADD COLUMN "bankName" TEXT;
ALTER TABLE "Settings" ADD COLUMN "bankAccountNumber" TEXT;
ALTER TABLE "Settings" ADD COLUMN "bankAccountName" TEXT;
