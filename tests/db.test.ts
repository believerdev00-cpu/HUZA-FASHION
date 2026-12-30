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
import sharp from "sharp";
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
  /** The price the client's tracking page shows, as the Accept form sends it. */
  const shownQuote = async (orderId: string) => {
    const q = await m.db().order.findUniqueOrThrow({ where: { id: orderId }, select: { subtotalRwf: true, priceSentAt: true } });
    return { priceRwf: q.subtotalRwf ?? 0, sentAtMs: q.priceSentAt?.getTime() ?? 0 };
  };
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
      ...(await import("@/lib/contact/messages")),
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
      TRUNCATE "Notification", "Payment", "StockReservation", "CustomDesignPhoto", "OrderItemMeasurement",
        "OrderPersonalData", "OrderItem", "Order", "RequestedMeasurementMonth",
        "RequestedMeasurementGroup", "MeasurementSet", "OutfitPhoto", "Outfit",
        "MeasurementTemplate", "RateLimitBucket", "Settings", "AdminUser", "Employee", "DeliveryZone", "Occasion", "ContactMessage" CASCADE`);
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
      for (let i = 0; i < 10; i++) assert.ok((await m.consumeRateLimit("loginEmailIp", `${email}|1.1.1.1`)).allowed);
      assert.equal((await m.consumeRateLimit("loginEmailIp", `${email}|1.1.1.1`)).allowed, false);
      // The owner on another network is not locked out by attempts from 1.1.1.1.
      assert.ok((await m.consumeRateLimit("loginEmailIp", `${email}|2.2.2.2`)).allowed);
      assert.ok((await m.consumeRateLimit("loginEmailIp", "other@example.com|1.1.1.1")).allowed);
      // The wide per-email cap still stops guessing from many places.
      for (let i = 0; i < 100; i++) await m.consumeRateLimit("loginEmailWide", email);
      assert.equal((await m.consumeRateLimit("loginEmailWide", email)).allowed, false);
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

  describe("placing and tracking orders", () => {
    let o: Awaited<ReturnType<typeof loadOrders>>;
    async function loadOrders() {
      return {
        ...(await import("@/lib/orders/place")),
        ...(await import("@/lib/orders/track")),
        ...(await import("@/lib/orders/quote")),
        ...(await import("@/lib/orders/payments")),
      };
    }
    let zoneId: string;
    let staff: { id: string };
    const contact = () => ({
      name: "Test Client", phone: "0788 123 456", address: "KG 1 Ave, house 2", zoneId, consent: true as const,
    });

    beforeEach(async () => {
      o ??= await loadOrders();
      const db = m.db();
      await db.settings.update({
        where: { id: 1 },
        data: { ordersOpen: true, enabledPaymentMethods: ["CASH_ON_DELIVERY"], momoNumber: "0788000000", momoAccountName: "Huza Ltd", depositPercent: 50 },
      });
      zoneId = (await db.deliveryZone.create({ data: { name: "Kigali", feeRwf: 2000 } })).id;
      staff = await db.adminUser.create({ data: { name: "Admin", email: "admin@test.local", passwordHash: "x" } });
    });

    it("refuses orders while ordering is closed", async () => {
      await m.db().settings.update({ where: { id: 1 }, data: { ordersOpen: false } });
      await assert.rejects(o.placeOrder({ ...contact(), type: "MADE_TO_MEASURE", outfitSlug: "test-dress", measurements: { bust: 90, waist: 70 } }), { code: "closed" });
    });

    it("ready-made: takes the price from the database, holds stock, and keeps personal data apart", async () => {
      const set = await makeSet("M", 1);
      const placed = await o.placeOrder({ ...contact(), type: "READY_MADE", outfitSlug: "test-dress", setLabel: "M", paymentMethod: "MTN_MOMO" });
      const order = await m.db().order.findUniqueOrThrow({ where: { id: placed.orderId }, include: { personal: true, items: true } });
      assert.equal(order.totalRwf, 42000);
      assert.equal(order.personal?.phone, "+250788123456");
      assert.equal(order.items[0]?.setLabel, "M");
      assert.equal(await stockOf(set.id), 0);
      await assert.rejects(
        o.placeOrder({ ...contact(), type: "READY_MADE", outfitSlug: "test-dress", setLabel: "M", paymentMethod: "CASH_ON_DELIVERY" }),
        { code: "out_of_stock" },
      );
    });

    it("cart: several outfits and sizes in one order, one delivery fee, all stock held or none", async () => {
      const db = m.db();
      const m1 = await makeSet("M", 3);
      const l1 = await makeSet("L", 1);
      const other = await db.outfit.create({
        data: { slug: "test-top", name: "Test Top", description: "x", fabric: "", audience: "WOMEN", priceRwf: 15000, status: "PUBLISHED", templateId },
      });
      const s2 = await db.measurementSet.create({ data: { outfitId: other.id, label: "S", measurements: { bust: 80, waist: 60 }, stockAvailable: 2 } });

      const placed = await o.placeOrder({
        ...contact(),
        type: "CART",
        paymentMethod: "CASH_ON_DELIVERY",
        items: [
          { outfitSlug: "test-dress", setLabel: "M", qty: 2 },
          { outfitSlug: "test-top", setLabel: "S", qty: 1 },
          { outfitSlug: "test-dress", setLabel: "L", qty: 1 },
        ],
      });
      const order = await db.order.findUniqueOrThrow({ where: { id: placed.orderId }, include: { items: { orderBy: { setLabel: "asc" } }, reservations: true } });
      assert.equal(order.type, "READY_MADE");
      assert.equal(order.subtotalRwf, 40000 * 3 + 15000);
      assert.equal(order.totalRwf, 40000 * 3 + 15000 + 2000);
      assert.deepEqual(order.items.map((i) => [i.outfitName, i.setLabel, i.quantity, i.unitPriceRwf]), [
        ["Test Dress", "L", 1, 40000],
        ["Test Dress", "M", 2, 40000],
        ["Test Top", "S", 1, 15000],
      ]);
      assert.equal(order.reservations.length, 3);
      assert.deepEqual([await stockOf(m1.id), await stockOf(l1.id), await stockOf(s2.id)], [1, 0, 1]);

      // The tracking page lists each item with its own amount.
      const view = await o.getTrackingView(placed.orderId);
      assert.deepEqual(view?.items.map((i) => [i.size, i.quantity, i.lineRwf]).sort(), [["L", 1, 40000], ["M", 2, 80000], ["S", 1, 15000]]);

      // Not enough of one item: the whole order is refused and nothing is held.
      await assert.rejects(
        o.placeOrder({ ...contact(), type: "CART", paymentMethod: "CASH_ON_DELIVERY", items: [{ outfitSlug: "test-top", setLabel: "S", qty: 1 }, { outfitSlug: "test-dress", setLabel: "M", qty: 2 }] }),
        (e: { code: string; message: string }) => e.code === "out_of_stock" && /Test Dress in size M/.test(e.message),
      );
      assert.deepEqual([await stockOf(m1.id), await stockOf(s2.id)], [1, 1]);
      assert.equal(await db.order.count(), 1); // (before the simple-outfit order below)

      // Cancelling puts every piece back.
      const { cancelOrder } = await import("@/lib/orders/stock");
      await cancelOrder(placed.orderId, "STAFF");
      assert.deepEqual([await stockOf(m1.id), await stockOf(l1.id), await stockOf(s2.id)], [3, 1, 2]);

      // Outfits added with the simple form don't count stock: always orderable, nothing held.
      const simpleTemplate = await db.measurementTemplate.create({ data: { name: "Sizes only", version: 1, fields: [], retired: true } });
      const shirt = await db.outfit.create({
        data: { slug: "test-shirt", name: "Shirt", description: "x", fabric: "", audience: "WOMEN", priceRwf: 10000, status: "PUBLISHED", templateId: simpleTemplate.id },
      });
      const xl = await db.measurementSet.create({ data: { outfitId: shirt.id, label: "XL", measurements: {}, stockAvailable: 0 } });
      const simple = await o.placeOrder({ ...contact(), type: "CART", paymentMethod: "CASH_ON_DELIVERY", items: [{ outfitSlug: "test-shirt", setLabel: "XL", qty: 5 }] });
      const simpleOrder = await db.order.findUniqueOrThrow({ where: { id: simple.orderId }, include: { reservations: true } });
      assert.equal(simpleOrder.totalRwf, 50000 + 2000);
      assert.equal(simpleOrder.reservations.length, 0);
      assert.equal(await stockOf(xl.id), 0);

      const cart = (items: { outfitSlug: string; setLabel: string; qty: number }[]) =>
        o.placeOrder({ ...contact(), type: "CART", paymentMethod: "CASH_ON_DELIVERY", items });
      await assert.rejects(cart([]), { code: "invalid" });
      await assert.rejects(cart([{ outfitSlug: "test-dress", setLabel: "M", qty: 6 }]), { code: "invalid" });
      await assert.rejects(cart([{ outfitSlug: "test-dress", setLabel: "M", qty: 3 }, { outfitSlug: "test-dress", setLabel: "M", qty: 3 }]), { code: "invalid" });
      await assert.rejects(cart([{ outfitSlug: "test-dress", setLabel: "XXL", qty: 1 }]), { code: "not_found" });
      await assert.rejects(cart([{ outfitSlug: "nope", setLabel: "M", qty: 1 }]), { code: "not_found" });
      // MoMo is offered only once its number is set.
      await db.settings.update({ where: { id: 1 }, data: { momoNumber: null } });
      await assert.rejects(
        o.placeOrder({ ...contact(), type: "CART", paymentMethod: "MTN_MOMO", items: [{ outfitSlug: "test-dress", setLabel: "M", qty: 1 }] }),
        { code: "payment_method" },
      );
    });

    it("rejects bad contact details and measurements field by field", async () => {
      await assert.rejects(
        o.placeOrder({ ...contact(), phone: "12", consent: false as unknown as true, type: "MADE_TO_MEASURE", outfitSlug: "test-dress", measurements: { bust: "abc" } }),
        (e: { code: string; fieldErrors: Record<string, string> }) => e.code === "invalid" && "phone" in e.fieldErrors && "consent" in e.fieldErrors,
      );
      await assert.rejects(
        o.placeOrder({ ...contact(), type: "MADE_TO_MEASURE", outfitSlug: "test-dress", measurements: { bust: 90, waist: 999 } }),
        (e: { fieldErrors: Record<string, string> }) => "m_waist" in e.fieldErrors,
      );
    });

    it("tracking needs the code AND the phone, and shows no personal data", async () => {
      const placed = await o.placeOrder({ ...contact(), type: "MADE_TO_MEASURE", outfitSlug: "test-dress", measurements: { bust: 90, waist: 70 } });
      assert.equal(await o.findOrderForTracking(placed.trackingCode.toLowerCase().replace(/-/g, " "), "+250 788 123 456"), placed.orderId);
      assert.equal(await o.findOrderForTracking(placed.trackingCode, "0788 999 999"), null);
      const view = await o.getTrackingView(placed.orderId);
      const text = JSON.stringify(view);
      for (const secret of ["Test Client", "788123456", "KG 1 Ave", "\"bust\""]) assert.ok(!text.includes(secret), `view leaks ${secret}`);
      assert.deepEqual(view?.nextDue, { kind: "DEPOSIT", amountRwf: 21000 });
    });

    it("MoMo: one pending payment, verified by the admin, and a transaction ID works once", async () => {
      const a = await o.placeOrder({ ...contact(), type: "MADE_TO_MEASURE", outfitSlug: "test-dress", measurements: { bust: 90, waist: 70 } });
      const b = await o.placeOrder({ ...contact(), type: "MADE_TO_MEASURE", outfitSlug: "test-dress", measurements: { bust: 90, waist: 70 } });
      const p = await o.submitMomoPayment(a.orderId, "ab 123456");
      await assert.rejects(o.submitMomoPayment(a.orderId, "CD999999"), { code: "already_pending" });
      await assert.rejects(o.submitMomoPayment(b.orderId, "AB123456"), { code: "reference_used" });
      await o.verifyPayment(p.id, staff);
      const order = await m.db().order.findUniqueOrThrow({ where: { id: a.orderId } });
      assert.equal(order.amountPaidRwf, 21000);
      assert.deepEqual((await o.getTrackingView(a.orderId))?.nextDue, { kind: "BALANCE", amountRwf: 21000 });
    });

    it("ready-made cash orders cannot be paid by MoMo", async () => {
      await makeSet("M", 1);
      const placed = await o.placeOrder({ ...contact(), type: "READY_MADE", outfitSlug: "test-dress", setLabel: "M", paymentMethod: "CASH_ON_DELIVERY" });
      await assert.rejects(o.submitMomoPayment(placed.orderId, "AB123456"), { code: "not_payable" });
    });

    it("receipts: a receipt alone never approves; the admin records the amount and the transaction ID", async () => {
      const db = m.db();
      const stored: string[] = [];
      const storeReceipt = async (_staging: string, orderId: string) => {
        const path = `receipts/${orderId}/r${stored.length}.webp`;
        stored.push(path);
        return { path, type: "image/webp" as const };
      };
      const a = await o.placeOrder({ ...contact(), type: "MADE_TO_MEASURE", outfitSlug: "test-dress", measurements: { bust: 90, waist: 70 } });
      const staged = `incoming/${crypto.randomUUID()}`;
      // Nothing at all: refused.
      await assert.rejects(o.submitMomoPayment(a.orderId, "", new Date(), { storeReceipt }), { code: "invalid_reference" });
      // Receipt only: pending, no transaction ID yet, nothing counted.
      const p = await o.submitMomoPayment(a.orderId, "", new Date(), { receiptStagingPath: staged, storeReceipt });
      let pay = await db.payment.findUniqueOrThrow({ where: { id: p.id } });
      assert.deepEqual([pay.status, pay.providerRef, pay.receiptPath, pay.receiptType], ["PENDING", null, stored[0], "image/webp"]);
      assert.equal((await db.order.findUniqueOrThrow({ where: { id: a.orderId } })).amountPaidRwf, 0);
      const view = await o.getTrackingView(a.orderId);
      assert.equal(view?.pendingPayment?.withReceipt, true);

      // The admin must give the transaction ID found in the statement, and at least the amount due.
      await assert.rejects(o.verifyPayment(p.id, staff, new Date(), { amountReceivedRwf: 21000 }), { code: "reference_needed" });
      await assert.rejects(o.verifyPayment(p.id, staff, new Date(), { amountReceivedRwf: 20000, reference: "XY998877" }), { code: "amount_short" });
      await o.verifyPayment(p.id, staff, new Date(), { amountReceivedRwf: 21500, reference: "xy 998877" });
      pay = await db.payment.findUniqueOrThrow({ where: { id: p.id } });
      assert.deepEqual([pay.status, pay.providerRef, pay.amountReceivedRwf, pay.recordedById], ["SUCCEEDED", "momo:XY998877", 21500, staff.id]);
      assert.equal((await db.order.findUniqueOrThrow({ where: { id: a.orderId } })).amountPaidRwf, 21000); // only the amount due counts
      const event = await db.auditEvent.findFirstOrThrow({ where: { paymentId: p.id, action: "PAYMENT_VERIFIED" } });
      assert.match(event.detail ?? "", /21,500 RWF received \(500 RWF more than due/);

      // The same transaction ID can't approve another payment.
      const b = await o.placeOrder({ ...contact(), type: "MADE_TO_MEASURE", outfitSlug: "test-dress", measurements: { bust: 90, waist: 70 } });
      const q = await o.submitMomoPayment(b.orderId, "", new Date(), { receiptStagingPath: `incoming/${crypto.randomUUID()}`, storeReceipt });
      await assert.rejects(o.verifyPayment(q.id, staff, new Date(), { amountReceivedRwf: 21000, reference: "XY998877" }), { code: "reference_used" });

      // Rejected with a message: the client sees it and can send again.
      await o.rejectPayment(q.id, "wrong_amount", staff, "  We received 10,000 RWF.  ");
      const rejected = await db.payment.findUniqueOrThrow({ where: { id: q.id } });
      assert.equal(rejected.status, "FAILED");
      assert.equal(rejected.rejectNote, "The amount Huza received does not match the amount due. We received 10,000 RWF.");
      assert.equal((await o.getTrackingView(b.orderId))?.lastRejected?.note, rejected.rejectNote);
      await assert.rejects(o.rejectPayment(q.id, "other", staff), /already verified or rejected|Write a short message/);
      const again = await o.submitMomoPayment(b.orderId, "AB777777", new Date());
      await assert.rejects(o.rejectPayment(again.id, "other", staff, ""), /short message/);
      assert.equal((await o.getTrackingView(b.orderId))?.lastRejected, null);

      // A bad receipt file: no payment is created.
      const c = await o.placeOrder({ ...contact(), type: "MADE_TO_MEASURE", outfitSlug: "test-dress", measurements: { bust: 90, waist: 70 } });
      const { InvalidPhotoError } = await import("@/lib/storage/custom-design-photos");
      await assert.rejects(
        o.submitMomoPayment(c.orderId, "", new Date(), {
          receiptStagingPath: `incoming/${crypto.randomUUID()}`,
          storeReceipt: async () => {
            throw new InvalidPhotoError("Use a photo (JPEG, PNG, WebP or iPhone photo) or a PDF of your receipt.");
          },
        }),
        { code: "receipt" },
      );
      assert.equal(await db.payment.count({ where: { orderId: c.orderId } }), 0);
    });

    it("bank transfer: offered only with full account details; paid and checked like MoMo", async () => {
      const db = m.db();
      await makeSet("M", 2);
      await assert.rejects(
        o.placeOrder({ ...contact(), type: "READY_MADE", outfitSlug: "test-dress", setLabel: "M", paymentMethod: "BANK_TRANSFER" }),
        { code: "payment_method" },
      );
      await db.settings.update({ where: { id: 1 }, data: { bankName: "Equity Bank", bankAccountNumber: "4012113520108", bankAccountName: "Test Owner" } });
      const placed = await o.placeOrder({ ...contact(), type: "READY_MADE", outfitSlug: "test-dress", setLabel: "M", paymentMethod: "BANK_TRANSFER" });
      const view = await o.getTrackingView(placed.orderId);
      assert.deepEqual(view?.bank, { bankName: "Equity Bank", accountNumber: "4012113520108", accountName: "Test Owner" });
      // Ready-made: the method chosen at checkout is used, whatever the form says.
      const p = await o.submitMomoPayment(placed.orderId, "BK123456", new Date(), { method: "MTN_MOMO" });
      const pay = await db.payment.findUniqueOrThrow({ where: { id: p.id } });
      assert.deepEqual([pay.method, pay.providerRef], ["BANK_TRANSFER", "bank:BK123456"]);
      await o.verifyPayment(p.id, staff, new Date(), { amountReceivedRwf: 42000 });
      const order = await db.order.findUniqueOrThrow({ where: { id: placed.orderId } });
      assert.equal(order.amountPaidRwf, 42000);
      assert.ok(order.confirmedAt);
    });

    it("transaction IDs are unique per payment method: refused twice in one method, allowed once in each", async () => {
      const db = m.db();
      await db.settings.update({ where: { id: 1 }, data: { bankName: "Equity Bank", bankAccountNumber: "4012113520108", bankAccountName: "Test Owner" } });
      await makeSet("M", 5);
      const order = (method: "MTN_MOMO" | "BANK_TRANSFER") =>
        o.placeOrder({ ...contact(), type: "READY_MADE", outfitSlug: "test-dress", setLabel: "M", paymentMethod: method });
      const [m1, m2, b1, b2] = [await order("MTN_MOMO"), await order("MTN_MOMO"), await order("BANK_TRANSFER"), await order("BANK_TRANSFER")];
      await o.submitMomoPayment(m1.orderId, "SAME123456");
      await assert.rejects(o.submitMomoPayment(m2.orderId, "same 123456"), { code: "reference_used" });
      const bank = await o.submitMomoPayment(b1.orderId, "SAME123456"); // same text, other method: allowed
      await assert.rejects(o.submitMomoPayment(b2.orderId, "SAME123456"), { code: "reference_used" });
      assert.equal((await db.payment.findUniqueOrThrow({ where: { id: bank.id } })).providerRef, "bank:SAME123456");
      // The admin typing an already-used ID when approving is refused too, within the method.
      const late = await o.submitMomoPayment(b2.orderId, "", new Date(), {
        receiptStagingPath: `incoming/${crypto.randomUUID()}`,
        storeReceipt: async (_s, id) => ({ path: `receipts/${id}/x.webp`, type: "image/webp" as const }),
      });
      await assert.rejects(o.verifyPayment(late.id, staff, new Date(), { amountReceivedRwf: 42000, reference: "SAME123456" }), { code: "reference_used" });
      // Nothing was counted by any of this.
      assert.equal((await db.order.aggregate({ _sum: { amountPaidRwf: true } }))._sum.amountPaidRwf, 0);
    });

    it("a checkout sent twice (double tap) places one order", async () => {
      await makeSet("M", 5);
      const token = crypto.randomUUID();
      const input = { ...contact(), checkoutToken: token, type: "CART" as const, paymentMethod: "CASH_ON_DELIVERY" as const, items: [{ outfitSlug: "test-dress", setLabel: "M", qty: 1 }] };
      const [x, y] = await Promise.all([o.placeOrder(input), o.placeOrder(input)]);
      const z = await o.placeOrder(input);
      assert.equal(x.orderId, y.orderId);
      assert.equal(x.orderId, z.orderId);
      assert.equal(await m.db().order.count(), 1);
      // A different form = a new order; a malformed token is ignored.
      await o.placeOrder({ ...input, checkoutToken: crypto.randomUUID() });
      await o.placeOrder({ ...input, checkoutToken: "not-a-token" });
      assert.equal(await m.db().order.count(), 3);
    });

    it("rejected receipt: the client sends a new one on the same order; the old one stays rejected", async () => {
      const db = m.db();
      const { listOrders } = await import("@/lib/orders/admin-queries");
      const { cancelOrder } = await import("@/lib/orders/stock");
      let n = 0;
      const storeReceipt = async (_s: string, orderId: string) => ({ path: `receipts/${orderId}/r${n++}.webp`, type: "image/webp" as const });
      await db.settings.update({ where: { id: 1 }, data: { bankName: "Equity Bank", bankAccountNumber: "4012113520108", bankAccountName: "Test Owner" } });
      await makeSet("M", 3);
      const placed = await o.placeOrder({ ...contact(), type: "READY_MADE", outfitSlug: "test-dress", setLabel: "M", paymentMethod: "BANK_TRANSFER" });
      const payState = async () => (await listOrders()).find((x) => x.id === placed.orderId)?.payment;
      assert.equal(await payState(), "unpaid");

      const first = await o.submitMomoPayment(placed.orderId, "", new Date(), { receiptStagingPath: `incoming/${crypto.randomUUID()}`, storeReceipt });
      assert.equal(await payState(), "pending");
      await o.rejectPayment(first.id, "wrong_amount", staff, "We received 1,000 RWF only.");
      assert.equal(await payState(), "rejected");
      const view = await o.getTrackingView(placed.orderId);
      assert.match(view?.lastRejected?.note ?? "", /We received 1,000 RWF only\./);
      assert.ok(view?.nextDue, "the client is asked to pay again");
      // A rejected payment can never be approved afterwards.
      await assert.rejects(o.verifyPayment(first.id, staff, new Date(), { amountReceivedRwf: 42000, reference: "BK123456" }), { code: "already_processed" });

      const second = await o.submitMomoPayment(placed.orderId, "", new Date(), { receiptStagingPath: `incoming/${crypto.randomUUID()}`, storeReceipt });
      assert.equal(await db.order.count(), 1, "no new order");
      const rows = await db.payment.findMany({ where: { orderId: placed.orderId }, orderBy: { createdAt: "asc" } });
      assert.deepEqual(rows.map((r) => [r.status, r.receiptPath]), [["FAILED", "receipts/" + placed.orderId + "/r0.webp"], ["PENDING", "receipts/" + placed.orderId + "/r1.webp"]]);
      assert.equal((await db.order.findUniqueOrThrow({ where: { id: placed.orderId } })).amountPaidRwf, 0);
      assert.equal((await o.getTrackingView(placed.orderId))?.lastRejected, null, "the old message is hidden once a new proof is sent");

      // Cancelling keeps every payment record; the pending one is not counted.
      await cancelOrder(placed.orderId, "STAFF", { staffId: staff.id });
      const after = await db.payment.findMany({ where: { orderId: placed.orderId }, orderBy: { createdAt: "asc" } });
      assert.equal(after.length, 2);
      assert.equal(after[0]!.status, "FAILED");
      assert.equal(after[1]!.id, second.id);
      assert.equal((await db.order.findUniqueOrThrow({ where: { id: placed.orderId } })).amountPaidRwf, 0);
    });

    it("delivery: only active zones, the fee is added to the total, the address is required", async () => {
      const db = m.db();
      await makeSet("M", 3);
      const off = await db.deliveryZone.create({ data: { name: "Switched off", feeRwf: 500, active: false } });
      await assert.rejects(
        o.placeOrder({ ...contact(), zoneId: off.id, type: "READY_MADE", outfitSlug: "test-dress", setLabel: "M", paymentMethod: "CASH_ON_DELIVERY" }),
        { code: "no_zone" },
      );
      await assert.rejects(
        o.placeOrder({ ...contact(), address: " ab ", type: "READY_MADE", outfitSlug: "test-dress", setLabel: "M", paymentMethod: "CASH_ON_DELIVERY" }),
        (e: { fieldErrors: Record<string, string> }) => "address" in e.fieldErrors,
      );
      const placed = await o.placeOrder({ ...contact(), type: "READY_MADE", outfitSlug: "test-dress", setLabel: "M", paymentMethod: "CASH_ON_DELIVERY" });
      const order = await db.order.findUniqueOrThrow({ where: { id: placed.orderId } });
      assert.deepEqual([order.subtotalRwf, order.deliveryFeeRwf, order.totalRwf], [40000, 2000, 42000]);
      // A later fee change does not touch orders already placed.
      await db.deliveryZone.update({ where: { id: zoneId }, data: { feeRwf: 9000 } });
      assert.equal((await db.order.findUniqueOrThrow({ where: { id: placed.orderId } })).totalRwf, 42000);
    });

    it("custom design: quote, accept, then deposit", async () => {
      const placed = await o.placeOrder(
        { ...contact(), type: "CUSTOM_DESIGN", description: "A long green kitenge dress", photoPaths: ["incoming/00000000-0000-4000-8000-000000000000"] },
        { processPhoto: async (_p, id) => `orders/${id}/x.webp` },
      );
      await assert.rejects(o.acceptQuote(placed.orderId, { priceRwf: 60000, sentAtMs: 1 }), o.QuoteError);
      await assert.rejects(o.submitMomoPayment(placed.orderId, "AB123456"), { code: "quote_not_accepted" });
      await o.sendQuote(placed.orderId, { subtotalRwf: 60000 }, staff);
      await assert.rejects(o.submitMomoPayment(placed.orderId, "AB123456"), { code: "quote_not_accepted" });
      await o.acceptQuote(placed.orderId, await shownQuote(placed.orderId));
      await assert.rejects(o.sendQuote(placed.orderId, { subtotalRwf: 1 }, staff), o.QuoteError);
      const view = await o.getTrackingView(placed.orderId);
      assert.deepEqual(view?.nextDue, { kind: "DEPOSIT", amountRwf: 31000 });
      const photos = await m.db().customDesignPhoto.count({ where: { orderId: placed.orderId } });
      assert.equal(photos, 1);
    });
  });


  describe("admin order management", () => {
    let s: Awaited<ReturnType<typeof loadAdmin>>;
    async function loadAdmin() {
      process.env.STORAGE_DRIVER = "local-dev"; // photo files on local disk, no Supabase (refuses production)
      return {
        ...(await import("@/lib/orders/place")),
        ...(await import("@/lib/orders/quote")),
        ...(await import("@/lib/orders/payments")),
        ...(await import("@/lib/orders/status")),
        ...(await import("@/lib/orders/notes")),
        ...(await import("@/lib/orders/refunds")),
        ...(await import("@/lib/orders/admin-queries")),
        ...(await import("@/lib/admin/employees")),
      };
    }
    let zoneId: string;
    let admin: { id: string };
    let rider: { id: string };
    const contact = () => ({ name: "Private Client", phone: "0788 555 444", address: "Secret Street 9", zoneId, consent: true as const });
    const mtm = () => s.placeOrder({ ...contact(), type: "MADE_TO_MEASURE", outfitSlug: "test-dress", measurements: { bust: 91, waist: 71 } });
    const orderRow = (id: string) => m.db().order.findUniqueOrThrow({ where: { id } });

    beforeEach(async () => {
      s ??= await loadAdmin();
      const db = m.db();
      await db.settings.update({
        where: { id: 1 },
        data: { ordersOpen: true, enabledPaymentMethods: ["CASH_ON_DELIVERY"], momoNumber: "0788000000", momoAccountName: "Huza Ltd", depositPercent: 50 },
      });
      zoneId = (await db.deliveryZone.create({ data: { name: "Kigali", feeRwf: 2000 } })).id;
      admin = await db.adminUser.create({ data: { name: "Admin", email: "admin@test.local", passwordHash: "x" } });
      rider = await s.createEmployee({ name: "Jean Rider", jobTitle: "Delivery", phone: "0788 111 222" }, admin);
    });

    async function paidDeposit(orderId: string) {
      const p = await s.submitMomoPayment(orderId, `D${Date.now()}${Math.floor(Math.random() * 1e6)}`);
      await s.verifyPayment(p.id, admin);
      return p;
    }

    it("two people verifying at the same moment (shared admin login) count the payment once", async () => {
      const a = await mtm();
      const p = await s.submitMomoPayment(a.orderId, "BB112233");
      const results = await Promise.allSettled([s.verifyPayment(p.id, admin), s.verifyPayment(p.id, admin)]);
      assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
      assert.equal((await orderRow(a.orderId)).amountPaidRwf, 21000);
    });

    it("a payment on a cancelled order can't be verified; rejecting lets the client try again", async () => {
      const a = await mtm();
      const p = await s.submitMomoPayment(a.orderId, "CC112233");
      await s.rejectPayment(p.id, "not_found", admin);
      const p2 = await s.submitMomoPayment(a.orderId, "CC445566");
      await s.cancelByAdmin(a.orderId, admin);
      await assert.rejects(s.verifyPayment(p2.id, admin), { code: "order_cancelled" });
      assert.equal((await orderRow(a.orderId)).amountPaidRwf, 0);
    });

    it("cash: the amount is what is due, and the total can never be exceeded", async () => {
      await makeSet("M", 1);
      const r = await s.placeOrder({ ...contact(), type: "READY_MADE", outfitSlug: "test-dress", setLabel: "M", paymentMethod: "CASH_ON_DELIVERY" });
      const cash = await s.recordCashPayment(r.orderId, admin);
      assert.equal(cash.amountRwf, 42000);
      await assert.rejects(s.recordCashPayment(r.orderId, admin), { code: "not_payable" });
      await assert.rejects(m.db().order.update({ where: { id: r.orderId }, data: { amountPaidRwf: 50000 } }), /Order_amountPaid_not_above_total/);
    });

    it("status rules: deposit before sewing, an employee to deliver, paid before delivered", async () => {
      const a = await mtm();
      await assert.rejects(s.changeStatus(a.orderId, "BEING_SEWN", admin), /deposit/);
      await paidDeposit(a.orderId);
      await s.changeStatus(a.orderId, "BEING_SEWN", admin);
      await s.changeStatus(a.orderId, "READY", admin);
      await assert.rejects(s.changeStatus(a.orderId, "ON_THE_WAY", admin), /delivers/);
      await assert.rejects(s.assignDelivery(a.orderId, admin.id, admin), /active employee/, "the admin login is not an employee");
      await s.assignDelivery(a.orderId, rider.id, admin);
      await s.changeStatus(a.orderId, "ON_THE_WAY", admin);
      await assert.rejects(s.changeStatus(a.orderId, "DELIVERED", admin), /not fully paid/);
      await s.recordCashPayment(a.orderId, admin);
      await s.changeStatus(a.orderId, "DELIVERED", admin);
      const detail = await s.getOrder(a.orderId);
      assert.equal(detail?.assignedTo?.name, "Jean Rider");
    });

    it("exchange period: copied onto ready-made orders at delivery; later changes don't touch them", async () => {
      const deliver = async (orderId: string) => {
        await s.assignDelivery(orderId, rider.id, admin);
        await s.changeStatus(orderId, "ON_THE_WAY", admin);
        await s.recordCashPayment(orderId, admin);
        await s.changeStatus(orderId, "DELIVERED", admin);
      };
      const readyMade = async (label: string) => {
        await makeSet(label, 1);
        const r = await s.placeOrder({ ...contact(), type: "READY_MADE", outfitSlug: "test-dress", setLabel: label, paymentMethod: "CASH_ON_DELIVERY" });
        await s.confirmCashOrder(r.orderId, admin);
        await s.changeStatus(r.orderId, "READY", admin);
        return r.orderId;
      };
      // Delivered before any number was set: nothing invented.
      const early = await readyMade("E1");
      await deliver(early);
      assert.equal((await orderRow(early)).exchangeDays, null);
      assert.equal((await s.getOrder(early))?.exchange?.kind, "not_set");

      await m.db().settings.update({ where: { id: 1 }, data: { exchangeDays: 14 } });
      const a = await readyMade("E2");
      await deliver(a);
      assert.equal((await orderRow(a)).exchangeDays, 14);

      // A shorter policy later: the delivered order keeps its 14 days.
      await m.db().settings.update({ where: { id: 1 }, data: { exchangeDays: 3 } });
      assert.equal((await orderRow(a)).exchangeDays, 14);
      const w = (await s.getOrder(a))?.exchange;
      assert.ok(w?.kind === "known" && w.days === 14 && w.open);

      // Sewn outfits are never exchanged: no period copied.
      const sewn = await mtm();
      await paidDeposit(sewn.orderId);
      await s.changeStatus(sewn.orderId, "BEING_SEWN", admin);
      await s.changeStatus(sewn.orderId, "READY", admin);
      await deliver(sewn.orderId);
      assert.equal((await orderRow(sewn.orderId)).exchangeDays, null);
      assert.equal((await s.getOrder(sewn.orderId))?.exchange, null);
      await assert.rejects(m.db().order.update({ where: { id: a }, data: { exchangeDays: 0 } }), /Order_exchangeDays_range/);
    });

    it("employees: records only; switched-off ones can't take new deliveries; history kept", async () => {
      await assert.rejects(s.createEmployee({ name: "", jobTitle: "Tailor" }, admin), s.EmployeeError);
      await assert.rejects(s.createEmployee({ name: "X", jobTitle: "Tailor", phone: "12" }, admin), /valid phone/);
      const a = await mtm();
      await paidDeposit(a.orderId);
      await s.changeStatus(a.orderId, "BEING_SEWN", admin);
      await s.changeStatus(a.orderId, "READY", admin);
      await s.setEmployeeActive(rider.id, false, admin);
      await assert.rejects(s.setEmployeeActive(rider.id, false, admin), /already/);
      await assert.rejects(s.assignDelivery(a.orderId, rider.id, admin), /active employee/);
      assert.equal((await s.listDeliveryPeople()).length, 0);
      await s.setEmployeeActive(rider.id, true, admin);
      await s.assignDelivery(a.orderId, rider.id, admin);
      const list = await s.listEmployees();
      assert.equal(list[0]?.phone, "+250788111222");
      assert.equal(list[0]?._count.deliveries, 1);
      assert.equal(await m.db().auditEvent.count({ where: { action: "STAFF_CHANGED", targetId: rider.id } }), 3);
    });

    it("the admin sees every order with all details; lists carry no personal data", async () => {
      const a = await mtm();
      await paidDeposit(a.orderId);
      const detail = await s.getOrder(a.orderId);
      assert.equal(detail?.client?.address, "Secret Street 9");
      assert.deepEqual(detail?.items[0]?.measurements, { bust: 91, waist: 71 });
      assert.equal(detail?.payments.length, 1);
      assert.equal(await s.getOrder("not-a-real-id"), null);
      const lists = JSON.stringify(await s.listOrders());
      assert.ok(!lists.includes("Private Client") && !lists.includes("Secret Street"), "lists carry no personal data");
    });

    it("custom design: photos only through the admin route; the client can decline the price", async () => {
      const c = await s.placeOrder(
        { ...contact(), type: "CUSTOM_DESIGN", description: "A long green kitenge dress", photoPaths: ["incoming/00000000-0000-4000-8000-000000000001"] },
        { processPhoto: async (_p, id) => `orders/${id}/x.webp` },
      );
      const detail = await s.getOrder(c.orderId);
      assert.equal(detail?.photos.length, 1);
      assert.match(detail?.photos[0]?.url ?? "", /^\/admin\/design-photos\/[a-z0-9]+$/, "no shareable signed link");
      await s.sendQuote(c.orderId, { subtotalRwf: 60000, note: "Lined" }, admin);
      await s.declineQuote(c.orderId);
      const order = await orderRow(c.orderId);
      assert.equal(order.status, "CANCELLED");
      assert.equal(order.cancelReason, "QUOTE_DECLINED");
      assert.equal(order.refundDueRwf, 0, "nothing was paid, nothing to refund");
      await assert.rejects(s.declineQuote(c.orderId), s.QuoteError);
      await assert.rejects(s.acceptQuote(c.orderId, { priceRwf: 60000, sentAtMs: 1 }), s.QuoteError);
      const actions = (await m.db().auditEvent.findMany({ where: { orderId: c.orderId }, orderBy: { createdAt: "asc" } })).map((e) => e.action);
      assert.deepEqual(actions, ["ORDER_PLACED", "QUOTE_SENT", "QUOTE_DECLINED", "ORDER_CANCELLED"]);
    });

    it("notes: the audit log records that a note was added, not its text", async () => {
      const a = await mtm();
      await assert.rejects(s.addNote(a.orderId, "   ", admin), s.NoteError);
      await assert.rejects(s.addNote("not-a-real-id", "Hello", admin), s.NoteError);
      await s.addNote(a.orderId, "Client prefers mornings", admin);
      const ev = await m.db().auditEvent.findFirstOrThrow({ where: { orderId: a.orderId, action: "NOTE_ADDED" } });
      assert.ok(!JSON.stringify(ev).includes("mornings"));
      assert.equal((await s.getOrder(a.orderId))?.notes[0]?.text, "Client prefers mornings");
    });

    it("the audit log can't be edited or deleted, and money actions write exactly one row", async () => {
      const a = await mtm();
      const p = await s.submitMomoPayment(a.orderId, "EE112233");
      await s.verifyPayment(p.id, admin);
      const verified = await m.db().auditEvent.findMany({ where: { paymentId: p.id, action: "PAYMENT_VERIFIED" } });
      assert.equal(verified.length, 1);
      assert.equal(verified[0]?.staffId, admin.id);
      await assert.rejects(m.db().auditEvent.update({ where: { id: verified[0]!.id }, data: { detail: "changed" } }), /cannot be changed or deleted/);
      await assert.rejects(m.db().auditEvent.delete({ where: { id: verified[0]!.id } }), /cannot be changed or deleted/);
      const details = (await m.db().auditEvent.findMany({ where: { orderId: a.orderId } })).map((e) => e.detail ?? "").join(" ");
      assert.ok(!/Private Client|0788|Secret Street|91/.test(details), "no personal data in the audit log");
    });

    it("quotes: the client accepts only the exact price they saw, and two presses at once accept it once", async () => {
      const c = await s.placeOrder(
        { ...contact(), type: "CUSTOM_DESIGN", description: "A long green kitenge dress", photoPaths: ["incoming/00000000-0000-4000-8000-000000000003"] },
        { processPhoto: async (_p, id) => `orders/${id}/x.webp` },
      );
      const t0 = Date.now();
      await s.sendQuote(c.orderId, { subtotalRwf: 60000 }, admin, new Date(t0));
      const seen = await shownQuote(c.orderId);
      assert.deepEqual(seen, { priceRwf: 60000, sentAtMs: t0 });

      // Huza changes the price while the client's page is still open.
      await s.sendQuote(c.orderId, { subtotalRwf: 75000 }, admin, new Date(t0 + 1000));
      await assert.rejects(s.acceptQuote(c.orderId, seen), { code: "changed" }, "stale quote refused");
      await assert.rejects(s.acceptQuote(c.orderId, { priceRwf: 60000, sentAtMs: t0 + 1000 }), { code: "changed" }, "old price refused");
      // Same price, new note: still a different quote.
      await s.sendQuote(c.orderId, { subtotalRwf: 75000, note: "Lined, with pockets" }, admin, new Date(t0 + 2000));
      await assert.rejects(s.acceptQuote(c.orderId, { priceRwf: 75000, sentAtMs: t0 + 1000 }), { code: "changed" }, "older version refused");
      assert.equal((await orderRow(c.orderId)).quoteAcceptedAt, null, "nothing accepted yet");

      // The current quote, pressed three times at once: accepted once.
      const now = await shownQuote(c.orderId);
      const results = await Promise.allSettled([s.acceptQuote(c.orderId, now), s.acceptQuote(c.orderId, now), s.acceptQuote(c.orderId, now)]);
      assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
      for (const r of results) if (r.status === "rejected") assert.ok(r.reason instanceof s.QuoteError);
      const accepted = await m.db().auditEvent.findMany({ where: { orderId: c.orderId, action: "QUOTE_ACCEPTED" } });
      assert.equal(accepted.length, 1);
      assert.equal(accepted[0]?.amountRwf, 75000);
      await assert.rejects(s.acceptQuote(c.orderId, now), /already accepted/);
      await assert.rejects(s.sendQuote(c.orderId, { subtotalRwf: 1 }, admin), s.QuoteError, "price fixed once accepted");
    });

    it("a MoMo payment on a cancelled order stays visible until resolved, is never counted, and becomes a refund to make", async () => {
      const a = await mtm();
      const p = await s.submitMomoPayment(a.orderId, "DD112233");
      await s.cancelByAdmin(a.orderId, admin);
      // Cancelled long ago: still listed.
      await m.db().order.update({ where: { id: a.orderId }, data: { cancelledAt: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000) } });
      const card = (await s.listOrders()).find((x) => x.id === a.orderId);
      assert.ok(card && card.stage === "cancelled" && card.paymentToCheck);
      assert.ok(s.inStage(card, "check_payment") && s.needsWork(card));
      assert.equal((await s.getOrder(a.orderId))?.pendingPaymentId, p.id);

      // Never counted toward a cancelled order.
      await assert.rejects(s.verifyPayment(p.id, admin), { code: "order_cancelled" });
      assert.equal((await m.db().payment.findUniqueOrThrow({ where: { id: p.id } })).status, "PENDING");

      // Two clicks at the same moment: recorded once.
      const results = await Promise.allSettled([s.markReceivedAfterCancel(p.id, admin), s.markReceivedAfterCancel(p.id, admin)]);
      assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
      const pay = await m.db().payment.findUniqueOrThrow({ where: { id: p.id } });
      assert.equal(pay.status, "CANCELLED", "kept, marked as arrived after the cancellation");
      assert.equal(pay.paidAt, null);
      const order = await orderRow(a.orderId);
      assert.equal(order.status, "CANCELLED");
      assert.equal(order.amountPaidRwf, 0, "not counted toward the order");
      assert.equal(order.refundDueRwf, 21000, "to be given back");
      const trail = await m.db().auditEvent.findMany({ where: { paymentId: p.id }, orderBy: { createdAt: "asc" } });
      assert.deepEqual(trail.map((e) => e.action), ["PAYMENT_SUBMITTED", "PAYMENT_RECEIVED_AFTER_CANCEL"]);
      assert.equal(await m.db().auditEvent.count({ where: { orderId: a.orderId, action: "PAYMENT_REJECTED" } }), 0, "not recorded as a rejection");
      assert.equal(trail[1]?.detail, s.RECEIVED_AFTER_CANCEL_DETAIL);
      const after = (await s.listOrders()).find((x) => x.id === a.orderId);
      assert.ok(after && !after.paymentToCheck && s.inStage(after, "refund_due"), "now waiting for the refund");

      // Only for cancelled orders: an open order's payment goes through the normal check.
      const b = await mtm();
      const pb = await s.submitMomoPayment(b.orderId, "DD445566");
      await assert.rejects(s.markReceivedAfterCancel(pb.id, admin), { code: "already_processed" });
    });

    it("refunds: cancelling a paid order owes the money back; refunds are recorded, never more than owed", async () => {
      const a = await mtm();
      await paidDeposit(a.orderId); // 21000 paid
      await assert.rejects(s.recordRefund(a.orderId, { amountRwf: 1000, method: "MTN_MOMO" }, admin), /cancelled orders only/);
      await s.cancelByAdmin(a.orderId, admin);
      assert.equal((await orderRow(a.orderId)).refundDueRwf, 21000);

      await assert.rejects(s.recordRefund(a.orderId, { amountRwf: 21001, method: "MTN_MOMO" }, admin), /At most 21,000/);
      await assert.rejects(s.recordRefund(a.orderId, { amountRwf: 1000, method: "CARD" }, admin), s.RefundError);
      await assert.rejects(s.recordRefund(a.orderId, { amountRwf: 0, method: "MTN_MOMO" }, admin), s.RefundError);

      // Partial refund, then the rest pressed twice at once: the second can't exceed what is owed.
      await s.recordRefund(a.orderId, { amountRwf: 10000, method: "MTN_MOMO", reference: "ab 12345" }, admin);
      const results = await Promise.allSettled([
        s.recordRefund(a.orderId, { amountRwf: 11000, method: "CASH_ON_DELIVERY" }, admin),
        s.recordRefund(a.orderId, { amountRwf: 11000, method: "CASH_ON_DELIVERY" }, admin),
      ]);
      assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
      const order = await orderRow(a.orderId);
      assert.equal(order.refundDueRwf, 0);
      assert.equal(order.amountPaidRwf, 21000, "money received stays recorded; refunds are separate rows");
      const refunds = await m.db().payment.findMany({ where: { orderId: a.orderId, kind: "REFUND" }, orderBy: { createdAt: "asc" } });
      assert.deepEqual(refunds.map((r) => [r.amountRwf, r.status, r.recordedById]), [[10000, "SUCCEEDED", admin.id], [11000, "SUCCEEDED", admin.id]]);
      const trail = await m.db().auditEvent.findMany({ where: { orderId: a.orderId, action: "REFUND_RECORDED" }, orderBy: { createdAt: "asc" } });
      assert.equal(trail.length, 2);
      assert.equal(trail[0]?.detail, "Refund sent by MTN MoMo, reference AB 12345");
      const detail = await s.getOrder(a.orderId);
      assert.equal(detail?.money.refundedRwf, 21000);
      assert.equal(detail?.money.refundDueRwf, 0);
      assert.equal((await s.listOrders()).find((x) => x.id === a.orderId)?.refundDueRwf, 0);
      await assert.rejects(s.recordRefund(a.orderId, { amountRwf: 1, method: "MTN_MOMO" }, admin), /Nothing is left/);
    });

    it("refunds: the admin can settle without refunding, and the client's details are kept until then", async () => {
      const a = await mtm();
      await paidDeposit(a.orderId);
      await s.cancelByAdmin(a.orderId, admin);
      // Cancelled long ago, but money is still owed: the phone number is kept.
      await m.db().order.update({ where: { id: a.orderId }, data: { cancelledAt: new Date(Date.now() - 60 * DAY) } });
      await m.purgePersonalData();
      assert.equal((await orderRow(a.orderId)).personalDataDeletedAt, null, "kept while a refund is owed");
      assert.ok(await m.db().orderPersonalData.findUnique({ where: { orderId: a.orderId } }));

      await assert.rejects(s.closeRefund(a.orderId, "made-up", admin), s.RefundError);
      await s.closeRefund(a.orderId, "kept_agreed", admin);
      await assert.rejects(s.closeRefund(a.orderId, "kept_agreed", admin), /no refund waiting/);
      const ev = await m.db().auditEvent.findFirstOrThrow({ where: { orderId: a.orderId, action: "REFUND_CLOSED" } });
      assert.equal(ev.amountRwf, 21000);
      assert.equal((await orderRow(a.orderId)).refundDueRwf, 0);

      await m.purgePersonalData();
      assert.ok((await orderRow(a.orderId)).personalDataDeletedAt, "deleted once settled");
      assert.equal(await m.db().orderPersonalData.findUnique({ where: { orderId: a.orderId } }), null);
    });

    it("personal-data deletion also clears the price note and internal notes", async () => {
      const c = await s.placeOrder(
        { ...contact(), type: "CUSTOM_DESIGN", description: "A long green kitenge dress", photoPaths: ["incoming/00000000-0000-4000-8000-000000000002"] },
        { processPhoto: async (_p, id) => `orders/${id}/y.webp` },
      );
      await s.sendQuote(c.orderId, { subtotalRwf: 60000, note: "For Private Client's wedding" }, admin);
      await s.addNote(c.orderId, "Call after 5pm", admin);
      await s.cancelByAdmin(c.orderId, admin);
      await m.db().order.update({ where: { id: c.orderId }, data: { cancelledAt: new Date(Date.now() - 40 * DAY) } });
      const r = await m.purgePersonalData();
      assert.equal(r.ordersFailed, 0);
      const order = await orderRow(c.orderId);
      assert.equal(order.quoteNote, null);
      assert.ok(order.personalDataDeletedAt);
      assert.equal(await m.db().staffNote.count({ where: { orderId: c.orderId } }), 0);
    });
  });

  describe("collection management", () => {
    let c: Awaited<ReturnType<typeof loadCollection>>;
    async function loadCollection() {
      process.env.STORAGE_DRIVER = "local-dev"; // photo files on local disk, no Supabase (refuses production)
      return {
        ...(await import("@/lib/collection/admin")),
        ...(await import("@/lib/collection/occasions")),
        ...(await import("@/lib/storage")),
        ...(await import("@/lib/storage/local-dev")),
      };
    }
    let admin: { id: string };
    const base = { description: "Nice", fabric: "Cotton", audience: "WOMEN" as const, priceRwf: 30000, occasionIds: [] as string[], featured: false, sortOrder: 0 };
    const auditCount = (action: string) => m.db().auditEvent.count({ where: { action: action as "OUTFIT_CHANGED" } });

    beforeEach(async () => {
      c ??= await loadCollection();
      admin = await m.db().adminUser.create({ data: { name: "Admin", email: "admin@test.local", passwordHash: "x" } });
    });

    it("simple form: photos, name, short description, price and sizes go live in one step", async () => {
      const staged = () => `incoming/${crypto.randomUUID()}`;
      const cleaned: string[] = [];
      const clean = async (_p: string, finalPath: string) => {
        cleaned.push(finalPath);
        return { path: finalPath, width: 600, height: 800 };
      };
      const input = {
        description: "Kitenge wrap. Blue and gold, knee length.",
        priceRwf: "25000",
        featured: true,
        sizes: ["m", "L"],
        photoPaths: [staged(), staged()],
      };
      const a = await c.createSimpleOutfit(input, admin, { clean });
      const row = await m.db().outfit.findUniqueOrThrow({ where: { id: a.id }, include: { sets: { orderBy: { label: "asc" } }, photos: { orderBy: { sortOrder: "asc" } }, template: true } });
      assert.equal(row.status, "PUBLISHED");
      assert.equal(row.featured, true);
      assert.equal(row.name, "Kitenge wrap");
      assert.equal(row.slug, "kitenge-wrap");
      assert.equal(c.nameFromDescription("blue and gold kitenge dress with short sleeves for weddings"), "Blue and gold kitenge dress with short");
      assert.equal(row.priceRwf, 25000);
      assert.equal(row.fabric, "");
      assert.deepEqual(row.sets.map((x) => [x.label, x.measurements]), [["L", {}], ["M", {}]]);
      assert.equal(row.photos.length, 2);
      assert.equal(row.photos[0]?.storagePath, cleaned[0]);
      assert.equal(row.template.name, "Sizes only");
      assert.equal(row.template.retired, true);
      assert.deepEqual(row.template.fields, []);
      assert.equal(await auditCount("OUTFIT_CHANGED"), 1);

      // A second one reuses the same built-in template and gets a free web address.
      const b = await c.createSimpleOutfit({ ...input, featured: false, sizes: [], photoPaths: [staged()] }, admin, { clean });
      const rowB = await m.db().outfit.findUniqueOrThrow({ where: { id: b.id }, include: { sets: true } });
      assert.deepEqual(rowB.sets.map((x) => x.label), ["ONE SIZE"]); // no sizes = one size
      assert.equal(rowB.templateId, row.templateId);
      assert.equal(rowB.slug, "kitenge-wrap-2");
      assert.equal(rowB.featured, false);
      // Hidden from the Templates page.
      assert.ok(!(await m.listTemplates()).some((t) => t.name === "Sizes only"));

      // Editing: title, description, price and home page; empty title = from the description.
      await c.updateSimpleOutfit(a.id, { name: "", description: "Mustard two-piece. Stylish.", priceRwf: "30000", featured: false }, admin);
      const edited = await m.db().outfit.findUniqueOrThrow({ where: { id: a.id } });
      assert.deepEqual([edited.name, edited.description, edited.priceRwf, edited.featured, edited.slug], ["Mustard two-piece", "Mustard two-piece. Stylish.", 30000, false, "kitenge-wrap"]);
      await c.updateSimpleOutfit(a.id, { name: "Gold set", description: "Mustard two-piece. Stylish.", priceRwf: "30000", featured: true }, admin);
      assert.equal((await m.db().outfit.findUniqueOrThrow({ where: { id: a.id } })).name, "Gold set");
      await assert.rejects(c.updateSimpleOutfit(a.id, { name: "", description: "", priceRwf: "30000", featured: false }, admin), /short description/);
      await assert.rejects(c.updateSimpleOutfit(a.id, { name: "", description: "x", priceRwf: "0", featured: false }, admin), /price/);

      await assert.rejects(c.createSimpleOutfit({ ...input, photoPaths: [] }, admin, { clean }), /at least one photo/);
      await assert.rejects(c.createSimpleOutfit({ ...input, photoPaths: [1, 2, 3, 4, 5].map(staged) }, admin, { clean }), /At most 4 photos/);
      await assert.rejects(c.createSimpleOutfit({ ...input, photoPaths: ["outfits/x.webp"] }, admin, { clean }), /not found/);
      await assert.rejects(c.createSimpleOutfit({ ...input, sizes: ["M", "m"] }, admin, { clean }), /listed twice/);
      await assert.rejects(c.createSimpleOutfit({ ...input, priceRwf: "0" }, admin, { clean }), /price/);
      await assert.rejects(c.createSimpleOutfit({ ...input, description: "x".repeat(301) }, admin, { clean }), /under 300/);
      await assert.rejects(m.createTemplate("sizes only", [{ key: "bust", label: "Bust" }], admin), /used by the shop/);
    });

    it("payment receipts: photos are cleaned, PDFs kept, anything else or over 5 MB refused", async () => {
      const r = await import("@/lib/storage/payment-receipts");
      const stage = async (bytes: Buffer, type: string) => {
        const path = `incoming/${crypto.randomUUID()}`;
        await c.uploadFile(c.CUSTOM_DESIGN_BUCKET, path, bytes, type);
        return path;
      };
      const png = await sharp({ create: { width: 30, height: 40, channels: 3, background: "#a33" } }).png().toBuffer();
      const photo = await r.storeReceipt(await stage(png, "image/png"), "order1");
      assert.equal(photo.type, "image/webp");
      assert.match(photo.path, /^receipts\/order1\/[0-9a-f-]{36}\.webp$/);
      const pdfBytes = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");
      const pdf = await r.storeReceipt(await stage(pdfBytes, "application/pdf"), "order1");
      assert.equal(pdf.type, "application/pdf");
      assert.deepEqual(await c.downloadFile(c.CUSTOM_DESIGN_BUCKET, pdf.path), pdfBytes);

      const fake = await stage(Buffer.from("<html><script>alert(1)</script></html>"), "application/pdf");
      await assert.rejects(r.storeReceipt(fake, "order1"), /photo .* or a PDF/);
      await assert.rejects(c.downloadFile(c.CUSTOM_DESIGN_BUCKET, fake)); // the staged original is always deleted
      const big = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(r.MAX_RECEIPT_BYTES)]);
      await assert.rejects(r.storeReceipt(await stage(big, "application/pdf"), "order1"), /larger than 5 MB/);
      await assert.rejects(r.storeReceipt("receipts/order1/other.pdf", "order1"), /not found/);
      await assert.rejects(r.storeReceipt(`incoming/${crypto.randomUUID()}`, "order1"), /not found/);
    });

    it("adds outfits as drafts with a free web address, and audits it", async () => {
      const a = await c.createOutfit({ ...base, name: "Test Dress", templateId }, admin);
      const row = await m.db().outfit.findUniqueOrThrow({ where: { id: a.id } });
      assert.equal(row.status, "DRAFT");
      assert.equal(row.slug, "test-dress-2"); // "test-dress" is taken by the fixture
      await assert.rejects(c.createOutfit({ ...base, name: "Other", slug: "test-dress", templateId }, admin), /already uses this web address/);
      await assert.rejects(c.createOutfit({ ...base, name: "Bad", slug: "Bad Slug!", templateId }, admin), /small letters/);
      await assert.rejects(c.createOutfit({ ...base, name: "", templateId }, admin), /name/);
      await assert.rejects(c.createOutfit({ ...base, name: "No price", priceRwf: -1, templateId }, admin), /negative/);
      assert.equal(await auditCount("OUTFIT_CHANGED"), 1);
    });

    it("publishes only with a price and a description", async () => {
      const a = await c.createOutfit({ ...base, name: "Free", priceRwf: 0, templateId }, admin);
      await assert.rejects(c.setOutfitStatus(a.id, "PUBLISHED", admin), /price/);
      await c.updateOutfit(a.id, { ...base, name: "Free", description: "", templateId }, admin);
      await assert.rejects(c.setOutfitStatus(a.id, "PUBLISHED", admin), /description/);
      await c.updateOutfit(a.id, { ...base, name: "Free", templateId }, admin);
      await c.setOutfitStatus(a.id, "PUBLISHED", admin);
      await assert.rejects(c.updateOutfit(a.id, { ...base, name: "Free", priceRwf: 0, templateId }, admin), /needs a price/);
      await c.setOutfitStatus(a.id, "HIDDEN", admin);
      assert.equal((await m.db().outfit.findUniqueOrThrow({ where: { id: a.id } })).status, "HIDDEN");
    });

    it("checks a size's measurements against the template and refuses a second size with the same name", async () => {
      await assert.rejects(c.addSet(outfitId, { label: "a", measurements: { bust: "90" }, stock: "1" }, admin), /waist/);
      await assert.rejects(c.addSet(outfitId, { label: "a", measurements: { bust: "90", waist: "999" }, stock: "1" }, admin), /between 1 and 300/);
      await assert.rejects(c.addSet(outfitId, { label: "a", measurements: { bust: "90", waist: "70" }, stock: "-1" }, admin), /negative/);
      const s = await c.addSet(outfitId, { label: " a ", measurements: { bust: "90,5", waist: "70" }, stock: "3" }, admin);
      const row = await m.db().measurementSet.findUniqueOrThrow({ where: { id: s.id } });
      assert.equal(row.label, "A");
      assert.deepEqual(row.measurements, { bust: 90.5, waist: 70 });
      assert.equal(row.stockAvailable, 3);
      await assert.rejects(c.addSet(outfitId, { label: "A", measurements: { bust: "92", waist: "72" }, stock: "0" }, admin), /already has a size A/);
    });

    it("adds and removes pieces without ever going below zero, even at the same moment", async () => {
      const s = await makeSet("A", 3);
      assert.equal(await c.adjustStock(s.id, 2, "sewn", admin), 5);
      await assert.rejects(c.adjustStock(s.id, -6, "", admin), /Only 5 pieces/);
      const results = await Promise.allSettled([c.adjustStock(s.id, -3, "", admin), c.adjustStock(s.id, -3, "", admin)]);
      assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
      assert.equal(await stockOf(s.id), 2);
      await assert.rejects(c.adjustStock(s.id, 0, "", admin), /how many/);
      await assert.rejects(c.adjustStock(s.id, 1001, "", admin), /At most/);
      assert.equal(await auditCount("STOCK_CHANGED"), 2);
    });

    it("keeps a size that was ordered: no change of measurements or name, no delete; switching off works", async () => {
      const s = await makeSet("A", 2);
      const order = await placeOrder(s.id);
      await m.db().orderItem.create({ data: { orderId: order.id, outfitId, measurementSetId: s.id, outfitName: "Test Dress", setLabel: "A" } });
      await assert.rejects(c.updateSet(s.id, { label: "Z", measurements: { bust: "99", waist: "79" } }, admin), /already ordered/);
      await assert.rejects(c.deleteSet(s.id, admin), /already ordered/);
      await c.setSetActive(s.id, false, admin);
      assert.equal((await m.db().measurementSet.findUniqueOrThrow({ where: { id: s.id } })).active, false);
      assert.equal(await auditCount("SET_ACTIVE_CHANGED"), 1);

      const fresh = await makeSet("B", 0);
      await c.updateSet(fresh.id, { label: "C", measurements: { bust: "95", waist: "75" } }, admin);
      assert.equal((await m.db().measurementSet.findUniqueOrThrow({ where: { id: fresh.id } })).label, "C");
      await c.deleteSet(fresh.id, admin);
      assert.equal(await m.db().measurementSet.count({ where: { id: fresh.id } }), 0);
    });

    it("never deletes an outfit that was ordered", async () => {
      const s = await makeSet("A", 2);
      const order = await placeOrder(s.id);
      await m.db().orderItem.create({ data: { orderId: order.id, outfitId, measurementSetId: s.id, outfitName: "Test Dress", setLabel: "A" } });
      await assert.rejects(c.deleteOutfit(outfitId, admin), /Hide it instead/);
      assert.equal(await m.db().outfit.count({ where: { id: outfitId } }), 1);
    });

    it("locks the template once the outfit has sizes; editing a used template makes a new version", async () => {
      const other = await m.db().measurementTemplate.create({ data: { name: "Shirt", fields: [{ key: "chest", label: "Chest" }] } });
      await makeSet("A", 1);
      await assert.rejects(c.updateOutfit(outfitId, { ...base, name: "Test Dress", templateId: other.id }, admin), /template can't change/);

      const r = await m.editTemplateFields(templateId, m.fieldsFromRows([{ key: "bust", label: "Bust" }, { key: "waist", label: "Waist" }, { label: "Hips" }]), admin);
      assert.deepEqual(r, { newVersion: true, version: 2 });
      const versions = await m.db().measurementTemplate.findMany({ where: { name: "Dress" }, orderBy: { version: "asc" } });
      assert.deepEqual(versions.map((v) => [v.version, v.retired]), [[1, true], [2, false]]);
      assert.equal((await m.db().outfit.findUniqueOrThrow({ where: { id: outfitId } })).templateId, templateId);
      await assert.rejects(m.editTemplateFields(templateId, m.fieldsFromRows([{ label: "X" }]), admin), /older version|old version/);
      await assert.rejects(m.deleteTemplate(templateId, admin), /can't be deleted/);
      await m.deleteTemplate(versions[1]!.id, admin); // unused version 2: deleted, version 1 is current again
      assert.equal((await m.db().measurementTemplate.findUniqueOrThrow({ where: { id: templateId } })).retired, false);
      assert.equal(await auditCount("TEMPLATE_CHANGED"), 2);
    });

    it("turns requested measurements into a size once", async () => {
      const g = await m.db().requestedMeasurementGroup.create({ data: { outfitId, measurements: { bust: 104, waist: 88 }, requestCount: 6 } });
      const s = await c.addSetFromRequest(g.id, "d", admin);
      const set = await m.db().measurementSet.findUniqueOrThrow({ where: { id: s.id } });
      assert.equal(set.label, "D");
      assert.equal(set.stockAvailable, 0);
      assert.deepEqual(set.measurements, { bust: 104, waist: 88 });
      assert.equal((await m.db().requestedMeasurementGroup.findUniqueOrThrow({ where: { id: g.id } })).addedAsSetId, s.id);
      await assert.rejects(c.addSetFromRequest(g.id, "E", admin), /already added/);
      const old = await m.db().requestedMeasurementGroup.create({ data: { outfitId, measurements: { chest: 100 }, requestCount: 2 } });
      await assert.rejects(c.addSetFromRequest(old.id, "F", admin), /older measurement list/);
    });

    it("photos: cleaned, ordered, described and removed with their files", async () => {
      const { access } = await import("node:fs/promises");
      const exists = (p: string) => access(c.localFilePath(c.OUTFIT_BUCKET, p)).then(() => true, () => false);
      const png = await sharp({ create: { width: 30, height: 40, channels: 3, background: "#a33" } }).png().toBuffer();
      const upload = async () => {
        const slot = await c.createPhotoSlot();
        await c.uploadFile(c.CUSTOM_DESIGN_BUCKET, slot.path, png, "image/png"); // what the browser's PUT does
        return slot.path;
      };
      const first = await upload();
      await c.addPhoto(outfitId, first, "", admin);
      await c.addPhoto(outfitId, await upload(), "Back view", admin);
      await assert.rejects(c.addPhoto(outfitId, first, "", admin)); // the staging original is gone
      await assert.rejects(c.addPhoto(outfitId, "orders/x/y.webp", "", admin), /Unknown upload/);

      let photos = await m.db().outfitPhoto.findMany({ where: { outfitId }, orderBy: { sortOrder: "asc" } });
      assert.equal(photos.length, 2);
      assert.equal(photos[0]!.alt, "Test Dress");
      assert.deepEqual([photos[0]!.width, photos[0]!.height], [30, 40]);
      assert.ok(photos.every((p) => p.storagePath.startsWith(`${outfitId}/`) && p.storagePath.endsWith(".webp")));
      assert.ok(await exists(photos[0]!.storagePath));

      await c.movePhoto(photos[1]!.id, "up", admin);
      photos = await m.db().outfitPhoto.findMany({ where: { outfitId }, orderBy: { sortOrder: "asc" } });
      assert.equal(photos[0]!.alt, "Back view");
      await assert.rejects(c.updatePhotoAlt(photos[0]!.id, "  ", admin), /Describe/);
      await c.updatePhotoAlt(photos[0]!.id, "Back", admin);

      await c.deletePhoto(photos[0]!.id, admin);
      assert.equal(await exists(photos[0]!.storagePath), false);

      // Deleting a never-ordered outfit deletes its remaining photo file too.
      await c.deleteOutfit(outfitId, admin);
      assert.equal(await exists(photos[1]!.storagePath), false);
      assert.equal(await m.db().outfitPhoto.count(), 0);
    });

    it("occasions: unique names, renaming, and deleting only removes the tag", async () => {
      const o = await c.createOccasion("Wedding", admin);
      await assert.rejects(c.createOccasion(" wedding ", admin), /already exists/);
      await c.updateOutfit(outfitId, { ...base, name: "Test Dress", templateId, occasionIds: [o.id] }, admin);
      await c.renameOccasion(o.id, "Weddings", admin);
      assert.equal((await m.db().occasion.findUniqueOrThrow({ where: { id: o.id } })).slug, "weddings");
      await c.deleteOccasion(o.id, admin);
      assert.equal(await m.db().outfit.count({ where: { id: outfitId } }), 1);
      assert.equal(await auditCount("OCCASION_CHANGED"), 3);
    });
  });

  describe("settings and delivery", () => {
    let st: Awaited<ReturnType<typeof loadSettings>>;
    async function loadSettings() {
      return { ...(await import("@/lib/admin/settings")), bcrypt: (await import("bcryptjs")).default };
    }
    let admin: { id: string };
    const settings = () => m.db().settings.findUniqueOrThrow({ where: { id: 1 } });
    const rules = { depositPercent: "50", stockHoldHours: "48", quoteExpiryDays: "14", personalDataRetentionDays: "30", fitMarginCm: "2", requestGroupMarginCm: "2", requestAlertThreshold: "5" };

    beforeEach(async () => {
      st ??= await loadSettings();
      admin = await m.db().adminUser.create({ data: { name: "Admin", email: "admin@test.local", passwordHash: await st.bcrypt.hash("old-password-123", 4) } });
    });

    it("won't open orders until a zone, a payment method, a contact number and a published outfit exist", async () => {
      await m.db().settings.update({ where: { id: 1 }, data: { enabledPaymentMethods: [] } });
      const missing = await st.readiness();
      assert.equal(missing.length, 3); // the fixture outfit is published
      await assert.rejects(st.setOrdersOpen(true, admin), /Not ready yet/);
      await st.saveZone(null, { name: "Kigali – Gasabo", feeRwf: "2,500" }, admin);
      await st.updatePayments({ cash: true, momoNumber: "", momoAccountName: "" }, admin);
      await st.updateShopDetails({ businessName: "Huza Fashion", phone: "0788 123 456", whatsappNumber: "", email: "", address: "", openingHours: "" }, admin);
      assert.deepEqual(await st.readiness(), []);
      await st.setOrdersOpen(true, admin);
      assert.equal((await settings()).ordersOpen, true);
      assert.equal((await settings()).phone, "+250788123456");
    });

    it("while open, keeps at least one zone, one payment method and a contact number", async () => {
      const zone = await m.db().deliveryZone.create({ data: { name: "Kigali", feeRwf: 2000 } });
      await m.db().settings.update({ where: { id: 1 }, data: { ordersOpen: true, enabledPaymentMethods: ["CASH_ON_DELIVERY"], phone: "+250788123456" } });
      await assert.rejects(st.setZoneActive(zone.id, false, admin), /keep at least one zone/);
      await assert.rejects(st.deleteZone(zone.id, admin), /keep at least one zone/);
      await assert.rejects(st.updatePayments({ cash: false, momoNumber: "", momoAccountName: "" }, admin), /at least one way to pay/);
      await assert.rejects(st.updateShopDetails({ businessName: "Huza", phone: "", whatsappNumber: "", email: "", address: "", openingHours: "" }, admin), /phone or WhatsApp/);
      await st.setOrdersOpen(false, admin);
      await st.setZoneActive(zone.id, false, admin);
      assert.equal((await m.db().deliveryZone.findUniqueOrThrow({ where: { id: zone.id } })).active, false);
    });

    it("zones: unique names, valid fees, and a used zone can't be deleted", async () => {
      await st.saveZone(null, { name: "Kicukiro", feeRwf: "3000" }, admin);
      await assert.rejects(st.saveZone(null, { name: "Kicukiro", feeRwf: "1" }, admin), /already exists/);
      await assert.rejects(st.saveZone(null, { name: "Bad", feeRwf: "-5" }, admin), /negative/);
      await assert.rejects(st.saveZone(null, { name: "", feeRwf: "5" }, admin), /zone name/);
      const zone = await m.db().deliveryZone.findFirstOrThrow({ where: { name: "Kicukiro" } });
      const s = await makeSet("A", 1);
      const order = await placeOrder(s.id);
      await m.db().order.update({ where: { id: order.id }, data: { deliveryZoneId: zone.id } });
      await assert.rejects(st.deleteZone(zone.id, admin), /Switch it off instead/);
      await st.saveZone(zone.id, { name: "Kicukiro", feeRwf: "3500" }, admin);
      const a = await m.db().auditEvent.findFirstOrThrow({ where: { action: "ZONE_CHANGED", targetId: zone.id }, orderBy: { createdAt: "desc" } });
      assert.match(a.detail ?? "", /3000 → 3500/);
    });

    it("payments: MoMo needs both the number and the name", async () => {
      await assert.rejects(st.updatePayments({ cash: true, momoNumber: "0788 000 111", momoAccountName: "" }, admin), /both/);
      await assert.rejects(st.updatePayments({ cash: true, momoNumber: "12", momoAccountName: "Huza Ltd" }, admin), /valid MoMo number/);
      await st.updatePayments({ cash: false, momoNumber: "0788 000 111", momoAccountName: "Huza Ltd" }, admin);
      const s = await settings();
      assert.deepEqual([s.momoNumber, s.momoAccountName, s.enabledPaymentMethods], ["+250788000111", "Huza Ltd", []]);
    });

    it("exchange period: whole days 1–60, every change recorded, same value is no change", async () => {
      for (const bad of ["0", "-3", "61", "2.5", "x", ""]) await assert.rejects(st.updateExchangeDays({ exchangeDays: bad }, admin), st.SettingsError, bad);
      assert.equal((await settings()).exchangeDays, null);
      assert.deepEqual(await st.updateExchangeDays({ exchangeDays: "7" }, admin), { changed: true, days: 7 });
      assert.deepEqual(await st.updateExchangeDays({ exchangeDays: "7" }, admin), { changed: false, days: 7 });
      await st.updateExchangeDays({ exchangeDays: "10" }, admin);
      assert.equal((await settings()).exchangeDays, 10);
      const log = await m.db().auditEvent.findMany({ where: { action: "SETTINGS_CHANGED", detail: { startsWith: "Exchange period" } }, orderBy: { createdAt: "asc" } });
      assert.deepEqual(log.map((l) => [l.detail, l.staffId]), [["Exchange period changed (not set → 7 days)", admin.id], ["Exchange period changed (7 days → 10 days)", admin.id]]);
      await assert.rejects(m.db().settings.update({ where: { id: 1 }, data: { exchangeDays: 61 } }), /Settings_exchangeDays_range/);
    });

    it("order rules are checked and the change is recorded", async () => {
      await assert.rejects(st.updateOrderRules({ ...rules, depositPercent: "5" }, admin), /at least 10/);
      await assert.rejects(st.updateOrderRules({ ...rules, fitMarginCm: "11" }, admin), /at most 10/);
      await assert.rejects(st.updateOrderRules({ ...rules, personalDataRetentionDays: "x" }, admin));
      await st.updateOrderRules({ ...rules, depositPercent: "60", fitMarginCm: "2.5" }, admin);
      const s = await settings();
      assert.deepEqual([s.depositPercent, s.fitMarginCm], [60, 2.5]);
      const a = await m.db().auditEvent.findFirstOrThrow({ where: { action: "SETTINGS_CHANGED" }, orderBy: { createdAt: "desc" } });
      assert.match(a.detail ?? "", /deposit % 50 → 60/);
    });

    it("password change: checks the current one, then logs out every session", async () => {
      await assert.rejects(st.changeAdminPassword(admin.id, { current: "wrong-password-1", next: "new-password-456", confirm: "new-password-456" }), /current password is wrong/);
      await assert.rejects(st.changeAdminPassword(admin.id, { current: "old-password-123", next: "new-password-456", confirm: "other-password-789" }), /not the same/);
      await assert.rejects(st.changeAdminPassword(admin.id, { current: "old-password-123", next: "short", confirm: "short" }), /at least 12/);
      await st.changeAdminPassword(admin.id, { current: "old-password-123", next: "new-password-456", confirm: "new-password-456" });
      const row = await m.db().adminUser.findUniqueOrThrow({ where: { id: admin.id } });
      assert.equal(row.sessionVersion, 1);
      assert.ok(await st.bcrypt.compare("new-password-456", row.passwordHash));
      assert.ok(!(await st.bcrypt.compare("old-password-123", row.passwordHash)));
      assert.equal(await m.db().auditEvent.count({ where: { action: "STAFF_CHANGED", detail: { contains: "password" } } }), 1);
    });
  });

  describe("two-step login", () => {
    it("setup, one use per code, recovery codes, rate limit and reset", async () => {
      const tf = await import("@/lib/auth/two-factor");
      const admin = await m.db().adminUser.create({ data: { name: "A", email: "2fa@example.com", passwordHash: "x" } });
      const row = () => m.db().adminUser.findUniqueOrThrow({ where: { id: admin.id } });
      // A password alone shows no QR code: the setup code comes first.
      assert.deepEqual(await tf.setupState(admin, false), { state: "needs_code" });
      const setupCode = await tf.issueSetupCode(admin.id);
      assert.ok(!(await row()).totpSetupCodeHash?.includes(setupCode.replace(/-/g, "")));
      assert.deepEqual(await tf.unlockSetup(admin.id, "WRNG-CODE-XXXX"), { ok: false, reason: "wrong" });
      assert.deepEqual(await tf.unlockSetup(admin.id, setupCode.toLowerCase()), { ok: true });
      const first = await tf.setupState(admin, true);
      assert.equal(first.state, "scan");
      assert.equal((await tf.setupState(admin, false)).state, "needs_code", "another login without the setup pass sees no QR code");
      // Typing the setup code again makes a NEW key: a key seen earlier is useless.
      assert.deepEqual(await tf.unlockSetup(admin.id, setupCode), { ok: true });
      const setup = await tf.setupState(admin, true);
      assert.ok(setup.state === "scan" && first.state === "scan" && setup.keyText !== first.keyText);
      const again = await tf.setupState(admin, true);
      assert.ok(again.state === "scan" && setup.state === "scan" && again.keyText === setup.keyText); // reloading keeps the key
      const stored = (await row()).totpSecret!;
      assert.ok(!stored.includes(setup.keyText));
      const secret = tf.decryptSecret(stored, admin.id);
      const now = Date.now();
      const code = tf.totpAt(secret, Math.floor(now / 30000));

      // Without the setup pass, a right code does not switch it on.
      assert.deepEqual(await tf.checkSecondStep(admin.id, code, now), { ok: false, reason: "wrong" });
      // Two phones at the same moment: one wins.
      const both = await Promise.all([tf.checkSecondStep(admin.id, code, now, { mayEnrol: true }), tf.checkSecondStep(admin.id, code, now, { mayEnrol: true })]);
      assert.equal(both.filter((r) => r.ok).length, 1);
      const won = both.find((r) => r.ok);
      const codes = won?.ok ? won.recoveryCodes! : [];
      assert.equal(codes.length, 8);
      assert.equal((await row()).recoveryCodeHashes.length, 8);
      assert.ok(!(await row()).recoveryCodeHashes.includes(codes[0]!));
      assert.deepEqual(await tf.setupState(admin, true), { state: "on" }); // the key is never shown again
      assert.equal((await row()).totpSetupCodeHash, null, "the setup code is used up");
      assert.deepEqual(await tf.unlockSetup(admin.id, setupCode), { ok: false, reason: "wrong" });
      await assert.rejects(tf.issueSetupCode(admin.id), tf.TwoFactorSetupError);

      assert.equal((await tf.checkSecondStep(admin.id, code, now)).ok, false); // same code again
      const next = await tf.checkSecondStep(admin.id, tf.totpAt(secret, Math.floor(now / 30000) + 1), now);
      assert.deepEqual(next, { ok: true, recoveryCodes: undefined });

      assert.ok((await tf.checkSecondStep(admin.id, codes[0]!.toLowerCase(), now)).ok);
      assert.equal((await tf.checkSecondStep(admin.id, codes[0]!, now)).ok, false);
      assert.equal((await row()).recoveryCodeHashes.length, 7);

      for (let i = 0; i < 10; i++) await tf.checkSecondStep(admin.id, "000000", now);
      assert.deepEqual(await tf.checkSecondStep(admin.id, codes[1]!, now), { ok: false, reason: "rate_limited" });

      await tf.resetTwoFactor(admin.id);
      const after = await row();
      assert.deepEqual([after.totpSecret, after.totpEnabledAt, after.recoveryCodeHashes.length, after.sessionVersion, after.totpSetupCodeHash], [null, null, 0, 1, null]);
    });

    it("an expired setup code is refused", async () => {
      const tf = await import("@/lib/auth/two-factor");
      const admin = await m.db().adminUser.create({ data: { name: "B", email: "setup@example.com", passwordHash: "x" } });
      const code = await tf.issueSetupCode(admin.id, Date.now() - 25 * 60 * 60 * 1000);
      assert.deepEqual(await tf.unlockSetup(admin.id, code), { ok: false, reason: "expired" });
      assert.equal((await m.db().adminUser.findUniqueOrThrow({ where: { id: admin.id } })).totpSecret, null);
    });

    it("log out ends every session of the account, once, and is recorded", async () => {
      const { endAllSessions } = await import("@/lib/auth/admin");
      const admin = await m.db().adminUser.create({ data: { name: "C", email: "logout@example.com", passwordHash: "x" } });
      assert.equal(await endAllSessions(admin.id, 0), true);
      assert.equal((await m.db().adminUser.findUniqueOrThrow({ where: { id: admin.id } })).sessionVersion, 1);
      // An old (copied) session can't do it again: it is already refused.
      assert.equal(await endAllSessions(admin.id, 0), false);
      assert.equal(await m.db().auditEvent.count({ where: { staffId: admin.id, detail: "Logged out (every device)" } }), 1);
    });
  });

  describe("notifications", () => {
    let n: Awaited<ReturnType<typeof loadNotify>>;
    async function loadNotify() {
      return { ...(await import("@/lib/notify")), ...(await import("@/lib/orders/place")), ...(await import("@/lib/privacy/purge")) };
    }
    const realFetch = globalThis.fetch;
    let calls: { url: string; body: string }[] = [];
    let respond = 200;
    const saved: Record<string, string | undefined> = {};
    const ENV = { RESEND_API_KEY: "re_test", EMAIL_FROM: "Huza <orders@test.local>", WHATSAPP_ACCESS_TOKEN: "wa_test", WHATSAPP_PHONE_NUMBER_ID: "123", APP_URL: "https://huza.example" };

    beforeEach(async () => {
      n ??= await loadNotify();
      for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; }
      calls = [];
      respond = 200;
      globalThis.fetch = (async (url: string, init: RequestInit) => {
        calls.push({ url: String(url), body: String(init.body) });
        return new Response("{}", { status: respond });
      }) as typeof fetch;
      const db = m.db();
      await db.settings.update({ where: { id: 1 }, data: { ordersOpen: true, enabledPaymentMethods: ["CASH_ON_DELIVERY"], depositPercent: 50 } });
      await db.deliveryZone.create({ data: { name: "Kigali", feeRwf: 2000 } });
      await db.adminUser.create({ data: { name: "Admin", email: "admin@test.local", passwordHash: "x" } });
    });
    after(() => {
      globalThis.fetch = realFetch;
      for (const k of Object.keys(ENV)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    });

    const order = async (email?: string) => {
      const zone = await m.db().deliveryZone.findFirstOrThrow();
      return n.placeOrder({ name: "Private Client", phone: "0788 555 444", email, address: "Secret Street 9", zoneId: zone.id, consent: true, type: "MADE_TO_MEASURE", outfitSlug: "test-dress", measurements: { bust: 91, waist: 71 } });
    };

    it("an order queues the client's email and WhatsApp and the admin's email, with no personal data stored", async () => {
      const o = await order("client@test.local");
      const rows = await m.db().notification.findMany({ where: { orderId: o.orderId }, orderBy: { event: "asc" } });
      assert.deepEqual(rows.map((r) => `${r.event}/${r.toClient ? "client" : "admin"}/${r.channel}`).sort(), ["new_order/admin/EMAIL", "order_received/client/EMAIL", "order_received/client/WHATSAPP"]);
      const r = await n.deliverPending();
      assert.deepEqual(r, { sent: 3, skipped: 0, failed: 0 });
      const wa = calls.find((c) => c.url.includes("graph.facebook.com"))!;
      assert.match(wa.body, /"to":"250788555444"/);
      assert.match(wa.body, /huza_order_update/);
      const all = calls.map((c) => c.body).join(" ");
      assert.ok(!all.includes("Secret Street") && !all.includes("Private Client") && !all.includes("91"), "no address, name or measurements in messages");
      assert.ok(calls.some((c) => c.body.includes("admin@test.local")));
      const stored = JSON.stringify(await m.db().notification.findMany());
      assert.ok(!stored.includes("0788") && !stored.includes("+250") && !stored.includes("client@test.local"), "outbox holds no contact details");
    });

    it("a Contact page message emails the alert address, without the message itself", async () => {
      const c = await import("@/lib/contact/messages");
      await m.db().settings.update({ where: { id: 1 }, data: { alertEmail: "owner@test.local" } });
      const v = c.validateContact({ topic: "other", name: "Private Visitor", phone: "0788 555 444", message: "Secret question about my dress" });
      assert.ok("data" in v);
      await c.saveContactMessage(v.data);
      assert.deepEqual(await n.deliverPending(), { sent: 1, skipped: 0, failed: 0 });
      const mail = calls.find((x) => x.url.includes("resend"))!;
      assert.deepEqual(JSON.parse(mail.body).to, ["owner@test.local"]);
      assert.ok(mail.body.includes("https://huza.example/admin/messages"));
      assert.ok(!/Private Visitor|788 ?555|Secret question/.test(mail.body), "no personal data in the alert");
      // Without an alert address, the admin login email is used.
      await m.db().settings.update({ where: { id: 1 }, data: { alertEmail: null } });
      calls = [];
      await c.saveContactMessage(v.data);
      await n.deliverPending();
      assert.deepEqual(JSON.parse(calls.find((x) => x.url.includes("resend"))!.body).to, ["admin@test.local"]);
    });

    it("with Resend's test sender, only the admin is emailed", async () => {
      process.env.EMAIL_FROM = "HUZA FASHION <onboarding@resend.dev>";
      delete process.env.WHATSAPP_ACCESS_TOKEN;
      try {
        assert.equal(n.emailToClients(), false);
        const o = await order("client@test.local");
        const rows = await m.db().notification.findMany({ where: { orderId: o.orderId } });
        assert.deepEqual(rows.map((r) => `${r.event}/${r.toClient ? "client" : "admin"}/${r.channel}`), ["new_order/admin/EMAIL"]);
      } finally {
        process.env.EMAIL_FROM = ENV.EMAIL_FROM;
        process.env.WHATSAPP_ACCESS_TOKEN = ENV.WHATSAPP_ACCESS_TOKEN;
      }
    });

    it("skips email when the client gave none, and everything once the details are deleted", async () => {
      const o = await order();
      await n.deliverPending();
      const email = await m.db().notification.findFirstOrThrow({ where: { orderId: o.orderId, toClient: true, channel: "EMAIL" } });
      assert.equal(email.status, "SKIPPED");
      await m.db().$transaction(async (tx) => {
        await tx.orderPersonalData.delete({ where: { orderId: o.orderId } });
        await tx.order.update({ where: { id: o.orderId }, data: { personalDataDeletedAt: new Date() } });
        await tx.notification.create({ data: { event: "delivered", toClient: true, channel: "WHATSAPP", orderId: o.orderId } });
      });
      calls = [];
      const r = await n.deliverPending();
      assert.equal(r.skipped, 1);
      assert.equal(calls.length, 0);
    });

    it("retries a failing provider, then gives up as FAILED", async () => {
      respond = 500;
      const o = await order("client@test.local");
      for (let i = 0; i < n.MAX_ATTEMPTS; i++) await n.deliverPending();
      const rows = await m.db().notification.findMany({ where: { orderId: o.orderId } });
      assert.ok(rows.every((r) => r.status === "FAILED" && r.attempts === n.MAX_ATTEMPTS && /HTTP 500/.test(r.lastError ?? "")));
      calls = [];
      await n.deliverPending();
      assert.equal(calls.length, 0);
    });

    it("two delivery runs at once send each message only once", async () => {
      await order("client@test.local");
      await Promise.all([n.deliverPending(), n.deliverPending(), n.deliverPending()]);
      assert.equal(calls.length, 3);
      assert.equal(await m.db().notification.count({ where: { status: "SENT" } }), 3);
    });

    it("with no channel set up, nothing is queued and ordering still works", async () => {
      for (const k of Object.keys(ENV)) delete process.env[k];
      const o = await order("client@test.local");
      assert.equal(await m.db().notification.count({ where: { orderId: o.orderId } }), 0);
    });
  });

  describe("reports", () => {
    it("counts orders, money and refunds by Kigali date, and exports without personal data", async () => {
      const rep = await import("@/lib/reports");
      const db = m.db();
      const zone = await db.deliveryZone.create({ data: { name: "Report zone", feeRwf: 1000 } });
      const person = await db.employee.create({ data: { name: "Rider One", jobTitle: "Delivery" } });
      const mk = (createdAt: string, extra: object = {}) =>
        db.order.create({
          data: { trackingCode: m.generateTrackingCode(), type: "READY_MADE", depositPercent: 100, totalRwf: 20000, subtotalRwf: 19000, deliveryFeeRwf: 1000, createdAt: new Date(createdAt), ...extra },
        });
      // 30 Nov 23:30 Kigali = 30 Nov 21:30 UTC: outside 1–3 Dec.
      await mk("2026-11-30T21:30:00Z");
      // 1 Dec 00:30 Kigali = 30 Nov 22:30 UTC: inside.
      const a = await mk("2026-11-30T22:30:00Z", {
        status: "DELIVERED", deliveredAt: new Date("2026-12-02T10:00:00Z"), amountPaidRwf: 20000, deliveryZoneId: zone.id, deliveryZoneName: zone.name, assignedToId: person.id,
        items: { create: { outfitName: "Report Dress", setLabel: "M", quantity: 2, unitPriceRwf: 9500 } },
        personal: { create: { name: "Secret Name", phone: "+250788999888", address: "Hidden Road 1" } },
      });
      const b = await mk("2026-12-02T08:00:00Z", { status: "CANCELLED", cancelledAt: new Date("2026-12-02T09:00:00Z"), cancelReason: "STAFF", amountPaidRwf: 0, refundDueRwf: 0 });
      await mk("2026-12-03T08:00:00Z", { type: "CUSTOM_DESIGN", totalRwf: 50000, amountPaidRwf: 0, items: { create: { outfitName: "=cmd|' /C calc'!A0" } } });
      await db.payment.create({ data: { orderId: a.id, kind: "FULL", method: "MTN_MOMO", provider: "manual", providerRef: "momo:TX123", amountRwf: 20000, status: "SUCCEEDED", paidAt: new Date("2026-12-01T09:00:00Z") } });
      await db.payment.create({ data: { orderId: b.id, kind: "REFUND", method: "MTN_MOMO", provider: "manual", amountRwf: 3000, status: "SUCCEEDED", paidAt: new Date("2026-12-02T09:30:00Z") } });
      await db.payment.create({ data: { orderId: b.id, kind: "FULL", method: "CASH_ON_DELIVERY", provider: "manual", amountRwf: 7000, status: "FAILED", paidAt: new Date("2026-12-02T09:30:00Z") } });

      const range = rep.parseRange("2026-12-01", "2026-12-03", new Date("2026-12-20T10:00:00Z"));
      const r = await rep.getReport(range);
      assert.equal(r.orders.placed, 3);
      assert.deepEqual(r.orders.byType, { READY_MADE: 2, MADE_TO_MEASURE: 0, CUSTOM_DESIGN: 1 });
      assert.equal(r.orders.delivered, 1);
      assert.equal(r.orders.averageDeliveredRwf, 20000);
      assert.deepEqual(r.orders.cancelledBy, [{ reason: "STAFF", count: 1 }]);
      assert.equal(r.money.receivedRwf, 20000); // the FAILED payment is not counted
      assert.equal(r.money.refundedRwf, 3000);
      assert.equal(r.money.netRwf, 17000);
      assert.deepEqual(r.topOutfits[0], { name: "Report Dress", pieces: 2 });
      assert.deepEqual(r.zones, [{ zone: "Report zone", count: 1 }]);
      assert.deepEqual(r.deliveryPeople, [{ name: "Rider One", count: 1 }]);
      assert.deepEqual(r.series.orders.map((s) => s.key), ["2026-12-01", "2026-12-02", "2026-12-03"]);
      assert.deepEqual(r.series.orders.map((s) => s.READY_MADE + s.CUSTOM_DESIGN), [1, 1, 1]);
      assert.deepEqual(r.series.money.map((s) => [s.received, s.refunded]), [[20000, 0], [0, 3000], [0, 0]]);
      // Open order (custom, 50,000 unpaid) and the one placed before the range (20,000 unpaid).
      assert.equal(r.money.openOrdersOweRwf, 70000);

      const orders = await rep.exportOrders(range);
      const payments = await rep.exportPayments(range);
      assert.equal(orders.trim().split("\r\n").length, 4);
      assert.match(orders, /Report Dress \(M\) x2/);
      assert.match(orders, /'=cmd/);
      assert.match(payments, /TX123/);
      assert.match(payments, /,-3000,/);
      for (const csv of [orders, payments]) assert.ok(!/Secret Name|788999888|Hidden Road/.test(csv), "no personal data in exports");
    });
  });

  describe("contact messages", () => {
    const valid = { topic: "order", name: "Test Visitor", phone: "0788 123 456", message: "Where is my order?", trackingCode: "hz7kqm3xpd9twr" };

    it("saves a checked message with an admin alert that holds no personal data", async () => {
      const v = m.validateContact(valid);
      assert.ok("data" in v);
      const id = await m.saveContactMessage(v.data);
      const row = await m.db().contactMessage.findUniqueOrThrow({ where: { id } });
      assert.equal(row.phone, "+250788123456");
      assert.equal(row.trackingCode, "HZ-7KQM-3XPD-9TWR");
      const alerts = await m.db().notification.findMany({ where: { targetId: id } });
      for (const a of alerts) {
        assert.equal(a.event, "new_message");
        assert.equal(a.toClient, false);
        assert.equal(a.orderId, null);
      }
      assert.equal(await m.countNewContactMessages(), 1);
      assert.ok(await m.setContactMessageHandled(id, true));
      assert.equal(await m.countNewContactMessages(), 0);
    });

    it("the database refuses rows that skip the checks", async () => {
      await assert.rejects(m.db().contactMessage.create({ data: { topic: "spam", name: "Ab", phone: "+250788123456", message: "hello" } }));
      await assert.rejects(m.db().contactMessage.create({ data: { topic: "other", name: "Ab", phone: "0788", message: "hello" } }));
      await assert.rejects(m.db().contactMessage.create({ data: { topic: "other", name: "Ab", phone: "+250788123456", message: "x".repeat(1001) } }));
    });

    it("are deleted after the privacy period, answered or not", async () => {
      const now = new Date("2026-12-31T12:00:00Z");
      const base = { topic: "other", name: "Visitor", phone: "+250788123456", message: "A question" };
      const old = await m.db().contactMessage.create({ data: { ...base, createdAt: new Date("2026-11-20T12:00:00Z") } });
      const recent = await m.db().contactMessage.create({ data: { ...base, createdAt: new Date("2026-12-20T12:00:00Z"), handledAt: now } });
      assert.equal(await m.deleteOldContactMessages(now), 1);
      assert.equal(await m.db().contactMessage.count({ where: { id: old.id } }), 0);
      assert.equal(await m.db().contactMessage.count({ where: { id: recent.id } }), 1);
      const daily = await m.runDailyJobs(new Date("2027-02-01T00:00:00Z"));
      assert.equal(daily.contactMessages, 1);
    });

    it("are rate limited per connection", async () => {
      for (let i = 0; i < 5; i++) assert.ok((await m.consumeRateLimit("contactMessage", "10.0.0.9")).allowed);
      assert.equal((await m.consumeRateLimit("contactMessage", "10.0.0.9")).allowed, false);
    });
  });

});
