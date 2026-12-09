import type { NextConfig } from "next";

const configuredApiUrl = process.env["NEXT_PUBLIC_API_BASE_URL"]?.trim();
const isDevelopment = process.env.NODE_ENV === "development";

function getApiOrigin(configuredUrl: string | undefined) {
  if (!configuredUrl) return "";

  try {
    const apiUrl = new URL(configuredUrl);
    if (apiUrl.protocol === "https:") return apiUrl.origin;
    if (isDevelopment && apiUrl.protocol === "http:") return apiUrl.origin;
    return "";
  } catch {
    return "";
  }
}

const apiOrigin = getApiOrigin(configuredApiUrl);
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDevelopment ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  `img-src 'self' data: blob: https:${isDevelopment ? " http:" : ""}`,
  `connect-src ${["'self'", apiOrigin, "https://vitals.vercel-insights.com"].filter(Boolean).join(" ")}`,
  "frame-src https://www.google.com https://maps.google.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
  ...(isDevelopment ? [] : ["upgrade-insecure-requests"]),
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  ...(isDevelopment
    ? []
    : [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]),
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
