import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { dbEnv } from "@/lib/env";

// One shared client per process. In development, Next.js reloads modules on
// every change, so the client is kept on globalThis to avoid opening a new
// connection pool each time.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export function db(): PrismaClient {
  if (!globalForPrisma.prisma) {
    // DATABASE_URL is the POOLED Supabase connection (Supavisor, port 6543).
    const adapter = new PrismaPg({ connectionString: dbEnv().DATABASE_URL });
    globalForPrisma.prisma = new PrismaClient({ adapter });
  }
  return globalForPrisma.prisma;
}

export type Tx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];
