-- Where admin alerts are emailed (src/lib/notify/index.ts). Empty: the admin login email.
ALTER TABLE "Settings" ADD COLUMN "alertEmail" TEXT;
ALTER TABLE "Settings"
  ADD CONSTRAINT "Settings_alertEmail_length" CHECK (coalesce(char_length("alertEmail"), 0) <= 200);
