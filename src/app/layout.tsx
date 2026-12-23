import type { Metadata, Viewport } from "next";
import { Cormorant_Garamond, Inter } from "next/font/google";
import { OG_BASE, SITE_DESCRIPTION, SITE_NAME, siteUrl } from "@/lib/share";
import "./globals.css";

// Self-hosted by next/font: the files are served from this site, so visitors'
// browsers never contact Google. `swap` shows text at once in a system font.
const display = Cormorant_Garamond({ subsets: ["latin"], weight: ["500", "600"], variable: "--font-cormorant", display: "swap" });
const sans = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export const metadata: Metadata = {
  metadataBase: siteUrl(),
  applicationName: SITE_NAME,
  title: { default: `${SITE_NAME} · Outfits sewn in Kigali`, template: "%s · HUZA FASHION" },
  description: SITE_DESCRIPTION,
  openGraph: { ...OG_BASE, title: SITE_NAME, description: SITE_DESCRIPTION },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#17120f",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`h-full antialiased ${display.variable} ${sans.variable}`}>
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
