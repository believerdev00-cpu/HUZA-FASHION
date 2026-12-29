-- Exchange period for ready-made outfits (src/lib/orders/exchange.ts).
-- Settings: the current policy, set by the admin (null = not set yet).
-- Order: the policy copied at delivery, so later changes don't affect it.
ALTER TABLE "Settings" ADD COLUMN "exchangeDays" INTEGER;
ALTER TABLE "Order" ADD COLUMN "exchangeDays" INTEGER;

ALTER TABLE "Settings"
  ADD CONSTRAINT "Settings_exchangeDays_range" CHECK ("exchangeDays" IS NULL OR "exchangeDays" BETWEEN 1 AND 60);
ALTER TABLE "Order"
  ADD CONSTRAINT "Order_exchangeDays_range" CHECK ("exchangeDays" IS NULL OR "exchangeDays" BETWEEN 1 AND 60);
