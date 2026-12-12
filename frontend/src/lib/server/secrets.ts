const DEV_FALLBACK = "dev-only-change-me";
const MIN_PRODUCTION_LENGTH = 32;

function isProduction(env: Record<string, string | undefined>): boolean {
  return env.APP_ENV === "production" || env.VERCEL_ENV === "production" || env.NODE_ENV === "production";
}

/**
 * Signing key for session JWTs and evidence tokens.
 *
 * In production a missing, placeholder or short key is a configuration error and every signing or
 * verification fails closed. Previously the code silently fell back to a public constant, which
 * would have let anyone forge administrator sessions.
 */
export function requireSecretKey(env: Record<string, string | undefined> = process.env): string {
  const key = env.SECRET_KEY?.trim() ?? "";
  if (isProduction(env)) {
    if (!key || key === DEV_FALLBACK || key === "replace-with-a-long-random-string" || key.length < MIN_PRODUCTION_LENGTH) {
      throw new Error(
        `SECRET_KEY must be set to a random value of at least ${MIN_PRODUCTION_LENGTH} characters in production`
      );
    }
    return key;
  }
  return key || DEV_FALLBACK;
}
