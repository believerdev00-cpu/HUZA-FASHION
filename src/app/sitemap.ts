import type { MetadataRoute } from "next";
import { getCollection } from "@/lib/collection/catalog";
import { siteUrl } from "@/lib/share";

const PAGES = ["/", "/collection", "/custom-order", "/find-my-fit", "/contact", "/payments", "/returns"];

/** The public pages and every published outfit. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = siteUrl();
  const outfits = await getCollection().catch(() => []);
  return [
    ...PAGES.map((p) => ({ url: new URL(p, base).toString() })),
    ...outfits.map((o) => ({ url: new URL(`/collection/${o.slug}`, base).toString() })),
  ];
}
