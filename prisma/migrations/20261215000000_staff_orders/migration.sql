-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AuditAction" ADD VALUE 'QUOTE_DECLINED';
ALTER TYPE "AuditAction" ADD VALUE 'NOTE_ADDED';
ALTER TYPE "AuditAction" ADD VALUE 'REFUND_RECORDED';

-- AlterEnum
ALTER TYPE "CancelReason" ADD VALUE 'QUOTE_DECLINED';

-- CreateTable
CREATE TABLE "StaffNote" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StaffNote_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StaffNote_orderId_createdAt_idx" ON "StaffNote"("orderId", "createdAt");

-- AddForeignKey
ALTER TABLE "StaffNote" ADD CONSTRAINT "StaffNote_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffNote" ADD CONSTRAINT "StaffNote_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "StaffUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ─────────────────────────────────────────────────────────────
-- Hand-written rules (keep in sync with prisma/schema.prisma)
-- ─────────────────────────────────────────────────────────────

-- 1. Supabase Data API lockdown for the new table (rule from *_db_rules).
ALTER TABLE "StaffNote" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON "StaffNote" FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON "StaffNote" FROM authenticated';
  END IF;
END;
$$;

-- 2. Notes are short.
ALTER TABLE "StaffNote" ADD CONSTRAINT "StaffNote_text_length" CHECK (char_length("text") BETWEEN 1 AND 1000);
