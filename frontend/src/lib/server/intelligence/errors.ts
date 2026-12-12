import type { ProviderAttemptError } from "./types";

/** No provider is configured (or AI is disabled) for the requested capability. */
export class AiUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiUnavailableError";
  }
}

/** Every configured provider was tried and none produced a usable answer. */
export class AiProvidersFailedError extends Error {
  readonly attempts: ProviderAttemptError[];

  constructor(attempts: ProviderAttemptError[]) {
    const summary = attempts.map((a) => `${a.provider}/${a.model}: ${a.message}`).join("; ");
    super(summary ? `All AI providers failed (${summary})` : "All AI providers failed");
    this.name = "AiProvidersFailedError";
    this.attempts = attempts;
  }
}

/** HTTP-level error from a provider. `retryable` marks 408/429/5xx and network failures. */
export class ProviderHttpError extends Error {
  readonly status: number | null;
  readonly retryable: boolean;

  constructor(message: string, status: number | null, retryable: boolean) {
    super(message);
    this.name = "ProviderHttpError";
    this.status = status;
    this.retryable = retryable;
  }
}

/** Provider answered, but the answer could not be used (empty, not JSON, failed schema). */
export class InvalidModelOutputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidModelOutputError";
  }
}

/** Strip anything that looks like a credential before an error is logged or shown. */
export function redactSecrets(message: string): string {
  return message
    .replace(/gsk_[A-Za-z0-9]{10,}/g, "gsk_***")
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, "AIza***")
    .replace(/sk-[A-Za-z0-9_-]{16,}/g, "sk-***")
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, "$1***")
    .replace(/([?&]key=)[^&\s]+/gi, "$1***");
}
