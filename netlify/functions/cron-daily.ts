// Netlify (free plan) version of the Vercel cron in vercel.json: calls the
// app's own job URL once a day with CRON_SECRET. Only used if the site is
// hosted on Netlify; Vercel ignores this folder. See docs/PRODUCTION.md.
export default async function run(): Promise<void> {
  const base = (process.env.URL ?? process.env.APP_URL ?? "").replace(/\/+$/, "");
  const res = await fetch(`${base}/api/cron/daily`, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
  console.log("cron daily:", res.status);
}

export const config = { schedule: "0 1 * * *" };
