import { createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { authEnv } from "@/lib/env";

// DEVELOPMENT ONLY: a stand-in for Supabase Storage that keeps files in
// ./.dev-storage (git-ignored), so the custom-design photo flow can be
// tested on a computer without Supabase. Enabled only with
// STORAGE_DRIVER=local-dev, and it REFUSES to run when NODE_ENV is
// "production". It implements only the calls src/lib/storage uses.

export function isLocalDevStorage(): boolean {
  if (process.env.STORAGE_DRIVER !== "local-dev") return false;
  if (process.env.NODE_ENV === "production") {
    throw new Error("STORAGE_DRIVER=local-dev is for development only and cannot run in production.");
  }
  return true;
}

const ROOT = resolve(process.cwd(), ".dev-storage");

export function localFilePath(bucket: string, path: string): string {
  if (!/^[a-z0-9-]+$/.test(bucket) || path.includes("..") || path.startsWith("/")) throw new Error("Bad storage path");
  const full = resolve(ROOT, bucket, path);
  if (!full.startsWith(ROOT + sep)) throw new Error("Bad storage path");
  return full;
}

export function signLocal(purpose: "upload" | "view", bucket: string, path: string, exp: number): string {
  return createHmac("sha256", authEnv().AUTH_SECRET).update(`dev-storage:${purpose}:${bucket}:${path}:${exp}`).digest("base64url");
}

export function checkLocalSignature(purpose: "upload" | "view", bucket: string, path: string, exp: string, sig: string): boolean {
  if (!/^\d+$/.test(exp) || Number(exp) * 1000 < Date.now()) return false;
  const expected = Buffer.from(signLocal(purpose, bucket, path, Number(exp)));
  const given = Buffer.from(sig);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function url(op: "upload" | "view", bucket: string, path: string, seconds: number) {
  const exp = Math.floor(Date.now() / 1000) + seconds;
  const q = new URLSearchParams({ bucket, path, exp: String(exp), sig: signLocal(op, bucket, path, exp) });
  return `/api/dev-storage/${op}?${q}`;
}

type Result<T> = Promise<{ data: T; error: null } | { data: null; error: { message: string } }>;
const ok = <T,>(data: T) => ({ data, error: null }) as const;
const fail = (e: unknown) => ({ data: null, error: { message: e instanceof Error ? e.message : String(e) } }) as const;

export const localDevStorage = {
  from(bucket: string) {
    return {
      async upload(path: string, body: Buffer, opts?: { upsert?: boolean }): Result<{ path: string }> {
        try {
          const file = localFilePath(bucket, path);
          if (!opts?.upsert && (await stat(file).catch(() => null))) throw new Error("The resource already exists");
          await mkdir(dirname(file), { recursive: true });
          await writeFile(file, body);
          return ok({ path });
        } catch (e) {
          return fail(e);
        }
      },
      async download(path: string): Result<Blob> {
        try {
          return ok(new Blob([await readFile(localFilePath(bucket, path))]));
        } catch (e) {
          return fail(e);
        }
      },
      async remove(paths: string[]): Result<{ name: string }[]> {
        try {
          for (const p of paths) await rm(localFilePath(bucket, p), { force: true });
          return ok(paths.map((name) => ({ name })));
        } catch (e) {
          return fail(e);
        }
      },
      async createSignedUrl(path: string, seconds: number): Result<{ signedUrl: string }> {
        return ok({ signedUrl: url("view", bucket, path, seconds) });
      },
      async createSignedUploadUrl(path: string): Result<{ path: string; token: string; signedUrl: string }> {
        const signedUrl = url("upload", bucket, path, 2 * 60 * 60);
        return ok({ path, token: new URL(signedUrl, "http://x").searchParams.get("sig")!, signedUrl });
      },
      async list(prefix: string): Result<{ id: string; name: string; created_at: string }[]> {
        try {
          const dir = localFilePath(bucket, prefix);
          const names = await readdir(dir).catch(() => [] as string[]);
          const out = [];
          for (const name of names) {
            const s = await stat(join(dir, name));
            out.push({ id: name, name, created_at: s.birthtime.toISOString() });
          }
          return ok(out);
        } catch (e) {
          return fail(e);
        }
      },
    };
  },
};
