import type { Metadata, Viewport } from "next";
import { GeistMono } from "geist/font/mono";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Luxel", template: "%s · Luxel" },
  description: "Luxel Decor & Flowers: sales, fulfillment and floral operations",
};

export const viewport: Viewport = { themeColor: "#ffffff" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-CA" className={GeistMono.variable}>
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
