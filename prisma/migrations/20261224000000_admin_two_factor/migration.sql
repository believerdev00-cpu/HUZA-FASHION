-- Mandatory two-step login for the admin (TOTP authenticator app).
ALTER TABLE "AdminUser"
  ADD COLUMN "totpSecret" TEXT,
  ADD COLUMN "totpEnabledAt" TIMESTAMP(3),
  ADD COLUMN "totpLastStep" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "recoveryCodeHashes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "AdminUser"
  ADD CONSTRAINT "AdminUser_totp_enabled_has_secret" CHECK ("totpEnabledAt" IS NULL OR "totpSecret" IS NOT NULL);
