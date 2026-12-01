import type { Metadata } from "next";
import localFont from "next/font/local";

import { Suspense } from "react";

import { Providers } from "@/components/providers";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader, SiteHeaderPlaceholder } from "@/components/site-header";
import "./globals.css";

// Self-hosted fonts from frontend/fonts (Latin subset, woff2).
const kanit = localFont({
  src: [
    { path: "../../fonts/kanit/static/kanit-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "../../fonts/kanit/static/kanit-latin-600-normal.woff2", weight: "600", style: "normal" },
  ],
  variable: "--font-kanit",
  display: "swap",
});

const lexend = localFont({
  src: "../../fonts/lexend/variable/lexend-latin-wght-normal.woff2",
  weight: "100 900",
  variable: "--font-lexend",
  display: "swap",
});

export const metadata: Metadata = {
  // Makes the share image's URL absolute. Set NEXT_PUBLIC_SITE_URL to the deployed address.
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000"),
  applicationName: "Syndicate",
  title: {
    default: "Syndicate",
    template: "%s | Syndicate",
  },
  description:
    "Copy-LP on Uniswap v4: follow a manager whose own money is in the same position as yours.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${kanit.variable} ${lexend.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="flex min-h-full flex-col">
        <Providers>
          {/* The header reads the URL (active link), so it streams in behind a same-size placeholder. */}
          <Suspense fallback={<SiteHeaderPlaceholder />}>
            <SiteHeader />
          </Suspense>
          {/* Grows to fill short pages, so the footer always sits at the bottom. */}
          <div className="flex flex-1 flex-col">{children}</div>
          <SiteFooter />
        </Providers>
      </body>
    </html>
  );
}
