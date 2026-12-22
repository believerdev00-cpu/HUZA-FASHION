// Checks the environment before a deploy WITHOUT printing any value.
// Usage:  npx tsx scripts/check-env.ts            (reads .env if present)
//         npx tsx scripts/check-env.ts --production   (also refuses local/test values)
// Prints each variable's name and OK / MISSING / a reason; exits 1 on any problem.
import "dotenv/config";

const production = process.argv.includes("--production");
type Check = { name: string; required: boolean; test?: (v: string) => string | null };

const isUrl = (v: string) => {
  try {
    return new URL(v);
  } catch {
    return null;
  }
};
const localHost = (host: string) => /^(localhost|127\.|0\.0\.0\.0|\[?::1\]?)/.test(host);

const checks: Check[] = [
  {
    name: "DATABASE_URL",
    required: true,
    test: (v) => {
      const u = isUrl(v);
      if (!u || !/^postgres(ql)?:$/.test(u.protocol)) return "not a postgres URL";
      if (production && localHost(u.hostname)) return "points at this computer, not the hosted database";
      if (production && u.port !== "6543") return "should be the POOLED connection (port 6543) for the website";
      return null;
    },
  },
  {
    name: "DIRECT_URL",
    required: false,
    test: (v) => (isUrl(v) && /^postgres(ql)?:$/.test(isUrl(v)!.protocol) ? null : "not a postgres URL"),
  },
  {
    name: "SUPABASE_URL",
    required: true,
    test: (v) => (isUrl(v)?.protocol === "https:" ? null : "must be the https://<project>.supabase.co address"),
  },
  { name: "SUPABASE_SERVICE_ROLE_KEY", required: true, test: (v) => (v.length >= 20 ? null : "looks too short") },
  { name: "AUTH_SECRET", required: true, test: (v) => (v.length >= 32 ? null : "must be at least 32 characters") },
  { name: "CRON_SECRET", required: true, test: (v) => (v.length >= 32 ? null : "must be at least 32 characters") },
  {
    name: "APP_URL",
    required: production,
    test: (v) => {
      const u = isUrl(v);
      if (!u) return "not a URL";
      if (production && (u.protocol !== "https:" || localHost(u.hostname))) return "must be the public https:// address";
      return null;
    },
  },
  { name: "STORAGE_DRIVER", required: false, test: (v) => (production && v === "local-dev" ? "local-dev storage cannot run in production" : null) },
  { name: "DATABASE_POOL_MAX", required: false, test: (v) => (production && v === "1" ? "remove it in production (1 is for the local test database)" : null) },
  { name: "NOTIFY_LOG", required: false, test: () => (production ? "remove it in production" : null) },
  { name: "SEED_ADMIN_PASSWORD", required: false, test: () => (production ? "remove it from the hosted settings after seeding" : null) },
  { name: "RESEND_API_KEY", required: false },
  { name: "EMAIL_FROM", required: false },
  { name: "WHATSAPP_ACCESS_TOKEN", required: false },
  { name: "WHATSAPP_PHONE_NUMBER_ID", required: false },
];

let problems = 0;
for (const c of checks) {
  const v = process.env[c.name];
  if (!v) {
    if (c.required) problems++;
    console.log(`${c.required ? "MISSING " : "unset   "} ${c.name}`);
    continue;
  }
  const why = c.test?.(v) ?? null;
  if (why) problems++;
  console.log(`${why ? "PROBLEM " : "OK      "} ${c.name}${why ? `: ${why}` : ""}`);
}
const email = Boolean(process.env.RESEND_API_KEY) === Boolean(process.env.EMAIL_FROM);
const wa = Boolean(process.env.WHATSAPP_ACCESS_TOKEN) === Boolean(process.env.WHATSAPP_PHONE_NUMBER_ID);
if (!email) {
  problems++;
  console.log("PROBLEM  email needs both RESEND_API_KEY and EMAIL_FROM");
}
if (email && /@resend\.dev\s*>?\s*$/i.test(process.env.EMAIL_FROM ?? "")) {
  console.log("NOTE     EMAIL_FROM is Resend's test sender: only admin alerts are emailed (clients need Huza's own verified domain)");
}
if (!wa) {
  problems++;
  console.log("PROBLEM  WhatsApp needs both WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID");
}
console.log(problems ? `\n${problems} problem(s).` : "\nAll good.");
process.exit(problems ? 1 : 0);
