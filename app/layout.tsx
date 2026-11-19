import type { Metadata } from "next";
import localFont from "next/font/local";
import { Nav } from "@/components/Nav";
import { Footer } from "@/components/Footer";
import "./globals.css";

const dmSans = localFont({
  src: "../public/fonts/dm-sans-latin.woff2",
  weight: "400 800",
  style: "normal",
  variable: "--font-dm-sans",
  display: "swap",
});

const lora = localFont({
  src: "../public/fonts/lora-italic-latin.woff2",
  weight: "400 500",
  style: "italic",
  variable: "--font-lora",
  display: "swap",
});

const ibmPlexMono = localFont({
  src: [
    {
      path: "../public/fonts/ibm-plex-mono-400-latin.woff2",
      weight: "400",
      style: "normal",
    },
    {
      path: "../public/fonts/ibm-plex-mono-500-latin.woff2",
      weight: "500",
      style: "normal",
    },
  ],
  variable: "--font-ibm-plex-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "PhraseAlert | Alerts for any future outcome",
  description:
    "Create an alert for any future outcome — a price, a release, a fee, a decision, a route. Describe it in a sentence. PhraseAlert watches the sources and emails you when it happens.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${dmSans.variable} ${lora.variable} ${ibmPlexMono.variable}`}
    >
      <body className={dmSans.className}>
        <Nav />
        {children}
        <Footer />
      </body>
    </html>
  );
}
