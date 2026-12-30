-- Contact page messages. Personal data: deleted by the daily job after
-- Settings.personalDataRetentionDays (src/lib/contact/messages.ts).
CREATE TABLE "ContactMessage" (
    "id" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "trackingCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "handledAt" TIMESTAMP(3),

    CONSTRAINT "ContactMessage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ContactMessage_handledAt_createdAt_idx" ON "ContactMessage"("handledAt", "createdAt");
CREATE INDEX "ContactMessage_createdAt_idx" ON "ContactMessage"("createdAt");

ALTER TABLE "ContactMessage"
  ADD CONSTRAINT "ContactMessage_topic_known" CHECK ("topic" IN ('outfit', 'order', 'custom', 'other')),
  ADD CONSTRAINT "ContactMessage_name_length" CHECK (char_length("name") BETWEEN 2 AND 80),
  ADD CONSTRAINT "ContactMessage_phone_format" CHECK ("phone" ~ '^\+[1-9][0-9]{6,14}$'),
  ADD CONSTRAINT "ContactMessage_message_length" CHECK (char_length("message") BETWEEN 5 AND 1000),
  ADD CONSTRAINT "ContactMessage_trackingCode_format" CHECK ("trackingCode" IS NULL OR "trackingCode" ~ '^HZ-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$');

-- Same protection as every other table: no access through Supabase's public API.
ALTER TABLE "ContactMessage" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON "ContactMessage" FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON "ContactMessage" FROM authenticated';
  END IF;
END $$;
