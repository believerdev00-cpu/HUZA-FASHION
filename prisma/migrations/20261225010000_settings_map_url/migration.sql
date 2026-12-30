-- Google Maps link to the shop, shown on the Contact page. Cleaned by the app
-- (src/lib/contact/map-link.ts); only https links are stored.
ALTER TABLE "Settings" ADD COLUMN "mapUrl" TEXT;
ALTER TABLE "Settings"
  ADD CONSTRAINT "Settings_mapUrl_https" CHECK ("mapUrl" IS NULL OR ("mapUrl" ~ '^https://' AND char_length("mapUrl") <= 2000));
