-- Dedicated audit event for MoMo money found after its order was cancelled
-- (recorded, not counted toward the order, refund arranged by hand).
-- Additive only: existing rows and values are untouched.
ALTER TYPE "AuditAction" ADD VALUE 'PAYMENT_RECEIVED_AFTER_CANCEL';
