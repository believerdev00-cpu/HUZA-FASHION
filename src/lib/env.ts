import { z } from "zod";

// Environment variables are checked the first time a feature needs them, not
// at import time. That keeps `next build` working without secrets, but a
// missing or invalid value still fails loudly with a clear message.

function load<T extends z.ZodRawShape>(name: string, shape: T) {
  let cached: z.infer<z.ZodObject<T>> | undefined;
  return (): z.infer<z.ZodObject<T>> => {
    if (cached) return cached;
    const result = z.object(shape).safeParse(process.env);
    if (!result.success) {
      throw new Error(
        `Missing or invalid environment variables for ${name}. See .env.example.\n` +
          z.prettifyError(result.error),
      );
    }
    cached = result.data;
    return cached;
  };
}

export const dbEnv = load("database", {
  DATABASE_URL: z.url(),
});

export const authEnv = load("staff login", {
  AUTH_SECRET: z.string().min(32, "AUTH_SECRET must be at least 32 characters"),
});

export const storageEnv = load("photo storage", {
  SUPABASE_URL: z.url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
});

export const cronEnv = load("scheduled jobs", {
  CRON_SECRET: z.string().min(32, "CRON_SECRET must be at least 32 characters"),
});
