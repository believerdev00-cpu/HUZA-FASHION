-- Database rules that Prisma's schema language cannot express.
-- Written by hand; keep it in sync with prisma/schema.prisma.

-- ─────────────────────────────────────────────────────────────
-- 1. Value checks (last line of defence behind the app's own checks)
-- ─────────────────────────────────────────────────────────────

-- Stock can never go negative, even if a bug slips past the conditional
-- decrement in src/lib/orders/stock.ts.
ALTER TABLE "MeasurementSet"
  ADD CONSTRAINT "MeasurementSet_stockAvailable_nonnegative" CHECK ("stockAvailable" >= 0);

ALTER TABLE "StockReservation"
  ADD CONSTRAINT "StockReservation_quantity_positive" CHECK ("quantity" > 0);

ALTER TABLE "OrderItem"
  ADD CONSTRAINT "OrderItem_quantity_positive" CHECK ("quantity" > 0);

ALTER TABLE "Outfit"
  ADD CONSTRAINT "Outfit_priceRwf_nonnegative" CHECK ("priceRwf" >= 0);

ALTER TABLE "Payment"
  ADD CONSTRAINT "Payment_amountRwf_positive" CHECK ("amountRwf" > 0);

ALTER TABLE "DeliveryZone"
  ADD CONSTRAINT "DeliveryZone_feeRwf_nonnegative" CHECK ("feeRwf" >= 0);

ALTER TABLE "MeasurementTemplate"
  ADD CONSTRAINT "MeasurementTemplate_fields_is_array" CHECK (jsonb_typeof("fields") = 'array');

-- Settings is a single row.
ALTER TABLE "Settings"
  ADD CONSTRAINT "Settings_single_row" CHECK ("id" = 1),
  ADD CONSTRAINT "Settings_depositPercent_range" CHECK ("depositPercent" BETWEEN 0 AND 100),
  ADD CONSTRAINT "Settings_stockHoldHours_positive" CHECK ("stockHoldHours" > 0),
  ADD CONSTRAINT "Settings_retentionDays_positive" CHECK ("personalDataRetentionDays" > 0),
  ADD CONSTRAINT "Settings_quoteExpiryDays_positive" CHECK ("quoteExpiryDays" > 0),
  ADD CONSTRAINT "Settings_margins_nonnegative" CHECK ("fitMarginCm" >= 0 AND "requestGroupMarginCm" >= 0);

-- ─────────────────────────────────────────────────────────────
-- 2. Measurement template lock
--    Once any outfit uses a template, its field list cannot change.
--    The app creates a new version instead (src/lib/collection/templates.ts).
-- ─────────────────────────────────────────────────────────────

CREATE FUNCTION huza_template_fields_locked() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."fields" IS DISTINCT FROM OLD."fields"
     AND EXISTS (SELECT 1 FROM "Outfit" WHERE "templateId" = OLD."id") THEN
    RAISE EXCEPTION 'Measurement template % is used by outfits: create a new version instead of changing its fields', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "MeasurementTemplate_fields_locked"
  BEFORE UPDATE OF "fields" ON "MeasurementTemplate"
  FOR EACH ROW EXECUTE FUNCTION huza_template_fields_locked();

-- An outfit cannot switch template while it has measurement sets, because the
-- sets' measurements were entered against the old field list.
CREATE FUNCTION huza_outfit_template_locked() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."templateId" IS DISTINCT FROM OLD."templateId"
     AND EXISTS (SELECT 1 FROM "MeasurementSet" WHERE "outfitId" = OLD."id") THEN
    RAISE EXCEPTION 'Outfit % has measurement sets: its measurement template cannot change', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Outfit_template_locked"
  BEFORE UPDATE OF "templateId" ON "Outfit"
  FOR EACH ROW EXECUTE FUNCTION huza_outfit_template_locked();

-- ─────────────────────────────────────────────────────────────
-- 3. Supabase Data API lockdown
--    Supabase exposes the public schema through its auto-generated REST
--    API to the "anon" and "authenticated" roles. This app never uses that
--    API (Prisma connects as the table owner, which bypasses RLS), so:
--    - row-level security is ON with NO policies on every table: deny all;
--    - the anon/authenticated roles lose all table privileges.
--    RULE: every future migration that creates a table must also run
--    ALTER TABLE "<name>" ENABLE ROW LEVEL SECURITY;
-- ─────────────────────────────────────────────────────────────

DO $$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;

  -- These roles exist on Supabase but not on a plain local Postgres.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon';
    EXECUTE 'REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM authenticated';
    EXECUTE 'REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated';
  END IF;
END;
$$;
