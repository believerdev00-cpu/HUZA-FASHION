-- Step 5: Collection management by the admin.

-- History entries for collection changes.
ALTER TYPE "AuditAction" ADD VALUE 'OUTFIT_CHANGED';
ALTER TYPE "AuditAction" ADD VALUE 'TEMPLATE_CHANGED';
ALTER TYPE "AuditAction" ADD VALUE 'OCCASION_CHANGED';

-- Last line of defence behind the app's own checks (src/lib/collection/*).
-- The slug is part of the public address: /collection/<slug>.
ALTER TABLE "Outfit"
  ADD CONSTRAINT "Outfit_slug_format" CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length("slug") <= 80),
  ADD CONSTRAINT "Outfit_text_lengths" CHECK (
    char_length("name") BETWEEN 1 AND 120
    AND char_length("description") <= 2000
    AND char_length("fabric") <= 120
  );

ALTER TABLE "MeasurementSet"
  ADD CONSTRAINT "MeasurementSet_label_length" CHECK (char_length("label") BETWEEN 1 AND 10),
  ADD CONSTRAINT "MeasurementSet_measurements_is_object" CHECK (jsonb_typeof("measurements") = 'object');

ALTER TABLE "OutfitPhoto"
  ADD CONSTRAINT "OutfitPhoto_alt_length" CHECK (char_length("alt") BETWEEN 1 AND 200),
  ADD CONSTRAINT "OutfitPhoto_size_positive" CHECK ("width" > 0 AND "height" > 0);

ALTER TABLE "Occasion"
  ADD CONSTRAINT "Occasion_text_lengths" CHECK (
    char_length("name") BETWEEN 1 AND 40 AND "slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
  );

ALTER TABLE "MeasurementTemplate"
  ADD CONSTRAINT "MeasurementTemplate_name_length" CHECK (char_length("name") BETWEEN 1 AND 40);
