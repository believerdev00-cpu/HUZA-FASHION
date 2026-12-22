# HUZA FASHION — production plan

Status (2026-12-22): **not started.** Nothing in this document has been created
or bought. Every step marked **[approval]** waits for the owner's written OK.
Staging (`huza-fashion-staging` on Vercel, Supabase `huza-staging`) stays as
it is, for testing changes before they reach production.

## 1. What production is

| | Staging (exists) | Production (to create) |
|---|---|---|
| Vercel project | `huza-fashion-staging` | a NEW project, e.g. `huza-fashion` |
| Address | huzafashion.vercel.app, huza-fashion-staging.vercel.app | the production project's own address, or Huza's domain |
| Database + storage | Supabase `huza-staging` | a NEW Supabase project, e.g. `huza-production` |
| Code | branch `ui-refresh`, deployed from the PC | branch `main`, deployed by Vercel from GitHub |
| Data | test orders, TEST zone/outfit/employee | **empty**: no staging data is ever copied |

Before production is created, the address huzafashion.vercel.app should move
to the production project, or staging gets a clearly named address only
(e.g. huza-fashion-staging.vercel.app). **[approval]**

## 2. Decisions and costs that need the owner

1. **Vercel Pro** — Vercel Hobby forbids commercial use. Pro is a monthly
   subscription per team member (check the current price on vercel.com).
   **[approval]**
2. **Supabase plan for production** — the free plan pauses projects after a
   week without activity and keeps no backups you can restore yourself. The
   Pro plan (monthly, per project) has daily backups and no pausing.
   Recommended for a shop taking orders. **[approval]**
3. **Domain (optional)** — e.g. `huzafashion.rw`. Needed for emails to
   clients (Resend must verify the sending domain). Yearly fee. **[approval]**
4. **Email** — a free Resend account is enough for admin alerts (see §6).
5. **WhatsApp (optional)** — Meta WhatsApp Business account, a phone number
   and an approved message template. Meta charges per conversation.
   **[approval]**

## 3. Environment variables (production project)

Mark every secret as **Sensitive** in Vercel. Never reuse a staging value:
each secret is generated fresh for production.

| Name | Needed | Where it comes from |
|---|---|---|
| `DATABASE_URL` | yes | production Supabase, pooled (port 6543), login `huza_app.<ref>` |
| `SUPABASE_URL` | yes | production Supabase → Project settings → API |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | same page; server only |
| `AUTH_SECRET` | yes | new random value, 32+ characters |
| `CRON_SECRET` | yes | new random value, 32+ characters |
| `APP_URL` | yes | the production address (used in message links) |
| `RESEND_API_KEY` + `EMAIL_FROM` | for email | §6 |
| `WHATSAPP_ACCESS_TOKEN` + `WHATSAPP_PHONE_NUMBER_ID` (+ `WHATSAPP_TEMPLATE_NAME`, `WHATSAPP_TEMPLATE_LANGUAGE`) | for WhatsApp | Meta |
| `DIRECT_URL` | **not** in Vercel | only on the computer that runs migrations (port 5432) |

Must **not** be set in production: `STORAGE_DRIVER=local-dev`,
`DATABASE_POOL_MAX=1`, `NOTIFY_LOG`, `SEED_ADMIN_PASSWORD` (remove after the
first seed). `npx tsx scripts/check-env.ts --production` checks all of this.

## 4. Database

1. Create the Supabase project (EU region, like staging). **[approval]**
2. Turn **off** the Data API (Project settings → API). The app never uses it,
   and every table is also locked by row-level security.
3. Create the separate login `huza_app` (LOGIN, NOINHERIT; `USAGE, CREATE` on
   schema `public`; `CREATE` on database `postgres`), as on staging. The app
   connects only with it.
4. From the computer, with `.env` pointing at production:
   `npm run db:deploy` (applies all 13 migrations, from `20261118000000_init`
   to `20261226000000_settings_alert_email`), then `npm run db:seed`
   (**base data only** — never `db:seed:sample`, never `db:migrate`).
5. Check: every table has row-level security on and the `anon` and
   `authenticated` roles have no rights (the query used for staging is in the
   staging verification notes).

Later changes: run `npm run db:deploy` against production **before** the code
that needs them is deployed. Migrations only add; none deletes data.

## 5. Storage

`npm run setup:storage` creates two buckets:
- `outfits` — **public** (outfit photos for the Collection);
- `custom-designs` — **private** (clients' design photos; opened only through
  the admin, and deleted with the client's details).

Check after setup: a design photo's public link must be refused (HTTP 400).

## 6. Email alerts

The code is ready. Admin alerts go to Settings → "Send admin alerts to".
- **Without a domain:** create the Resend account **with the alert address**
  (huzafashion6@gmail.com), create an API key ("Sending access"), set
  `EMAIL_FROM="HUZA FASHION <onboarding@resend.dev>"`. Resend's test sender
  only reaches the account owner, so the site then emails **admin alerts
  only**.
- **With a domain:** verify it in Resend, set
  `EMAIL_FROM="HUZA FASHION <orders@<domain>>"`; clients get emails too.
- Prove it with Admin → Settings → **Send a test alert**: it sends one real
  email and shows Resend's answer.

## 7. Security checklist (all verified on staging 2026-12-22)

- [ ] Data API off; row-level security on every table; no rights for `anon`/`authenticated`.
- [ ] Private bucket for design photos; public link refused.
- [ ] No secret in the public JavaScript (scan the built files).
- [ ] Security headers (HSTS, frame denial, nosniff, referrer and permissions policies).
- [ ] `/api/cron/*` answers 401 without `CRON_SECRET`; admin pages redirect to login.
- [ ] Admin: strong password, then **two-step login set up at first login**
      (until then, whoever has the password could set it up), recovery codes
      stored offline.
- [ ] Orders stay **closed** until real zones, fees, payment details and
      outfits are entered (the Open button refuses until they are).

## 8. Backups and privacy

- Supabase Pro: daily backups. Free: take a manual dump before every
  migration (`pg_dump` with `DIRECT_URL`) and keep it encrypted, offline.
- Backups contain client details until they age out. Keep few, delete old
  ones: client details are promised to be deleted after the privacy period.

## 9. Vercel settings

- Git-connected to `believerdev00-cpu/HUZA-FASHION`, production branch `main`.
- Framework: Next.js (also set in `vercel.json`). Node.js: same as staging (26.x).
- Cron jobs from `vercel.json`: daily job 01:00 UTC, stock-hold release 01:30 UTC.
- Environment variables only in the **Production** environment; previews of
  other branches must not get production secrets.
- Rollback: Vercel's "Instant rollback" to the previous deployment. The
  database is not rolled back (migrations only add).

## 10. Launch order

1. Owner approves §2 (plans, domain). **[approval]**
2. Merge `ui-refresh` into `main` through a pull request after review. **[approval]**
3. Create the Supabase production project and do §4–§5.
4. Create the Vercel production project, add §3 variables, link the domain.
5. Deploy; run the checks in §7 on the live production site.
6. Owner logs in, sets up two-step login, changes the password, enters real
   zones, fees, payment details, contact details, map link and outfits.
7. Send a test alert (§6), place one real test order, cancel it.
8. Owner opens online orders. **[approval]**
