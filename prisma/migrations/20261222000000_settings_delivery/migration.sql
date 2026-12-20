-- Step 6: settings, delivery zones and the admin password change.

-- Raised on every password change; sessions made before it are refused
-- (src/lib/auth/admin.ts compares it with the session's copy).
ALTER TABLE "AdminUser" ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 0;

-- Last line of defence behind the app's checks (src/lib/admin/settings.ts).
ALTER TABLE "Settings"
  ADD CONSTRAINT "Settings_limits" CHECK (
    "fitMarginCm" <= 10 AND "requestGroupMarginCm" <= 10
    AND "requestAlertThreshold" >= 1
    AND "stockHoldHours" <= 720
    AND "personalDataRetentionDays" <= 3650
    AND "quoteExpiryDays" <= 365
  ),
  ADD CONSTRAINT "Settings_text_lengths" CHECK (
    char_length("businessName") BETWEEN 1 AND 100
    AND coalesce(char_length("address"), 0) <= 300
    AND coalesce(char_length("openingHours"), 0) <= 200
    AND coalesce(char_length("email"), 0) <= 200
    AND coalesce(char_length("momoAccountName"), 0) <= 100
  );

ALTER TABLE "DeliveryZone"
  ADD CONSTRAINT "DeliveryZone_name_length" CHECK (char_length("name") BETWEEN 1 AND 80),
  ADD CONSTRAINT "DeliveryZone_fee_limit" CHECK ("feeRwf" <= 1000000);
