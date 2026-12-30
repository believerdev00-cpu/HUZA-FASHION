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
    // Optional DATABASE_POOL_MAX caps the connections per process. Unset =
    // node-postgres' default (10). Set to 1 for the local `prisma dev`
    // database, which serves one connection at a time; queries then queue.
    const max = Number(process.env.DATABASE_POOL_MAX);
    const adapter = new PrismaPg({
      connectionString: dbEnv().DATABASE_URL,
      ...(Number.isInteger(max) && max > 0 ? { max } : {}),
    });
    globalForPrisma.prisma = new PrismaClient({ adapter });
  }
  return globalForPrisma.prisma;
}

export type Tx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];
