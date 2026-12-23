import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/share";

// Public shop pages may be indexed; the admin, private order pages and the
// API never (they are also noindex / login-protected).
export default function robots(): MetadataRoute.Robots {
  const base = siteUrl();
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/admin", "/api/", "/track", "/order/"] },
    sitemap: new URL("/sitemap.xml", base).toString(),
  };
}
