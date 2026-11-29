export function resolveApiUrl(configured?: string | null, currentOrigin?: string): string {
  const raw = configured?.trim();
  if (!raw) return "/api/v1";

  const stripped = raw.replace(/\/+$/, "");
  if (!stripped || stripped === "/" || stripped === "/api" || stripped === "/api/v1") {
    return "/api/v1";
  }
  if (
    stripped.startsWith("http://localhost:8000") ||
    stripped.startsWith("http://127.0.0.1:8000")
  ) {
    return "/api/v1";
  }
  if (stripped.startsWith("/")) {
    return stripped.endsWith("/api/v1") ? stripped : stripped === "/api" ? "/api/v1" : `${stripped}/api/v1`;
  }

  try {
    const parsed = new URL(stripped);
    const cleanPath = parsed.pathname.replace(/\/+$/, "");
    const isSameOrigin = Boolean(currentOrigin && parsed.origin === currentOrigin);
    if (!cleanPath || cleanPath === "/api" || cleanPath === "/api/v1") {
      return isSameOrigin ? "/api/v1" : `${parsed.origin}/api/v1`;
    }
    return isSameOrigin ? cleanPath : `${parsed.origin}${cleanPath}`;
  } catch {
    return "/api/v1";
  }
}

const configuredApiUrl = process.env.NEXT_PUBLIC_API_URL;
export const API_URL = resolveApiUrl(
  configuredApiUrl,
  typeof window !== "undefined" ? window.location.origin : undefined
);

export const APP_NAME = "CrisisTwin AI";
export const DISCLAIMER =
  "Prototype for academic and innovation-expo use. Risk scores and simulations are heuristic indicators, not verified flood predictions or official warnings.";
