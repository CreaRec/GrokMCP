import { TrackError, isTrackError, toTrackError } from "./errors.js";

export interface RetryOptions {
  /** Number of retries after the first attempt. Default: 2 (3 total tries). */
  maxRetries?: number;
  /** Initial backoff delay in ms. Default: 250. */
  initialDelayMs?: number;
  /** Backoff multiplier. Default: 2. */
  factor?: number;
  /** Max delay cap in ms. Default: 5_000. */
  maxDelayMs?: number;
  /** Optional sleep override for tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Decide whether an error should be retried. */
  shouldRetry?: (err: TrackError, attempt: number) => boolean;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export function defaultShouldRetry(err: TrackError): boolean {
  if (!err.retryable) return false;
  return (
    err.code === "rate_limit" ||
    err.code === "timeout" ||
    err.code === "upstream" ||
    err.status === 429 ||
    (typeof err.status === "number" && err.status >= 500)
  );
}

/**
 * Execute an async operation with exponential backoff on transient failures.
 */
export async function withRetries<T>(
  operation: (attempt: number) => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const maxRetries = options.maxRetries ?? 2;
  const initialDelayMs = options.initialDelayMs ?? 250;
  const factor = options.factor ?? 2;
  const maxDelayMs = options.maxDelayMs ?? 5_000;
  const sleep = options.sleep ?? defaultSleep;
  const shouldRetry = options.shouldRetry ?? ((err) => defaultShouldRetry(err));

  let lastError: TrackError | undefined;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await operation(attempt);
    } catch (err) {
      const trackErr = isTrackError(err) ? err : toTrackError(err);
      lastError = trackErr;
      if (attempt >= maxRetries || !shouldRetry(trackErr, attempt)) {
        throw trackErr;
      }
      const delay = Math.min(
        maxDelayMs,
        Math.round(initialDelayMs * factor ** attempt),
      );
      await sleep(delay);
    }
  }

  throw lastError ?? new TrackError("unknown", "Retry loop exhausted");
}
