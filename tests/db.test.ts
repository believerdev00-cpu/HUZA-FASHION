// Database tests for stock holds, cancellation, template locks, personal-data
// deletion and rate limiting. They run only when TEST_DATABASE_URL points at
// a LOCAL, disposable database — they delete everything in it. Any other
// database is refused with an error (see src/lib/local-db-guard.ts). Example:
//
//   npx prisma dev -n huza-test -d          (prints a postgres://localhost URL)
//   DIRECT_URL=<that url> npx prisma migrate deploy
//   TEST_DATABASE_URL=<that url> npm test
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { refuseNonLocalUrl, refuseNonLoopbackServer } from "@/lib/local-db-guard";

const url = process.env.TEST_DATABASE_URL;
if (url) {
  const refused = refuseNonLocalUrl(url);
  // Throw instead of skipping: a wrong URL must fail loudly, never pass quietly.
  if (refused) throw new Error(`Refusing to run the database tests: ${refused}. They erase every table.`);
}

describe("database rules", { skip: !url && "set TEST_DATABASE_URL to a local database to run" }, () => {
  // Loaded lazily so the unit tests run without a database.
  let m: Awaited<ReturnType<typeof load>>;
  async function load() {
    process.env.DATABASE_URL = url;
    process.env.AUTH_SECRET ??= "test-secret-test-secret-test-secret-123";
    return {
      ...(await import("@/lib/db")),
      ...(await import("@/lib/orders/stock")),
      ...(await import("@/lib/orders/tracking-code")),
      ...(await import("@/lib/collection/templates")),
      ...(await import("@/lib/privacy/purge")),
      ...(await import("@/lib/jobs/daily")),
      ...(await import("@/lib/rate-limit")),
    };
  }

  const DAY = 24 * 60 * 60 * 1000;
  let templateId: string;
  let outfitId: string;
  let serverVerifiedLocal = false;

  before(async () => {
    m = await load();
    // Second lock, before anything is erased: ask Postgres where it really is.
    const [row] = await m.db().$queryRaw<{ addr: string | null }[]>`SELECT inet_server_addr()::text AS addr`;
    const refused = refuseNonLoopbackServer(row?.addr ?? null);
    if (refused) {
      await m.db().$disconnect();
      throw new Error(`Refusing to run the database tests: ${refused}. They erase every table.`);
    }
    serverVerifiedLocal = true;
  });

  after(async () => {
    await m.db().$disconnect();
  });

  beforeEach(async () => {
    if (!serverVerifiedLocal) throw new Error("Database not verified as local: not erasing anything.");
    const db = m.db();
    await db.$executeRawUnsafe(`
      TRUNCATE "Payment", "StockReservation", "CustomDesignPhoto", "OrderItemMeasurement",
        "OrderPersonalData", "OrderItem", "Order", "RequestedMeasurementMonth",
        "RequestedMeasurementGroup", "MeasurementSet", "OutfitPhoto", "Outfit",
        "MeasurementTemplate", "RateLimitBucket", "Settings", "StaffUser", "DeliveryZone" CASCADE`);
    await db.settings.create({ data: { id: 1 } });
    const t = await db.measurementTemplate.create({
      data: { name: "Dress", fields: [{ key: "bust", label: "Bust" }, { key: "waist", label: "Waist" }] },
    });
    templateId = t.id;
    const o = await db.outfit.create({
      data: {
        slug: "test-dress", name: "Test Dress", description: "-", fabric: "Cotton",
        audience: "WOMEN", priceRwf: 40000, status: "PUBLISHED", templateId,
      },
    });
    outfitId = o.id;
  });

  async function makeSet(label: string, stock: number) {
    return m.db().measurementSet.create({
      data: { outfitId, label, measurements: { bust: 90, waist: 70 }, stockAvailable: stock },
    });
  }

  async function stockOf(setId: string) {
    return (await m.db().measurementSet.findUniqueOrThrow({ where: { id: setId } })).stockAvailable;
  }

  /** Places a ready-made order the way checkout will: order + hold in one transaction. */
  async function placeOrder(setId: string, quantity = 1, now = new Date()) {
    return m.db().$transaction(async (tx) => {
      const order = await tx.order.create({
        data: { trackingCode: m.generateTrackingCode(), type: "READY_MADE", depositPercent: 100, paymentMethod: "CASH_ON_DELIVERY" },
      });
      await m.reserveStock(tx, { orderId: order.id, measurementSetId: setId, quantity, holdHours: 48, now });
      return order;
    }, { maxWait: 30_000, timeout: 30_000 }); // the local test DB runs one transaction at a time
  }

  describe("stock", () => {
    it("never sells the last piece twice, even at the same moment", async () => {
      const set = await makeSet("A", 1);
      const results = await Promise.allSettled(Array.from({ length: 8 }, () => placeOrder(set.id)));
      const ok = results.filter((r) => r.status === "fulfilled");
      const soldOut = results.filter((r) => r.status === "rejected" && r.reason instanceof m.OutOfStockError);
      assert.equal(ok.length, 1);
      assert.equal(soldOut.length, 7);
      assert.equal(await stockOf(set.id), 0);
      assert.equal(await m.db().order.count(), 1, "failed orders are rolled back");
    });

    it("the database refuses negative stock", async () => {
      const set = await makeSet("A", 0);
      await assert.rejects(
        m.db().measurementSet.update({ where: { id: set.id }, data: { stockAvailable: -1 } }),
      );
    });

    it("cancelling returns stock of HELD and CONFIRMED reservations in one go", async () => {
      const a = await makeSet("A", 3);
      const b = await makeSet("B", 2);
      const order = await placeOrder(a.id, 2);
      assert.ok(await m.confirmOrder(order.id)); // A's hold → CONFIRMED
      await m.db().$transaction((tx) =>
        m.reserveStock(tx, { orderId: order.id, measurementSetId: b.id, quantity: 1, holdHours: 48 }),
      ); // B's hold stays HELD
      assert.equal(await stockOf(a.id), 1);
      assert.equal(await stockOf(b.id), 1);

      const result = await m.cancelOrder(order.id, "REFUSED_AT_DOOR");
      assert.equal(result.cancelled, true);
      assert.equal(result.released.length, 2);
      assert.equal(await stockOf(a.id), 3);
      assert.equal(await stockOf(b.id), 2);

      const saved = await m.db().order.findUniqueOrThrow({ where: { id: order.id }, include: { reservations: true } });
      assert.equal(saved.status, "CANCELLED");
      assert.equal(saved.cancelReason, "REFUSED_AT_DOOR");
      assert.ok(saved.reservations.every((r) => r.status === "RELEASED"));
    });

    it("cancelling twice, even at the same moment, returns stock only once", async () => {
      const set = await makeSet("A", 2);
      const order = await placeOrder(set.id, 2);
      const results = await Promise.all([
        m.cancelOrder(order.id, "STAFF"),
        m.cancelOrder(order.id, "STAFF"),
        m.cancelOrder(order.id, "STAFF"),
      ]);
      assert.equal(results.filter((r) => r.cancelled).length, 1);
      assert.equal(await stockOf(set.id), 2);
    });

    it("delivered orders can't be cancelled", async () => {
      const set = await makeSet("A", 1);
      const order = await placeOrder(set.id);
      await m.db().order.update({ where: { id: order.id }, data: { status: "DELIVERED", deliveredAt: new Date() } });
      assert.equal((await m.cancelOrder(order.id, "STAFF")).cancelled, false);
      assert.equal(await stockOf(set.id), 0);
    });

    it("expired holds go back on sale; confirmed ones don't expire", async () => {
      const set = await makeSet("A", 2);
      const past = new Date(Date.now() - 3 * DAY);
      const unconfirmed = await placeOrder(set.id, 1, past);
      const confirmed = await placeOrder(set.id, 1, past);
      await m.confirmOrder(confirmed.id);
      assert.equal(await stockOf(set.id), 0);

      const { ordersCancelled } = await m.releaseExpiredHolds({ measurementSetId: set.id });
      assert.equal(ordersCancelled, 1);
      assert.equal(await stockOf(set.id), 1);
      const u = await m.db().order.findUniqueOrThrow({ where: { id: unconfirmed.id } });
      assert.equal(u.cancelReason, "HOLD_EXPIRED");
      const c = await m.db().order.findUniqueOrThrow({ where: { id: confirmed.id } });
      assert.notEqual(c.status, "CANCELLED");
      assert.equal(await m.confirmOrder(unconfirmed.id), false, "can't confirm after the hold was released");
    });

    it("unpublished outfits can't be ordered", async () => {
      const set = await makeSet("A", 5);
      await m.db().outfit.update({ where: { id: outfitId }, data: { status: "HIDDEN" } });
      await assert.rejects(placeOrder(set.id), m.OutOfStockError);
    });
  });

  describe("custom-design quotes", () => {
    it("are cancelled after quoteExpiryDays", async () => {
      const old = await m.db().order.create({
        data: { trackingCode: m.generateTrackingCode(), type: "CUSTOM_DESIGN", depositPercent: 50, status: "PRICE_SENT", priceSentAt: new Date(Date.now() - 15 * DAY) },
      });
      const fresh = await m.db().order.create({
        data: { trackingCode: m.generateTrackingCode(), type: "CUSTOM_DESIGN", depositPercent: 50, status: "PRICE_SENT", priceSentAt: new Date() },
      });
      assert.equal(await m.expireUnacceptedQuotes(), 1);
      assert.equal((await m.db().order.findUniqueOrThrow({ where: { id: old.id } })).cancelReason, "QUOTE_EXPIRED");
      assert.equal((await m.db().order.findUniqueOrThrow({ where: { id: fresh.id } })).status, "PRICE_SENT");
    });
  });

  describe("measurement templates", () => {
    it("lock their fields once an outfit uses them", async () => {
      await assert.rejects(
        m.db().measurementTemplate.update({ where: { id: templateId }, data: { fields: [{ key: "bust", label: "Bust" }] } }),
        /create a new version/,
      );
    });

    it("changing a used template creates a new version", async () => {
      const v2 = await m.changeTemplateFields(templateId, [
        { key: "bust", label: "Bust" },
        { key: "waist", label: "Waist" },
        { key: "hips", label: "Hips" },
      ]);
      assert.equal(v2.version, 2);
      assert.notEqual(v2.id, templateId);
      const v1 = await m.db().measurementTemplate.findUniqueOrThrow({ where: { id: templateId } });
      assert.equal(v1.retired, true);
      assert.equal((v1.fields as unknown[]).length, 2, "version 1 is unchanged");
    });

    it("unused templates are edited in place", async () => {
      const t = await m.db().measurementTemplate.create({ data: { name: "Shirt", fields: [{ key: "chest", label: "Chest" }] } });
      const edited = await m.changeTemplateFields(t.id, [{ key: "chest", label: "Chest" }, { key: "sleeve", label: "Sleeve" }]);
      assert.equal(edited.id, t.id);
      assert.equal(edited.version, 1);
    });

    it("an outfit with measurement sets can't switch template", async () => {
      await makeSet("A", 1);
      const other = await m.db().measurementTemplate.create({ data: { name: "Other", fields: [{ key: "x", label: "X" }] } });
      await assert.rejects(
        m.db().outfit.update({ where: { id: outfitId }, data: { templateId: other.id } }),
        /cannot change/,
      );
    });
  });

  describe("personal data deletion", () => {
    async function orderWithPersonalData(status: "DELIVERED" | "CANCELLED" | "BEING_SEWN", daysAgo: number, withPhoto = false) {
      const set = await makeSet(`S${Math.random().toString(36).slice(2, 8)}`, 1);
      const when = new Date(Date.now() - daysAgo * DAY);
      return m.db().order.create({
        data: {
          trackingCode: m.generateTrackingCode(),
          type: "MADE_TO_MEASURE",
          status,
          depositPercent: 50,
          subtotalRwf: 40000,
          totalRwf: 42000,
          amountPaidRwf: 42000,
          paymentMethod: "MTN_MOMO",
          deliveryZoneName: "Kigali – Gasabo",
          deliveredAt: status === "DELIVERED" ? when : null,
          cancelledAt: status === "CANCELLED" ? when : null,
          personal: { create: { name: "Client Name", phone: "+250788123456", email: "c@example.com", address: "KG 1 Ave" } },
          items: {
            create: {
              outfitId, measurementSetId: set.id, outfitName: "Test Dress", quantity: 1, unitPriceRwf: 40000,
              measurements: { create: { values: { bust: 91, waist: 72 } } },
            },
          },
          payments: { create: { kind: "FULL", method: "MTN_MOMO", provider: "manual", amountRwf: 42000, status: "SUCCEEDED" } },
          designPhotos: withPhoto ? { create: { storagePath: "orders/x/photo.webp" } } : undefined,
        },
      });
    }

    it("removes personal details and keeps the order for reports", async () => {
      const old = await orderWithPersonalData("DELIVERED", 31);
      const recent = await orderWithPersonalData("DELIVERED", 5);
      const notDelivered = await orderWithPersonalData("BEING_SEWN", 90);
      const oldCancelled = await orderWithPersonalData("CANCELLED", 40);

      const result = await m.purgePersonalData();
      assert.equal(result.ordersPurged, 2);

      for (const id of [old.id, oldCancelled.id]) {
        const o = await m.db().order.findUniqueOrThrow({
          where: { id },
          include: { personal: true, items: { include: { measurements: true } }, payments: true },
        });
        assert.equal(o.personal, null);
        assert.equal(o.items[0]!.measurements, null);
        assert.ok(o.personalDataDeletedAt);
        // kept for reports
        assert.equal(o.items[0]!.outfitName, "Test Dress");
        assert.ok(o.items[0]!.measurementSetId);
        assert.equal(o.totalRwf, 42000);
        assert.equal(o.amountPaidRwf, 42000);
        assert.equal(o.paymentMethod, "MTN_MOMO");
        assert.equal(o.deliveryZoneName, "Kigali – Gasabo");
        assert.equal(o.payments.length, 1);
      }
      for (const id of [recent.id, notDelivered.id]) {
        const o = await m.db().order.findUniqueOrThrow({ where: { id }, include: { personal: true } });
        assert.ok(o.personal, "kept until the retention delay has passed");
      }
    });

    it("keeps the rows when photo files can't be deleted, so the next run retries", async () => {
      const prev = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY };
      delete process.env.SUPABASE_URL;
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      try {
        const o = await orderWithPersonalData("DELIVERED", 31, true);
        const result = await m.purgePersonalData();
        assert.equal(result.ordersFailed, 1);
        const saved = await m.db().order.findUniqueOrThrow({ where: { id: o.id }, include: { personal: true, designPhotos: true } });
        assert.ok(saved.personal);
        assert.equal(saved.designPhotos.length, 1);
        assert.equal(saved.personalDataDeletedAt, null);
      } finally {
        if (prev.url) process.env.SUPABASE_URL = prev.url;
        if (prev.key) process.env.SUPABASE_SERVICE_ROLE_KEY = prev.key;
      }
    });
  });

  describe("rate limiting", () => {
    it("blocks after the limit and stores only hashes", async () => {
      const email = "director@example.com";
      for (let i = 0; i < 10; i++) assert.ok((await m.consumeRateLimit("loginEmail", email)).allowed);
      assert.equal((await m.consumeRateLimit("loginEmail", email)).allowed, false);
      assert.ok((await m.consumeRateLimit("loginEmail", "other@example.com")).allowed);
      const rows = await m.db().rateLimitBucket.findMany();
      assert.ok(rows.every((r) => !r.key.includes("example.com")));
    });

    it("old rows are deleted", async () => {
      await m.db().rateLimitBucket.create({ data: { key: "x", windowStart: new Date(Date.now() - 2 * DAY), count: 3 } });
      await m.consumeRateLimit("trackingLookup", "1.2.3.4");
      assert.equal(await m.deleteOldRateLimitBuckets(), 1);
      assert.equal(await m.db().rateLimitBucket.count(), 1);
    });
  });

  describe("Supabase lockdown", () => {
    it("row-level security is on for every table", async () => {
      const rows = await m.db().$queryRaw<{ tablename: string; rowsecurity: boolean }[]>`
        SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = 'public'`;
      const off = rows.filter((r) => !r.rowsecurity).map((r) => r.tablename);
      assert.deepEqual(off, []);
    });
  });
});
