// Unit tests that need no database or network.  npm test
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import sharp from "sharp";
import { generateTrackingCode, normalizeTrackingCode } from "@/lib/orders/tracking-code";
import { normalizePhone } from "@/lib/phone";
import { detectImageKind, InvalidPhotoError, sanitizePhoto } from "@/lib/storage/custom-design-photos";
import { CollectionError, fieldsFromRows, labelToKey, measurementsSchema, templateFieldsSchema } from "@/lib/collection/templates";
import { slugify } from "@/lib/collection/slug";
import { matchSets, sanitizeProfile } from "@/lib/collection/fit";
import { refuseNonLocalUrl, refuseNonLoopbackServer } from "@/lib/local-db-guard";
import { orderStage, type StageInput } from "@/lib/orders/stage";
import { depositAmount, nextPaymentDue } from "@/lib/orders/money";
import { parseShownQuote } from "@/lib/orders/quote";
import { inStage, needsWork, type OrderCard } from "@/lib/orders/admin-queries";
import { transitionProblem, type StatusOrder } from "@/lib/orders/status";
import { createTwoFactorPass, decryptSecret, encryptSecret, isTwoFactorPass, matchingStep, toBase32, totpAt } from "@/lib/auth/two-factor";
import { STAGES } from "@/lib/orders/stage";
import { validateContact } from "@/lib/contact/messages";
import { cleanMapLink, mapEmbedUrl } from "@/lib/contact/map-link";
import { clientUpdateLink, clientUpdateText } from "@/lib/orders/client-update";
import { isOpenAt, kigaliMinuteOfWeek, parseOpeningHours } from "@/lib/contact/hours";
import { daysLabel, exchangeWindow } from "@/lib/orders/exchange";

describe("tracking codes", () => {
  it("have the HZ-XXXX-XXXX-XXXX format without look-alike characters", () => {
    for (let i = 0; i < 1000; i++) {
      assert.match(generateTrackingCode(), /^HZ-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
    }
  });

  it("don't repeat", () => {
    const codes = new Set(Array.from({ length: 20000 }, generateTrackingCode));
    assert.equal(codes.size, 20000);
  });

  it("normalise what clients type", () => {
    const code = generateTrackingCode();
    assert.equal(normalizeTrackingCode(code.toLowerCase().replaceAll("-", " ")), code);
    assert.equal(normalizeTrackingCode(code.slice(3)), code);
    assert.equal(normalizeTrackingCode("HZ-0000-0000-0000"), null); // 0 is not in the alphabet
    assert.equal(normalizeTrackingCode("HZ-ABC"), null);
  });
});

describe("phone numbers", () => {
  it("normalise Rwandan numbers to E.164", () => {
    assert.equal(normalizePhone("0788 123 456"), "+250788123456");
    assert.equal(normalizePhone("+250 788 123 456"), "+250788123456");
    assert.equal(normalizePhone("250788123456"), "+250788123456");
    assert.equal(normalizePhone("12345"), null);
  });
});

describe("custom-design photo sanitising", () => {
  async function jpegWithGps(width: number, height: number, orientation = 1) {
    return sharp({ create: { width, height, channels: 3, background: { r: 200, g: 80, b: 40 } } })
      .jpeg()
      .withExif({
        IFD0: { Make: "TestPhone", Model: "Secret Model" },
        IFD3: { GPSLatitudeRef: "S", GPSLatitude: "1/1 56/1 0/1", GPSLongitudeRef: "E", GPSLongitude: "30/1 3/1 0/1" },
      })
      .withMetadata({ orientation }) // withExif can't set Orientation; this can
      .toBuffer();
  }

  it("removes EXIF, including GPS, and re-encodes to WebP", async () => {
    const input = await jpegWithGps(800, 600);
    const before = await sharp(input).metadata();
    assert.ok(before.exif && before.exif.toString("latin1").includes("TestPhone"), "test image should carry EXIF");

    const out = await sanitizePhoto(input);
    const after = await sharp(out.data).metadata();
    assert.equal(after.format, "webp");
    assert.equal(after.exif, undefined);
    assert.equal(after.xmp, undefined);
    assert.equal(after.iptc, undefined);
    assert.ok(!out.data.toString("latin1").includes("TestPhone"));
    assert.ok(!out.data.toString("latin1").includes("Secret Model"));
  });

  it("applies the EXIF orientation before dropping it", async () => {
    const out = await sanitizePhoto(await jpegWithGps(400, 200, 6)); // 6 = rotate 90°
    assert.deepEqual([out.width, out.height], [200, 400]);
  });

  it("shrinks large photos to 2000 px on the longest side", async () => {
    const big = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: "#888" } }).png().toBuffer();
    const out = await sanitizePhoto(big);
    assert.deepEqual([out.width, out.height], [2000, 1500]);
  });

  it("checks the real file type, not the name", async () => {
    assert.equal(detectImageKind(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>")), null);
    await assert.rejects(sanitizePhoto(Buffer.from("%PDF-1.7 not an image at all")), InvalidPhotoError);
    const gif = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#000" } }).gif().toBuffer();
    await assert.rejects(sanitizePhoto(gif), InvalidPhotoError);
  });

  it("rejects files over 10 MB and corrupt images", async () => {
    await assert.rejects(sanitizePhoto(Buffer.alloc(10 * 1024 * 1024 + 1, 0xff)), /larger than 10 MB/);
    const corrupt = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 7)]);
    await assert.rejects(sanitizePhoto(corrupt), InvalidPhotoError);
  });
});

describe("measurement templates", () => {
  const fields = templateFieldsSchema.parse([
    { key: "bust", label: "Bust" },
    { key: "waist", label: "Waist" },
  ]);

  it("require exactly the template's measurements", () => {
    const schema = measurementsSchema(fields);
    assert.ok(schema.safeParse({ bust: 90, waist: 70 }).success);
    assert.ok(!schema.safeParse({ bust: 90 }).success);
    assert.ok(!schema.safeParse({ bust: 90, waist: 70, hips: 100 }).success);
    assert.ok(!schema.safeParse({ bust: -1, waist: 70 }).success);
  });

  it("reject duplicate keys", () => {
    assert.ok(!templateFieldsSchema.safeParse([{ key: "a", label: "A" }, { key: "a", label: "B" }]).success);
  });
});

describe("find my fit", () => {
  const fields = [
    { key: "bust", label: "Bust" },
    { key: "waist", label: "Waist" },
  ];
  const sets = [
    { label: "A", measurements: { bust: 86, waist: 68 } },
    { label: "B", measurements: { bust: 92, waist: 74 } },
    { label: "C", measurements: { bust: 93, waist: 75 } },
  ];

  it("needs every measurement of the template", () => {
    const r = matchSets({ Dress: { bust: 92 } }, "Dress", fields, sets, 2);
    assert.deepEqual(r, { kind: "incomplete", missing: [{ key: "waist", label: "Waist" }] });
  });

  it("compares per template name, not across templates", () => {
    const r = matchSets({ Shirt: { bust: 92, waist: 74 } }, "Dress", fields, sets, 2);
    assert.equal(r.kind, "incomplete");
  });

  it("matches sets within the margin, closest first", () => {
    assert.deepEqual(matchSets({ Dress: { bust: 92.8, waist: 74.8 } }, "Dress", fields, sets, 2), {
      kind: "fits",
      labels: ["C", "B"],
    });
    assert.deepEqual(matchSets({ Dress: { bust: 90, waist: 72 } }, "Dress", fields, sets, 2), {
      kind: "fits",
      labels: ["B"],
    });
  });

  it("requires EVERY measurement to be within the margin", () => {
    assert.deepEqual(matchSets({ Dress: { bust: 92, waist: 80 } }, "Dress", fields, sets, 2), { kind: "none" });
  });

  it("drops malformed saved data", () => {
    assert.deepEqual(sanitizeProfile({ Dress: { bust: 92, waist: "x", hips: -1 }, Shirt: [], x: null }), {
      Dress: { bust: 92 },
    });
    assert.deepEqual(sanitizeProfile("nope"), {});
  });
});

describe("database test guard", () => {
  it("accepts only this computer", () => {
    assert.equal(refuseNonLocalUrl("postgres://postgres:postgres@localhost:51214/template1?sslmode=disable"), null);
    assert.equal(refuseNonLocalUrl("postgresql://u:p@127.0.0.1:5432/db"), null);
    assert.equal(refuseNonLocalUrl("postgresql://u:p@[::1]:5432/db"), null);
  });

  it("refuses Supabase and look-alikes", () => {
    for (const url of [
      "postgresql://postgres.ref:pw@aws-0-eu-west-1.pooler.supabase.com:6543/postgres",
      "postgresql://u:p@localhost.evil.example:5432/db",
      "postgresql://u:p@localhost:5432/db?host=db.ref.supabase.co", // the driver would connect to Supabase
      "postgresql://u:p@localhost:5432/db?hostaddr=10.0.0.5",
      "postgresql://u:p%40localhost%2F@db.ref.supabase.co:5432/db", // "@localhost/" hidden in the password
      "not a url",
    ]) {
      assert.notEqual(refuseNonLocalUrl(url), null, url);
    }
  });

  it("refuses a server that is not on this computer (tunnels)", () => {
    assert.equal(refuseNonLoopbackServer(null), null); // Unix socket
    assert.equal(refuseNonLoopbackServer("127.0.0.1/32"), null);
    assert.equal(refuseNonLoopbackServer("::1/128"), null);
    assert.notEqual(refuseNonLoopbackServer("10.0.12.7/32"), null);
    assert.notEqual(refuseNonLoopbackServer("54.12.3.4"), null);
  });
});

describe("order stages (what staff see)", () => {
  const base: StageInput = {
    type: "MADE_TO_MEASURE", status: "RECEIVED", totalRwf: 42000, amountPaidRwf: 0, depositPercent: 50,
    paymentMethod: null, confirmedAt: null, quoteAcceptedAt: null, hasPendingPayment: false,
  };
  it("ready-made: cash orders are new until confirmed; MoMo orders wait for payment", () => {
    assert.equal(orderStage({ ...base, type: "READY_MADE", paymentMethod: "CASH_ON_DELIVERY" }), "new");
    assert.equal(orderStage({ ...base, type: "READY_MADE", paymentMethod: "MTN_MOMO" }), "waiting_payment");
    assert.equal(orderStage({ ...base, type: "READY_MADE", paymentMethod: "MTN_MOMO", hasPendingPayment: true }), "check_payment");
    assert.equal(orderStage({ ...base, type: "READY_MADE", paymentMethod: "CASH_ON_DELIVERY", confirmedAt: new Date() }), "to_prepare");
  });
  it("made to measure: sewing only after the deposit", () => {
    assert.equal(orderStage(base), "waiting_payment");
    assert.equal(orderStage({ ...base, amountPaidRwf: 20999 }), "waiting_payment");
    assert.equal(orderStage({ ...base, amountPaidRwf: 21000 }), "to_sew");
    assert.equal(orderStage({ ...base, status: "BEING_SEWN", amountPaidRwf: 21000 }), "sewing");
  });
  it("custom design: price, client answer, deposit", () => {
    const c: StageInput = { ...base, type: "CUSTOM_DESIGN", totalRwf: null };
    assert.equal(orderStage(c), "needs_price");
    assert.equal(orderStage({ ...c, status: "PRICE_SENT", totalRwf: 62000 }), "waiting_client");
    assert.equal(orderStage({ ...c, status: "PRICE_SENT", totalRwf: 62000, quoteAcceptedAt: new Date() }), "waiting_payment");
    assert.equal(orderStage({ ...c, status: "PRICE_SENT", totalRwf: 62000, quoteAcceptedAt: new Date(), amountPaidRwf: 31000 }), "to_sew");
  });
  it("later statuses map one to one", () => {
    assert.equal(orderStage({ ...base, status: "READY" }), "ready");
    assert.equal(orderStage({ ...base, status: "ON_THE_WAY" }), "on_the_way");
    assert.equal(orderStage({ ...base, status: "DELIVERED" }), "done");
    assert.equal(orderStage({ ...base, status: "CANCELLED", hasPendingPayment: true }), "cancelled");
  });
});

describe("deposit and balance", () => {
  it("deposit is rounded up to a whole franc, then the balance is the rest", () => {
    assert.equal(depositAmount(42001, 50), 21001);
    const o = { type: "CUSTOM_DESIGN" as const, totalRwf: 42001, depositPercent: 50 };
    assert.deepEqual(nextPaymentDue({ ...o, amountPaidRwf: 0 }), { kind: "DEPOSIT", amountRwf: 21001 });
    assert.deepEqual(nextPaymentDue({ ...o, amountPaidRwf: 21001 }), { kind: "BALANCE", amountRwf: 21000 });
    assert.equal(nextPaymentDue({ ...o, amountPaidRwf: 42001 }), null);
    assert.deepEqual(nextPaymentDue({ type: "READY_MADE", totalRwf: 30500, amountPaidRwf: 0, depositPercent: 50 }), { kind: "FULL", amountRwf: 30500 });
  });
});

describe("order steps (one admin: only the order's state decides)", () => {
  const order = (o: Partial<StatusOrder>): StatusOrder => ({
    type: "MADE_TO_MEASURE",
    status: "RECEIVED",
    totalRwf: 40000,
    amountPaidRwf: 0,
    depositPercent: 50,
    confirmedAt: null,
    quoteAcceptedAt: null,
    assignedToId: null,
    ...o,
  });
  it("sewing starts only once the deposit is paid", () => {
    assert.match(transitionProblem(order({}), "BEING_SEWN") ?? "", /deposit/);
    assert.equal(transitionProblem(order({ amountPaidRwf: 20000 }), "BEING_SEWN"), null);
  });
  it("a custom design also needs the accepted price", () => {
    const o = order({ type: "CUSTOM_DESIGN", status: "PRICE_SENT", amountPaidRwf: 20000 });
    assert.match(transitionProblem(o, "BEING_SEWN") ?? "", /accepted/);
    assert.equal(transitionProblem({ ...o, quoteAcceptedAt: new Date() }, "BEING_SEWN"), null);
  });
  it("out for delivery needs an employee; delivered needs full payment", () => {
    assert.match(transitionProblem(order({ status: "READY" }), "ON_THE_WAY") ?? "", /delivers/);
    assert.equal(transitionProblem(order({ status: "READY", assignedToId: "e1" }), "ON_THE_WAY"), null);
    assert.match(transitionProblem(order({ status: "ON_THE_WAY", amountPaidRwf: 20000 }), "DELIVERED") ?? "", /not fully paid/);
    assert.equal(transitionProblem(order({ status: "ON_THE_WAY", amountPaidRwf: 40000 }), "DELIVERED"), null);
  });
  it("steps can't be skipped", () => {
    assert.ok(transitionProblem(order({ amountPaidRwf: 40000 }), "DELIVERED"));
    assert.ok(transitionProblem(order({ type: "READY_MADE", totalRwf: 30000, depositPercent: 100 }), "BEING_SEWN"));
  });
});

describe("accepting a quote: the exact price shown", () => {
  it("reads the price and version the Accept form sends", () => {
    assert.deepEqual(parseShownQuote("75000", "1797331188000"), { priceRwf: 75000, sentAtMs: 1797331188000 });
  });
  it("refuses a missing, empty, zero or made-up value", () => {
    for (const [price, sentAt] of [
      [null, "1797331188000"],
      ["75000", null],
      ["", "1797331188000"],
      ["0", "1797331188000"],
      ["75000", "0"],
      ["75,000", "1797331188000"],
      ["-5", "1797331188000"],
      ["7.5", "1797331188000"],
      ["1e5", "1797331188000"],
      ["75000", "abc"],
      ["9999999999", "1797331188000"],
    ] as const) {
      assert.equal(parseShownQuote(price, sentAt), null, `${price} / ${sentAt}`);
    }
  });
});

describe("cancelled orders with a payment to check", () => {
  const card = (stage: OrderCard["stage"], paymentToCheck: boolean): OrderCard => ({
    payment: "unpaid",
    id: "x",
    trackingCode: "HZ-X",
    type: "MADE_TO_MEASURE",
    stage,
    title: "Dress",
    size: null,
    deliveryZone: null,
    createdAt: new Date(0),
    totalRwf: 1000,
    paymentToCheck,
    refundDueRwf: 0,
  });
  it("count as 'Payment to check' and stay on the open list", () => {
    assert.ok(inStage(card("cancelled", true), "check_payment"));
    assert.ok(needsWork(card("cancelled", true)));
  });
  it("drop off once the payment is resolved", () => {
    assert.ok(!inStage(card("cancelled", false), "check_payment"));
    assert.ok(!needsWork(card("cancelled", false)));
    assert.ok(inStage(card("cancelled", false), "cancelled"));
  });
  it("never change how open orders are counted", () => {
    assert.ok(inStage(card("check_payment", true), "check_payment"));
    assert.ok(!inStage(card("to_sew", false), "check_payment"));
    assert.ok(needsWork(card("to_sew", false)));
  });
});

describe("cancelled orders with money to give back", () => {
  const card = (stage: OrderCard["stage"], refundDueRwf: number): OrderCard => ({
    payment: "unpaid",
    id: "x",
    trackingCode: "HZ-X",
    type: "MADE_TO_MEASURE",
    stage,
    title: "Dress",
    size: null,
    deliveryZone: null,
    createdAt: new Date(0),
    totalRwf: 1000,
    paymentToCheck: false,
    refundDueRwf,
  });
  it("count as 'Refund to make' and stay on the open list until settled", () => {
    assert.ok(inStage(card("cancelled", 500), "refund_due"));
    assert.ok(needsWork(card("cancelled", 500)));
    assert.ok(!inStage(card("cancelled", 0), "refund_due"));
    assert.ok(!needsWork(card("cancelled", 0)));
  });
  it("is never a stage an order's status leads to", () => {
    assert.ok(STAGES.includes("refund_due"));
    assert.ok(!inStage(card("to_sew", 0), "refund_due"));
  });
});

describe("collection admin helpers", () => {
  it("makes web addresses from names", () => {
    assert.equal(slugify("Kitenge Wrap Dress"), "kitenge-wrap-dress");
    assert.equal(slugify("  Robe d'été — Ceremony!! "), "robe-d-ete-ceremony");
    assert.equal(slugify("!!!"), "");
    assert.ok(slugify("a ".repeat(100)).length <= 80);
    assert.ok(!slugify("a ".repeat(100)).endsWith("-"));
  });

  it("makes measurement keys from labels", () => {
    assert.equal(labelToKey("Sleeve length"), "sleeveLength");
    assert.equal(labelToKey("Bust"), "bust");
    assert.equal(labelToKey("2nd hip"), "m2ndHip");
  });

  it("keeps existing keys when labels are renamed, and makes new keys unique", () => {
    const fields = fieldsFromRows([
      { key: "length", label: "Full length" },
      { key: "", label: "Waist" },
      { key: "", label: "waist" },
      { key: "", label: "   " },
    ]);
    assert.deepEqual(fields, [
      { key: "length", label: "Full length" },
      { key: "waist", label: "Waist" },
      { key: "waist2", label: "waist" },
    ]);
    assert.ok(templateFieldsSchema.safeParse(fields).success);
  });

  it("refuses an empty or duplicated measurement list", () => {
    assert.throws(() => fieldsFromRows([{ label: " " }]), CollectionError);
    assert.throws(() => fieldsFromRows([{ key: "bust", label: "Bust" }, { key: "bust", label: "Bust again" }]), CollectionError);
    assert.throws(() => fieldsFromRows([{ label: "x".repeat(41) }]), CollectionError);
  });
});

describe("notifications", () => {
  it("map order changes to messages", async () => {
    const { eventsForAudit } = await import("@/lib/notify/events");
    assert.deepEqual(eventsForAudit({ action: "ORDER_PLACED", staffId: null, orderId: "o" }), ["order_received", "new_order"]);
    assert.deepEqual(eventsForAudit({ action: "STATUS_CHANGED", staffId: "a", orderId: "o", toStatus: "READY" }), ["ready"]);
    assert.deepEqual(eventsForAudit({ action: "STATUS_CHANGED", staffId: "a", orderId: "o", toStatus: "PRICE_SENT" }), []);
    assert.deepEqual(eventsForAudit({ action: "NOTE_ADDED", staffId: "a", orderId: "o" }), []);
  });

  it("every message has a subject and text, and never anything but the code, amounts and progress", async () => {
    const { messageFor, CLIENT_EVENTS } = await import("@/lib/notify/events");
    const all = [...CLIENT_EVENTS, "new_order", "payment_to_check", "quote_accepted", "popular_request"] as const;
    for (const e of all) {
      const m = messageFor(e, { business: "Huza Fashion", appUrl: "https://huza.example", trackingCode: "HZ-AAAA-BBBB-CCCC", orderType: "CUSTOM_DESIGN", orderId: "o1", amountRwf: 12000, priceRwf: 50000, refundDueRwf: 0 });
      assert.ok(m.subject.length > 3 && m.text.length > 10, e);
      assert.ok(!/undefined|null|NaN/.test(m.subject + m.text), `${e}: ${m.text}`);
    }
    assert.match(messageFor("cancelled", { business: "H", appUrl: null, trackingCode: "X", refundDueRwf: 5000 }).text, /refund 5,000/);
  });
});

describe("reports", () => {
  it("read the period in Kigali time, fix reversed or bad dates, and cap the length", async () => {
    const { parseRange, bucketKey, kigaliDay } = await import("@/lib/reports");
    const now = new Date("2026-12-20T23:30:00Z"); // already 21 Dec in Kigali
    assert.equal(kigaliDay(now), "2026-12-21");
    const r = parseRange("2026-12-01", "2026-12-03", now);
    assert.equal(r.from.toISOString(), "2026-11-30T22:00:00.000Z");
    assert.equal(r.to.toISOString(), "2026-12-03T22:00:00.000Z");
    assert.equal(r.days, 3);
    assert.equal(r.bucket, "day");
    const swapped = parseRange("2026-12-03", "2026-12-01", now);
    assert.deepEqual([swapped.fromDay, swapped.toDay], ["2026-12-01", "2026-12-03"]);
    const bad = parseRange("'; drop", "2026-02-30", now);
    assert.deepEqual([bad.fromDay, bad.toDay, bad.days], ["2026-11-22", "2026-12-21", 30]);
    const huge = parseRange("1990-01-01", "2026-12-20", now);
    assert.ok(huge.days <= 3 * 366 && huge.bucket === "month");
    assert.equal(bucketKey(new Date("2026-12-20T22:30:00Z"), "day"), "2026-12-21");
    assert.equal(bucketKey(new Date("2026-12-20T10:00:00Z"), "week"), "2026-12-14");
    assert.equal(bucketKey(new Date("2026-12-31T22:30:00Z"), "month"), "2027-01");
  });

  it("CSV cells are quoted and spreadsheet formulas are neutralised", async () => {
    const { csvCell, toCsv } = await import("@/lib/reports");
    assert.equal(csvCell("=HYPERLINK(\"x\")"), `"'=HYPERLINK(""x"")"`);
    assert.equal(csvCell("+250"), "'+250");
    assert.equal(csvCell("@SUM(A1)"), "'@SUM(A1)");
    assert.equal(csvCell(-5000), "-5000"); // numbers stay numbers
    assert.equal(csvCell("a,b"), `"a,b"`);
    assert.equal(csvCell(null), "");
    assert.ok(toCsv(["A"], [[1]]).startsWith("\uFEFFA\r\n1"));
  });
});

describe("two-step login", () => {
  const secret = Buffer.from("12345678901234567890");
  it("makes the codes of the TOTP standard (RFC 6238)", () => {
    for (const [seconds, code] of [[59, "287082"], [1111111109, "081804"], [1234567890, "005924"], [2000000000, "279037"]] as const) {
      assert.equal(totpAt(secret, Math.floor(seconds / 30)), code);
    }
    assert.equal(toBase32(secret), "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  });

  it("allows one step of clock drift, no more", () => {
    const now = 1111111109_000;
    assert.ok(matchingStep(secret, totpAt(secret, Math.floor(now / 30000) - 1), now));
    assert.equal(matchingStep(secret, totpAt(secret, Math.floor(now / 30000) - 3), now), null);
    assert.equal(matchingStep(secret, "abc", now), null);
  });

  it("the pass works only for its own admin and login, until it expires, and can't be forged", () => {
    process.env.AUTH_SECRET ??= "test-secret-test-secret-test-secret-123";
    const pass = createTwoFactorPass("admin1", "login1");
    assert.ok(isTwoFactorPass(pass, "admin1", "login1"));
    assert.ok(!isTwoFactorPass(pass, "admin2", "login1"));
    assert.ok(!isTwoFactorPass(pass, "admin1", "login2"));
    assert.ok(!isTwoFactorPass(pass, "admin1", "login1", Date.now() + 13 * 3600_000));
    assert.ok(!isTwoFactorPass(pass.replace(/^\d+/, "9999999999"), "admin1", "login1"));
    assert.ok(!isTwoFactorPass(undefined, "admin1", "login1"));
  });

  it("the stored secret is encrypted and tied to its admin", () => {
    const stored = encryptSecret(secret, "admin1");
    assert.deepEqual(decryptSecret(stored, "admin1"), secret);
    assert.throws(() => decryptSecret(stored, "admin2"));
  });
});

describe("contact form checks", () => {
  const ok = { topic: "outfit", name: "  Aline   Uwase ", phone: "0788 123 456", message: " Do you have it in blue? " };
  it("accepts and tidies a good message", () => {
    const v = validateContact(ok);
    assert.ok("data" in v);
    assert.deepEqual(v.data, { topic: "outfit", name: "Aline Uwase", phone: "+250788123456", message: "Do you have it in blue?", trackingCode: null });
  });
  it("explains each problem", () => {
    const v = validateContact({ topic: "x", name: "A", phone: "12", message: "", trackingCode: "nope" });
    assert.ok("fieldErrors" in v);
    assert.deepEqual(Object.keys(v.fieldErrors).sort(), ["message", "name", "phone", "topic", "trackingCode"]);
    const long = validateContact({ ...ok, message: "x".repeat(1001) });
    assert.ok("fieldErrors" in long && long.fieldErrors.message);
  });
});

describe("opening hours", () => {
  // 2026-12-21 is a Monday. Kigali = UTC+2.
  const at = (iso: string) => kigaliMinuteOfWeek(new Date(iso));
  it("reads the usual ways of writing hours", () => {
    const s = parseOpeningHours("Mon–Fri 8:00–18:00; Sat 9:00-14:00; Sun closed");
    assert.ok(s);
    assert.equal(isOpenAt(s, at("2026-12-21T06:00:00Z")), true, "Mon 08:00 Kigali");
    assert.equal(isOpenAt(s, at("2026-12-21T05:59:00Z")), false, "Mon 07:59");
    assert.equal(isOpenAt(s, at("2026-12-21T16:00:00Z")), false, "Mon 18:00 closes");
    assert.equal(isOpenAt(s, at("2026-12-26T11:30:00Z")), true, "Sat 13:30");
    assert.equal(isOpenAt(s, at("2026-12-27T10:00:00Z")), false, "Sun");
    const am = parseOpeningHours("Monday to Saturday: 8am - 6:30pm");
    assert.ok(am);
    assert.equal(isOpenAt(am, at("2026-12-26T16:15:00Z")), true, "Sat 18:15");
    assert.equal(isOpenAt(am, at("2026-12-27T08:00:00Z")), false, "Sun not listed");
    for (const always of ["Open 24 hours · Every day", "OPEN 24 HOURS, 7 DAYS A WEEK.", "24/7"]) {
      const s24 = parseOpeningHours(always);
      assert.ok(s24 && isOpenAt(s24, at("2026-12-27T01:30:00Z")) && isOpenAt(s24, at("2026-12-23T21:59:00Z")), always);
    }
    const daily = parseOpeningHours("Every day 9:00–20:00");
    assert.ok(daily && isOpenAt(daily, at("2026-12-27T08:00:00Z")));
  });
  it("gives up rather than guess", () => {
    for (const text of ["", "Open most days", "Mon 18:00–08:00", "Mon–Fri 8–18; ask us on weekends", "Mon 25:00–26:00"]) {
      assert.equal(parseOpeningHours(text), null, text);
    }
  });
});

describe("map link", () => {
  const pin = "https://www.google.com/maps/search/?api=1&query=-1.9453472,30.1265507";
  it("keeps only the pin from a long Google Maps link", () => {
    const shared = "https://www.google.com/maps/place/1%C2%B056'43.3%22S+30%C2%B007'35.6%22E/@-1.9453472,30.1239758,17z/data=!3m1!4b1!4m4!3m3!8m2!3d-1.9453472!4d30.1265507?hl=en&entry=ttu&g_ep=EgoyMDI2MTIxNi4wIKXMDSoASAFQAw%3D%3D";
    assert.equal(cleanMapLink(shared), pin);
    assert.equal(cleanMapLink("-1.9453472, 30.1265507"), pin);
    assert.equal(cleanMapLink("https://maps.app.goo.gl/AbC123"), "https://maps.app.goo.gl/AbC123");
    assert.equal(cleanMapLink(""), "");
  });
  it("refuses links that are not Google Maps", () => {
    for (const bad of ["http://www.google.com/maps/@-1.9,30.1,17z", "https://evil.example/maps/@-1,30", "javascript:alert(1)", "near the market"]) {
      assert.equal(cleanMapLink(bad), null, bad);
    }
  });
});

describe("WhatsApp update links (free, sent by the admin)", () => {
  const ctx = { business: "HUZA FASHION", appUrl: "https://huzafashion.vercel.app", trackingCode: "HZ-7KQM-3XPD-9TWR", priceRwf: 20000 };
  it("writes the update for each status, without client details", () => {
    assert.match(clientUpdateText("RECEIVED", ctx), /^Hello, this is HUZA FASHION\. .*HZ-7KQM-3XPD-9TWR.*huzafashion\.vercel\.app\/track/);
    assert.match(clientUpdateText("PRICE_SENT", ctx), /20,000/);
    assert.match(clientUpdateText("ON_THE_WAY", ctx), /on its way/);
    for (const st of ["RECEIVED", "PRICE_SENT", "BEING_SEWN", "READY", "ON_THE_WAY", "DELIVERED", "CANCELLED"] as const) assert.ok(clientUpdateText(st, ctx).length > 20, st);
  });
  it("opens WhatsApp to the client with the text", () => {
    assert.equal(clientUpdateLink("+250 788 123 456", "Hi & bye"), "https://wa.me/250788123456?text=Hi%20%26%20bye");
  });
});

describe("footer map (free Google embed from the saved pin)", () => {
  it("turns the saved pin into an embed of the same spot", () => {
    const saved = "https://www.google.com/maps/search/?api=1&query=-1.9453472,30.1265507";
    assert.equal(mapEmbedUrl(saved), "https://www.google.com/maps?q=-1.9453472,30.1265507&z=16&output=embed");
  });
  it("shows no map for empty, short-share or non-Google links", () => {
    assert.equal(mapEmbedUrl(null), null);
    assert.equal(mapEmbedUrl(""), null);
    assert.equal(mapEmbedUrl("https://maps.app.goo.gl/abc123"), null);
    assert.equal(mapEmbedUrl("https://evil.example/maps?q=1,2"), null);
    assert.equal(mapEmbedUrl("http://www.google.com/maps?q=1,2"), null);
  });
});

describe("exchange period (ready-made size exchanges)", () => {
  const deliveredAt = new Date("2027-01-10T09:00:00Z");
  const base = { type: "READY_MADE" as const, status: "DELIVERED" as const, deliveredAt, exchangeDays: 7 };

  it("is open until the same time, N days after delivery, then ends", () => {
    const w = exchangeWindow(base, new Date("2027-01-17T08:59:59Z"));
    assert.ok(w?.kind === "known" && w.open && w.days === 7);
    assert.equal(w.until.toISOString(), "2027-01-17T09:00:00.000Z");
    const late = exchangeWindow(base, new Date("2027-01-17T09:00:00Z"));
    assert.ok(late?.kind === "known" && !late.open);
  });

  it("uses the days copied onto the order, whatever the setting is now", () => {
    const w = exchangeWindow({ ...base, exchangeDays: 30 }, new Date("2027-02-01T00:00:00Z"));
    assert.ok(w?.kind === "known" && w.open);
  });

  it("doesn't apply to sewn outfits or orders not delivered yet", () => {
    assert.equal(exchangeWindow({ ...base, type: "MADE_TO_MEASURE" }), null);
    assert.equal(exchangeWindow({ ...base, type: "CUSTOM_DESIGN" }), null);
    assert.equal(exchangeWindow({ ...base, status: "ON_THE_WAY", deliveredAt: null }), null);
  });

  it("says 'not set' (invents no number) for orders delivered before a period existed", () => {
    assert.deepEqual(exchangeWindow({ ...base, exchangeDays: null }), { kind: "not_set", deliveredAt });
  });

  it("labels days", () => {
    assert.equal(daysLabel(1), "1 day");
    assert.equal(daysLabel(14), "14 days");
  });
});
