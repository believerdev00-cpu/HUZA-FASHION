// Unit tests that need no database or network.  npm test
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import sharp from "sharp";
import { generateTrackingCode, normalizeTrackingCode } from "@/lib/orders/tracking-code";
import { normalizePhone } from "@/lib/phone";
import { detectImageKind, InvalidPhotoError, sanitizePhoto } from "@/lib/storage/custom-design-photos";
import { measurementsSchema, templateFieldsSchema } from "@/lib/collection/templates";
import { can } from "@/lib/auth/permissions";
import { matchSets, sanitizeProfile } from "@/lib/collection/fit";
import { refuseNonLocalUrl, refuseNonLoopbackServer } from "@/lib/local-db-guard";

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

describe("staff permissions", () => {
  it("follow the brief's roles", () => {
    assert.ok(can("DIRECTOR", "manageSettings"));
    assert.ok(!can("TAILOR", "viewClientContact"));
    assert.ok(can("TAILOR", "viewClientMeasurements"));
    assert.ok(!can("DELIVERY", "viewClientMeasurements"));
    assert.ok(can("DELIVERY", "markDelivered"));
    assert.ok(!can("SALES", "manageCollection"));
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
