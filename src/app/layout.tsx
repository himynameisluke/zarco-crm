import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import { Corben, Figtree, Geist_Mono } from "next/font/google";
import "./globals.css";

/** Corben for the wordmark and page titles, Figtree for everything else. */
const corben = Corben({
  variable: "--font-corben",
  subsets: ["latin"],
  weight: ["400", "700"],
  display: "swap",
});

const figtree = Figtree({
  variable: "--font-figtree",
  subsets: ["latin"],
  display: "swap",
});

/** Only for real code: tokens, ids, snippets to copy. */
const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "Zarco CRM", template: "%s · Zarco CRM" },
  description: "Zarco's customers, pipeline, email, licences and invoices.",
  applicationName: "Zarco CRM",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#b8e0fb",
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // The content security policy has a new nonce for every request (src/proxy.ts),
  // so no page can be built ahead of time.
  await connection();
  return (
    <html
      lang="en-GB"
      className={`${corben.variable} ${figtree.variable} ${geistMono.variable} h-full`}
    >
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
