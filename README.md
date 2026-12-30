# Huza Fashion

The Huza Fashion website. Clients browse Huza's Collection and order ready-made, made-to-measure or custom-design outfits **without an account**. Staff manage the Collection and orders in `/admin`.

**Stack:** Next.js 16 (App Router, TypeScript), Tailwind CSS 4, Prisma 7 on Supabase Postgres, Supabase Storage, and Auth.js v5 for staff login only. It's hosted on Vercel, but nothing in the code depends on Vercel.

## Setup

Requirements: Node.js 20.19 or newer, and a Supabase project.

```bash
npm install                 # also generates the Prisma client
cp .env.example .env        # then fill in the values (see comments in the file)
npm run db:deploy           # apply migrations to the database in DIRECT_URL
npm run db:seed             # base data + THE admin account (safe for production)
npm run db:seed:sample      # LOCAL database only: also sample outfits and delivery zones
npm run setup:storage       # create the two storage buckets with their limits
npm run dev                 # http://localhost:3000 — admin: /admin
```

In the Supabase dashboard, also **turn off the Data API** (Project Settings → Data API), or at least remove `public` from its exposed schemas. The app never uses it. The migrations already enable row-level security with no policies on every table, as a second lock.

### Commands

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build / server |
| `npm run typecheck` | TypeScript check |
| `npm run lint` | ESLint |
| `npm test` | Unit tests. Database tests also run when `TEST_DATABASE_URL` points at a local database |
| `npm run db:migrate` | Create a new migration after editing `prisma/schema.prisma` (development) |
| `npm run db:deploy` | Apply migrations (production) |
| `npm run db:seed` | Base data: settings, measurement templates, occasions, the admin account (only if none exists). Safe for production; only adds missing rows, never changes or deletes |
| `npm run admin:reset-2fa` | Lost phone: forgets the app, logs out every device, sets a new password and prints it with a one-time setup code |
| `npm run admin:setup-code` | A new one-time setup code (24 hours) for an admin who has not set up two-step login yet |
| `npm run db:seed:sample` | Base data + placeholder outfits and delivery zones. Refused unless the database is on this computer |

### Running the database tests locally

The tests **wipe the database** they run on, so they refuse anything that isn't `localhost`.

```bash
npx prisma dev -n huza-test -d                                   # local Postgres, prints a postgres://localhost URL
DIRECT_URL="<that url>" npx prisma migrate deploy
TEST_DATABASE_URL="<that url>" npm test
```

## Folder structure

```
prisma/
  schema.prisma          database design
  migrations/            *_init (generated) and *_db_rules (hand-written: CHECKs, triggers, RLS)
  seed.ts                placeholder outfits, templates, zones, settings, admin account
scripts/setup-storage.ts creates the Supabase buckets
src/
  app/(shop)/            client pages: Home, Collection, Outfit, Find my fit (Custom Order, Track in step 3)
  app/admin/             staff area (login and a placeholder dashboard)
  app/api/auth/          Auth.js
  app/api/cron/          daily and release-holds jobs
  app/api/uploads/       signed upload URLs for custom-design photos
  components/            shared UI; use-fit-profile.ts keeps Find-my-fit measurements in localStorage only
  lib/auth/              login, roles and permissions, requireStaff()
  lib/collection/        templates, cached public catalog (catalog.ts), fit matching (fit.ts)
  lib/orders/            tracking codes, stock holds and cancellation
  lib/privacy/purge.ts   personal-data deletion
  lib/payments/          provider interface (Flutterwave or Paypack plugs in here)
  lib/storage/           Supabase Storage wrapper, photo sanitising
  lib/jobs/              the daily maintenance job
  proxy.ts               redirects /admin to the login page when there is no session
tests/                   unit and database tests
```

## Privacy and data-deletion rules

The site has **no client accounts, profiles or order history per person**. Clients give only the details needed for one order.

### What is deleted and what is kept

The deletion job deletes a client's personal details once an order has been **delivered or cancelled** for `Settings.personalDataRetentionDays` (30 days by default; the admin can change it). A cancelled order whose client is still owed a refund keeps its details until the refund is recorded or settled.

| Deleted (personal data) | Kept permanently (for reports) |
|---|---|
| Name, phone, email, exact address, notes (`OrderPersonalData`) | Order, tracking code, type, status, dates |
| The client's own measurements (`OrderItemMeasurement`) | Outfit, measurement set, quantity, prices |
| Custom-design photos: the rows **and** the files (`CustomDesignPhoto`) | Amount paid, payment method, payments |
| | Delivery zone (not the address) |
| | Requested-measurement counts (anonymous) |

The rules behind this:

1. **Personal data lives only in the three tables above.** Every other table must stay free of names, phone numbers, emails, addresses and client measurements, so reports keep working after deletion.
2. **Any future table that holds contact details or other personal data must be added to the deletion job** in `src/lib/privacy/purge.ts`. Examples: notification logs, webhook logs, message queues, or payment-provider payloads. Prefer storing only the `orderId` in such tables. Don't store raw payment-provider payloads at all, because they often contain the payer's phone number.
3. **Files are deleted before rows.** If storage fails, the rows stay and the next run retries, so no file is ever orphaned.
4. **Requested measurements are anonymous counts** (`RequestedMeasurementGroup`). They aren't linked to any order or person, so the deletion job never touches them.
5. **Once the details are deleted, tracking stops working.** The tracking lookup needs the phone number, which is gone.

### Other privacy and safety rules

- **Tracking codes** (`HZ-XXXX-XXXX-XXXX`) are random, not sequential: about 59 bits of randomness. A lookup needs the code **plus** the order's phone number and is rate limited.
- **Rate limits** are stored in Postgres (`RateLimitBucket`) and cover the tracking lookup, staff login (per IP and per email) and upload URLs. Only HMAC hashes are stored, never a raw IP or email. Old rows are deleted daily.
- **Custom-design photos** are uploaded to a **private** bucket through one-time signed upload URLs. The bucket limits files to JPEG, PNG, WebP or HEIC, up to 10 MB. On submit, each photo's real type is checked from its bytes. It is then re-encoded to WebP at most 2000 px, which strips all EXIF, GPS, XMP and IPTC metadata, and the original is deleted. Abandoned uploads are deleted after one hour. Staff see photos only through signed links that expire after a few minutes.
- **One login: the admin.** There are no staff roles. Every admin page, route and server action calls `requireAdmin()` (`src/lib/auth/admin.ts`) on the server; the proxy is only a first gate. Employees are records kept by the admin (Personnel), not logins.
- **Two-step login is mandatory.** After the password, the admin types a code from an authenticator app (set up at the first login, which also needs a one-time **setup code** printed by the seed, `npm run admin:setup-code` or `npm run admin:reset-2fa`, so the password alone can never link a phone) or a one-time recovery code. `requireAdmin()` checks both steps, so nothing in `/admin` opens with the password alone. The app's secret is encrypted with a key made from `AUTH_SECRET`. Lost phone and no recovery codes, or `AUTH_SECRET` changed: run `npm run admin:reset-2fa` with `.env` pointing at that database, then log in with the new password and the setup code it prints to set it up again. **Log out** ends the session on every device.
- **Design photos** are served only through `/admin/design-photos/[id]` after the admin login is checked: there is no shareable link.
- **The Supabase Data API is locked down.** Every table has row-level security on, with no policies. **Every new migration that creates a table must also run `ALTER TABLE "<name>" ENABLE ROW LEVEL SECURITY;`**. A test checks this.

## Stock rules

- A ready-made order **reserves** stock straight away. A single conditional `UPDATE ... WHERE stockAvailable >= quantity` makes this race-safe, so two clients can never buy the last piece. A database CHECK keeps stock from going below 0.
- An unconfirmed hold expires after `Settings.stockHoldHours` (48 h by default). When a hold expires, the order is cancelled and the stock goes back on sale.
- Payment, or staff confirming a cash-on-delivery order, makes the hold **confirmed**, and it no longer expires.
- **Any cancellation** returns the stock of **every** reservation on the order, held or confirmed, in one transaction. That includes staff cancelling, a cash order refused at the door, an expired quote or an expired hold. Cancelling twice does nothing the second time. Delivered orders can't be cancelled.
- **Measurement templates are locked** once an outfit uses them. A database trigger enforces this. Changing a template's fields creates a new version, and an outfit can't switch template while it has measurement sets.

## Scheduled jobs

These are plain URLs protected by `Authorization: Bearer $CRON_SECRET`, so any scheduler can call them.

| Route | Does | Schedule |
|---|---|---|
| `/api/cron/daily` | Releases expired holds, expires unaccepted quotes, deletes personal data, deletes abandoned uploads and old rate-limit rows | Daily |
| `/api/cron/release-holds` | Releases expired holds only | Daily on Vercel Hobby. Every 15–60 min on Pro or another scheduler |

`vercel.json` sets these up on Vercel. Holds are also released on demand for a set before it is shown or sold, so stock isn't stuck between runs.

## Hosting

**Free plans only** (owner decision): staging runs on Vercel Hobby. Hobby **doesn't allow commercial use**, so the live shop goes on a free host that does (Netlify Free; `netlify.toml` is ready). See **docs/PRODUCTION.md** for the free architecture, its limits and the free answer to each. Free backups: `npm run backup`. The app stays portable: it uses no Vercel KV, Blob, Edge Config or other Vercel-only features. Rate limiting uses Postgres, files use Supabase Storage, and cron jobs are plain URLs. Any Node.js host that runs `next start` works.

### Deploying (first time)

The build reads the Collection from the database, so the database must be ready **before** the first deploy.

1. In Supabase: create the project, then turn off the Data API (see Setup).
2. On your computer, with `.env` pointing at that Supabase project: `npm run db:deploy`, `npm run db:seed` (base data only, no fake outfits), `npm run setup:storage`. Never run `npm run db:migrate` or `db:seed:sample` against Supabase.
3. In Vercel → Project → Settings → Environment Variables, add `DATABASE_URL` (pooled, port 6543), `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `AUTH_SECRET`, `CRON_SECRET` and `APP_URL` (the site's public address, used in messages). `DIRECT_URL` is only needed where migrations run. Optional message keys (`RESEND_API_KEY`, `EMAIL_FROM`, `WHATSAPP_*`) switch email and WhatsApp on; without them no messages are sent.
4. Deploy. After every later change to `prisma/schema.prisma`, run `npm run db:deploy` **before** pushing.
5. Log in at `/admin` and set up two-step login straight away with the setup code the seed printed (expired? `npm run admin:setup-code`). Online orders start **closed**. In **Settings**, add the real delivery zones and fees, the payment methods (cash on delivery, and/or the shop's MTN MoMo number with its registered name) and the shop's phone or WhatsApp. In **Collection**, add and publish outfits. Then press **Open online orders**: it refuses until all of these are in place.

## Still to decide (from the planning brief)

- Online payment provider. **Launch decision (2026-12-20): none.** Clients pay cash on delivery or by manual MTN MoMo (they send the transaction ID; the admin checks it). The interface for a later provider is in `src/lib/payments/types.ts`.
- Delivery zones and fees. Only the sample seed has placeholders; production starts with none.
- The measurements used for each outfit type. The seed templates are placeholders, editable as new versions.
- **Body or garment measurements.** The site tells clients to measure their BODY (lengths: to where the garment should end), and the size table says each size lists the body measurements it is made for. Huza must enter ready sizes the same way, or "fits you" will be wrong. To confirm with Huza; the wording is in `src/lib/collection/measure-hints.ts` and `src/app/(shop)/find-my-fit/fit-form.tsx`.
- Which proposed features to keep.
