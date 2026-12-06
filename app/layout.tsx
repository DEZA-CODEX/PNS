import type { Metadata } from "next";
import { Cormorant_Garamond, Manrope } from "next/font/google";
import favicon from "@/assets/fav-icon.webp";
import { HOTEL_CONTACT } from "@/data/contact";
import ClientExtras from "./client-extras";
import "./../src/styles.css";

const manrope = Manrope({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-manrope",
  display: "swap",
});

const cormorant = Cormorant_Garamond({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-cormorant",
  display: "swap",
});

const DEFAULT_SITE_URL = "https://hotelpnsnakshatra.com";

function resolveSiteUrl(): string {
  const raw = process.env["SITE_URL"]?.trim();
  if (!raw) return DEFAULT_SITE_URL;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString().replace(/\/+$/u, "");
    }
  } catch {
    // Fall back to canonical production origin when SITE_URL is invalid.
  }
  return DEFAULT_SITE_URL;
}

const siteUrl = resolveSiteUrl();
const description =
  "Premium rooms, rooftop dining and banquet halls at Hotel PNS Nakshatra, Vellore.";
const hotelStructuredData = {
  "@context": "https://schema.org",
  "@type": "Hotel",
  name: HOTEL_CONTACT.name,
  description,
  url: siteUrl,
  telephone: HOTEL_CONTACT.reservationsPhone,
  email: HOTEL_CONTACT.email,
  sameAs: [HOTEL_CONTACT.social.facebook, HOTEL_CONTACT.social.instagram],
  address: {
    "@type": "PostalAddress",
    streetAddress: HOTEL_CONTACT.streetAddress,
    addressLocality: HOTEL_CONTACT.city,
    addressRegion: HOTEL_CONTACT.region,
    postalCode: HOTEL_CONTACT.postalCode,
    addressCountry: HOTEL_CONTACT.countryCode,
  },
};
const serializedStructuredData = JSON.stringify(hotelStructuredData).replace(/</gu, "\\u003c");

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "Hotel PNS Nakshatra",
    template: "%s | Hotel PNS Nakshatra",
  },
  description,
  applicationName: "Hotel PNS Nakshatra",
  authors: [{ name: "Hotel PNS Nakshatra" }],
  icons: { icon: favicon.src },
  openGraph: {
    type: "website",
    siteName: "Hotel PNS Nakshatra",
    title: "Hotel PNS Nakshatra — Luxury Hotel in Vellore",
    description,
    url: "/",
  },
  twitter: {
    card: "summary_large_image",
    title: "Hotel PNS Nakshatra — Luxury Hotel in Vellore",
    description,
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${manrope.variable} ${cormorant.variable}`}>
      <body suppressHydrationWarning>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializedStructuredData }}
        />
        {children}
        <ClientExtras />
      </body>
    </html>
  );
}
