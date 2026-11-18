// Prisma CLI configuration (migrations, seed, generate).
// Prisma 7 does not load .env by itself, so dotenv does it here.
import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    // Migrations use the DIRECT (non-pooled) Supabase connection.
    // Left undefined when not set, so `prisma generate` still works in CI
    // and on Vercel builds without database access.
    url: process.env.DIRECT_URL,
  },
});
