-- Admin only: one role, one login.
--
-- 1. The four staff roles (director, tailor, sales, delivery) are removed.
--    "StaffUser" becomes "AdminUser". Accounts that were not directors are
--    switched off (they can no longer log in) but kept, because the audit
--    history refers to them and cannot be changed.
-- 2. People who used to have tailor, sales or delivery logins become
--    Employee RECORDS (same id, so existing delivery assignments still point
--    at the same person). Employees never log in.
-- 3. Deliveries are assigned to employees, not to login accounts.
-- 4. Refund tracking: "Order"."refundDueRwf".

-- ─── 2. Employees (before the role column is dropped) ───
CREATE TABLE "Employee" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "jobTitle" TEXT NOT NULL,
    "phone" TEXT,
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Employee_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Employee_active_name_idx" ON "Employee"("active", "name");

INSERT INTO "Employee" ("id", "name", "jobTitle", "active", "createdAt", "updatedAt")
SELECT "id", "name",
       CASE "role" WHEN 'TAILOR' THEN 'Tailor' WHEN 'SALES' THEN 'Sales' ELSE 'Delivery' END,
       "active", "createdAt", CURRENT_TIMESTAMP
FROM "StaffUser"
WHERE "role" <> 'DIRECTOR';

-- ─── 3. Deliveries point at employees ───
ALTER TABLE "Order" DROP CONSTRAINT "Order_assignedToId_fkey";
-- A delivery given to a director login has no employee record: unassign it.
UPDATE "Order" SET "assignedToId" = NULL
WHERE "assignedToId" IS NOT NULL AND "assignedToId" NOT IN (SELECT "id" FROM "Employee");
ALTER TABLE "Order" ADD CONSTRAINT "Order_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ─── 1. One admin role ───
UPDATE "StaffUser" SET "active" = false WHERE "role" <> 'DIRECTOR';
ALTER TABLE "StaffUser" DROP COLUMN "role";
DROP TYPE "StaffRole";
ALTER TABLE "StaffUser" RENAME TO "AdminUser";
ALTER TABLE "AdminUser" RENAME CONSTRAINT "StaffUser_pkey" TO "AdminUser_pkey";
ALTER INDEX "StaffUser_email_key" RENAME TO "AdminUser_email_key";

-- ─── 4. Refunds ───
ALTER TYPE "AuditAction" ADD VALUE 'REFUND_CLOSED';
ALTER TABLE "Order" ADD COLUMN "refundDueRwf" INTEGER NOT NULL DEFAULT 0;
-- Cancelled orders: money counted on the order, plus payments that arrived
-- after the cancellation, minus refunds already recorded.
UPDATE "Order" o SET "refundDueRwf" = GREATEST(0,
    o."amountPaidRwf"
  + COALESCE((SELECT SUM(p."amountRwf") FROM "Payment" p WHERE p."orderId" = o."id" AND p."status" = 'CANCELLED' AND p."kind" <> 'REFUND'), 0)
  - COALESCE((SELECT SUM(p."amountRwf") FROM "Payment" p WHERE p."orderId" = o."id" AND p."status" = 'SUCCEEDED' AND p."kind" = 'REFUND'), 0))
WHERE o."status" = 'CANCELLED';

-- ─────────────────────────────────────────────────────────────
-- Hand-written rules (keep in sync with prisma/schema.prisma)
-- ─────────────────────────────────────────────────────────────

-- Supabase Data API lockdown for the new table (rule from *_db_rules).
ALTER TABLE "Employee" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON "Employee" FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON "Employee" FROM authenticated';
  END IF;
END;
$$;

ALTER TABLE "Employee" ADD CONSTRAINT "Employee_text_lengths" CHECK (
  char_length("name") BETWEEN 1 AND 100 AND char_length("jobTitle") BETWEEN 1 AND 60
  AND ("phone" IS NULL OR char_length("phone") <= 20) AND ("notes" IS NULL OR char_length("notes") <= 500)
);
ALTER TABLE "Order" ADD CONSTRAINT "Order_refundDue_nonnegative" CHECK ("refundDueRwf" >= 0);
