export function converterApiUrl(path: string): string {
  const configured = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  if (!configured) {
    throw new Error("NEXT_PUBLIC_API_BASE_URL is not configured.");
  }

  let base: URL;
  if (configured.startsWith("/") && !configured.startsWith("//")) {
    base = new URL(
      configured,
      typeof window === "undefined" ? "http://localhost" : window.location.origin,
    );
  } else if (/^https?:\/\//iu.test(configured)) {
    base = new URL(configured);
  } else {
    throw new Error("NEXT_PUBLIC_API_BASE_URL must start with https://, http://, or a leading /.");
  }

  if (base.protocol !== "https:" && base.protocol !== "http:") {
    throw new Error("NEXT_PUBLIC_API_BASE_URL must use http:// or https://.");
  }

  if (/^[a-z][a-z\d+.-]*:/iu.test(path) || path.startsWith("//")) {
    throw new Error("Converter endpoint paths must be relative.");
  }

  const suffix = path.replace(/^\/+/, "");
  const resolved = new URL(suffix, `${base.origin}/`);
  if (resolved.origin !== base.origin) {
    throw new Error("Converter endpoint paths must stay on the backend origin.");
  }
  return resolved.toString();
}

export async function converterFetch(
  path: string,
  init: RequestInit & { timeoutMs?: number } = {},
) {
  const { timeoutMs = 30_000, ...requestInit } = init;
  const headers = new Headers(requestInit.headers);
  const method = (requestInit.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    if (!headers.has("X-Requested-With")) {
      headers.set("X-Requested-With", "XMLHttpRequest");
    }
  }
  return fetch(converterApiUrl(path), {
    ...requestInit,
    headers,
    credentials: "include",
    cache: "no-store",
    signal: requestInit.signal ?? AbortSignal.timeout(timeoutMs),
  });
}
