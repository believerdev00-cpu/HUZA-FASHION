import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // No other site may show Huza's pages in a frame (clickjacking).
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
  images: {
    // Free-plan budget (Vercel Hobby: about 5,000 image transformations a
    // month; Supabase Free: 5 GB egress). Every photo x width x format is one
    // transformation, so: WebP only, a few widths, and a 31-day cache. Outfit
    // photos get a new random name on every upload, so a long cache never
    // shows an old photo. The optimizer also spares Supabase egress: each
    // photo is fetched from Supabase once, then served from Vercel's cache.
    formats: ["image/webp"],
    deviceSizes: [640, 828, 1200],
    imageSizes: [160, 320],
    minimumCacheTTL: 2678400,
    // Collection photos come from the PUBLIC Supabase bucket only. Private
    // custom-design photos are never passed through the image optimizer.
    remotePatterns: [
      {
        protocol: "https",
        hostname: "*.supabase.co",
        port: "",
        pathname: "/storage/v1/object/public/outfits/**",
        search: "",
      },
    ],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
