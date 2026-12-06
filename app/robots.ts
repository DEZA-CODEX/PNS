import type { MetadataRoute } from "next";

const siteUrl = (process.env["SITE_URL"] ?? "https://hotelpnsnakshatra.com").replace(/\/+$/, "");
const disallowed = ["/admin", "/admin/", "/convert", "/convert/"];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: "Googlebot", allow: "/", disallow: disallowed },
      { userAgent: "Bingbot", allow: "/", disallow: disallowed },
      { userAgent: "Twitterbot", allow: "/", disallow: disallowed },
      { userAgent: "facebookexternalhit", allow: "/", disallow: disallowed },
      { userAgent: "*", allow: "/", disallow: disallowed },
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
  };
}
