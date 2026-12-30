import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import type { Metadata } from "next";

// Link previews (WhatsApp, Instagram, Facebook, X): the shared settings and
// the branded 1200×630 picture. The pictures are made once, at build time,
// from the real logo files in public/brand (no font or outside service).

export const SITE_NAME = "HUZA FASHION";
export const SITE_DESCRIPTION =
  "Outfits designed and sewn in Kigali: ready sizes, made to measure, or a custom design from your photo.";

/** The site's public address, for absolute links in previews. */
export function siteUrl(): URL {
  const raw =
    process.env.APP_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : "http://localhost:3000");
  try {
    return new URL(raw);
  } catch {
    return new URL("http://localhost:3000");
  }
}

/** Open Graph fields every page shares. A page that sets openGraph replaces the parent's, so spread this in. */
export const OG_BASE = {
  siteName: SITE_NAME,
  type: "website",
  locale: "en_RW",
} satisfies Metadata["openGraph"];

export const shareSize = { width: 1200, height: 630 };

const INK = "#17120f";
const GOLD = "#d1a954";
const SAND = "#d9cbb8";
const BRAND = "#a3401c";

async function logo(
  file: "huza-monogram.svg" | "huza-wordmark.svg",
  color: string,
) {
  const svg = (
    await readFile(join(process.cwd(), "public/brand", file), "utf8")
  ).replace(/currentColor/g, color);
  const box = /viewBox="([\d.\s-]+)"/.exec(svg)![1]!.split(/\s+/).map(Number);
  return {
    src: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`,
    ratio: box[2]! / box[3]!,
  };
}

/** The Imigongo band along the bottom: terracotta and gold triangles. */
function band() {
  const w = 1200,
    h = 34,
    step = 34;
  let tri = "";
  for (let x = 0, i = 0; x < w; x += step, i++) {
    tri += `<path d="M${x} ${h}L${x + step / 2} 4L${x + step} ${h}Z" fill="${i % 2 ? GOLD : BRAND}"/>`;
    tri += `<path d="M${x + step / 2} 4L${x + step} ${h}L${x + step * 1.5} 4Z" fill="${INK}"/>`;
  }
  return `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${INK}"/>${tri}</svg>`).toString("base64")}`;
}

/** A branded preview picture: eyebrow, title and one line under the logo. */
export async function shareCard({
  eyebrow,
  title,
  line,
}: {
  eyebrow: string;
  title: string;
  line: string;
}) {
  const [mono, word] = await Promise.all([
    logo("huza-monogram.svg", "#ffffff"),
    logo("huza-wordmark.svg", "#ffffff"),
  ]);
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        backgroundColor: INK,
        // A warm terracotta shade towards the corner (the image renderer
        // draws linear gradients cleanly; radial ones come out banded).
        backgroundImage: "linear-gradient(120deg, #17120f 0%, #17120f 55%, #5a2410 100%)",
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          flex: 1,
          padding: "64px 80px 40px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={mono.src}
            width={Math.round(92 * mono.ratio)}
            height={92}
            alt=""
          />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={word.src}
            width={Math.round(22 * word.ratio)}
            height={22}
            alt=""
          />
        </div>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            marginTop: "auto",
          }}
        >
          <div
            style={{
              fontSize: 24,
              letterSpacing: 8,
              color: GOLD,
              textTransform: "uppercase",
              fontWeight: 700,
            }}
          >
            {eyebrow}
          </div>
          <div
            style={{
              fontSize: 74,
              lineHeight: 1.05,
              color: "#ffffff",
              fontWeight: 700,
              marginTop: 14,
              maxWidth: 980,
            }}
          >
            {title}
          </div>
          <div
            style={{
              fontSize: 30,
              lineHeight: 1.35,
              color: SAND,
              marginTop: 18,
              maxWidth: 900,
            }}
          >
            {line}
          </div>
        </div>
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={band()} width={1200} height={34} alt="" />
    </div>,
    shareSize,
  );
}

/** A page's own preview title and description (a page's openGraph replaces the site-wide one). */
export function pageShare(
  title: string,
  description: string,
): Pick<Metadata, "openGraph" | "twitter"> {
  const full = `${title} · ${SITE_NAME}`;
  return {
    openGraph: { ...OG_BASE, title: full, description },
    twitter: { card: "summary_large_image", title: full, description },
  };
}
