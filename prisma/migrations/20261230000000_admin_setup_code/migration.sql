-- One-time setup code for two-step login (src/lib/auth/two-factor.ts):
-- setting up an authenticator app needs the password AND this code.
ALTER TABLE "AdminUser" ADD COLUMN "totpSetupCodeHash" TEXT;
ALTER TABLE "AdminUser" ADD COLUMN "totpSetupCodeExpiresAt" TIMESTAMP(3);
