import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import VisitPing from "@/components/VisitPing";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Etsy Tag Generator | AI SEO Tags for Handmade Sellers",
  description:
    "Generate 13 high-ranking, long-tail Etsy SEO tags for your handmade listings in seconds. Free to try, optimized for Etsy search.",
  keywords: [
    "Etsy tags",
    "Etsy SEO",
    "tag generator",
    "handmade seller tools",
    "Etsy listing keywords",
  ],
  openGraph: {
    title: "Etsy Tag Generator | AI SEO Tags for Handmade Sellers",
    description:
      "Generate 13 high-ranking, long-tail Etsy SEO tags for your handmade listings in seconds.",
    type: "website",
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {children}
        <VisitPing />
      </body>
    </html>
  );
}
