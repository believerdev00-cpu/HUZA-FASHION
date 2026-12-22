# HUZA FASHION — free production plan

**Rule (owner, 2026-12-22): free plans only.** No paid plan, trial, domain,
subscription or payment details, ever. Every service below is used on its
free tier. Status: production is **not created yet**; creating it needs the
owner's explicit go-ahead.

## 1. Free architecture

| Part | Staging (exists) | Production (to create, free) |
|---|---|---|
| Hosting | Vercel **Hobby** — `huza-fashion-staging` | **Netlify Free** (allows commercial sites; see §2) |
| Address | huza-fashion-staging.vercel.app (+ huzafashion.vercel.app) | `<name>.netlify.app` — free, no domain |
| Database + photo storage | Supabase **Free** `huza-staging` | a second Supabase **Free** project `huza-production` |
| Admin alerts by email | Resend **Free** (test sender) | same Resend Free account |
| Client updates | tracking page + "Send this update on WhatsApp" button | same |
| Payments | cash on delivery, manual MTN MoMo | same (no payment provider fees) |
| Backups | `npm run backup` on the owner's PC | same |
| Code | branch `ui-refresh` | branch `main` (after review) |
| Data | test orders | **empty** — staging data is never copied |

Free limits that matter (check the providers' pages; they change):
Vercel Hobby ~5,000 image transformations/month; Supabase Free 500 MB
database, 1 GB files, 5 GB egress/month, 2 active projects, pauses after 7
days of low activity, no restorable backups; Resend Free 100 emails/day,
3,000/month; Netlify Free a monthly credit allowance, sites pause when it is
used up.

## 2. Limits and the free answer to each

1. **Vercel Hobby is for non-commercial use only.** A shop is commercial, so
   production must not run on Vercel Hobby. Free answer: **Netlify Free**,
   whose terms allow commercial sites and which supports Next.js 16. The app
   is portable (no Vercel-only features); `netlify.toml` and
   `netlify/functions/cron-*.ts` (the two daily jobs) are ready. Staging can
   stay on Vercel Hobby: it is a test site, not the shop. *Untested on
   Netlify until a free Netlify site exists.*
2. **WhatsApp Business messages cost money** (Meta bills business-started
   messages). Automatic WhatsApp stays **off**. Free answer: on each order
   the admin presses **"Send this update on WhatsApp"**; it opens the admin's
   own WhatsApp with the update written out. Clients can also always follow
   their order on the tracking page and chat via the site's WhatsApp links.
3. **Emails to clients need a domain** (paid). Off. Free answer: as above.
   Admin alerts still work for free with Resend's test sender (§5).
4. **Supabase Free keeps no restorable backups.** Free answer:
   `npm run backup` saves settings, zones, employees, templates, outfits with
   photos, orders (without client details), payments and the audit log to
   `backups/<date>/` on the owner's PC. Run it weekly and after adding
   outfits. Client personal data is left out on purpose (it is deleted after
   30 days and must not live on a computer).
5. **Supabase Free pauses after 7 days of low activity.** The daily job
   (01:00 UTC) reads and writes the database every day, which keeps it
   active. If it is ever paused, Supabase emails a warning first and the
   project can be restored for free from the dashboard; the site is down
   until then.
6. **Supabase Free allows 2 active projects** (per owner). Staging +
   production use both. If another project already uses a free slot on the
   same Supabase account, pause the staging project before creating
   production (it can be restored for free later), or delete staging after
   launch.
7. **Image budget.** WebP only, 3 widths, 31-day cache (`next.config.ts`).
   Each photo is fetched from Supabase once, then served from the host's
   cache, which also protects the 5 GB Supabase egress.
8. **No custom domain.** The free `netlify.app` (or `vercel.app`) address is
   used. Everything works on it, including tracking links in messages.

## 3. Environment variables (production site)

Mark every secret as secret/sensitive in the host. Never reuse a staging
value: generate fresh ones for production.

| Name | Needed | Where it comes from |
|---|---|---|
| `DATABASE_URL` | yes | production Supabase, pooled (port 6543), login `huza_app.<ref>` |
| `SUPABASE_URL` | yes | production Supabase → Project settings → API |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | same page; server only |
| `AUTH_SECRET` | yes | new random value, 32+ characters |
| `CRON_SECRET` | yes | new random value, 32+ characters |
| `APP_URL` | yes | the production address |
| `RESEND_API_KEY` | for alerts | Resend Free account created with the alert address |
| `EMAIL_FROM` | for alerts | `HUZA FASHION <onboarding@resend.dev>` |
| `DIRECT_URL` | **not** on the host | only on the computer that runs migrations |

Must **not** be set in production: `STORAGE_DRIVER=local-dev`,
`DATABASE_POOL_MAX=1`, `NOTIFY_LOG`, `SEED_ADMIN_PASSWORD`, and the
`WHATSAPP_*` keys (paid). `npx tsx scripts/check-env.ts --production` checks.

## 4. Database (Supabase Free)

1. Create the free project (EU region, like staging). **[owner go-ahead]**
2. Turn **off** the Data API (Project settings → API).
3. Create the separate login `huza_app` (as on staging).
4. With `.env` pointing at production: `npm run db:deploy` (all 13
   migrations), `npm run db:seed` (base data only — never `db:seed:sample`,
   never `db:migrate`), `npm run setup:storage`.
5. Check: row-level security on every table; `anon`/`authenticated` have no
   rights; a design photo's public link is refused.

## 5. Email alerts (Resend Free)

Owner creates the free Resend account **with huzafashion6@gmail.com** and an
API key ("Sending access"), and enters it in the host's environment settings
(never in chat). With `EMAIL_FROM` on the test sender the site emails only the
admin. Proof: Admin → Settings → **Send a test alert**. No card is needed.

## 6. Security (same on free plans)

Free tiers keep the same protections: HTTPS, row-level security, private
photo bucket, server-only secrets, security headers, protected job URLs,
admin password + two-step login, rate limits in the database. What free
plans lack: support guarantees, uptime promises and provider backups (§2.4).

## 7. Launch order (all free)

1. Owner says go. **[owner go-ahead]**
2. Merge `ui-refresh` into `main` after review. **[owner go-ahead]**
3. Free Supabase production project: §4.
4. Free Netlify site from the GitHub repo (branch `main`), variables §3.
5. Deploy, then run the staging checks against the production address.
6. Owner: two-step login, new password, real zones/fees/payment details,
   outfits, contact details and map link; Send a test alert.
7. First `npm run backup` against production.
8. Owner opens online orders. **[owner go-ahead]**
